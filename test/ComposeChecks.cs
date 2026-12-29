using System;

// No daemon calls, builds or image pulls. Container metadata is synthetic.
static class ComposeChecks {
    static void Check(bool success,string message){
        if(!success)throw new Exception("Compose regression: "+message);
    }
    static void Refuses(Action action){
        try{action();}catch(InvalidOperationException){return;}
        throw new Exception("Compose accepted inconsistent project or container identity.");
    }
    public static void Run(){
        var p=new Project{id="demo",family="Docker Compose",status="ready",state="found",
            location="/home/user/Dev/App",start="docker compose up -d database"};
        var plan=Compose.Make(p);
        Check(plan!=null&&plan.Folder==@"\\wsl.localhost\Ubuntu\home\user\Dev\App"&&plan.Kind=="compose"&&
            plan.Arguments.Contains("--host npipe:////./pipe/docker_engine")&&
            plan.Arguments.EndsWith("--project-name app up -d --no-recreate database"),"service launch plan");
        string id=new string('a',64),actual;
        var line=id+"|running|2026-01-01T22:00:00Z|app|database|/home/user/Dev/App|/home/user/Dev/App/docker-compose.yml|False";
        const string model="{\"name\":\"app\",\"services\":{\"database\":{}}}";
        if(String.IsNullOrEmpty(Environment.GetEnvironmentVariable("COMPOSE_PROJECT_NAME")))Compose.ValidateProject(p,model);
        Refuses(()=>Compose.ValidateProject(p,model.Replace("app","other")));
        Refuses(()=>Compose.ValidateProject(p,model.Replace("database","other")));
        Compose.ValidateRows(new[]{id},line);
        Refuses(()=>Compose.ValidateRows(new[]{id},line+"\n"+line));
        Refuses(()=>Compose.ValidateRows(new[]{id},line.Replace(id,new string('b',64))));
        Refuses(()=>Compose.ValidateRows(new[]{id,new string('b',64)},line+"\n"+line));
        var state=Compose.Resolve(p,line,out actual);
        Check(state.Running&&actual==id&&!String.IsNullOrEmpty(state.Proof),"matching container");
        Check(Compose.Resolve(p,line.Replace("22:00","22:01"),out actual).Proof!=state.Proof,"stale worker fingerprint");
        Check(Compose.Resolve(p,line.Replace(id,new string('b',64)),out actual).Proof!=state.Proof,"container replacement");
        Check(Compose.Resolve(p,line.Replace("/Dev/","/dev/"),out actual).Busy,"Ubuntu case mismatch");
        Check(Compose.Resolve(p,line.Replace("/App/","/App2/"),out actual).Busy,"config path mismatch");
        Check(Compose.Resolve(p,line.Replace("|app|","|other|"),out actual).Busy,"different project");
        Check(Compose.Resolve(p,line+"\n"+line,out actual).Busy,"replica ambiguity");
        Check(!Compose.Resolve(p,line.Replace("False","True"),out actual).Running,"one-off container");
        Check(!Compose.Resolve(p,line.Replace("database","worker"),out actual).Running,"unrelated service");
        Check(!Compose.Resolve(p,line.Replace("running","exited"),out actual).Running,"exited service");
        p.location=@"C:\Dev Space\Test";
        p.start="docker compose -f ./compose.dev.yaml up -d web-api";
        Check(Compose.Make(p).Arguments.Contains("-f \"C:\\Dev Space\\Test\\compose.dev.yaml\""),"explicit config");
        foreach(var cmd in new[]{"docker compose up -d database && whoami","docker compose up -d x y",
            "docker compose up -d --help","docker compose up -d database\n","docker compose -f ../compose.yaml up -d web"}){
            p.start=cmd;Check(Compose.Make(p)==null,"unexpected command");
        }
        p.start="docker compose up -d database";
        foreach(var path in new[]{@"\\remote\share\App",@"C:\Dev\..\App","/home/user/../App","/home/user/App\"","."}){
            p.location=path;Check(Compose.Make(p)==null,"unsafe project path");
        }
        Console.WriteLine("Passed Compose plan, path, service, container, stale identity and ambiguity checks.");
    }
}
