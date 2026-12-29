using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

// Recognize direct Vite and npm workspace entry points. The saved command
// is never handed to npm or a shell. Workspace and direct Vite cards resolve
// to the same folder and entry, so both identify the same listener.
static class UbuntuApps {
    static readonly Regex Dev=new Regex(@"\Anpm run dev(?: -w ([A-Za-z0-9_][A-Za-z0-9_.-]*))?(?: -- --port ([0-9]{1,5}))?\z");
    public static LaunchPlan Make(Project p,int port) {
        if(p==null||p.state=="archived"||port!=p.port||port<1024||port>65535)return null;
        var folder=(p.location??"").TrimEnd('/');
        if(!Regex.IsMatch(folder,@"\A/home/[\w-]+/(?:[\w .-]+/)*[\w .-]+\z")||
            folder.Split('/').Any(s=>s=="."||s==".."))return null;
        var m=Dev.Match(p.start??"");
        if(p.family!="Dev server"||!m.Success||m.Groups[2].Success&&m.Groups[2].Value!=port.ToString())return null;
        if(m.Groups[1].Success)folder+="/"+m.Groups[1].Value;
        return new LaunchPlan{
            Kind="ubuntu-app",Folder=folder,Entry="vite/bin/vite.js",Port=port,Ports=new[]{port},
            Flexible=false,Exe="Ubuntu · Node.js",
            Arguments="vite/bin/vite.js --host 127.0.0.1 --port "+port+" --strictPort",
            Warning="Runs the installed Vite server and project configuration in Ubuntu. No package installation or npm lifecycle scripts."
        };
    }

    sealed class Reply {
        public string error {get;set;}
        public int pid {get;set;}
        public string proof {get;set;}
        public bool owned {get;set;}
        public bool busy {get;set;}
    }
    static LiveState Invoke(Project p,int port,string action,LiveState expected=null) {
        var plan=Make(p,port);
        if(plan==null)throw new InvalidOperationException("Unsupported Ubuntu Node launcher.");
        if(expected!=null&&(!expected.Linux||expected.Port!=port||!expected.Running||expected.Pid<=1||
            !Regex.IsMatch(expected.Proof??"",@"\A[0-9a-f]{64}\z")))
            throw new InvalidOperationException("The selected Ubuntu listener could not be verified.");
        var app=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        if(!File.Exists(Path.Combine(app,@"lib\ubuntu-apps.py")))throw new InvalidOperationException("Missing the Ubuntu Node helper. Reinstall Service Board.");
        var request=new {action,port,folder=plan.Folder,
            pid=expected==null?0:expected.Pid,proof=expected==null?"":expected.Proof};
        var json=new JavaScriptSerializer();
        var response=Ubuntu.Read("-d Ubuntu --cd \""+app+"\" -e /usr/bin/python3 -I -B -S lib/ubuntu-apps.py",
            Encoding.UTF8,json.Serialize(request),action=="inspect"?4000:20000);
        if(String.IsNullOrWhiteSpace(response))throw new InvalidOperationException("Could not reach Ubuntu. Check WSL, Python 3 and the board installation folder.");
        var reply=json.Deserialize<Reply>(response);
        if(!String.IsNullOrEmpty(reply.error))throw new InvalidOperationException(reply.error);
        bool active=reply.pid>1&&Regex.IsMatch(reply.proof??"",@"\A[0-9a-f]{64}\z");
        if((action=="start"||action=="restart")&&!active)throw new InvalidOperationException("The new Ubuntu listener could not be verified.");
        return new LiveState{Linux=true,Pid=reply.pid,Proof=reply.proof,Owned=active&&reply.owned,Port=port,Running=active,
            Busy=reply.busy,Label=active?"Running":reply.busy?"Port busy":"Stopped",
            Address=active?"http://127.0.0.1:"+port+"/":null,
            Note=active?"Ubuntu PID "+reply.pid+"   ·   "+(reply.owned?"Board managed":"Verified external"):
                reply.busy?"Another Ubuntu listener uses port "+port+".":"No Ubuntu listener on port "+port+"."};
    }
    public static LiveState Inspect(Project p){
        try{return Invoke(p,p.port,"inspect");}
        catch(Exception e){return new LiveState{Linux=true,Port=p.port,Busy=true,Label="Check failed",Note=e.Message};}
    }
    public static void Start(Project p,int port){Invoke(p,port,"start");}
    public static void Change(Project p,LiveState expected,bool restart){
        if(expected==null)throw new InvalidOperationException("Missing Ubuntu listener identity.");
        Invoke(p,p.port,restart?"restart":"stop",expected);
    }
}
