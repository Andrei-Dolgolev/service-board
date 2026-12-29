using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// A Windows wslrelay listener does not identify the Linux application.
// Compare the socket, executable, working directory and arguments in Ubuntu.
// The status check returns a fingerprint rather than exporting process arguments.
static class Ubuntu {
    public sealed class Match {
        public string Id;
        public int Pid;
        public string Proof="";
    }
    static readonly string Instance=Guid.NewGuid().ToString("N");
    static readonly string Wsl=Path.Combine(Environment.SystemDirectory,"wsl.exe");
    internal static bool Running() {
        if(!File.Exists(Wsl))return false;
        var running=Read("--list --running --quiet",Encoding.Unicode,"",2000);
        return running.Split('\n').Any(s=>s.Trim('\uFEFF',' ','\r','\0')=="Ubuntu");
    }

    internal static string Read(string args,Encoding output,string input,int timeout) {
        var info=new ProcessStartInfo(Wsl,args) {
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
            RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=output
        };
        using(var proc=Process.Start(info)){
            var stdout=proc.StandardOutput.ReadToEndAsync();
            var stderr=proc.StandardError.ReadToEndAsync();
            var bytes=Encoding.UTF8.GetBytes(input);
            var stream=proc.StandardInput.BaseStream;
            var send=stream.WriteAsync(bytes,0,bytes.Length).ContinueWith(t=>{
                try { t.GetAwaiter().GetResult();stream.Close(); } catch(IOException){} catch(ObjectDisposedException){}
            });
            if(!proc.WaitForExit(timeout)||proc.ExitCode!=0||
               !Task.WaitAll(new Task[]{stdout,stderr,send},250))return "";
            return stdout.Result;
        }
    }

    // Display recognition is broader than permission to terminate a process.
    // Only the exact static Python recipe can get an external-stop fingerprint.
    static object[] ListenerRow(Project p){
        string kind="",dir=p.location??"";
        bool supported=false;
        if(dir.StartsWith("/home/")||dir.StartsWith("/mnt/")){
            if(p.family=="Static HTTP server"){
                kind="files";
                supported=p.start=="python -m http.server "+p.port+" --bind 127.0.0.1" &&
                    Regex.IsMatch(dir,@"\A/(?:home/[\w-]+|mnt/[a-z])/(?:[^/\r\n\0]+/)*[^/\r\n\0]+\z") &&
                    !dir.Split('/').Any(s=>s=="."||s=="..");
            }
        }
        supported=supported&&p.state!="archived"&&p.port>=1024&&p.port<=65535&&
            Regex.IsMatch(p.id??"",@"\A[a-zA-Z0-9_-]{1,120}\z");
        return new object[]{p.port,kind,kind==""?"":dir,supported?Instance+"/"+p.id:""};
    }

    public static void StopExternal(Project p,int expectedPid,string proof) {
        const string changed="No exact external Ubuntu listener match. Nothing was stopped.";
        if(p==null||expectedPid<=1||!Regex.IsMatch(proof??"",@"\A[0-9a-f]{64}\z"))throw new InvalidOperationException(changed);
        var row=ListenerRow(p);
        if((string)row[3]==""||!Running())throw new InvalidOperationException(changed);
        var request=new {row,pid=expectedPid,proof};
        var reply=Read("-d Ubuntu --cd / -e /usr/bin/python3 -I -S -c \""+ExternalStop+"\"",
            Encoding.UTF8,new JavaScriptSerializer().Serialize(request),9500).Trim();
        if(reply=="refused")throw new InvalidOperationException(changed);
        if(reply!="stopped")throw new InvalidOperationException("Could not confirm the external Ubuntu worker exited. Refresh its status.");
    }

