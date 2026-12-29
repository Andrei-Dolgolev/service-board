using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Threading;

class RuntimeChecks {
    static void Check(bool ok,string msg){if(!ok)throw new Exception(msg);}
    static void Refuses(Action f) {
        try{f();}catch(InvalidOperationException){return;}
        throw new Exception("Unsafe action allowed");
    }
    static Project Static(string folder,int port,string id){
        return new Project{id=id,name="Test server",state="found",port=port,family="Static HTTP server",status="ready",location=folder,
            start="python -m http.server "+port+" --bind 127.0.0.1"};
    }
    static int Available(){
        var s=new TcpListener(IPAddress.Loopback,0);
        s.Start();int port=((IPEndPoint)s.LocalEndpoint).Port;s.Stop();return port;
    }
    static LiveState AwaitRunning(LiveRuntime runtime,Project p){
        for(int i=0;i<60;i++){
            var state=runtime.Scan(new[]{p})[p.id];
            if(state.Running&&state.Controllable)return state;
            Thread.Sleep(100);
        }
        throw new Exception("Test worker unverified. "+runtime.Scan(new[]{p})[p.id].Note);
    }
    static void External(LiveRuntime runtime,string folder,bool relative){
        var port=Available();
        var p=Static(folder,port,"external");
        var copy=Static(folder,port,"duplicate");
        var wrong=Static(folder+"-other",port,"wrong");
        var services=new[]{p,wrong};
        var info=LaunchPlan.Make(p,port).Prepare();
        if(relative){
            info.WorkingDirectory=folder;
            info.Arguments="-I -B -m http.server "+port+" --bind 127.0.0.1";
        }
        LiveState old;
        using(var outside=Process.Start(info)){
            try{
                old=AwaitRunning(runtime,p);
                Check(old.Pid==outside.Id&&!old.Owned&&!old.Linux,"Incorrect external match");
                Check(runtime.Scan(services)[wrong.id].Busy,"Wrong folder verified");
                var both=runtime.Scan(new[]{p,copy});
                Check(both.Values.All(s=>s.Busy&&!s.Controllable),"Ambiguous match allowed");
                Refuses(()=>runtime.Change(new[]{p,copy},p,old,false));
                var forged=runtime.Scan(services)[p.id];
                forged.Proof+="changed";
                Refuses(()=>runtime.Change(services,p,forged,false));
                Refuses(()=>runtime.Change(services,wrong,old,true));
                Refuses(()=>runtime.Stop(p));
                Check(!outside.HasExited,"Unverified stop");
                runtime.Change(services,p,old,false);
                Check(outside.WaitForExit(2000),"External stop failed");
            }finally{if(!outside.HasExited)outside.Kill();}
        }
        using(var replacement=Process.Start(info)){
            try{
                var active=AwaitRunning(runtime,p);
                Refuses(()=>runtime.Change(services,p,old,false));
                Check(!replacement.HasExited,"Stale confirmation stopped replacement");
                runtime.Change(services,p,active,true);
                var managed=AwaitRunning(runtime,p);
                Check(replacement.WaitForExit(1000)&&managed.Owned&&managed.Port==port,"External restart failed");
                runtime.Change(services,p,managed,true);
                var after=AwaitRunning(runtime,p);
                Check(after.Owned&&after.Port==port&&managed.Proof!=after.Proof,"Managed restart failed");
                runtime.Change(services,p,after,false);
                Check(!runtime.Scan(services)[p.id].Running,"Stop after restart failed");
            }finally{
                if(!replacement.HasExited)replacement.Kill();
                try{runtime.Stop(p);}catch{}
            }
        }
        Console.WriteLine("Passed "+(relative?"relative":"absolute")+" external worker, ambiguity, same-port replacement, stop and restart.");
    }
    static void NodeListener(LiveRuntime runtime,string folder,bool extra){
        int port=Available();
        var p=new Project{id="node_temp",name="Node test",state="found",port=port,family="Node server",
            status="ready",location=folder,start="PORT="+port+" node src/example.mjs"};
        var plan=LaunchPlan.Make(p,port);
        var dir=Path.Combine(folder,"src");
        Directory.CreateDirectory(dir);
        try{
            File.WriteAllText(plan.Entry,"import net from 'node:net';\n"+
                (extra?"net.createServer().listen(0,'127.0.0.1');\n":"")+
                "net.createServer().listen(Number(process.env.PORT),'::1');\n");
            using(var worker=Process.Start(plan.Prepare())){
                try{
                    var services=new[]{p};
                    LiveState state=null;
                    for(int i=0;i<60;i++){
                        state=runtime.Scan(services)[p.id];
                        if(state.Running)break;
                        Thread.Sleep(100);
                    }
                    Check(state.Running&&state.Pid==worker.Id&&state.Address=="http://[::1]:"+port+"/","IPv6 listener mismatch");
                    if(extra){
                        Check(!state.Controllable,"Granted control of multi-listener process");
                        Refuses(()=>runtime.Change(services,p,state,false));
                        Check(!worker.HasExited,"Stopped multi-listener process");
                    }else{
                        Check(state.Controllable,"IPv6 worker control missing");
                        File.Delete(plan.Entry);
                        Refuses(()=>runtime.Change(services,p,state,true));
                        Check(!worker.HasExited,"Failed preflight interrupted original service");
                        runtime.Change(services,p,state,false);
                        Check(worker.WaitForExit(2000),"Node worker still running");
                    }
                }finally{if(!worker.HasExited)worker.Kill();}
            }
        }finally{
            File.Delete(plan.Entry);
            Directory.Delete(dir);
        }
    }
    public static void Main(){
        WindowsIdentityChecks.Run();
        ComposeChecks.Run();
        var vite=new Project{status="ready",port=5173,location="/home/demo/web",family="Dev server",start="npm run dev -w client -- --port 5173"};
        var workspace=LaunchPlan.Make(vite,vite.port);
        vite.location+="/client";vite.start="npm run dev";
        var direct=LaunchPlan.Make(vite,vite.port);
        Check(workspace.Kind=="ubuntu-app"&&workspace.Folder==direct.Folder&&workspace.Entry==direct.Entry,"Workspace mapping");
        vite.start+=" && other";
        Check(LaunchPlan.Make(vite,vite.port)==null,"Unrecognized Vite command");
        var script=new Project{status="ready",port=8080,location=@"C:\Dev\Demo",start="python src/app.py --port 8080"};
        var plan=LaunchPlan.Make(script,8081);
        Check(plan!=null&&plan.Entry==@"C:\Dev\Demo\src\app.py"&&plan.Arguments.EndsWith("--port 8081"),"Python entry");
        foreach(var cmd in new[]{"python src/../run.py --port 8080","python app.py --port 8080 && echo extra",
            "PORT=8080 node ../app.mjs","PORT=8080 node src/app.mjs | echo","PORT=8080 node C:/app.js","PORT=9000 node index.js"}){
            script.start=cmd;
            Check(LaunchPlan.Make(script,8080)==null,"Unreviewed script entry point");
        }
        var docker=new LiveState{Kind="compose",Running=true,Proof="a"};
        Check(docker.SameWorker(new LiveState{Kind="compose",Running=true,Proof="a"})&&
              !docker.SameWorker(new LiveState{Kind="compose",Running=true,Proof="b"}),"Container revalidation");
        string folder=Path.Combine(Path.GetTempPath(),"Board runtime "+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        var other=new TcpListener(IPAddress.Loopback,0);other.Start();
        int port=((IPEndPoint)other.LocalEndpoint).Port;
        var a=Static(folder,port,"activity1");
        var b=Static(folder,port,"activity2");
        var services=new[]{a,b};
        var runtime=new LiveRuntime(folder);
        try{
            var plans=LaunchPlan.Make(a,port);
            Check(plans.Flexible&&plans.Arguments.Contains("--bind 127.0.0.1"),"unsafe binding");
            var snapshot=runtime.Scan(services);
            Check(snapshot[a.id].Busy&&!snapshot[a.id].Running,"false shared-port identification");
            Refuses(()=>runtime.Start(a,port));
            Refuses(()=>runtime.Stop(a));
            int alt=Available();
            var tampered=Static(folder,alt,"different");
            tampered.start+=" ; echo unexpected";
            Check(LaunchPlan.Make(tampered,alt)==null,"unsafe shell accepted");
            Check(LaunchPlan.Make(new Project{status="tool",start=a.start,location=folder,port=port},port)==null,"tool became service");
            runtime.Start(a,alt);
            for(int i=0;i<60&&!runtime.Scan(services)[a.id].Running;i++)Thread.Sleep(120);
            snapshot=runtime.Scan(services);
            Check(snapshot[a.id].Owned&&snapshot[a.id].Running&&snapshot[a.id].Port==alt,"listener ownership missing");
            Check(snapshot[b.id].Busy&&!snapshot[b.id].Owned,"different service adopted");
            Refuses(()=>runtime.Start(a,Available()));
            Refuses(()=>runtime.Stop(b));
            int second=Available();
            runtime.Start(b,second);
            for(int i=0;i<60&&!runtime.Scan(services)[b.id].Running;i++)Thread.Sleep(120);
            snapshot=runtime.Scan(services);
            Check(snapshot[a.id].Running&&snapshot[b.id].Running&&snapshot[a.id].Pid!=snapshot[b.id].Pid,"concurrent service selection failed");
            Refuses(()=>runtime.Stop(a,snapshot[b.id].Pid));
            runtime.Stop(b,snapshot[b.id].Pid);
            Check(runtime.Scan(services)[a.id].Running,"stopped a neighboring card");
            var reopened=new LiveRuntime(folder);
            Check(reopened.Scan(services)[a.id].Owned,"restart lost process verification");
            reopened.Stop(a);
            Check(!runtime.Scan(services)[a.id].Running&&other.Server.IsBound,"stopped wrong service");
            if(Socket.OSSupportsIPv6){
                NodeListener(runtime,folder,true);
                NodeListener(runtime,folder,false);
                Console.WriteLine("Passed IPv6 Node listener, extra port refusal and missing restart entry point.");
            }
            External(runtime,folder,false);
            if(WindowsFolder.Installed)External(runtime,folder,true);
            else Console.WriteLine("Optional folder helper absent. Relative-path live check skipped.");
            Console.WriteLine("Passed direct launch, busy and alternate ports, service isolation, command rejection, restart and verified stop.");
        }finally{
            other.Stop();
            try{runtime.Stop(a);}catch{}
            try{runtime.Stop(b);}catch{}
            if(!Directory.EnumerateFileSystemEntries(folder).Any())Directory.Delete(folder);
        }
    }
}
