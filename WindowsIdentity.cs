using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// A match describes one external listener. It does not grant ownership.
// Win32_Process has no working directory and Restart Manager cannot register
// a directory as a resource. Relative names need a separately verified cwd.
static class WindowsIdentity {
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr process,uint flags,StringBuilder name,ref int length);
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern IntPtr CommandLineToArgvW(string command,out int count);
    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr block);

    static string[] Arguments(string command){
        if(String.IsNullOrWhiteSpace(command)||command.Length>8192||command.IndexOfAny(new[]{'\0','\r','\n'})>=0)return null;
        int count;
        var block=CommandLineToArgvW(command,out count);
        if(block==IntPtr.Zero)return null;
        try{
            if(count<2||count>16)return null;
            var result=new string[count];
            for(int i=0;i<count;i++)result[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(block,i*IntPtr.Size));
            return result;
        }finally{LocalFree(block);}
    }
    static bool Same(string a,string b){
        return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);
    }
    static bool Absolute(string path,string expected){
        // No resolution against the board's own cwd, environment or drive.
        if(String.IsNullOrEmpty(expected)||expected.Length<4||expected[1]!=':'||expected[2]!='\\')return false;
        return !String.IsNullOrEmpty(path)&&Same(path.Replace('/','\\'),expected);
    }
    static bool RuntimeMatches(string image,LaunchPlan plan){
        // Agents can use the standard system Node even when the board ships its own.
        if(plan.Node)return Same(Path.GetFileName(image),"node.exe")&&
            (Absolute(image,plan.Exe)||(Same(plan.Exe,Board.BundledNode)&&Absolute(image,Board.SystemNode)));
        if(!Same(Path.GetFileName(plan.Exe),"python.exe"))return false;
        if(Absolute(image,plan.Exe)||Absolute(image,Path.Combine(Path.GetDirectoryName(plan.Exe),"pythonw.exe")))return true;
        string packages=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"WindowsApps");
        string programs=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"Programs\Python");
        return Regex.IsMatch(image,@"\A"+Regex.Escape(packages)+@"\\OpenAI\.CodexPrimaryRuntime[\w.-]+\\dependencies\\python\\pythonw?\.exe\z",RegexOptions.IgnoreCase)
            ||Regex.IsMatch(image,@"\A"+Regex.Escape(programs)+@"\\Python3\d{1,2}\\pythonw?\.exe\z",RegexOptions.IgnoreCase);
    }
    static bool DirectoryMatches(string path,LaunchPlan plan,Func<string> cwd){
        if(!String.IsNullOrEmpty(path)&&path!="."&&path!=".\\"&&path!="./")
            return Absolute(path.TrimEnd('/','\\'),plan.Folder);
        return cwd!=null&&Absolute((cwd()??"").TrimEnd('/','\\'),plan.Folder);
    }
    static bool EntryMatches(string entry,LaunchPlan plan,Func<string> cwd){
        if(String.IsNullOrEmpty(plan.Entry)||String.IsNullOrEmpty(plan.Folder)||
            !plan.Entry.StartsWith(plan.Folder+"\\",StringComparison.OrdinalIgnoreCase))return false;
        if(Absolute(entry,plan.Entry))return true;
        // npm's vite.cmd keeps the shim directory in the command line.
        // Match only this exact spelling, never arbitrary traversal.
        if(plan.Node&&Same(plan.Entry,plan.Folder+@"\node_modules\vite\bin\vite.js")&&
            Absolute(entry,plan.Folder+@"\node_modules\.bin\..\vite\bin\vite.js"))return true;
        string rel=entry.Replace('/','\\');
        if(rel.StartsWith(@".\"))rel=rel.Substring(2);
        return Same(plan.Entry,plan.Folder+"\\"+rel)&&DirectoryMatches(null,plan,cwd);
    }
    static bool StaticServer(string[] args,int i,LaunchPlan plan,string port,Func<string> cwd){
        if(i+1>=args.Length||args[i++]!="-m"||args[i++]!="http.server")return false;
        string dir=null;
        bool bound=false,number=false;
        while(i<args.Length){
            var flag=args[i++];
            if(dir==null&&(flag=="--directory"||flag=="-d")&&i<args.Length&&args[i].Length>0)dir=args[i++];
            else if(!bound&&(flag=="--bind"||flag=="-b")&&i<args.Length&&(args[i]=="127.0.0.1"||args[i]=="localhost")){i++;bound=true;}
            else if(!number&&flag==port)number=true;
            else return false;
        }
        return number&&DirectoryMatches(dir,plan,cwd);
    }
    // This parser also supports isolated tests without opening process handles.
    internal static bool Matches(string image,string command,LaunchPlan plan,Func<string> cwd=null){
        if(plan==null||String.IsNullOrEmpty(image)||!RuntimeMatches(image,plan))return false;
        var args=Arguments(command);
        if(args==null||!(Absolute(args[0],image)||Same(args[0],Path.GetFileName(image))||
            Same(args[0],Path.GetFileNameWithoutExtension(image))))return false;
        var port=plan.Port.ToString(CultureInfo.InvariantCulture);
        int i=1;
        if(!plan.Node){
            while(i<args.Length&&(args[i]=="-I"||args[i]=="-B"||args[i]=="-u"))i++;
            if(plan.Entry==null)return StaticServer(args,i,plan,port,cwd);
        }
        // A matching string in some other argument is insufficient.
        if(i>=args.Length||!EntryMatches(args[i++],plan,cwd))return false;
        if(plan.Node){
            if(plan.Entry.EndsWith(@"\vite\bin\vite.js",StringComparison.OrdinalIgnoreCase)){
                // Vite uses the current directory unless given an explicit root.
                string root=i<args.Length&&!args[i].StartsWith("-")?args[i++]:null;
                var flags=args.Skip(i);
                return (flags.SequenceEqual(new[]{"--host","127.0.0.1","--port",port,"--strictPort"})||
                    flags.SequenceEqual(new[]{"--port",port}))&&DirectoryMatches(root,plan,cwd);
            }
            return i==args.Length;
        }
        return args.Skip(i).SequenceEqual(new[]{"--port",port});
    }

    public static string Verify(Process proc,Project p,LaunchPlan plan){
        if(proc==null||p==null||plan==null||String.IsNullOrEmpty(p.id))return null;
        try{
            if(proc.HasExited)return null;
            var ticks=proc.StartTime.ToUniversalTime().Ticks;
            var image=new StringBuilder(32768);
            int length=image.Capacity;
            if(!QueryFullProcessImageName(proc.Handle,0,image,ref length)||!RuntimeMatches(image.ToString(),plan))return null;
            using(var owner=System.Security.Principal.WindowsIdentity.GetCurrent())
            using(var row=new ManagementObject("Win32_Process.Handle='"+proc.Id+"'"))
            using(var sid=row.InvokeMethod("GetOwnerSid",null,null)){
                if(sid==null||!(sid["ReturnValue"] is uint)||(uint)sid["ReturnValue"]!=0||
                    owner.User==null||owner.User.Value!=(string)sid["Sid"])return null;
                string line=row["CommandLine"] as string;
                var folder=new Lazy<string>(()=>WindowsFolder.Read(proc));
                if(!Matches(image.ToString(),line,plan,()=>folder.Value)||proc.HasExited)return null;
                // Keep the command line private. The caller compares this value
                // again immediately before acting on the same socket owner.
                var binding=String.Join("\n",p.id,proc.Id.ToString(CultureInfo.InvariantCulture),
                    ticks.ToString(CultureInfo.InvariantCulture),owner.User.Value,image.ToString(),line,
                    plan.Port.ToString(CultureInfo.InvariantCulture),plan.Folder,plan.Entry);
                using(var hash=SHA256.Create())return Convert.ToBase64String(hash.ComputeHash(Encoding.UTF8.GetBytes(binding)));
            }
        }catch(Exception){return null;} // Unavailable WMI or an exited process cannot prove identity.
    }
}