    public static Dictionary<int,Match> Inspect(Project[] services) {
        var result=new Dictionary<int,Match>();
        try {
            var projects=services.Where(p=>p.port>0&&p.port<=65535).ToArray();
            if(projects.Length==0||!Running())return result;
            var rows=projects.Select(ListenerRow).ToArray();
            var json=new JavaScriptSerializer();
            var reply=Read("-d Ubuntu --cd / -e /usr/bin/python3 -I -S -c \""+InspectSockets+"\"",
                Encoding.UTF8,json.Serialize(rows),3500);
            if(String.IsNullOrWhiteSpace(reply))return result;
            foreach(var item in json.Deserialize<object[][]>(reply)){
                if(item.Length!=4)continue;
                int port=(int)item[0],pid=(int)item[1],idx=(int)item[2];
                if(port<1||port>65535||pid<0)continue;
                var match=new Match{Pid=pid};
                if(pid>0&&idx>=0&&idx<projects.Length&&projects[idx].port==port){
                    match.Id=projects[idx].id;
                    if(Regex.IsMatch(item[3] as string??"",@"\A[0-9a-f]{64}\z"))match.Proof=(string)item[3];
                }
                result[port]=match;
            }
        }catch(Exception){
            // A stopped distribution or inaccessible process is not evidence
            // of a running service. Windows port occupancy is checked separately.
            result.Clear();
        }
        return result;
    }

    // This is a fixed program. The request travels on stdin as data only.
    // A listener without a single provable owner remains an occupied port.
    const string ProcessChecks=@"
import os, sys, json, signal, re

def birth(pid):
    with open('/proc/'+str(pid)+'/stat') as f: return f.read().rsplit(')',1)[1].split()[19]

def boot():
    with open('/proc/sys/kernel/random/boot_id') as f: return f.read().strip()

def listeners(all_ports=False):
    found={}
    for path in ('/proc/net/tcp','/proc/net/tcp6'):
        try:
            with open(path) as table:
                for line in table:
                    fields=line.split()
                    if len(fields)<10 or fields[3]!='0A': continue
                    addr,port=fields[1].split(':')
                    port=int(port,16)
                    if not all_ports and port not in ports: continue
                    found.setdefault(port,set()).add((fields[9],addr))
        except FileNotFoundError: pass
    return found

def exclusive(pid,port,inode):
    # Static previews have exactly one TCP listener. Compare
    # all IPv4 and IPv6 LISTEN inodes, including unregistered ports, with
    # this worker's FDs. Established client connections do not count.
    root='/proc/'+str(pid)+'/fd/'
    sockets=set()
    for fd in os.listdir(root):
        try: target=os.readlink(root+fd)
        except FileNotFoundError: continue
        if target.startswith('/memfd:service-board-'): return False
        if target.startswith('socket:['): sockets.add(target[8:-1])
    table=listeners(all_ports=True)
    if len(table.get(port,set()))!=1: return False
    bound,addr=next(iter(table[port]))
    if addr!='0100007F' or bound!=inode: return False
    return {i for entries in table.values() for i,_ in entries if i in sockets}=={bound}
";

