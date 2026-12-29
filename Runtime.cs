using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// Convert a supported card to a new direct process. No PowerShell, shell
// expansion, transcript replay, or user-supplied arguments are involved.
sealed class LaunchPlan {
    public string Folder,Exe,Arguments,Entry,PathSuffix="";
    public string Kind="",Warning="";
    public bool Custom {get{return Kind!="";}}
    public int Port;
    public bool Flexible,Node;
    public int[] Ports;
    static readonly string Home=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    static string Python(){
        var choices=new[]{Path.Combine(Home,@".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"),
            Path.Combine(Home,@"miniconda3\python.exe"),Path.Combine(Home,@"AppData\Local\Programs\Python\Python313\python.exe"),
            Path.Combine(Home,@"AppData\Local\Programs\Python\Python312\python.exe"),Path.Combine(Home,@"AppData\Local\Programs\Python\Python311\python.exe")};
        return choices.FirstOrDefault(File.Exists)??choices[0];
    }
    static string Quote(string s){return "\""+s+"\"";}
    public static int DefaultPort(Project p){
        if(p.port>0&&p.port<=65535)return p.port;
        Uri uri;
        return Uri.TryCreate(p.url,UriKind.Absolute,out uri)&&uri.IsLoopback&&(uri.Scheme=="http"||uri.Scheme=="https")?uri.Port:0;
    }
    public static bool Local(Project p){
        return p.state!="archived"&&new[]{"ready","available","process","dispatched","manual"}.Contains(p.status);
    }
    public static LaunchPlan Make(Project p,int port) {
        if(!Local(p)||String.IsNullOrEmpty(p.start))return null;
        if(p.family=="Docker Compose")return Compose.Make(p);
        if((p.location??"").StartsWith("/home/")){
            var custom=UbuntuApps.Make(p,port);
            if(custom!=null)return custom;
        }
        if(port<1024||port>65535||DefaultPort(p)==0)return null;
        var path=p.location??"";
        if(path.Length<4||path.IndexOfAny(new[]{'"','\r','\n','\0'})>=0||path.Contains(".."))return null;
        if(Regex.IsMatch(path,@"^/mnt/[a-zA-Z]/"))path=path[5]+":"+path.Substring(6);
        if(Regex.IsMatch(path,@"^/home/[\w-]+/"))path=@"\\wsl.localhost\Ubuntu"+path;
        path=path.Replace('/','\\').TrimEnd('\\');
        if(!Regex.IsMatch(path,@"^(?:[a-zA-Z]:\\[^\\]|\\\\wsl\.localhost\\Ubuntu\\home\\[\w-]+\\[^\\])")||path.Substring(2).Contains(":"))return null;
        var plan=new LaunchPlan{Port=port,Folder=path,Flexible=true,Exe=Python(),Ports=new[]{port}};
        var cmd=p.start.Trim();
        // Keep only simple workspace-relative entry points and numeric ports.
        // Never reuse shell arguments, absolute script names or parent paths.
        const string relative=@"(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*";
        var script=Regex.Match(cmd,@"\Apython ("+relative+@"\.py) --port ([0-9]{1,5})\z");
        var node=Regex.Match(cmd,@"\APORT=([0-9]{1,5}) node ("+relative+@"\.(?:js|cjs|mjs))\z");
        if(Regex.IsMatch(cmd,@"^python -m http\.server \d{1,5} --bind 127\.0\.0\.1$")){
            plan.Arguments="-I -B -m http.server "+port+" --bind 127.0.0.1 --directory "+Quote(path);
        }else if(script.Success&&script.Groups[2].Value==DefaultPort(p).ToString()&&!path.StartsWith(@"\\")){
            plan.Entry=Path.Combine(path,script.Groups[1].Value.Replace('/','\\'));
            plan.Arguments="-B -u "+Quote(plan.Entry)+" --port "+port;
        }else if(Regex.IsMatch(cmd,@"\Anpm run dev(?: -- --port \d{1,5})?\z")&&!path.StartsWith(@"\\")){
            plan.Node=true;
            plan.Exe=Board.Node;
            plan.Entry=Path.Combine(path,@"node_modules\vite\bin\vite.js");
            plan.Arguments=Quote(plan.Entry)+" --host 127.0.0.1 --port "+port+" --strictPort";
        }else if(node.Success&&node.Groups[1].Value==DefaultPort(p).ToString()&&!path.StartsWith(@"\\")){
            plan.Node=true;
            plan.Exe=Board.Node;
            plan.Entry=Path.Combine(path,node.Groups[2].Value.Replace('/','\\'));
            plan.Arguments=Quote(plan.Entry);
        }else return null;
        return plan;
    }
    sealed class ViteManifest { public Dictionary<string,string> scripts {get;set;} }
    public ProcessStartInfo Prepare() {
        if(Custom)throw new InvalidOperationException("Use the service-specific launcher.");
        if(!File.Exists(Exe))throw new InvalidOperationException("Runtime not installed at "+Exe);
        if(!Directory.Exists(Folder))throw new InvalidOperationException("The working folder is unavailable. Check the drive or start Ubuntu.");
        if(Entry!=null&&!File.Exists(Entry))throw new InvalidOperationException("Missing entry point   "+Entry);
        if(Entry!=null&&Entry.EndsWith(@"vite\bin\vite.js")){
            var manifest=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<ViteManifest>(File.ReadAllText(Path.Combine(Folder,"package.json")));
            if(manifest.scripts==null||!manifest.scripts.ContainsKey("dev")||manifest.scripts["dev"]!="vite")
                throw new InvalidOperationException("Run supports only the direct Vite development server.");
        }
        var info=new ProcessStartInfo(Exe,Arguments){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Entry==null?Path.GetDirectoryName(Exe):Folder};
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("PYTHONPATH");
        info.EnvironmentVariables.Remove("PYTHONHOME");
        if(Node)info.EnvironmentVariables["PORT"]=Port.ToString();
        else info.EnvironmentVariables["PYTHONUTF8"]="1";
        return info;
    }
}

