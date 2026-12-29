using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

public partial class Project {
    internal LiveState live;
    public Visibility liveVisibility {get{return live==null?Visibility.Collapsed:Visibility.Visible;}}
    public string liveBrush {get{return live==null?"Transparent":live.Running?"#138161":live.Busy?"#A95C05":live.Owned?"#3677AF":"#788B98";}}
    public bool CanRun {
        get {
            if(IsDayRow||IsWorkflow||live==null||live.Owned||live.Running)return false;
            var plan=LaunchPlan.Make(this,live.Port);
            return plan!=null&&(!live.Busy||plan.Flexible);
        }
    }
    public string liveHint {get{return live==null?"":live.Label+"   ·   "+live.Note+"\n";}}
}

partial class Board {
    readonly LiveRuntime runtime=new LiveRuntime(System.IO.Path.Combine(Root,".local"));
    readonly DispatcherTimer heartbeat=new DispatcherTimer{Interval=TimeSpan.FromSeconds(12)};
    Dictionary<string,LiveState> states=new Dictionary<string,LiveState>();
    bool polling,operating,liveOnly,manualOnly;
    string liveError;
    static Brush ColorBrush(string value){return (Brush)new BrushConverter().ConvertFromString(value);}
    async void OpenCurrent(){
        var p=Current;
        if(p==null||p.IsDayRow||p.IsWorkflow)return;
        try{
            var link=SafeLink(LinkFor(p));
            if(link==null)return;
            if(LaunchPlan.Local(p)&&link.IsLoopback&&(LaunchPlan.DefaultPort(p)>0||p.live!=null&&p.live.Port>0)){
                var services=view.services;
                var snapshot=await Task.Run(()=>runtime.Scan(services));
                LiveState check;
                if(!snapshot.TryGetValue(p.id,out check)||!check.Running||check.Address!=link.AbsoluteUri||p.live==null||check.Pid!=p.live.Pid||
                   check.Proof!=p.live.Proof||check.Kind!=p.live.Kind||check.Linux!=p.live.Linux){
                    Poll();throw new InvalidOperationException("The listener changed or could not be verified. No address was opened.");
                }
            }
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(link.AbsoluteUri){UseShellExecute=true});
        }catch(Exception e){Error(e);}
    }
    void WireLive(){
        Get<TextBlock>("LiveLabel").SizeChanged+=(s,e)=>{
            if(e.WidthChanged&&Current!=null&&Current.PortChanged)ShowLivePorts(Current);
        };
        list.AddHandler(Button.ClickEvent,new RoutedEventHandler((sender,e)=>{
            var button=e.OriginalSource as Button;
            var p=button==null?null:button.CommandParameter as Project;
            if(p==null||!p.CanRun)return;
            e.Handled=true;
            list.SelectedItem=p;ControlWorker(p,false);
        }));
        Btn("StartDocker").Click+=delegate{
            if(operating||Current==null||Current.IsDayRow||Current.live==null||Current.live.Kind!="compose"||!Compose.DesktopAvailable)return;
            if(MessageBox.Show(w,"Open Docker Desktop? Containers configured to start automatically may also start. Choose Run once Docker is ready.",
                "Start Docker",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
            try{Compose.OpenDesktop();Text("Status","Opening Docker Desktop…");Poll();}catch(Exception e){Error(e);}
        };
        Btn("RunService").Click+=delegate{if(Current!=null)ControlWorker(Current,false);};
        Btn("StopService").Click+=delegate{if(Current!=null)ControlWorker(Current,true);};
        Btn("RestartService").Click+=delegate{if(Current!=null)ControlWorker(Current,true,true);};
        Btn("ManualOnly").Click+=delegate{
            if(view==null)return;
            bool next=!manualOnly;
            liveOnly=false;manualOnly=next;
            preferred="";Refilter();
        };
        Btn("Coverage").Click+=delegate{ShowCoverage();};
        Btn("LiveOnly").Click+=delegate{
            if(view==null)return;
            bool next=!liveOnly;
            manualOnly=false;liveOnly=next;
            preferred="";Refilter();
            if(liveOnly&&w.IsLoaded)Poll();
        };
        heartbeat.Tick+=delegate{Poll();};
        w.Closing+=(s,e)=>{if(operating){e.Cancel=true;Text("Status","Finishing service operation…");}};
        w.Closed+=delegate{heartbeat.Stop();};
    }
    bool ManualStart(Project p){
        return InSection(p,0)&&LaunchPlan.Make(p,LaunchPlan.DefaultPort(p))==null;
    }
    static string ManualReason(Project p){
        if(p.family=="Browser extension")return "Open the extension in your browser. It has no standalone server.";
        if(p.family=="Docker Compose")return "Use Docker Compose to manage this container, its dependencies and volumes.";
        return "No supported direct launcher. Review the saved instructions below.";
    }
    void AttachLive(){
        foreach(var p in view.services){
            LiveState state;
            p.live=!p.IsWorkflow&&!p.IsDataset&&states.TryGetValue(p.id,out state)?state:null;
        }
    }
    void LiveFilters(int count,int manual,bool library){
        Show("LiveOnly",Section==0&&!library);
        Show("WorkflowFilter",OnWorkflows&&!library);
        Show("ManualOnly",Section==0&&!library&&(manual>0||manualOnly));
        Btn("ManualOnly").Content=manualOnly?"All services":manual+" manual";
        Btn("ManualOnly").ToolTip=manualOnly?"Show all saved and discovered services":"Show services that need manual startup and why";
        int global=view.services.Count(p=>Category(p)==0&&p.live!=null&&p.live.Running&&p.live.AliasOf==null);
        Btn("LiveOnly").Content=liveOnly?"All services":liveError!=null?"Check failed":states.Count==0&&category.Length>0?"Checking…":count+" running";
        Btn("LiveOnly").ToolTip=liveOnly?"Show all services with these filters":
            liveError??(count+" running in this view. "+global+" across all folders. Updated every 12 seconds.");
    }
    async void Poll(){
        if(!w.IsLoaded||view==null||polling||operating||editing)return;
        var source=view;
        polling=true;
        try{
            var results=await Task.Run(()=>runtime.Scan(source.services));
            if(operating||editing||source!=view)return;
            var changed=liveError!=null||results.Count!=states.Count||
                results.Any(r=>!states.ContainsKey(r.Key)||r.Value.Signature!=states[r.Key].Signature);
            liveError=null;states=results;
            if(changed){
                AttachLive();preserveList=true;
                try{Refilter();}finally{preserveList=false;}
            }
        }catch(Exception e){
            liveError="Listener check failed. "+e.Message;
            states.Clear();AttachLive();Refilter();
            Text("Status",liveError);
        }finally{polling=false;}
    }
    static string LinkFor(Project p){
        if(p.live==null)return LaunchPlan.Local(p)&&LaunchPlan.DefaultPort(p)>0?null:p.url;
        if(p.live.Running)return p.live.Address;
        if(p.live.Busy||p.live.Owned)return null;
        return p.live.Port==0?p.url:null;
    }
    void ShowLivePorts(Project p){
        var text=Get<TextBlock>("LiveLabel");
        text.Text=text.ActualWidth<240?"Live "+p.live.Port+"\nSaved "+p.port:
            "Running on "+p.live.Port+"   ·   Recorded on "+p.port;
        System.Windows.Automation.AutomationProperties.SetName(text,
            "Running on port "+p.live.Port+". Recorded on port "+p.port+".");
    }
    void LiveDetails(Project p){
        if(p.IsDayRow||p.IsWorkflow||p.IsDataset){
            Show("LivePanel",false);Show("RunService",false);Show("StopService",false);Show("RestartService",false);
            return;
        }
        bool local=LaunchPlan.Local(p);
        Show("LivePanel",local||ManualStart(p));
        if(!local&&!ManualStart(p))return;
        var state=p.live;
        int port=state==null?LaunchPlan.DefaultPort(p):state.Port;
        var plan=LaunchPlan.Make(p,port);
        bool managed=state!=null&&state.Owned,active=state!=null&&state.Running;
        bool busy=state!=null&&state.Busy;
        bool canRun=p.CanRun||state==null&&plan!=null;
        string label=state==null?"Checking ports…":state.Label;
        string note=state==null?liveError??"Reading local listener ownership.":state.Note;
        if(!active&&!managed&&plan==null){
            label=busy?"Port busy":"Manual start";
            note=(busy?note+" ":"")+ManualReason(p);
        }
        if(busy&&canRun)note+=" Choose another port to run here.";
        if(state!=null&&state.AliasOf!=null&&!active&&!busy)note+=" Shares a workspace with another launch.";
        if(busy&&!canRun&&plan!=null&&plan.Ports.Length>0)note+=" This app needs fixed ports.";
        if(p.PortChanged)ShowLivePorts(p);
        else{
            Text("LiveLabel",label);
            Get<TextBlock>("LiveLabel").ClearValue(System.Windows.Automation.AutomationProperties.NameProperty);
        }
        Text("LiveNote",note);Show("LiveNote",Has(note));
        Get<TextBlock>("LiveNote").ToolTip=active&&!managed?
            "The live worker matches this service. The agent label refers to saved history and may differ from the current launcher.":null;
        Get<System.Windows.Shapes.Ellipse>("StateDot").Fill=ColorBrush(state==null?"#9EADB7":p.liveBrush);
        Show("StartDocker",plan!=null&&Compose.DesktopAvailable&&plan.Kind=="compose"&&label=="Docker offline");
        Btn("StartDocker").IsEnabled=!operating;
        Btn("RunService").ToolTip="Review the launcher and its requirements";
        Show("RunService",canRun);
        Btn("RunService").IsEnabled=!operating&&state!=null&&liveError==null;
        bool control=state!=null&&state.Controllable;
        Show("StopService",control);
        Show("RestartService",control&&active&&plan!=null);
        Btn("StopService").IsEnabled=Btn("RestartService").IsEnabled=!operating&&liveError==null;
        if(managed){
            Show("Review",Has(p.review));Show("Edit",false);
        }else Show("Edit",true);
        if(port>0){
            string address=state!=null&&state.Running?state.Address:p.url;
            Text("Address",Has(address)?address:"Port "+port);
            Show("Endpoint",Has(address));Show("CopyAddress",Has(address));
            Show("Link",SafeLink(LinkFor(p))!=null);
            if(active)Show("Warning",false);
        }
    }

    Window BuildProviderDialog(Project p,LaunchPlan plan,LiveState state,bool restart,Action accept,bool openDesktop=false){
        bool run=state==null;
        bool docker=plan.Kind=="compose";
        string verb=run?"Run":restart?"Restart":"Stop";
        string title=docker?"Docker Compose":"Ubuntu Vite";
        string hint=run?"Check the launch details and only run code you trust.":
            docker?"Only the verified container will be affected. Other containers and volumes stay in place.":
            "Unsaved work may be lost. Service Board will verify the selected process again.";
        if(openDesktop)hint="This opens Docker Desktop first. Other containers with automatic restart policies may start too.";
        var dialog=new DialogSurface(w,verb+" "+p.shortTitle,hint,638,530);
        string ports=plan.Ports.Length==0?"":"    ·    "+(plan.Ports.Length==1?"Port ":"Ports ")+String.Join(", ",plan.Ports);
        dialog.Section(title+ports);
        if(!run)dialog.Body.Children.Add(new TextBlock{Text=state.Note,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,5,0,0)});
        dialog.Input("Project folder",plan.Folder,2048,false,true).IsReadOnly=true;
        if(!run&&docker){
            dialog.Input("Container action","docker container "+(restart?"restart":"stop")+"    ·    "+state.Note,4096,true,true).IsReadOnly=true;
        }else if(run||restart){
            dialog.Input("Launcher",plan.Exe+"\n"+plan.Arguments,4096,true,true).IsReadOnly=true;
        }
        var warning=run||restart?plan.Warning:"Only this verified worker is targeted.";
        dialog.Body.Children.Add(new TextBlock{Text=warning,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,13,0,8),
            Foreground=ColorBrush("#874C15")});
        var cancel=dialog.Action("Cancel");
        cancel.IsDefault=cancel.IsCancel=true;
        var confirm=dialog.Action(openDesktop?"Start Docker and run":verb,true);
        confirm.Click+=delegate{accept();dialog.Dialog.Close();};
        return dialog.Dialog;
    }

    // Only the port is editable. The executable, entry point and argument
    // structure are regenerated from a supported template on confirmation.
    Window BuildRunDialog(Project p,int suggested,Action<int> accept,bool openDesktop=false){
        int saved=LaunchPlan.DefaultPort(p);
        var original=LaunchPlan.Make(p,saved);
        if(original==null)throw new InvalidOperationException("Launcher changed. Rescan the service.");
        if(original.Custom)return BuildProviderDialog(p,original,null,false,()=>accept(original.Port),openDesktop);
        var dialog=new DialogSurface(w,"Run "+p.shortTitle,
            "This starts local code on your computer. Only run projects you trust.",615,570);
        var plan=original;
        var loc=dialog.Input(original.Entry==null?"Directory to serve":"Working folder",original.Folder,2048,false,true);loc.IsReadOnly=true;
        var input=dialog.Input("Local port",suggested.ToString(),5,false,true);input.IsReadOnly=!original.Flexible;
        var info=new TextBlock{Foreground=ColorBrush("#546978"),TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,6,0,0)};
        dialog.Body.Children.Add(info);
        var executable=dialog.Input("Program and arguments","",4096,true,true);
        executable.IsReadOnly=true;
        var explanation=new TextBlock{TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,10,0,0),
            Foreground=ColorBrush("#546978"),Text="The original address stays in history. Closing the board leaves this worker running."};
        dialog.Body.Children.Add(explanation);
        dialog.Action("Cancel").IsCancel=true;
        var confirm=dialog.Action("Run",true);
        Action update=delegate{
            int n;
            plan=Int32.TryParse(input.Text,NumberStyles.None,CultureInfo.InvariantCulture,out n)?LaunchPlan.Make(p,n):null;
            confirm.IsEnabled=plan!=null;
            if(plan==null){info.Text="Choose a port from 1024 through 65535.";executable.Text="";return;}
            info.Text=plan.Flexible?(n!=saved?"This run will use "+n+" instead of the recorded port "+saved+".":"You can change the port for this run."):
                "Fixed ports   "+String.Join(", ",plan.Ports);
            executable.Text=plan.Exe+"\n"+plan.Arguments+(plan.Node?"\nPORT="+n:"");
        };
        input.TextChanged+=delegate{update();};update();
        confirm.Click+=delegate{if(plan!=null){accept(plan.Port);dialog.Dialog.Close();}};
        return dialog.Dialog;
    }
    Window BuildChangeDialog(Project p,LiveState state,bool restart,Action accept){
        var plan=LaunchPlan.Make(p,state.Port);
        if(!state.Controllable||restart&&(!state.Running||plan==null))
            throw new InvalidOperationException("Cannot verify this worker or its restart command.");
        if(plan!=null&&plan.Custom)return BuildProviderDialog(p,plan,state,restart,accept);
        string verb=restart?"Restart":"Stop";
        string host=state.Linux?"Ubuntu":"Windows";
        var dialog=new DialogSurface(w,verb+" "+p.shortTitle,
            (state.Owned?"Started by Service Board. ":"Started outside Service Board. ")+
            "Ending this worker can discard unsaved work.",610,restart?510:455);
        string ports=plan==null?state.Port.ToString():String.Join(", ",plan.Ports);
        dialog.Section(host+" PID "+state.Pid+"   ·   "+(ports.Contains(",")?"Ports ":"Port ")+ports);
        dialog.Input(restart?(plan.Entry==null?"Directory to serve":"Working folder"):"Service folder",
            restart?plan.Folder:p.location,2048,false,true).IsReadOnly=true;
        if(restart){
            const string machine="Windows";
            var command=plan.Exe+"\n"+plan.Arguments+(plan.Node?"\nPORT="+state.Port:"");
            dialog.Input("New command on "+machine,command,4096,true,true).IsReadOnly=true;
        }else if(Has(p.start)){
            dialog.Input("Saved launch instructions",p.start,4096,true,true).IsReadOnly=true;
        }
        var note=(state.Owned?"":"The original agent or supervisor may start it again. ")+
            (restart?"Service Board will run the command above on the same port with a fresh environment. Only restart code you trust.":
            "Only this worker will be stopped. Its parent and other processes stay running.");
        dialog.Body.Children.Add(new TextBlock{Text=note,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,12,0,0),
            Foreground=ColorBrush("#546978")});
        var cancel=dialog.Action("Cancel");
        cancel.IsCancel=true;cancel.IsDefault=true;
        var confirm=dialog.Action(verb,true);
        if(!restart){confirm.Background=ColorBrush("#AC3434");confirm.BorderBrush=confirm.Background;}
        confirm.Click+=delegate{accept();dialog.Dialog.Close();};
        return dialog.Dialog;
    }
    async void ControlWorker(Project p,bool stop,bool restart=false){
        if(operating||view==null||p.IsDayRow||p.IsWorkflow||p.live==null)return;
        operating=true;editing=true;LiveDetails(p);
        Text("Status","Checking listener ownership…");
        try{
            var services=view.services;
            var current=await Task.Run(()=>runtime.Scan(services));
            LiveState state;
            if(!current.TryGetValue(p.id,out state))throw new InvalidOperationException("This service is no longer available.");
            if(stop){
                if(!state.SameWorker(p.live))throw new InvalidOperationException("The process changed. Nothing was stopped.");
                // Timeline rows are copies. Resolve the saved service across all history.
                p=services.Single(service=>service.id==p.id);
                bool confirmed=false;
                string verb=restart?"Restart":"Stop";
                BuildChangeDialog(p,state,restart,()=>confirmed=true).ShowDialog();
                if(!confirmed){Text("Status",verb+" canceled.");return;}
                Text("Status",(restart?"Restarting ":"Stopping ")+p.shortTitle+"…");
                await Task.Run(()=>runtime.Change(services,p,state,restart));
                states=await Task.Run(()=>runtime.Scan(services));
                AttachLive();Refilter();
                var result=states[p.id];
                if(restart&&state.Kind=="compose"){
                    Text("Status",result.Running?p.shortTitle+" restarted.":"Docker accepted the restart. "+result.Note);return;
                }
                if(restart&&!result.Owned)throw new InvalidOperationException("The original worker stopped, but the new worker could not be verified. Check its runtime and dependencies.");
                Text("Status",restart?(result.Running?p.shortTitle+" restarted on "+result.Port+".":"Waiting for the local listener…"):
                    result.Running?"Worker stopped. A new listener is already running.":p.shortTitle+" stopped.");
            }else{
                if(state.Owned||state.Running)throw new InvalidOperationException("Already running. Check the current listener.");
                p=services.Single(service=>service.id==p.id);
                var plan=LaunchPlan.Make(p,state.Port);
                if(plan==null)throw new InvalidOperationException("No supported launch recipe.");
                if(state.Busy&&!plan.Flexible)throw new InvalidOperationException(state.Note);
                int suggested=state.Busy?await Task.Run(()=>LiveRuntime.Suggest(state.Port,services)):state.Port;
                int chosen=-1;
                bool openDesktop=plan.Kind=="compose"&&Compose.DesktopAvailable&&
                    current.Values.Any(s=>s.Kind=="compose"&&s.Label=="Docker offline");
                BuildRunDialog(p,suggested,n=>chosen=n,openDesktop).ShowDialog();
                if(chosen<0){Text("Status","Run canceled.");return;}
                if(openDesktop){
                    Text("Status","Waiting for Docker Desktop…");
                    await Task.Run(()=>Compose.StartDesktopAndWait());
                }
                Text("Status","Starting "+p.shortTitle+"…");
                await Task.Run(()=>runtime.Start(p,chosen));
                var latest=await Task.Run(()=>runtime.Scan(services));
                states=latest;AttachLive();Refilter();
                if(plan.Kind=="compose"){
                    Text("Status",latest[p.id].Running?p.shortTitle+" is running.":"Compose completed. "+latest[p.id].Note);return;
                }
                if(!latest[p.id].Owned)throw new InvalidOperationException("The worker exited before it started serving. Check the folder and dependencies.");
                Text("Status",latest[p.id].Running?p.shortTitle+" is listening on "+chosen+".":"Waiting for the local listener…");
            }
        }catch(Exception e){Text("Status",e.Message);Error(e);}
        finally{
            operating=false;editing=false;
            if(Current!=null)LiveDetails(Current);
            Poll();
        }
    }
}