    const string ListenerChecks=ProcessChecks+@"
import hashlib

def normal(cwd,path):
    return os.path.normpath(os.path.join(cwd,path))

def matches(row,cwd,args):
    port,kind,folder,_=row
    if kind!='files' or args[:2]!=['-m','http.server']: return False
    directory=cwd
    args=args[2:]
    seen=set()
    while args:
        flag,args=args[0],args[1:]
        if flag in ('-d','--directory') and args and 'dir' not in seen:
            directory=normal(cwd,args[0]);args=args[1:];seen.add('dir')
        elif flag in ('-b','--bind') and args and 'bind' not in seen:
            if args[0] not in ('127.0.0.1','localhost'): return False
            args=args[1:];seen.add('bind')
        elif flag==str(port) and 'port' not in seen: seen.add('port')
        else: return False
    return 'port' in seen and directory==os.path.normpath(folder)

def identity(row,pid,inode):
    port,kind,folder,card=row
    if not card or pid<=1 or not hasattr(os,'pidfd_open') or not hasattr(signal,'pidfd_send_signal'): return ''
    root='/proc/'+str(pid)
    started=birth(pid)
    with open(root+'/status') as f:
        uids=next((ln.split()[1:] for ln in f if ln.startswith('Uid:')),[])
    if uids!=[str(os.getuid())]*4: return ''
    cwd=os.readlink(root+'/cwd')
    exe=os.readlink(root+'/exe')
    with open(root+'/cmdline','rb') as f: raw=f.read(16385)
    if len(raw)>16384 or not raw.endswith(b'\0'): return ''
    argv=raw[:-1].decode().split('\0')
    args=argv[1:]
    while args and args[0] in ('-u','-I','-B'): args=args[1:]
    if kind!='files' or cwd!=folder or os.path.realpath(folder)!=folder: return ''
    if exe!=os.path.realpath('/usr/bin/python3'): return ''
    if argv[0] not in ('python3','python','/usr/bin/python3',exe,os.path.basename(exe)): return ''
    expected=['-m','http.server',str(port),'--bind','127.0.0.1']
    if args not in (expected,expected+['--directory',folder],expected+['--directory','.']): return ''
    if not exclusive(pid,port,inode) or birth(pid)!=started: return ''
    fields=[card,boot(),pid,started,os.getuid(),port,inode,exe,cwd,argv]
    return hashlib.sha256(json.dumps(fields).encode()).hexdigest()

def socket_owners(initial):
    owners={inode:set() for sockets in initial.values() for inode,_ in sockets}
    if not owners: return owners
    for pid in os.listdir('/proc'):
        if not pid.isdigit(): continue
        root='/proc/'+pid
        try:
            if os.stat(root).st_uid!=os.getuid(): continue
            for fd in os.listdir(root+'/fd'):
                try: dest=os.readlink(root+'/fd/'+fd)
                except OSError: continue
                if dest.startswith('socket:[') and dest[8:-1] in owners:
                    owners[dest[8:-1]].add(int(pid))
        except OSError: continue
    return owners
";

    const string InspectSockets=ListenerChecks+@"
signal.alarm(3)
rows=json.load(sys.stdin)
ports={r[0] for r in rows}
initial=listeners()
owners=socket_owners(initial)
result=[]
for port,sockets in listeners().items():
    row=[port,0,-1,'']
    result.append(row)
    if sockets!=initial.get(port) or len(sockets)!=1: continue
    inode,addr=next(iter(sockets))
    if len(owners[inode])!=1: continue
    pid=next(iter(owners[inode]))
    row[1]=pid
    if addr!='0100007F': continue
    root='/proc/'+str(pid)
    try:
        exe=os.path.basename(os.readlink(root+'/exe'))
        if not re.fullmatch(r'python[0-9.]*',exe): continue
        cwd=os.readlink(root+'/cwd')
        with open(root+'/cmdline','rb') as f: raw=f.read(16385)
        if len(raw)>16384 or not raw.endswith(b'\0'): continue
        args=raw[:-1].decode().split('\0')[1:]
        while args and args[0] in ('-u','-I','-B'): args=args[1:]
        hits=[i for i,r in enumerate(rows) if r[0]==port and matches(r,cwd,args)]
        if len(hits)==1:
            row[2]=hits[0]
            row[3]=identity(rows[hits[0]],pid,inode)
    except (OSError,UnicodeError): continue
print(json.dumps(result))
";

    // Pin the OS process before re-reading the listener table. A reused PID
    // cannot redirect pidfd_send_signal to a different process.
    const string ExternalStop=ListenerChecks+@"
import select
signal.alarm(8)
request=json.load(sys.stdin)
row=request['row']
pid=request['pid']
port=row[0]
ports={port}
def refuse():
    print('refused')
    sys.exit(0)
try:
    if pid<=1 or not request['proof']: refuse()
    handle=os.pidfd_open(pid)
    initial=listeners()
    sockets=initial.get(port,set())
    if len(sockets)!=1: refuse()
    inode,addr=next(iter(sockets))
    if addr!='0100007F' or socket_owners(initial)[inode]!={pid}: refuse()
    if listeners()!=initial or identity(row,pid,inode)!=request['proof']: refuse()
    signal.pidfd_send_signal(handle,signal.SIGTERM)
except (OSError,AttributeError,UnicodeError): refuse()
poll=select.poll()
poll.register(handle,select.POLLIN)
print('stopped' if poll.poll(3500) else 'waiting')
";
}