sealed class LiveState {
    public bool Running,Busy,Owned,Linux;
    public string Proof,AliasOf,Kind="";
    public bool Controllable {get{return Owned||Running&&!String.IsNullOrEmpty(Proof);}}
    public bool SameWorker(LiveState other){
        return other!=null&&Controllable&&other.Controllable&&Kind==other.Kind&&
            (Pid>0||Kind=="compose"&&!String.IsNullOrEmpty(Proof))&&Pid==other.Pid&&Port==other.Port&&
            Owned==other.Owned&&Linux==other.Linux&&Proof==other.Proof&&Running==other.Running;
    }
    public int Port,Pid;
    public string Label,Note,Address;
    public LiveState Alias(string id){
        var copy=(LiveState)MemberwiseClone();copy.AliasOf=id;return copy;
    }
    public string Signature {get{return Label+"|"+Port+"|"+Pid+"|"+Note+"|"+Owned+"|"+Address+"|"+Linux+"|"+Proof+"|"+AliasOf+"|"+Kind;}}
}

sealed class LiveRuntime {
    readonly string folder;
    readonly object gate=new object();
    public LiveRuntime(string folder){this.folder=folder;}
    // Windows supplies listener PIDs for both address families. Do not send
    // requests to the possibly unrelated app that owns a saved endpoint.
    [DllImport("iphlpapi.dll")]
    static extern uint GetExtendedTcpTable(IntPtr table,ref int length,bool sort,int family,int type,uint reserved);
    static Dictionary<int,int> Listeners(HashSet<int> loopback=null,HashSet<int> unsafePids=null,HashSet<int> ipv6Only=null) {
        var result=new Dictionary<int,int>();
        foreach(int family in new[]{2,23}){
            int size=0;
            uint err=GetExtendedTcpTable(IntPtr.Zero,ref size,false,family,3,0);
            for(int tries=0;err==122&&tries<5;tries++){
                var ptr=Marshal.AllocHGlobal(size);
                try {
                    err=GetExtendedTcpTable(ptr,ref size,false,family,3,0);
                    if(err!=0)continue;
                    int count=Marshal.ReadInt32(ptr);
                    for(int i=0;i<count;i++){
                        int row=4+i*(family==2?24:56);
                        int idx=row+(family==2?8:20);
                        int port=256*Marshal.ReadByte(ptr,idx)+Marshal.ReadByte(ptr,idx+1);
                        int pid=Marshal.ReadInt32(ptr,row+(family==2?20:52));
                        if(family==2&&loopback!=null){
                            // MIB_TCPROW_OWNER_PID starts with the state, then IPv4 address.
                            int addr=Marshal.ReadInt32(ptr,row+4);
                            if(addr==0||addr==0x0100007f)loopback.Add(port);
                        }
                        if(unsafePids!=null){
                            // Only the expected loopback sockets may belong to a managed external worker.
                            bool local=family==2?Marshal.ReadInt32(ptr,row+4)==0x0100007f:
                                Marshal.ReadInt64(ptr,row)==0&&Marshal.ReadInt64(ptr,row+8)==0x0100000000000000L;
                            if(!local)unsafePids.Add(pid);
                            if(local&&family==23&&loopback!=null&&loopback.Add(port)&&ipv6Only!=null)ipv6Only.Add(port);
                            if(result.ContainsKey(port)&&result[port]!=pid){
                                unsafePids.Add(pid);unsafePids.Add(result[port]);
                            }
                        }
                        if(result.ContainsKey(port)&&result[port]!=pid)result[port]=-1;else result[port]=pid;
                    }
                }finally{Marshal.FreeHGlobal(ptr);}
            }
            if(err!=0)throw new Win32Exception((int)err);
        }
        return result;
    }

