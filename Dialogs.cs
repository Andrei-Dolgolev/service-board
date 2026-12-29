using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.IO;
using System.Diagnostics;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

partial class Board {
    Window BuildLibraryGuide(){
        var dialog=new DialogSurface(w,"Library guide",
            "One job can appear in several places. Look for an exported file in Scripts & files, or open Workflows to see how the agent made it.",680,748);
        foreach(var i in navigation){
            if(i==0)dialog.Section("Find your work");
            if(i==ActivitySection)dialog.Section("Inspect agent activity");
            if(i==5)dialog.Section("Organize your library");
            var row=new DockPanel{Margin=new Thickness(0,9,0,0)};
            row.Children.Add(new System.Windows.Shapes.Path{
                Data=Geometry.Parse(symbols[i]),Stroke=(Brush)w.FindResource("muted"),StrokeThickness=1.5,
                Width=20,Height=20,Margin=new Thickness(0,0,8,0),VerticalAlignment=VerticalAlignment.Top});
            row.Children.Add(new TextBlock{Text=sections[i],Width=133,FontSize=13,FontWeight=FontWeights.SemiBold,LineHeight=20});
            row.Children.Add(new TextBlock{Text=sectionHelp[i],FontSize=13,Style=(Style)w.FindResource("body")});
            dialog.Body.Children.Add(row);
            if(i==WorkflowSection)dialog.Body.Children.Add(new TextBlock{
                Text="On demand means no known schedule. Scheduled jobs have a timer. Ready to run shows jobs you can review and start here.",
                Style=(Style)w.FindResource("body"),Margin=new Thickness(0,7,0,0),FontSize=13,Background=ColorBrush("#EDF7F3"),
                Padding=new Thickness(9,6,9,6)});
        }
        dialog.Action("Done",true).IsCancel=true;
        return dialog.Dialog;
    }

    Window BuildSchedulesDialog() {
        var dialog=new DialogSurface(w,"Schedule sources","The latest local scan. Service Board can change only the daily tasks you create here.",540,465);
        var checks=view.scheduleChecks??new ScheduleCheck[0];
        if(checks.Length==0)dialog.Section("Choose Scan to check local schedules.");
        foreach(var c in checks) {
            dialog.Section(c.name+"   ·   "+c.count+(c.count==1?" schedule":" schedules"));
            dialog.Body.Children.Add(new TextBlock{Text=c.status,Style=(Style)w.FindResource("body"),Margin=new Thickness(0,4,0,0)});
        }
        dialog.Action("Done",true).IsCancel=true;
        return dialog.Dialog;
    }

