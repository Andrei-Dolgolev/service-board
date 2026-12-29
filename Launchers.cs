using System;

// Use one lifecycle implementation per kind. Untrusted transcript text is
// never passed to a shell. Only these launchers handle non-process services.
static class Launchers {
    public static void Start(Project p,LaunchPlan plan){
        switch(plan.Kind){
            case "compose":Compose.Start(p);break;
            case "ubuntu-app":UbuntuApps.Start(p,plan.Port);break;
            default:throw new InvalidOperationException("Unsupported service launcher.");
        }
    }
    public static void Change(Project p,LaunchPlan plan,LiveState state,bool restart){
        switch(plan.Kind){
            case "compose":Compose.Change(p,state,restart);break;
            case "ubuntu-app":UbuntuApps.Change(p,state,restart);break;
            default:throw new InvalidOperationException("This service does not support process control.");
        }
    }
    public static LiveState Inspect(Project p,LaunchPlan plan,bool ubuntu){
        var state=new LiveState{Port=plan.Port};
        try{
            if(plan.Kind=="compose")return Compose.Inspect(p);
            if(!ubuntu){
                state.Label="Ubuntu offline";state.Note="Choose Run to start Ubuntu and this service.";
                return state;
            }
            if(plan.Kind=="ubuntu-app")return UbuntuApps.Inspect(p);
        }catch(Exception e){
            state.Label="Check failed";state.Note=e.Message;return state;
        }
        throw new InvalidOperationException("This service has no status provider.");
    }
}
