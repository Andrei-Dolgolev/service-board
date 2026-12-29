using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;

// Only reached for a same-user listener running a known runtime whose
// invocation requires a working directory. Failure leaves it read-only.
static class WindowsFolder {
    const string Script="import os,sys\nsys.path.insert(0,os.getcwd())\nimport psutil\n"+
        "sys.stdout.buffer.write(psutil.Process(int(sys.argv[1])).cwd().encode('utf-8'))\n";
    static readonly string Root=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@".local\process-tools");
    public static bool Installed {get{return File.Exists(Path.Combine(Root,@"psutil\__init__.py"));}}
    public static string Read(Process proc){
        if(!Installed||proc.HasExited)return null;
        string python=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            @".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe");
        if(!File.Exists(python))return null;
        var info=new ProcessStartInfo(python,"-I -B -S - "+proc.Id.ToString(CultureInfo.InvariantCulture)){
            UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Root,
            RedirectStandardInput=true,RedirectStandardError=true,RedirectStandardOutput=true,
            StandardOutputEncoding=Encoding.UTF8};
        using(var reader=Process.Start(info)){
            var output=reader.StandardOutput.ReadToEndAsync();
            reader.StandardError.ReadToEndAsync();
            using(var input=reader.StandardInput)input.Write(Script);
            if(!reader.WaitForExit(2500)){reader.Kill();return null;}
            if(reader.ExitCode!=0||!output.Wait(500)||proc.HasExited)return null;
            return output.Result;
        }
    }
}