    // History is untrusted. Reveal scripts in Explorer only, never pass them
    // to the shell. Restrict direct viewing to local documents and pictures.
    static string WorkflowPath(string raw) {
        var file=SafeFolder(raw);
        if(file==null||file.Length>1024||file.Any(char.IsControl)||file.IndexOfAny(new[]{'<','>','|','*','?'})>=0)return null;
        if(file.Split('\\','/').Any(p=>p.EndsWith(".")||p.EndsWith(" ")||
            Regex.IsMatch(p,@"^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)",RegexOptions.IgnoreCase)))return null;
        try {return Path.GetFullPath(file);}catch(Exception){return null;}
    }
    static string OutputAction(string file) {
        if(file==null||file.StartsWith(@"\\"))return null;
        switch(Path.GetExtension(file).ToLowerInvariant()){
            case ".json":case ".xml":case ".rss":case ".atom":case ".txt":case ".md":case ".csv":case ".tsv":return "View text";
            case ".html":case ".htm":case ".png":case ".jpg":case ".jpeg":case ".webp":case ".pdf":return "Open";
            default:return null;
        }
    }
    void ViewWorkflowFile(string path,bool reveal) {
        try {
            var file=WorkflowPath(path);
            if(file==null||(!reveal&&OutputAction(file)==null))throw new InvalidOperationException("This file can only be located by copying its path.");
            if(!file.StartsWith(@"\\")&&new DriveInfo(file).DriveType!=DriveType.Fixed)
                throw new InvalidOperationException("Only local files can be opened here. Copy the file path instead.");
            if(!File.Exists(file))throw new FileNotFoundException("The file is no longer available at the recorded path.",file);
            if(reveal){
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"),
                    "/select,\""+file+"\""){UseShellExecute=false});
                return;
            }
            for(string p=file;p!=null;p=Path.GetDirectoryName(p))
                if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)
                    throw new InvalidOperationException("This path contains a link. Use Show in folder to inspect the file.");
            if(OutputAction(file)=="View text"){
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"notepad.exe"),"\""+file+"\""){UseShellExecute=false});
                return;
            }
            if(Regex.IsMatch(file,@"\.html?$",RegexOptions.IgnoreCase)&&
               MessageBox.Show(w,"This local web page can run browser scripts and load online content. Only open it if you trust it.\n\n"+file,
                   "Open local page?",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
            Process.Start(new ProcessStartInfo(file){UseShellExecute=true,Verb="open"});
        }catch(Exception e){Error(e);}
    }
    void WorkflowFileList(StackPanel panel,string title,string[] paths,bool scripts){
        if(paths==null||paths.Length==0)return;
        panel.Children.Add(new TextBlock{Text=title+"   ·   "+paths.Length,Style=(Style)w.FindResource("label"),Margin=new Thickness(0,14,0,4)});
        int index=0;
        foreach(string value in paths.Where(Has)){
            string raw=value, path=WorkflowPath(raw), name=raw.Split('\\','/').Last();
            var row=new DockPanel{Margin=new Thickness(0,2,0,2),ToolTip=raw};
            var copy=new Button{Style=(Style)w.FindResource("quiet"),Tag=Btn("CopyAddress").Tag,ToolTip="Copy path"};
            AutomationProperties.SetName(copy,"Copy path for "+name);
            copy.Click+=delegate{CopyText(raw,"File path copied");};
            DockPanel.SetDock(copy,Dock.Right);row.Children.Add(copy);
            if(path!=null){
                var reveal=new Button{Style=(Style)w.FindResource("quiet"),Tag=Btn("Folder").Tag,ToolTip="Show in folder"};
                AutomationProperties.SetName(reveal,"Show "+name+" in folder");
                reveal.Click+=delegate{ViewWorkflowFile(path,true);};
                DockPanel.SetDock(reveal,Dock.Right);row.Children.Add(reveal);
            }
            string action=scripts?null:OutputAction(path);
            if(action!=null){
                var open=new Button{Style=(Style)w.FindResource("quiet"),Content=action,ToolTip=action+"   "+raw};
                AutomationProperties.SetName(open,action+"   "+name);
                open.Click+=delegate{ViewWorkflowFile(path,false);};
                DockPanel.SetDock(open,Dock.Right);row.Children.Add(open);
            }
            if(scripts){
                var number=new TextBlock{Text=(++index).ToString("00"),Style=(Style)w.FindResource("label"),Margin=new Thickness(0,0,9,0)};
                row.Children.Add(number);
            }
            row.Children.Add(new TextBlock{Text=name,FontSize=13,TextTrimming=TextTrimming.CharacterEllipsis,VerticalAlignment=VerticalAlignment.Center});
            panel.Children.Add(row);
        }
    }
    void WireWorkflows() {
        Btn("WorkflowSetup").Click+=delegate{WorkflowAction("configure");};
        Btn("WorkflowRun").Click+=delegate{WorkflowAction("run");};
        Btn("WorkflowSchedule").Click+=delegate{WorkflowAction("schedule");};
        var picker=Get<ComboBox>("WorkflowVersionPicker");
        picker.SelectionChanged+=delegate{
            var choice=picker.SelectedItem as WorkflowVersion;
            if(bindingVersion||choice==null||Current==null||Current.workflow==null)return;
            versionChoice=choice.Key;
            ShowWorkflowPlan(Current.workflow.WithVersion(choice));
        };
        var watch=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(5)};
        watch.Tick+=delegate{
            if(view!=null&&view.services.Any(p=>p.workflow!=null&&p.workflow.kind=="once"&&p.workflow.CurrentState=="running"))
                Reload(false);
        };
        w.Loaded+=delegate{watch.Start();};
        w.Closed+=delegate{watch.Stop();};
    }

    bool bindingVersion;
    string versionScope,versionChoice;
    WorkflowInfo displayedWorkflow;

    void WorkflowDetails(Project p){
        var wf=p.workflow;
        displayedWorkflow=null;
        var files=Get<StackPanel>("WorkflowFiles");
        files.Children.Clear();
        Show("WorkflowPanel",p.IsWorkflow&&wf!=null);
        bool editable=p.IsWorkflow&&wf!=null&&wf.kind=="once";
        Show("WorkflowActions",editable);
        if(!p.IsWorkflow||wf==null){versionScope=versionChoice=null;return;}
        var context=String.Join("\n",p.id,day,year.Text,SelectedSource,scope.Text,query.Text);
        if(context!=versionScope){versionScope=context;versionChoice=null;}
        var choices=new List<WorkflowVersion>(wf.versions??new WorkflowVersion[0]);
        if(wf.saved!=null)choices.Insert(0,wf.saved);
        if(wf.selected!=null&&!choices.Contains(wf.selected))choices.Insert(0,wf.selected);
        foreach(var group in choices.GroupBy(v=>new{v.at,v.source})){
            int n=group.Count();
            bool duplicate=n>1;
            foreach(var version in group)version.attempt=duplicate?n--:0;
        }
        if(Has(versionChoice)){
            var kept=choices.Find(v=>v.Key==versionChoice);
            if(kept==null){
                kept=new WorkflowVersion{at="Selection changed",issue="The selected steps changed on refresh. Choose a version to review again."};
                choices.Insert(0,kept);
            }
            wf=wf.WithVersion(kept);
        }
        var picker=Get<ComboBox>("WorkflowVersionPicker");
        bindingVersion=true;
        try {
            picker.ItemsSource=choices;
            picker.SelectedItem=wf.selected;
            Show("WorkflowVersionPanel",editable&&choices.Count>1);
        }finally{bindingVersion=false;}
        ShowWorkflowPlan(wf);
        Text("Tag",p.visible.Length>0?"Recorded activity":"No run date recorded");
    }

    static string VersionNotice(WorkflowInfo wf){
        if(!Has(wf.activityDate)||wf.selected==null||wf.runner==null)return "";
        string prefix="Viewing activity on "+wf.activityDate+". ";
        if(wf.selected.saved)return prefix+"Using the saved "+(wf.runner.HasTimer?"daily schedule.":"script.");
        if(!Has(wf.selected.Date)||!Regex.IsMatch(wf.selected.Date,@"^\d{4}-\d\d-\d\d$"))
            return prefix+"These steps have no verified date.";
        return wf.activityDate==wf.selected.Date?"":prefix+"Using steps from "+wf.selected.Date+".";
    }
    void ShowWorkflowPlan(WorkflowInfo wf){
        displayedWorkflow=wf;
        bool editable=wf.kind=="once";
        bool scheduled=wf.kind=="scheduled";
        bool warning=wf.NeedsAttention;
        var lines=new List<string>();
        var runner=editable?wf.runner:null;
        bool available=wf.ReadyToRun;
        bool otherPlan=wf.saved!=null&&wf.saved!=wf.selected;
        string notice=VersionNotice(wf);
        Text("WorkflowNotice",notice);
        Show("WorkflowNotice",Has(notice));
        Show("WorkflowRun",runner!=null);
        Show("WorkflowSchedule",runner!=null&&!otherPlan);
        Btn("WorkflowSetup").Content=otherPlan?"Saved settings":runner==null?"Set up run":"Run settings";
        Btn("WorkflowSetup").Style=(Style)w.FindResource(runner==null&&!otherPlan?"primary":"ghost");
        Btn("WorkflowSetup").IsEnabled=wf.CurrentState!="running";
        Btn("WorkflowRun").Content=wf.CurrentState=="running"?"Running…":
            runner==null||runner.IncompleteReview?"Review steps…":"Review "+runner.Steps+"…";
        Btn("WorkflowRun").IsEnabled=available;
        Btn("WorkflowSchedule").IsEnabled=!otherPlan&&(available||runner!=null&&runner.HasTimer&&wf.CurrentState!="running");
        Btn("WorkflowSchedule").Content=runner!=null&&runner.HasTimer?"Edit schedule":"Schedule daily…";
        if(runner!=null){
            var cadence=runner.HasTimer?(runner.timerEnabled?"Daily at ":"Schedule off · ")+runner.schedule:"On demand";
            Text("WorkflowState",cadence+"   ·   "+wf.Availability+"   ·   "+runner.SystemName);
            if(runner.recovered){
                if(runner.IncompleteReview)lines.Add("The recovered steps are incomplete. Scan again or choose your own script.");
                else if(wf.selected==null||wf.selected.saved||Get<StackPanel>("WorkflowVersionPanel").Visibility!=Visibility.Visible)
                    lines.Add(RecoveryDescription(runner));
                else {
                    var outputs=wf.selected.outputs;
                    if(outputs!=null&&outputs.Length>0&&Has(outputs[0])){
                        string name=outputs[0].Split('\\','/').Last();
                        if(name.Length>52)name=name.Substring(0,32)+"…"+name.Substring(name.Length-16);
                        lines.Add("Output   "+name+(outputs.Length>1?"   + "+(outputs.Length-1)+" more":""));
                    }
                }
            }
            if(Has(runner.problem))lines.Add(runner.problem);
            if(Has(runner.last)){
                string result=runner.state=="failed"?"Failed":runner.state=="completed"?"Completed":runner.state=="running"?"Running":"";
                lines.Add("Last run    "+runner.last+(Has(result)?"   ·   "+result:""));
            }
            if(runner.timerEnabled&&Has(runner.next))lines.Add("Next run    "+runner.next);
            if(Has(runner.message))lines.Add(runner.message);
            if(lines.Count==0)lines.Add("Ready to run "+(runner.script??"").Split('\\','/').Last()+" with no arguments.");
        }else{
            if(editable&&Has(wf.recoveryIssue))lines.Add(wf.recoveryIssue);
            if(Has(wf.schedule))lines.Add(wf.schedule);
            if(Has(wf.outcome)&&wf.outcome!=wf.StateLabel)lines.Add(wf.outcome);
            if(Has(wf.lastSuccess))lines.Add((scheduled?"Last success    ":"Last successful step    ")+wf.lastSuccess);
            if(Has(wf.next))lines.Add("Next run    "+wf.next);
            Text("WorkflowState",scheduled?"Scheduled"+(wf.state=="scheduled"?"":"   ·   "+wf.StateLabel):
                "On demand   ·   "+wf.Availability);
        }
        if(otherPlan)lines.Add(wf.saved.runner.HasTimer?"Your daily schedule keeps its saved steps.":"Select Saved script to manage its schedule.");
        Get<Border>("WorkflowSummary").Background=ColorBrush(warning?"#FFF5E7":"#F1F6F7");
        Get<TextBlock>("WorkflowState").Foreground=ColorBrush(warning?"#8F521F":"#12654F");
        Text("WorkflowTimes",String.Join("\n",lines));
        Show("WorkflowTimes",lines.Count>0);
        var files=Get<StackPanel>("WorkflowFiles");
        files.Children.Clear();
        WorkflowFileList(files,"Linked files",wf.selected!=null&&wf.selected.outputs!=null?wf.selected.outputs:wf.outputs,false);
        WorkflowFileList(files,"Recorded scripts",wf.selected!=null&&wf.selected.scripts!=null?wf.selected.scripts:wf.scripts,true);
    }

    static bool WorkflowTime(string value){
        return Regex.IsMatch(value??"", @"\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z");
    }

    // The suggestion is for the file picker only. Never preselect a remote
    // path, follow a junction, or turn a recorded command into an action.
    static string ScriptSuggestion(WorkflowInfo wf){
        var scripts=wf.scripts??new string[0];
        string file=WorkflowPath(wf.runner!=null?wf.runner.script:scripts.Length==1?scripts[0]:null);
        if(file==null||!Regex.IsMatch(file,@"\A[A-Za-z]:\\.+\.(?:py|[cm]?js)\z",RegexOptions.IgnoreCase))return null;
        try {
            if(new DriveInfo(file).DriveType!=DriveType.Fixed)return null;
            string path=Path.GetPathRoot(file);
            foreach(var part in file.Substring(path.Length).Split('\\')){
                path=Path.Combine(path,part);
                if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)return null;
            }
            return File.Exists(path)?path:null;
        }catch(Exception){return null;}
    }
    string ChooseWorkflowScript(WorkflowInfo wf){
        var picker=new Microsoft.Win32.OpenFileDialog{
            Title="Choose one trusted script that runs without arguments",
            Filter="Python or JavaScript (*.py, *.js, *.mjs, *.cjs)|*.py;*.js;*.mjs;*.cjs",
            Multiselect=false,CheckFileExists=true,CheckPathExists=true,AddExtension=false,DereferenceLinks=false
        };
        var suggested=ScriptSuggestion(wf);
        if(suggested!=null){
            picker.InitialDirectory=Path.GetDirectoryName(suggested);
            picker.FileName=Path.GetFileName(suggested);
        }
        return picker.ShowDialog(w)==true?picker.FileName:null;
    }

    static string RecoveryDescription(WorkflowRunner r){
        int n=(r.commands??new string[0]).Length;
        return n+(n==1?" recovered step":" recovered steps")+"   ·   "+(Has(r.provenance)?r.provenance:"Agent history");
    }

    Window BuildWorkflowDialog(Project p,string mode,Action<string,string> submit,WorkflowInfo chosen=null){
        var wf=chosen??p.workflow;
        var r=wf.runner;
        bool setup=mode=="configure",daily=mode=="schedule",timed=r!=null&&r.HasTimer;
        bool recovered=r!=null&&r.recovered;
        if(!setup&&(r==null||daily&&wf.saved!=null&&wf.saved!=wf.selected))
            throw new InvalidOperationException("Choose a verified version before reviewing this action.");
        string title=setup?(r==null?"Set up run":"Run settings"):daily?(timed?"Edit daily schedule":"Schedule daily"):"Review workflow";
        if(!setup)title+="   ·   "+(recovered?r.Steps:"1 script")+" on "+r.SystemName;
        string hint=setup?(recovered?"You can run these steps directly or replace them with a trusted Python or JavaScript file.":
            "Choose a trusted local Python or JavaScript file. You can review it before running."):
            daily?"Windows runs this workflow daily while you’re signed in, even with Service Board closed. A missed run may start later.":
            recovered?"Check the recorded commands and arguments. These run the current files once with your permissions.":
            "Check the script and working folder. The script runs once with your Windows account’s permissions.";
        string notice=VersionNotice(wf);
        if(!setup&&Has(notice))hint=notice+"\n"+hint;
        var dialog=new DialogSurface(w,title,hint,recovered?700:590,recovered?685:daily?630:535);
        var body=dialog.Body;
        dialog.Section(p.name);
        Action<string> note=text=>body.Children.Add(new TextBlock{Text=text,Style=(Style)w.FindResource("body"),Margin=new Thickness(0,5,0,0)});
        Action<string,string> finish=(action,value)=>{submit(action,value);dialog.Dialog.Close();};
        TextBox time=null;
        if(daily){
            time=dialog.Input("Daily at · local time (HH:mm)",timed?r.schedule:"09:00",5,false,true);
            time.Name="DailyTime";time.Width=112;time.HorizontalAlignment=HorizontalAlignment.Left;
            if(timed){
                var remove=new Button{Name="RemoveSchedule",Content="Remove schedule",Style=(Style)w.FindResource("ghost"),
                    Foreground=ColorBrush("#A53430"),Margin=new Thickness(0,6,0,0),HorizontalAlignment=HorizontalAlignment.Left};
                remove.Click+=delegate{
                    if(MessageBox.Show(dialog.Dialog,"Remove this daily task from Windows? You can still run the script manually.",
                        "Remove schedule?",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes)
                        finish("schedule","");
                };
                body.Children.Add(remove);
            }
        }
        if(recovered){
            note(RecoveryDescription(r));
            if(!setup)body.Children.Add(new TextBlock{
                Text="History may omit steps and the code may have changed. Running these steps again can overwrite files, send duplicate requests or incur API charges.",
                Style=(Style)w.FindResource("body"),Foreground=ColorBrush("#86450F"),Background=ColorBrush("#FFF5E7"),
                Padding=new Thickness(10,8,10,8),Margin=new Thickness(0,10,0,0)});
            if(Has(r.directory)){
                dialog.Section("Working folder");
                body.Children.Add(dialog.Selectable(r.directory,"Working folder"));
            }
            int number=0;
            foreach(var command in r.commands??new string[0]){
                string heading="Step "+(++number);
                dialog.Section(heading);
                var line=dialog.Selectable(command,heading+" command");
                line.Name="RecoveredStep"+number;
                line.Foreground=(Brush)w.FindResource("ink");
                line.Background=ColorBrush("#F3F6F8");
                line.Padding=new Thickness(9,7,9,7);
                body.Children.Add(line);
            }
            if(r.IncompleteReview)note("Cannot verify all steps. Scan again or choose your own script.");
            if(Has(r.problem))note(r.problem);
        }else if(r!=null){
            dialog.Section("Script");
            body.Children.Add(dialog.Selectable(r.script,"Script path"));
            dialog.Section("Working folder");
            body.Children.Add(dialog.Selectable(r.directory,"Working folder"));
            dialog.Section("Interpreter");
            body.Children.Add(dialog.Selectable(r.interpreter,"Interpreter path"));
            if(Has(r.problem))note(r.problem);
        }else if(Has(wf.recoveryIssue))note(wf.recoveryIssue);
        if(setup){
            note(timed?"Remove the daily schedule before changing these settings.":
                "A custom script must run all the steps without arguments from its own folder. Choosing a file only saves it.");
            if(r!=null&&!timed&&!recovered){
                var unlink=new Button{Name="UnlinkWorkflow",Content="Unlink script",Style=(Style)w.FindResource("ghost"),
                    Margin=new Thickness(0,10,0,0),HorizontalAlignment=HorizontalAlignment.Left,Foreground=ColorBrush("#A53430")};
                unlink.Click+=delegate{
                    if(MessageBox.Show(dialog.Dialog,"Unlink this script? Your files and history stay here. Recovered steps will be offered again when available.",
                        "Unlink script?",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes)
                        finish("unlink","");
                };
                body.Children.Add(unlink);
            }
        }else if(!recovered){
            note(((r.script??"").EndsWith(".py",StringComparison.OrdinalIgnoreCase)?"Python runs this script in isolated mode":"Node.js runs this script")+
                " without arguments. Only proceed if you trust the script and its dependencies. They can change files and access the network with your permissions.");
        }
        dialog.Action("Cancel").IsCancel=true;
        if(setup&&timed){
            dialog.Action("Edit schedule",true).Click+=delegate{finish("editSchedule","");};
        }else{
            var accept=dialog.Action(setup?"Choose script…":daily?(timed&&r.timerEnabled?"Save schedule":"Enable daily run"):"Run "+r.Steps,true);
            accept.Name="AcceptWorkflow";
            accept.IsEnabled=setup||wf.ReadyToRun;
            accept.Click+=delegate{
                if(daily&&!WorkflowTime(time.Text)){
                    dialog.Feedback("Use 00:00 to 23:59.",time);
                    return;
                }
                finish(mode,daily?time.Text:"");
            };
        }
        return dialog.Dialog;
    }

    sealed class WorkflowReply { public bool ok {get;set;} public string message {get;set;} }
    async void WorkflowAction(string mode){
        var p=Current;
        if(editing||operating||p==null||p.IsDayRow||!p.IsWorkflow||p.workflow==null||p.workflow.kind!="once")return;
        var wf=displayedWorkflow;
        if(wf==null||wf.CurrentState=="running")return;
        if(mode=="configure"&&wf.saved!=null)wf=wf.WithVersion(wf.saved);
        var r=wf.runner;
        if(mode!="configure"&&r==null)return;
        editing=true;
        try{
            string action=null,value=null;
            Action<string,string> choose=(a,v)=>{action=a;value=v;};
            BuildWorkflowDialog(p,mode,choose,wf).ShowDialog();
            if(action=="editSchedule"){action=null;BuildWorkflowDialog(p,"schedule",choose,wf).ShowDialog();}
            if(action==null)return;
            if(action=="configure"){
                value=ChooseWorkflowScript(wf);
                if(!Has(value))return;
            }
            var input=new {id=p.id,action=action,script=action=="configure"?value:null,
                time=action=="schedule"?value:null,fingerprint=r==null?null:r.fingerprint};
            operating=true;w.IsEnabled=false;
            Text("Status",action=="run"?"Starting workflow…":"Saving workflow settings…");
            var result=await Task.Run(()=>Json().Deserialize<WorkflowReply>(Run("workflow",input)));
            if(!result.ok)throw new InvalidOperationException(result.message);
            if(action!="run")versionChoice=null;
            var updated=await Task.Run(()=>Json().Deserialize<View>(Run("status --all --sessions --json")));
            var row=updated.services.FirstOrDefault(q=>q.id==p.id);
            if(OnWorkflows&&row!=null&&!WorkflowMatch(row)){
                updating=true;workflowFilter.SelectedIndex=0;updating=false;
            }
            preferred=p.id;
            Apply(updated,false);
            Text("Status",result.message);
        }catch(Exception e){w.IsEnabled=true;Text("Status",e.Message);Error(e);}
        finally{w.IsEnabled=true;operating=false;editing=false;}
    }

    // Both dialogs keep the actions and any validation feedback in view at
    // small window heights. Only the form or list of sources scrolls.
    sealed class DialogSurface {
        static Brush BrushFor(string hex) {
            var brush = (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
            brush.Freeze();
            return brush;
        }
        static readonly Brush Ink=BrushFor("#182630"), Muted=BrushFor("#607080"),
            Line=BrushFor("#E1E7EB"), Canvas=BrushFor("#F5F7F9"), Accent=BrushFor("#12765F"),
            Warning=BrushFor("#995619"), Failure=BrushFor("#B33431");
        static readonly FontFamily Mono=new FontFamily("Cascadia Mono, Consolas");
        readonly Window board;
        public readonly Window Dialog;
        public readonly StackPanel Body=new StackPanel{Margin=new Thickness(25,2,25,20)};
        public readonly StackPanel Actions=new StackPanel{Orientation=Orientation.Horizontal};
        readonly TextBlock message=Caption("",13,Failure);
        TextBox invalid;

        static TextBlock Caption(string text,double size,Brush color,bool bold=false) {
            return new TextBlock{Text=text,Foreground=color,FontSize=size,TextWrapping=TextWrapping.Wrap,
                FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal,VerticalAlignment=VerticalAlignment.Center};
        }
        public DialogSurface(Window owner,string title,string hint,double width,double height) {
            board=owner;
            var layout=new DockPanel();
            Dialog=new Window{Title=title,Content=layout,Width=Math.Min(width,SystemParameters.WorkArea.Width-24),
                Height=Math.Min(height,SystemParameters.WorkArea.Height-32),MinWidth=440,MinHeight=400,
                FontFamily=owner.FontFamily,FontSize=14,Foreground=Ink,Background=Brushes.White,
                WindowStartupLocation=WindowStartupLocation.CenterOwner,UseLayoutRounding=true};
            if(owner.IsLoaded)Dialog.Owner=owner;
            TextOptions.SetTextFormattingMode(Dialog,TextFormattingMode.Display);
            var intro=new StackPanel{Margin=new Thickness(25,18,25,16)};
            intro.Children.Add(Caption(title,22,Ink,true));
            var lead=Caption(hint,13,Muted);
            lead.Margin=new Thickness(0,4,0,0);
            intro.Children.Add(lead);
            var header=new Border{Child=intro,BorderBrush=Line,BorderThickness=new Thickness(0,0,0,1)};
            DockPanel.SetDock(header,Dock.Top);
            layout.Children.Add(header);
            var bar=new DockPanel();
            DockPanel.SetDock(Actions,Dock.Right);
            bar.Children.Add(Actions);
            message.Name="InlineError";
            message.Margin=new Thickness(0,0,12,0);
            bar.Children.Add(message);
            var footer=new Border{Child=bar,Background=Canvas,Padding=new Thickness(25,13,25,13),
                BorderBrush=Line,BorderThickness=new Thickness(0,1,0,0)};
            DockPanel.SetDock(footer,Dock.Bottom);
            layout.Children.Add(footer);
            layout.Children.Add(new ScrollViewer{Content=Body,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});
        }
        public Button Action(string caption,bool primary=false) {
            var button=new Button{Content=caption,Style=(Style)board.FindResource(primary?"primary":"ghost"),
                Margin=new Thickness(6,0,0,0),Padding=new Thickness(16,7,16,7),VerticalAlignment=VerticalAlignment.Center};
            Actions.Children.Add(button);
            return button;
        }
        public void Feedback(string text,TextBox field=null) {
            if(invalid!=null)invalid.ClearValue(Control.BorderBrushProperty);
            message.Text=text;
            invalid=field;
            if(field==null)return;
            field.BorderBrush=Failure;
            field.Focus();
            field.BringIntoView();
        }
        public void Section(string title) {
            var heading=Caption(title,14,Accent,true);
            heading.Margin=new Thickness(0,16,0,0);
            Body.Children.Add(heading);
        }
        public void Field(Panel parent,string title,Control input) {
            var label=Caption(title,13,Ink,true);
            label.Margin=new Thickness(0,10,0,5);
            parent.Children.Add(label);
            AutomationProperties.SetLabeledBy(input,label);
            input.MinHeight=34;
            input.Style=board.TryFindResource(input.GetType()) as Style;
            parent.Children.Add(input);
        }
        public TextBox Input(string title,string text,int limit,bool multiline=false,bool code=false,Panel parent=null) {
            var box=new TextBox{Text=text??"",MaxLength=limit,AcceptsReturn=multiline,
                TextWrapping=multiline?TextWrapping.Wrap:TextWrapping.NoWrap,
                VerticalScrollBarVisibility=multiline?ScrollBarVisibility.Auto:ScrollBarVisibility.Disabled,
                MinLines=multiline?2:1,MaxHeight=multiline?106:38,Padding=new Thickness(9,6,9,6)};
            if(code){box.FontFamily=Mono;box.FontSize=13;}
            Field(parent??Body,title,box);
            box.TextChanged+=delegate{if(invalid==box)Feedback("");};
            return box;
        }
        public TextBox Selectable(string text,string label) {
            var box=new TextBox{Text=text??"",IsReadOnly=true,FontFamily=Mono,FontSize=12.5,
                TextWrapping=TextWrapping.Wrap,BorderThickness=new Thickness(0),Foreground=Muted,
                Background=Brushes.Transparent,Padding=new Thickness(0),Margin=new Thickness(0,5,0,0)};
            AutomationProperties.SetName(box,label);
            return box;
        }
        public void AddSource(Source source) {
            var row=new StackPanel();
            var title=new DockPanel();
            var color=source.status=="Connected"?Accent:source.status=="Catching up"?Muted:Warning;
            var status=Caption(source.status,13,color,true);
            status.Margin=new Thickness(12,0,0,0);
            status.MaxWidth=185;
            DockPanel.SetDock(status,Dock.Right);
            title.Children.Add(status);
            title.Children.Add(Caption(source.label,15,Ink,true));
            row.Children.Add(title);
            if(Has(source.coverage)) {
                var coverage=Caption(source.coverage,13,Muted);
                coverage.Margin=new Thickness(0,5,0,0);
                row.Children.Add(coverage);
            }
            row.Children.Add(Selectable(source.root,source.label+" history folder"));
            Body.Children.Add(new Border{Child=row,BorderBrush=Line,BorderThickness=new Thickness(0,0,0,1),
                Padding=new Thickness(0,14,0,14)});
        }
        public void ConnectionHelp(Action<string> connect) {
            Section("Connect another agent");
            var hint=Caption("Select an agent to scan its Windows history now. Choosing an existing connection refreshes it. Your index stays on this PC.",13,Muted);
            hint.Margin=new Thickness(0,5,0,10);
            Body.Children.Add(hint);
            var choices=new WrapPanel();
            Body.Children.Add(choices);
            foreach(var kind in new[]{"codex","claude","agy","folder"}){
                string id=kind;
                var button=new Button{Content=kind=="folder"?"Choose folder…":"Connect "+AgentTitle(kind),
                    Style=(Style)board.FindResource(typeof(Button)),Margin=new Thickness(0,1,7,5),Padding=new Thickness(11,7,11,7)};
                button.Click+=delegate{connect(id);};
                choices.Children.Add(button);
            }
            Body.Children.Add(Caption("For Ubuntu on WSL or a different location, choose the history folder.",13,Muted));
        }
    }

    Window BuildSourcesDialog(Action<string> connect=null) {
        var sources=view.sources;
        int active=sources.Count(s=>s.status=="Connected"||s.status=="Catching up");
        var panel=new DialogSurface(w,"History sources",active+" of "+sources.Length+
            " local folders connected. Service Board checks them every minute while open.",660,735);
        foreach(var source in sources)panel.AddSource(source);
        panel.Action("Agent access").Click+=delegate{BuildAgentSetup().ShowDialog();};
        panel.ConnectionHelp(kind=>{if(connect!=null){connect(kind);panel.Dialog.Close();}});
        panel.Action("Close").IsCancel=true;
        return panel.Dialog;
    }
    void ShowSources() {
        if(view==null||editing||operating)return;
        string kind=null;
        editing=true;
        try{BuildSourcesDialog(id=>kind=id).ShowDialog();}
        finally{editing=false;}
        if(kind!=null)ConnectAgent(kind);
    }

    Window BuildEditorDialog(Project existing) {
        bool add=existing==null;
        var p=existing??new Project{state="try"};
        var panel=new DialogSurface(w,add?"Add service":"Edit service",
            add?"Only a name is required. Saved services stay on this computer.":
                "Your changes stay on this computer and keep the original activity history.",600,795);
        var fields=new Dictionary<string,TextBox>();
        fields["name"]=panel.Input("Name",p.name,150);
        fields["name"].Name="ServiceName";
        fields["purpose"]=panel.Input("Purpose",p.purpose,600,true);
        panel.Section("Access");
        fields["url"]=panel.Input("Web address",p.url,2048,false,true);
        fields["url"].Name="ServiceUrl";
        fields["location"]=panel.Input("Working folder",p.location,2048,false,true);
        fields["start"]=panel.Input("Startup instructions · copy only",p.start,4096,true,true);
        panel.Section("Organization");
        fields["tags"]=panel.Input("Tags",p.tags,200);
        var status=new ComboBox{ItemsSource=new Dictionary<string,string>{
            {"using","In use"},{"indexed","Indexed"},{"try","To try"},{"found","Discovered"},{"archived","Archived"}},
            SelectedValuePath="Key",DisplayMemberPath="Value",SelectedValue=p.state??"found"};
        var pair=new Grid();
        pair.ColumnDefinitions.Add(new ColumnDefinition());
        pair.ColumnDefinitions.Add(new ColumnDefinition());
        var left=new StackPanel{Margin=new Thickness(0,0,8,0)};
        var right=new StackPanel{Margin=new Thickness(8,0,0,0)};
        Grid.SetColumn(right,1);
        pair.Children.Add(left);pair.Children.Add(right);panel.Body.Children.Add(pair);
        panel.Field(left,"Status",status);
        fields["review"]=panel.Input("Review date (YYYY-MM-DD)",p.review,10,false,false,right);
        fields["review"].Name="ReviewDate";
        panel.Action("Cancel").IsCancel=true;
        var save=panel.Action(add?"Add service":"Save changes",true);
        save.Name="SaveService";
        save.Click+=delegate{
            var data=fields.ToDictionary(item=>item.Key,item=>item.Value.Text.Trim());
            DateTime date;
            if(!Has(data["name"])){panel.Feedback("Enter a service name.",fields["name"]);return;}
            if(Has(data["url"])&&SafeLink(data["url"])==null){
                panel.Feedback("Use an HTTPS or localhost address without credentials.",fields["url"]);return;
            }
            if(Has(data["review"])&&!DateTime.TryParseExact(data["review"],"yyyy-MM-dd",
                    CultureInfo.InvariantCulture,DateTimeStyles.None,out date)){
                panel.Feedback("Use YYYY-MM-DD or clear the review date.",fields["review"]);return;
            }
            data["id"]=p.id;
            data["state"]=(string)status.SelectedValue??p.state;
            try {Save(data);panel.Dialog.Close();}
            catch(Exception e){panel.Feedback(e.Message);}
        };
        panel.Dialog.Loaded+=delegate{fields["name"].Focus();};
        return panel.Dialog;
    }
    void Editor(Project p) {
        editing=true;
        try {BuildEditorDialog(p).ShowDialog();}
        finally {editing=false;}
    }
}