    // Only the process created by Start can acquire a protected receipt.
    // Bind it to this service, the OS process creation time and the executable.
    // Keep an open handle between validation and stopping to prevent PID reuse.
    string FileFor(Project p){
        if(!Regex.IsMatch(p.id??"",@"\A[a-zA-Z0-9_-]{1,120}\z"))throw new InvalidOperationException("Invalid service identifier.");
        return Path.Combine(folder,"owned-"+p.id+".bin");
    }
    static byte[] Key(Project p){return Encoding.UTF8.GetBytes("ServiceBoard/1/"+p.id);}
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool QueryFullProcessImageName(IntPtr process,int flags,StringBuilder path,ref int length);
    static string ImagePath(Process process){
        int length=32768;
        var path=new StringBuilder(length);
        if(!QueryFullProcessImageName(process.Handle,0,path,ref length))throw new Win32Exception(Marshal.GetLastWin32Error());
        return path.ToString();
    }
    void Write(Project p,Process process,int port) {
        Directory.CreateDirectory(folder);
        string body=process.Id+"\n"+process.StartTime.ToUniversalTime().Ticks+"\n"+port+"\n"+ImagePath(process);
        var blob=ProtectedData.Protect(Encoding.UTF8.GetBytes(body),Key(p),DataProtectionScope.CurrentUser);
        File.WriteAllBytes(FileFor(p),blob);
    }
    Process Owned(Project p,out int port) {
        port=0;
        Process process=null;
        try {
            var file=FileFor(p);
            if(!File.Exists(file)||new FileInfo(file).Length>8192)return null;
            var bytes=ProtectedData.Unprotect(File.ReadAllBytes(file),Key(p),DataProtectionScope.CurrentUser);
            var fields=Encoding.UTF8.GetString(bytes).Split('\n');
            process=Process.GetProcessById(Int32.Parse(fields[0]));
            var handle=process.Handle;
            if(!process.HasExited&&process.StartTime.ToUniversalTime().Ticks==Int64.Parse(fields[1])&&
                String.Equals(ImagePath(process),fields[3],StringComparison.OrdinalIgnoreCase)){
                port=Int32.Parse(fields[2]);return process;
            }
        }catch(ArgumentException){}catch(InvalidOperationException){}catch(Win32Exception){}
         catch(IOException){}catch(CryptographicException){}catch(UnauthorizedAccessException){}
        if(process!=null)process.Dispose();
        return null;
    }
    static string Owner(int pid){
        if(pid<1)return "multiple listeners";
        try{using(var proc=Process.GetProcessById(pid))return proc.ProcessName+" (PID "+pid+")";}
        catch{return "PID "+pid;}
    }
    static bool Available(int port){
        try {
            using(var socket=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp)){
                socket.ExclusiveAddressUse=true;
                socket.Bind(new IPEndPoint(IPAddress.Loopback,port));return true;
            }
        }catch(SocketException){return false;}
    }
    public static int Suggest(int preferred,Project[] services){
        var blocked=new HashSet<int>(Listeners().Keys);
        foreach(var p in services){
            int n=LaunchPlan.DefaultPort(p);
            blocked.Add(n);
            var plan=LaunchPlan.Make(p,n);
            if(plan!=null)blocked.UnionWith(plan.Ports);
        }
        for(int i=1;i<=2000;i++){
            int candidate=preferred+i>65535?9000+i:preferred+i;
            if(candidate>=1024&&!blocked.Contains(candidate)&&Available(candidate))return candidate;
        }
        return 0;
    }
    // Serialize ownership changes across all board windows in this logon.
    sealed class Operation:IDisposable {
        readonly System.Threading.Mutex handle=new System.Threading.Mutex(false,@"Local\ServiceBoard.ProcessControl.v1");
        public Operation(){
            try{
                if(!handle.WaitOne(12000)){handle.Dispose();throw new InvalidOperationException("Another service operation is in progress. Try again.");}
            }catch(System.Threading.AbandonedMutexException){}
        }
        public void Dispose(){handle.ReleaseMutex();handle.Dispose();}
    }
    public void Start(Project p,int port){
        lock(gate)using(new Operation()){
            var plan=LaunchPlan.Make(p,port);
            if(plan==null)throw new InvalidOperationException("No supported launch recipe for this item.");
            if(plan.Kind=="compose"){Launchers.Start(p,plan);return;}
            int old;
            using(var proc=Owned(p,out old))if(proc!=null)throw new InvalidOperationException("This service already has a managed process.");
            var linux=Ubuntu.Inspect(plan.Ports.Select(n=>new Project{port=n}).ToArray());
            var listeners=Listeners();
            foreach(int n in plan.Ports){
                if(listeners.ContainsKey(n)||linux.ContainsKey(n)||!Available(n))throw new InvalidOperationException("Port "+n+" is in use or unavailable. No process was started.");
            }
            if(plan.Custom){Launchers.Start(p,plan);return;}
            var info=plan.Prepare();
            using(var proc=Process.Start(info)){
                try {
                    if(proc.WaitForExit(300))throw new InvalidOperationException("Process exited with code "+proc.ExitCode+" before listening. Check its runtime and dependencies.");
                    Write(p,proc,port);
                }catch{
                    if(!proc.HasExited)proc.Kill();
                    if(File.Exists(FileFor(p)))File.Delete(FileFor(p));
                    throw;
                }
            }
        }
    }
    public void Stop(Project p,int expectedPid=0){
        lock(gate)using(new Operation()){
            int port;
            using(var process=Owned(p,out port)){
                if(process==null||expectedPid!=0&&process.Id!=expectedPid)throw new InvalidOperationException("No verified board process. The listener was left alone.");
                if(!process.CloseMainWindow()||!process.WaitForExit(1200))process.Kill();
                if(!process.WaitForExit(5000))throw new InvalidOperationException("Waiting for the managed process to exit.");
                File.Delete(FileFor(p));
            }
        }
    }

    static bool Exclusive(int pid,LaunchPlan plan,Dictionary<int,int> listeners,HashSet<int> unsafePids){
        return pid>0&&plan!=null&&!unsafePids.Contains(pid)&&
            plan.Ports.All(n=>listeners.ContainsKey(n)&&listeners[n]==pid)&&
            !listeners.Any(kv=>kv.Value==pid&&!plan.Ports.Contains(kv.Key));
    }
    static string External(int pid,Project p,LaunchPlan plan){
        if(pid<=0||plan==null)return null;
        try{
            using(var proc=Process.GetProcessById(pid))return WindowsIdentity.Verify(proc,p,plan);
        }catch(ArgumentException){return null;}
    }
    static void StopWindows(Project p,LiveState state,LaunchPlan plan){
        using(var proc=Process.GetProcessById(state.Pid)){
            // Pin this instance across identity verification and termination.
            var handle=proc.Handle;
            var proof=WindowsIdentity.Verify(proc,p,plan);
            var loopback=new HashSet<int>();
            var unsafePids=new HashSet<int>();
            var listeners=Listeners(loopback,unsafePids);
            if(String.IsNullOrEmpty(proof)||proof!=state.Proof||proc.HasExited||
               !loopback.Contains(state.Port)||!Exclusive(proc.Id,plan,listeners,unsafePids))
                throw new InvalidOperationException("The Windows worker changed. Nothing was stopped.");
            proc.Kill();
            if(!proc.WaitForExit(5000))throw new InvalidOperationException("Could not confirm the Windows worker exited.");
        }
    }

    // expected comes from the specific worker the user saw and confirmed.
    // Re-check all cards, including ones hidden by filters, after confirmation.
    public void Change(Project[] services,Project p,LiveState expected,bool restart){
        lock(gate)using(new Operation()){
            LiveState current;
            if(expected==null||!services.Contains(p)||!Scan(services).TryGetValue(p.id,out current)||!expected.SameWorker(current))
                throw new InvalidOperationException("The worker changed or cannot be identified uniquely. Nothing was stopped.");
            var plan=LaunchPlan.Make(p,current.Port);
            if(plan!=null&&plan.Custom){
                if(plan.Kind!=current.Kind)throw new InvalidOperationException("Launcher changed. Review it again.");
                Launchers.Change(p,plan,current,restart);return;
            }
            if(restart){
                if(!current.Running||plan==null)throw new InvalidOperationException("No supported restart for this worker.");
                plan.Prepare();
            }
            if(current.Owned)Stop(p,current.Pid);
            else if(current.Linux)Ubuntu.StopExternal(p,current.Pid,current.Proof);
            else StopWindows(p,current,plan);
            if(!restart)return;
            try{
                // WSL forwarding can outlive its listener briefly. Never evict
                // another owner or silently switch to a different port.
                for(int i=0;i<20&&Listeners().Keys.Any(plan.Ports.Contains);i++)System.Threading.Thread.Sleep(100);
                Start(p,current.Port);
            }catch(Exception e){
                throw new InvalidOperationException("The original worker stopped. Restart failed. "+e.Message,e);
            }
        }
    }

    public Dictionary<string,LiveState> Scan(Project[] services){
        var items=services.Where(LaunchPlan.Local).ToArray();
        var plans=items.ToDictionary(p=>p.id,p=>LaunchPlan.Make(p,LaunchPlan.DefaultPort(p)));
        bool hasUbuntu=items.Any(p=>(p.location??"").StartsWith("/home/")||(p.location??"").StartsWith("/mnt/"));
        bool ubuntuOn=false;
        if(hasUbuntu)try{ubuntuOn=Ubuntu.Running();}catch(Win32Exception){}
        var linux=ubuntuOn?Ubuntu.Inspect(items):new Dictionary<int,Ubuntu.Match>();
        var providers=new Dictionary<string,LiveState>();
        var aliases=new Dictionary<string,string>();
        // Don't run a WSL process twice for the same npm workspace frontend.
        var targets=items.Where(p=>plans[p.id]!=null&&plans[p.id].Custom).GroupBy(p=>{
            var spec=plans[p.id];
            return spec.Kind=="ubuntu-app"?spec.Folder+"\n"+spec.Entry+"\n"+spec.Port:p.id;
        }).ToArray();
        System.Threading.Tasks.Parallel.ForEach(targets,new System.Threading.Tasks.ParallelOptions{MaxDegreeOfParallelism=3},group=>{
            var first=group.First();
            var spec=plans[first.id];
            var external=spec.Kind=="ubuntu-app"&&ubuntuOn&&!linux.ContainsKey(spec.Port)?
                new LiveState{Port=spec.Port,Linux=true,Label="Stopped",Note="Ubuntu   ·   Port "+spec.Port}:
                Launchers.Inspect(first,spec,ubuntuOn);
            external.Kind=spec.Kind;
            lock(providers){
                providers[first.id]=external;
                foreach(var alias in group.Skip(1))aliases[alias.id]=first.id;
            }
        });
        var states=new Dictionary<string,LiveState>();
        lock(gate){
            var loopback=new HashSet<int>();
            var unsafePids=new HashSet<int>();
            var ipv6Only=new HashSet<int>();
            var listeners=Listeners(loopback,unsafePids,ipv6Only);
            var own=new Dictionary<int,string>();
            foreach(var p in items){
                if(providers.ContainsKey(p.id)||aliases.ContainsKey(p.id))continue;
                int actual;
                using(var proc=Owned(p,out actual))if(proc!=null)own[proc.Id]=p.id;
            }
            foreach(var p in items){
                if(aliases.ContainsKey(p.id))continue;
                LiveState custom;
                if(providers.TryGetValue(p.id,out custom)){
                    var spec=plans[p.id];
                    if(spec.Kind.StartsWith("ubuntu-")){
                        foreach(int n in spec.Ports){
                            int current;
                            if(!listeners.TryGetValue(n,out current))continue;
                            if((custom.Running||custom.Owned)&&Owner(current).StartsWith("wslrelay "))continue;
                            custom=new LiveState{Kind=spec.Kind,Port=spec.Port,Busy=true,Label="Port busy",
                                Note="Port "+n+" is in use by "+Owner(current)+"."};
                            break;
                        }
                        if(custom.Running&&!loopback.Contains(custom.Port))custom.Address=null;
                    }
                    states[p.id]=custom;continue;
                }
                int port=LaunchPlan.DefaultPort(p);
                int pid=own.FirstOrDefault(k=>k.Value==p.id).Key;
                string identity=null;
                bool managed=pid>0;
                if(managed){
                    int actual;
                    using(var proc=Owned(p,out actual)){
                        if(proc!=null&&proc.Id==pid){port=actual;identity=proc.StartTime.ToUniversalTime().Ticks.ToString();}
                        else managed=false;
                    }
                }
                var plan=LaunchPlan.Make(p,port);
                var state=new LiveState{Port=port,Owned=managed,Proof=identity,Pid=managed?pid:0,Label=port==0?"No port":"Stopped",
                    Note=port==0?"No TCP endpoint was recorded.":"No listener on port "+port+"."};
                states[p.id]=state;
                if(port==0)continue;
                int listener;
                listeners.TryGetValue(port,out listener);
                Ubuntu.Match ubuntu;
                linux.TryGetValue(port,out ubuntu);
                var blocked=plan==null?0:plan.Ports.FirstOrDefault(n=>n!=port&&listeners.ContainsKey(n)&&listeners[n]!=pid);
                if(managed){
                    state.Running=loopback.Contains(port)&&listener==pid&&(plan==null||plan.Ports.All(n=>listeners.ContainsKey(n)&&listeners[n]==pid));
                    state.Label=state.Running?"Running":listener!=0&&listener!=pid?"Port busy":"Not listening";
                    state.Note="Board process "+pid+"   ·   "+(state.Running?"Listening on "+port:"Waiting for the expected port"+(plan!=null&&plan.Ports.Length>1?"s":""));
                }else if(ubuntu!=null&&ubuntu.Id==p.id&&(listener==0||Owner(listener).StartsWith("wslrelay "))){
                    state.Running=true;state.Pid=ubuntu.Pid;state.Label="Running";
                    state.Linux=true;state.Proof=ubuntu.Proof;
                    state.Note="Ubuntu PID "+ubuntu.Pid+"   ·   "+(state.Controllable?"Verified external":"External · view only");
                }else if(loopback.Contains(port)&&ubuntu==null&&!own.ContainsKey(listener)&&(identity=External(listener,p,plan))!=null){
                    state.Running=true;state.Pid=listener;state.Label="Running";
                    if(Exclusive(listener,plan,listeners,unsafePids))state.Proof=identity;
                    state.Note=Owner(listener)+"   ·   "+(state.Controllable?"Verified external":"External · view only");
                }else if(listener!=0||ubuntu!=null||blocked!=0){
                    if(blocked!=0&&listener==0)listener=listeners[blocked];else blocked=port;
                    state.Busy=true;state.Label="Port busy";
                    string owner=own.ContainsKey(listener)?items.First(o=>o.id==own[listener]).shortTitle:
                        ubuntu!=null&&ubuntu.Id!=null?items.First(o=>o.id==ubuntu.Id).shortTitle:listener!=0?Owner(listener):"an Ubuntu listener";
                    state.Note="Port "+blocked+" is in use by "+owner+".";
                }
                if(state.Running&&loopback.Contains(port))state.Address="http://"+(ipv6Only.Contains(port)?"[::1]":"127.0.0.1")+":"+port+"/"+(plan==null?"":plan.PathSuffix);
            }
            foreach(var group in states.Values.Where(v=>v.Running&&!v.Owned&&v.Pid>0).GroupBy(v=>new{v.Linux,v.Pid}).Where(g=>g.Count()>1)){
                foreach(var state in group){
                    state.Proof=null;state.Address=null;state.Running=false;state.Busy=true;
                    state.Label="Port busy";state.Note="More than one service matches this listener. Controls are unavailable.";
                }
            }
            foreach(var pair in aliases)states[pair.Key]=states[pair.Value].Alias(pair.Value);
        }
        return states;
    }
}
