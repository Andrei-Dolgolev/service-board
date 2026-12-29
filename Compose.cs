using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

// Docker Desktop on this PC only. The saved line selects a single service.
// Arguments, project name and the CLI path are rebuilt independently.
static class Compose {
    const string Pipe=@"\\.\pipe\docker_engine";
    const string Host="npipe:////./pipe/docker_engine";
    const string Local="--host "+Host+" ";
    const string Wsl=@"\\wsl.localhost\Ubuntu";
    static readonly string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"Docker\Docker");
    static readonly string Docker=Path.Combine(Root,@"resources\bin\docker.exe");
    static readonly string Desktop=Path.Combine(Root,"Docker Desktop.exe");
    static readonly string[] Defaults={"compose.yaml","compose.yml","docker-compose.yml","docker-compose.yaml"};
    static readonly Regex Command=new Regex(@"\Adocker compose(?: -f (?:\./)?((?:docker-)?compose(?:\.(?:dev|local))?\.ya?ml))? up(?: (?:-d|--detach))? ([a-zA-Z0-9][a-zA-Z0-9_.-]{0,62})\z");
    static readonly Regex ContainerId=new Regex(@"\A[0-9a-f]{64}\z");
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool WaitNamedPipe(string name,int milliseconds);
    static bool Online(){
        if(WaitNamedPipe(Pipe,1))return true;
        int code=Marshal.GetLastWin32Error();
        return code==121||code==231;
    }
    // Only called after a separate, explicit "Start Docker and run" choice.
    public static void StartDesktopAndWait(){
        if(!Online())OpenDesktop();
        var timeout=Stopwatch.StartNew();
        while(timeout.ElapsedMilliseconds<90000){
            if(Online()){
                try{if(Run(Local+"version --format {{.Server.Version}}",null,3000).Trim().Length>0)return;}
                catch(InvalidOperationException){}
            }
            System.Threading.Thread.Sleep(1250);
        }
        throw new InvalidOperationException("Docker Desktop is still starting. Check its window, then choose Run again.");
    }
    public static bool DesktopAvailable {get{return File.Exists(Desktop);}}
    public static void OpenDesktop(){
        if(!DesktopAvailable)throw new InvalidOperationException("Install Docker Desktop first.");
        using(Process.Start(new ProcessStartInfo(Desktop){WorkingDirectory=Root,UseShellExecute=false})){}
    }

    static string Folder(string path){
        if(String.IsNullOrEmpty(path)||path.Length>1024||Regex.IsMatch(path,@"[<>""|*?\x00-\x1f]"))return null;
        string dir=path.Replace('/','\\').TrimEnd('\\');
        if(dir.StartsWith(@"\\wsl$\Ubuntu\"))dir=Wsl+dir.Substring(@"\\wsl$\Ubuntu".Length);
        if(Regex.IsMatch(dir,@"\A\\mnt\\[a-zA-Z]\\"))dir=dir[5]+":"+dir.Substring(6);
        if(dir.StartsWith(@"\home\"))dir=Wsl+dir;
        string tail;
        if(dir.StartsWith(Wsl+@"\home\")&&Regex.IsMatch(dir.Substring(Wsl.Length),@"\A\\home\\[a-zA-Z0-9_-]+\\."))tail=dir.Substring(Wsl.Length+1);
        else if(Regex.IsMatch(dir,@"\A[a-zA-Z]:\\."))tail=dir.Substring(3);
        else return null;
        if(tail.Contains(":")||tail.Split('\\').Any(part=>part==""||part.Trim()!=part||part.EndsWith(".")))return null;
        return dir;
    }
    static string Name(string folder){
        return Regex.Replace(Path.GetFileName(folder).ToLowerInvariant(),"[^a-z0-9_-]","").TrimStart('-','_');
    }
    static string BaseCommand(string folder,string file){
        return Local+"compose --project-directory \""+folder+"\""+
            (file.Length==0?"":" -f \""+Path.Combine(folder,file)+"\"");
    }
    public static LaunchPlan Make(Project p){
        if(p==null||p.family!="Docker Compose"||!LaunchPlan.Local(p))return null;
        var match=Command.Match(p.start??"");
        var folder=Folder(p.location);
        if(!match.Success||folder==null||Name(folder).Length==0)return null;
        var service=match.Groups[2].Value;
        var file=match.Groups[1].Value;
        string command=BaseCommand(folder,file)+" --project-name "+Name(folder)+" up -d --no-recreate "+service;
        return new LaunchPlan{Kind="compose",Folder=folder,Exe=Docker,Arguments=command,
            Ports=new int[0],Port=p.port,Flexible=false,Warning="Docker may build or pull images, start dependencies, publish ports and write to volumes. Only run trusted Compose projects."};
    }
    static LaunchPlan RequirePlan(Project p){
        var plan=Make(p);
        if(plan==null)throw new InvalidOperationException("Unsupported Compose service or directory.");
        if(!File.Exists(Docker))throw new InvalidOperationException("Install Docker Desktop with the Compose plugin.");
        if(!Online())throw new InvalidOperationException("Start Docker Desktop, wait for the engine and choose Run again.");
        return plan;
    }
    static string Run(string args,string file=null,int timeout=5000){
        var info=new ProcessStartInfo(Docker,args){WorkingDirectory=Path.GetDirectoryName(Docker),
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,
            RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
        var env=info.EnvironmentVariables;
        foreach(var key in env.Keys.Cast<string>().Where(k=>Regex.IsMatch(k,@"^(DOCKER|COMPOSE|BUILDKIT|BUILDX)_",RegexOptions.IgnoreCase)).ToArray())
            env.Remove(key);
        env["DOCKER_HOST"]=Host;
        env["BUILDX_BUILDER"]="default";
        env["COMPOSE_REMOVE_ORPHANS"]="false";
        using(var proc=Process.Start(info)){
            proc.StandardInput.Close();
            var output=proc.StandardOutput.ReadToEndAsync();
            // Compose diagnostics can contain interpolated project secrets.
            proc.BeginErrorReadLine();
            if(!proc.WaitForExit(timeout)){
                if(!proc.HasExited)proc.Kill();
                throw new InvalidOperationException("Docker timed out. Check Docker Desktop before retrying. Some containers may already be running.");
            }
            if(proc.ExitCode!=0||!output.Wait(1000)){
                if(file==null)throw new InvalidOperationException("Check that Docker Desktop is running and the local engine is accessible.");
                throw new InvalidOperationException(args.Contains(" up -d ")?
                    "Compose could not start this service. Check Docker Desktop for image, volume or port errors. Dependencies may already be running.":
                    "Compose could not validate the project. Check its configuration, environment files and Docker Compose installation.");
            }
            return output.Result.TrimEnd('\r','\n');
        }
    }

    static string[] Lines(string s){return s.Split(new[]{'\n','\r'},StringSplitOptions.RemoveEmptyEntries);}
    static string Metadata(LaunchPlan plan){
        string query="container ls --all --no-trunc --filter label=com.docker.compose.project="+Name(plan.Folder)+" --format \"{{.ID}}\"";
        var ids=Lines(Run(Local+query));
        if(ids.Length==0)return "";
        if(ids.Length>128||ids.Any(id=>!ContainerId.IsMatch(id)))throw new InvalidOperationException("Cannot verify Docker container IDs.");
        // Request only the small set of fields needed for identity, never container environment variables.
        var keys=new[]{"project","service","project.working_dir","project.config_files","oneoff"};
        string format="{{.Id}}|{{.State.Status}}|{{.State.StartedAt}}|"+
            String.Join("|",keys.Select(k=>"{{index .Config.Labels \\\"com.docker.compose."+k+"\\\"}}"));
        var metadata=Run(Local+"container inspect --format \""+format+"\" "+String.Join(" ",ids));
        ValidateRows(ids,metadata);
        return metadata;
    }
    internal static void ValidateRows(string[] ids,string metadata){
        // Never allow a label containing a row separator to introduce an ID.
        var rows=Lines(metadata);
        var pending=new HashSet<string>(ids,StringComparer.Ordinal);
        if(rows.Length!=ids.Length||pending.Count!=ids.Length||rows.Any(row=>
            row.Length<65||row[64]!='|'||!pending.Remove(row.Substring(0,64))))
            throw new InvalidOperationException("Docker returned inconsistent container identities.");
    }
    static LiveState Conflict(string note){
        return new LiveState{Busy=true,Label="Check Docker",Note=note};
    }
    static bool Same(string expected,string found){
        return String.Equals(expected,Folder(found),expected.StartsWith(Wsl)?StringComparison.Ordinal:StringComparison.OrdinalIgnoreCase);
    }
    internal static LiveState Resolve(Project p,string metadata,out string container){
        container=null;
        var plan=Make(p);
        if(plan==null)return Conflict("No supported Compose command.");
        string project=Name(plan.Folder);
        var match=Command.Match(p.start);
        var service=match.Groups[2].Value;
        var files=match.Groups[1].Success?new[]{match.Groups[1].Value}:Defaults;
        var state=new LiveState{Port=p.port,Label="Stopped",Note=project+" / "+service+"   ·   Docker Compose"};
        bool seen=false;
        foreach(var row in Lines(metadata)){
            var f=row.Split('|');
            if(f.Length!=8||!ContainerId.IsMatch(f[0])||f[3]!=project||!Same(plan.Folder,f[5])||
                !files.Any(file=>Same(Path.Combine(plan.Folder,file),f[6])))
                return Conflict("Another Compose folder or configuration uses this project name.");
            if(f[4]!=service||String.Equals(f[7],"true",StringComparison.OrdinalIgnoreCase))continue;
            if(seen||!String.Equals(f[7],"false",StringComparison.OrdinalIgnoreCase))
                return Conflict("This service has multiple or unverified containers. Manage it in Docker Desktop.");
            seen=true;
            if(f[1]=="created"||f[1]=="exited")continue;
            if(f[1]!="running"||String.IsNullOrEmpty(f[2]))return Conflict("Check the container state in Docker Desktop.");
            state.Running=true;state.Label="Running";
            state.Note="Docker   ·   "+service+"   ·   "+f[0].Substring(0,12);
            container=f[0];
            using(var hash=SHA256.Create())state.Proof=Convert.ToBase64String(hash.ComputeHash(Encoding.UTF8.GetBytes(Host+"\n"+p.id+"\n"+row)));
        }
        return state;
    }
    public static LiveState Inspect(Project p){
        try{
            if(!File.Exists(Docker))return new LiveState{Label="Docker unavailable",Note="Install Docker Desktop with the Compose plugin."};
            if(!Online())return new LiveState{Label="Docker offline",Note="Start Docker Desktop before running this service."};
            string id;
            return Resolve(p,Metadata(RequirePlan(p)),out id);
        }catch(Exception){return new LiveState{Label="Docker unavailable",Note="Check the local Docker Desktop engine and container permissions."};}
    }
    internal static string ConfigFile(Project p){
        var plan=Make(p);
        if(plan==null)throw new InvalidOperationException("Unsupported Compose project.");
        var file=Command.Match(p.start).Groups[1];
        if(!file.Success){
            var env=Path.Combine(plan.Folder,".env");
            if(Defaults.Any(n=>File.Exists(Path.Combine(plan.Folder,Path.GetFileNameWithoutExtension(n)+".override"+Path.GetExtension(n))))||
               !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("COMPOSE_FILE"))||
               (File.Exists(env)&&File.ReadLines(env).Any(line=>Regex.IsMatch(line,@"^\s*(?:export\s+)?COMPOSE_FILE\b"))))
                throw new InvalidOperationException("This project uses Compose overrides. Review its configuration and launch it manually.");
        }
        var names=file.Success?new[]{file.Value}:Defaults;
        var configs=names.Select(n=>Path.Combine(plan.Folder,n)).Where(File.Exists).ToArray();
        if(configs.Length!=1)throw new InvalidOperationException("Select one local Compose file in the project folder. Check the drive or Ubuntu.");
        return configs[0];
    }
    internal static void ValidateProject(Project p,string json){
        Dictionary<string,object> resolved;
        try{resolved=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(json);}
        catch(Exception){throw new InvalidOperationException("Unable to read the resolved Compose project.");}
        var name=Name(Make(p).Folder);
        object field;
        string inherited=Environment.GetEnvironmentVariable("COMPOSE_PROJECT_NAME");
        if(resolved==null||!resolved.TryGetValue("name",out field)||name!=(field as string)||
           (!String.IsNullOrEmpty(inherited)&&inherited!=name))
            throw new InvalidOperationException("The resolved Compose project name differs from the folder. Launch it manually to preserve the original containers and volumes.");
        var services=resolved.TryGetValue("services",out field)?field as Dictionary<string,object>:null;
        if(services==null||!services.ContainsKey(Command.Match(p.start).Groups[2].Value))
            throw new InvalidOperationException("The selected service is missing from the active Compose configuration.");
    }
    internal static string Preflight(Project p){
        // Resolve the original invocation first, including its top-level name
        // and .env settings. Never print or store the rendered configuration.
        var file=ConfigFile(p);
        string config=BaseCommand(Make(p).Folder,Command.Match(p.start).Groups[1].Value)+" config --format json --no-env-resolution";
        ValidateProject(p,Run(config,file,15000));
        return file;
    }
    public static void Start(Project p){
        var plan=RequirePlan(p);
        var file=Preflight(p);
        string id;
        var check=Resolve(p,Metadata(plan),out id);
        if(check.Busy||check.Running)throw new InvalidOperationException(check.Running?"This Compose service is already running.":check.Note);
        Run(plan.Arguments,file,300000);
    }
    public static void Change(Project p,LiveState expected,bool restart){
        var plan=RequirePlan(p);
        string id;
        var state=Resolve(p,Metadata(plan),out id);
        if(expected==null||!expected.Running||!state.Running||id==null||String.IsNullOrEmpty(expected.Proof)||expected.Proof!=state.Proof)
            throw new InvalidOperationException("The Docker container changed. No action was taken.");
        // The immutable ID cannot resolve to a replacement container.
        Run(Local+"container "+(restart?"restart ":"stop ")+id,null,60000);
    }
}
