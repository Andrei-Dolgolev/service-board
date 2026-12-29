using System;

// Synthetic commands only. No processes, directory reads or listeners.
static class WindowsIdentityChecks {
    static int total;
    static LaunchPlan plan;
    static void Check(bool expected,string command,string cwd=null,string image=null){
       if(WindowsIdentity.Matches(image??plan.Exe,command,plan,()=>cwd)!=expected)throw new Exception("Unexpected external process match in case "+(total+1)+"   "+command);
       total++;
    }
    public static void Run(){
       total=0;
       plan=new LaunchPlan{Folder=@"C:\Dev Space\Demo",Exe=@"C:\Test\python.exe",Port=8765};
       var cwd=plan.Folder;
       Check(true,@"python -m http.server 8765 --directory ""C:\Dev Space\Demo"" --bind 127.0.0.1");
       Check(true,@"python -m http.server 8765 -d ""C:\Dev Space\Demo""");
       Check(true,@"python -m http.server 8765 -b localhost",cwd);
       Check(false,@"python -m http.server 8765");
       Check(false,@"python -m http.server 8765 -d ""C:\Dev Space\Demo2""",cwd);
       Check(false,@"python -m http.server 8766",cwd);
       Check(false,@"python -m http.server 8765 --bind 0.0.0.0",cwd);
       Check(false,@"python -m http.server 8765",cwd,@"C:\Other\python.exe");
       Check(false,@"python -m http.server 8765 -d ""C:\Dev Space\Demo"" -d C:\Other",cwd);
       Check(false,@"python -c ""print(42)"" -m http.server 8765",cwd);
       plan.Entry=cwd+@"\server.py";
       Check(true,@"pythonw.exe server.py --port 8765",cwd,@"C:\Test\pythonw.exe");
       Check(true,@"python -B ""C:\Dev Space\Demo\server.py"" --port 8765");
       Check(false,@"python notserver.py ""C:\Dev Space\Demo\server.py"" --port 8765",cwd);
       Check(false,@"python server.py --port 8765",@"C:\Other");
       plan.Node=true;
       plan.Exe=@"C:\Program Files\nodejs\node.exe";
       plan.Entry=cwd+@"\src\demo.mjs";
       Check(true,@"node src/demo.mjs",cwd);
       Check(true,@"""C:\Program Files\nodejs\node.exe"" ""C:\Dev Space\Demo\src\demo.mjs""");
       Check(false,@"node src/demo.mjs",@"C:\Other");
       Check(false,@"node other.js ""C:\Dev Space\Demo\src\demo.mjs""",cwd);
       Check(false,@"node -e hello ""C:\Dev Space\Demo\src\demo.mjs""",cwd);
       Check(false,@"node src/demo.mjs --other",cwd);
       plan.Exe=Board.BundledNode;
       Check(true,@"node src/demo.mjs",cwd);
       Check(true,@"node src/demo.mjs",cwd,Board.SystemNode);
       Check(false,@"node src/demo.mjs",@"C:\Other",Board.SystemNode);
       Check(false,@"node src/demo.mjs",cwd,@"C:\Other\node.exe");
       plan.Entry=cwd+@"\node_modules\vite\bin\vite.js";
       Check(true,@"node node_modules/vite/bin/vite.js --port 8765",cwd,Board.SystemNode);
       plan.Exe=Board.SystemNode;
       Check(true,@"node node_modules/vite/bin/vite.js --port 8765",cwd);
       Check(true,@"node ""C:\Dev Space\Demo\node_modules\vite\bin\vite.js"" ""C:\Dev Space\Demo"" --host 127.0.0.1 --port 8765 --strictPort");
       Check(false,@"node ""C:\Dev Space\Demo\node_modules\vite\bin\vite.js"" --port 8765",@"C:\Other");
       Check(false,@"node node_modules/vite/bin/vite.js --port 8765 --config extra.js",cwd);
       Check(false,@"node node_modules/vite/bin/vite.js --port 8765",cwd,@"C:\Other\node.exe");
       Check(true,@"node ""C:\Dev Space\Demo\node_modules\.bin\..\vite\bin\vite.js"" --port 8765",cwd);
       Check(false,@"node ""C:\Dev Space\Demo\node_modules\.bin\..\vite\bin\vite.js"" --port 8765",@"C:\Other");
       Check(false,@"node ""C:\Dev Space\Demo\node_modules\other\..\vite\bin\vite.js"" --port 8765",cwd);
       Console.WriteLine("Passed "+total+" isolated Windows runtime, entry point, argument and folder checks.");
    }
}
