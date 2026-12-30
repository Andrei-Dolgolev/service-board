// Test the native UI with disconnected synthetic fixtures. Never load a local index.
using System;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

partial class Board {
    static Project Sample(string title,string status,string agent,string folder,int year) {
        var date=new DateTime(year,5,4,13,28,0);
        var at=date.ToString("yyyy-MM-dd HH:mm");
        var events=status=="manual"?new Use[0]:new[]{new Use{time=date.Ticks,at=at,source=agent,status=status,
            location=folder,why="Preview the project",@ref="run.jsonl · 3 → 4"}};
        return new Project{id=title,name=title,status=status,state="found",uses=events,location=folder,
            evidence=new[]{new Evidence{source=agent}},count=events.Length,first=at,last=at,
            family=status=="artifact"?"Generated file":"Node server",purpose="Preview the project in a browser.",start="node server.js"};
    }
    static View SampleData() {
        var year=DateTime.Today.Year;
        const string app=@"D:\Samples\Atlas";
        const string files=@"D:\Samples\Studio";
        var rows=new[]{
            Sample("Atlas dashboard","dispatched","Codex Desktop",app,year),
            Sample("Library","ready","Claude Code",app,year-1),
            Sample("Local directory","process","Codex CLI",app,year-2),
            Sample("Research","manual","Manual",app,year),
            Sample("Poster.pdf","artifact","Studio agent",files,year-3),
            Sample("Render","script","Codex Work",files,year-4),
            Sample("HTTP response","contact","Health check",files,year-5),
            Sample("Sample tool","tool","MCP agent",files,year-6),
            Sample("Draft","attempt","Development",files,year-7),
            Sample("Archive","ready","Old agent",files,year-8),
            Sample("Style guide","opened","Codex Desktop",app,year),
            Sample("Recipe index","available","Codex Desktop",app,year)
        };
        rows[0].url="http://127.0.0.1:8123/";
        rows[4].artifact=files+@"\Exports\Poster.pdf";rows[4].start="python generate.py";
        rows[5].review="2000-01-01";rows[5].start="python render.py";
        rows[9].state="archived";
        rows[10].start=""; rows[10].family="Local app";
        rows[11].family="Verified launcher";
        foreach(var i in new[]{0,2}){
            var p=rows[i];
            var other=i==0?"Codex CLI":"Antigravity CLI · Ubuntu";
            var shared=Sample(p.name,p.status,other,app,i==0?year:year-2);
            p.uses=p.uses.Concat(shared.uses).ToArray();
            p.evidence=p.evidence.Concat(shared.evidence).ToArray();p.count=p.uses.Length;
        }
        return new View{services=rows,sources=new[]{new Source{status="Connected",label="Codex Work",root=app,
            coverage="5 sessions scanned, 2 without transcripts"}}};
    }
    void Preview(int width,int height,string file,Window dialog=null,bool docs=false) {
        var main=(FrameworkElement)(dialog??w).Content;
        main.Measure(new Size(width,height));
        main.Arrange(new Rect(0,0,width,height));main.UpdateLayout();
        if(dialog==null&&(query.ActualWidth<240||(InFeed?FeedScroll.ActualHeight:list.ActualHeight)<105))throw new Exception("Search or list clipped.");
        var canvas=new RenderTargetBitmap(width,height,96,96,PixelFormats.Pbgra32);
        var surface=new DrawingVisual();
        using(var render=surface.RenderOpen()) render.DrawRectangle((dialog??w).Background,null,new Rect(0,0,width,height));
        canvas.Render(surface);canvas.Render(main);
        var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(canvas));
        var folder=docs?Path.Combine(Root,"docs","images"):Path.Combine(Root,".local");
        Directory.CreateDirectory(folder);
        using(var dest=File.Create(Path.Combine(folder,file)))encoder.Save(dest);
    }
    static void CheckDialog(Window dialog) {
        var root=(FrameworkElement)dialog.Content;
        root.Measure(new Size(450,490));
        root.Arrange(new Rect(0,0,450,490));
        root.UpdateLayout();
        if(root.ActualWidth>451||root.ActualHeight>491)throw new Exception("Dialog overflows.");
        dialog.Close();
    }
    static StackPanel FormBody(Window dialog){
        return (StackPanel)((DockPanel)dialog.Content).Children.OfType<ScrollViewer>().Single().Content;
    }
    void GuideChecks(){
        var guide=BuildLibraryGuide();
        Preview(680,715,"synthetic-guide.png",guide);
        var rows=FormBody(guide).Children.OfType<DockPanel>().ToArray();
        var labels=rows.Select(r=>r.Children.OfType<TextBlock>().First().Text);
        if(!labels.SequenceEqual(filter.Items.Cast<SourceChoice>().Select(item=>item.Name))||
           filter.Items.Cast<SourceChoice>().Any(item=>item.Hint==item.Name||!Has(item.Hint)))
            throw new Exception("Sidebar and Library guide disagree.");
        CheckDialog(guide);
    }
    void WorkflowChecks(View data){
        const string folder=@"D:\Samples\Studio";
        int now=DateTime.Today.Year;
        var archive=Sample("Newsletter archive","workflow","Codex Desktop",folder,now);
        archive.workflow=new WorkflowInfo{kind="once",state="completed",lastSuccess=archive.last,recoveryIssue="No complete run found.",
            scripts=new[]{folder+@"\gather.py",folder+@"\publish.py"},
            outputs=new[]{folder+@"\reports\index.html",folder+@"\reports\articles.xml",folder+@"\reports\snapshot.zip"}};
        archive.family="Agent workflow";
        archive.purpose="Collect and summarize articles for the team newsletter.";
        archive.uses[0].why="Build report · publish.py · Completed";
        var pull=Sample("Collector","workflow","Codex Desktop",folder+@"\scripts",now-1);
        pull.uses[0].why="Collect data · gather.py · Completed";
        archive.uses=archive.uses.Concat(pull.uses).ToArray();
        var jobs=new[]{"scheduled","running","failed","incomplete"}.Select((status,index)=>{
            var task=Sample(new[]{"Daily reports","Backup library","Refresh catalog","Update images"}[index],
                "workflow","Task Scheduler",folder,now-1);
            task.family="Scheduled script";
            task.purpose=new[]{"Generate the daily summary.","Copy the reports to a backup folder.","Refresh product data from the catalog.","Resize product images."}[index];
            task.workflow=new WorkflowInfo{kind="scheduled",scheduler="Task Scheduler",state=status,schedule="Daily at 08:00",scripts=new[]{folder+@"\run.ps1"}};
            if(index==0)task.uses=new Use[0];
            return task;
        }).ToArray();
        var all=new View{services=data.services.Concat(new[]{archive}).Concat(jobs).ToArray(),sources=data.sources,
            scheduleChecks=new[]{new ScheduleCheck{name="Task Scheduler",status="Checked",count=4}}};
        Section=0;ResetFilters();Apply(all,true);
        if(Current.IsWorkflow||workflowFilter.Visibility==Visibility.Visible)throw new Exception("Workflow changed default services.");
        Section=WorkflowSection;
        if(Current==null||Current.id!=archive.id||Current.visible.Length!=2||list.Items.Count!=5||Current.CanRun||
            !Get<TextBlock>("Count").Text.Contains("4 scheduled")||
            new[]{"LivePanel","RunService","StopService","RestartService","Edit","Remind","RecipeBox"}.Any(k=>Get<FrameworkElement>(k).Visibility==Visibility.Visible))
            throw new Exception("Workflow grouping, isolation or read-only details failed.");
        if(Get<StackPanel>("WorkflowFiles").Children.OfType<DockPanel>().SelectMany(r=>r.Children.OfType<Button>()).Count(b=>b.Content!=null)!=2)
            throw new Exception("Scripts or unknown outputs received an Open button.");
        foreach(var path in new[]{@"C:\x\outside.cmd",@"C:\x\..\bad.html",@"C:\x\bad.lnk",@"\\server\file.html","https://example.test/a.html",@"C:\x\a.pdf:bad.txt"})
            if(OutputAction(WorkflowPath(path))!=null)throw new Exception("Unsafe workflow path accepted.");
        Preview(1134,870,"synthetic-workflows.png");
        if(Btn("WorkflowRun").Visibility!=Visibility.Collapsed||Btn("WorkflowSchedule").Visibility!=Visibility.Collapsed||
            Btn("WorkflowSetup").Content.ToString()!="Set up run"||!Get<TextBlock>("WorkflowTimes").Text.Contains(archive.workflow.recoveryIssue))
            throw new Exception("Discovered history became runnable without a trusted script.");
        Action<string,string> noAction=(action,value)=>{throw new Exception("Unexpected action "+action);};
        CheckDialog(BuildWorkflowDialog(archive,"configure",noAction));
        query.Text="articles.xml";
        if(list.Items.Count!=1||Current.id!=archive.id)throw new Exception("Output search failed.");
        query.Text="gather.py";
        if(list.Items.Count!=1||Current.id!=archive.id)throw new Exception("Script search failed.");
        query.Clear();
        foreach(int i in new[]{1,2,3,4}){
            workflowFilter.SelectedIndex=i;
            if(list.Items.Count!=new[]{5,1,4,1,2}[i])throw new Exception("Workflow status filter failed: "+i);
        }
        Preview(844,625,"synthetic-workflows-small.png");
        workflowFilter.SelectedIndex=2;
        Apply(all,true);
        if(list.Items.Count!=4||workflowFilter.SelectedIndex!=2)throw new Exception("Scan lost scheduled filter.");
        list.SelectedItem=list.Items.Cast<Project>().Single(p=>p.visible.Length==0);
        if(Current.month!="No run recorded"||Current.agentText!="Task Scheduler")throw new Exception("Undated schedule got an invented run.");
        if(Get<WrapPanel>("WorkflowActions").Visibility==Visibility.Visible)
            throw new Exception("External scheduler definitions must remain read-only.");
        year.SelectedIndex=1;
        if(list.Items.Cast<Project>().Any(p=>p.visible.Length==0))throw new Exception("Date filter included unknown dates.");
        ResetFilters();
        CheckDialog(BuildSchedulesDialog());
        var runner=archive.workflow.runner=new WorkflowRunner{
            script=folder+@"\automation\refresh.py",directory=folder+@"\automation",interpreter=@"C:\Tools\Python\python.exe",
            last=archive.last,state="completed",message="Updated the newsletter with 15 new items.",
            schedule="09:30",next=now+"-05-05 09:30",timerEnabled=true,fingerprint=new string('b',64)};
        Apply(all,false);
        query.Text="refresh.py";
        if(Current==null||Current.id!=archive.id||!Btn("WorkflowRun").IsEnabled||!Btn("WorkflowSchedule").IsEnabled||
            Btn("WorkflowSchedule").Content.ToString()!="Edit schedule"||!Get<TextBlock>("WorkflowTimes").Text.Contains(runner.message)||
            !Get<TextBlock>("WorkflowTimes").Text.Contains(runner.next)||!Get<TextBlock>("WorkflowState").Text.Contains("09:30"))
            throw new Exception("Run controls or daily timing failed.");
        Preview(1134,870,"synthetic-runnable.png");
        var schedule=BuildWorkflowDialog(archive,"schedule",noAction);
        Preview(580,585,"synthetic-schedule.png",schedule);
        CheckDialog(schedule);
        CheckDialog(BuildWorkflowDialog(archive,"run",noAction));
        CheckDialog(BuildWorkflowDialog(archive,"configure",noAction));
        workflowFilter.SelectedIndex=2;
        if(list.Items.Count!=1)throw new Exception("Managed schedule disappeared.");
        workflowFilter.SelectedIndex=1;
        if(list.Items.Count!=0)throw new Exception("Managed schedule also counted as one-time.");
        runner.state="running";
        workflowFilter.SelectedIndex=3;
        if(list.Items.Count!=1||Btn("WorkflowRun").IsEnabled||Btn("WorkflowSetup").IsEnabled||Btn("WorkflowSchedule").IsEnabled)
            throw new Exception("Duplicate workflow start possible.");
        runner.state="failed";
        workflowFilter.SelectedIndex=4;
        if(list.Items.Count!=1||!Btn("WorkflowRun").IsEnabled)throw new Exception("Failed job missing or unable to retry.");
        runner.problem="File changed.";
        Apply(all,true);
        if(Btn("WorkflowRun").IsEnabled||!Btn("WorkflowSchedule").IsEnabled||!Get<TextBlock>("WorkflowTimes").Text.Contains(runner.problem))
            throw new Exception("Changed script can run or schedule cannot be removed.");
        runner.timerEnabled=false;
        runner.problem=runner.timerIssue="Disabled in Windows.";
        Apply(all,true);
        if(!Btn("WorkflowRun").IsEnabled||!Btn("WorkflowSchedule").IsEnabled)
            throw new Exception("A disabled timer blocked an independent manual run.");
        if(!Json().Deserialize<WorkflowReply>("{\"ok\":true,\"message\":\"Connected\"}").ok)
            throw new Exception("Cannot deserialize workflow response.");
        if(!WorkflowTime("00:00")||!WorkflowTime("23:59")||WorkflowTime("24:00")||WorkflowTime("20:60")||WorkflowTime("09:30\n"))
            throw new Exception("Invalid daily time.");
        var id=new string('a',32);
        if(DailyCommand(new[]{"--workflow-run",id,runner.fingerprint})!="workflow-daily "+id+" "+runner.fingerprint)
            throw new Exception("Valid headless launch refused.");
        foreach(var args in new[]{new[]{"--workflow-run"},new[]{"--workflow-run",id+" ",runner.fingerprint},
            new[]{"--workflow-run",id,runner.fingerprint+"\n"},new[]{"--workflow-run",id,runner.fingerprint,"--bad"}}){
            try{DailyCommand(args);throw new Exception("Invalid headless launch accepted.");}catch(ArgumentException){}
        }
        ResetFilters();
        var recovered=archive.workflow.runner=new WorkflowRunner{
            recovered=true,provenance="Codex Desktop · "+archive.last,directory=folder,fingerprint=new string('a',64),
            commands=new[]{@"python gather.py --limit 40",@"python publish.py --output reports\articles.xml"}};
        Apply(all,false);
        workflowFilter.SelectedIndex=5;
        if(list.Items.Count!=1||Current.id!=archive.id||!Btn("WorkflowRun").IsEnabled||!Btn("WorkflowSchedule").IsEnabled||
           !Get<TextBlock>("WorkflowTimes").Text.Contains("2 recovered steps")||!Get<TextBlock>("WorkflowTimes").Text.Contains(recovered.provenance))
            throw new Exception("Run controls missing for recovered steps.");
        Preview(1134,870,"synthetic-recovered.png");
        foreach(string mode in new[]{"run","schedule","configure"}){
            var review=BuildWorkflowDialog(archive,mode,noAction);
            var body=FormBody(review);
            if(!body.Children.OfType<TextBox>().Where(b=>b.Name.StartsWith("RecoveredStep")&&b.IsReadOnly)
                   .Select(b=>b.Text).SequenceEqual(recovered.commands)||
                body.Children.OfType<Button>().Any(b=>b.Name=="UnlinkWorkflow")||
                !body.Children.OfType<TextBox>().Any(b=>b.Text==folder)||
                !body.Children.OfType<TextBlock>().Any(b=>b.Text.Contains(recovered.provenance)))
                throw new Exception("Recovered step order, folder or provenance missing.");
            if(mode=="run")Preview(675,590,"synthetic-recovery-review.png",review);
            CheckDialog(review);
        }
        var older=new WorkflowRunner{
            recovered=true,provenance="Codex Desktop · "+pull.last,directory=folder,fingerprint=new string('d',64),
            commands=new[]{@"python gather.py --limit 12",@"python publish.py --output reports\earlier.xml"}};
        var recentVersion=new WorkflowVersion{at=archive.last,source="Codex Desktop",times=new[]{archive.uses[0].time},
            outputs=archive.workflow.outputs,runner=recovered};
        var olderVersion=new WorkflowVersion{at=pull.last,source="Codex Desktop",times=new[]{pull.uses[0].time},
            refs=new[]{pull.uses[0].@ref},outputs=new[]{folder+@"\reports\earlier.xml"},runner=older};
        archive.workflow.versions=new[]{recentVersion,olderVersion};
        var versions=Get<ComboBox>("WorkflowVersionPicker");
        archive.workflow.outputs=recentVersion.outputs.Concat(olderVersion.outputs).ToArray();
        string originalDate=olderVersion.at;
        olderVersion.at=recentVersion.at;
        Apply(all,false);
        if(olderVersion.Caption==recentVersion.Caption||!olderVersion.Caption.Contains("Attempt"))
            throw new Exception("Two runs in the same minute need distinct labels.");
        olderVersion.at=originalDate;
        Apply(all,false);
        var rediscovered=new RediscoverView(this);
        rediscovered.Order.SelectedIndex=1;
        rediscovered.Find.Text="earlier.xml";
        var olderRow=FormBody(rediscovered.Dialog).Children.OfType<StackPanel>().Last().Children.OfType<Border>().Single();
        Descendant<Button>(olderRow).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!rediscoverBack||displayedWorkflow.runner!=older||versions.SelectedItem!=olderVersion)
            throw new Exception("Rediscover opened steps from a different run.");
        var back=new RediscoverView(this);
        if(back.Order.SelectedIndex!=1||back.Find.Text!="earlier.xml"||back.Results.Single().Key!=rediscover.Key)
            throw new Exception("Rediscover lost its query, order or selection.");
        Preview(785,705,"synthetic-rediscover-return.png",back.Dialog);
        back.Dialog.Close();
        rediscoverBack=false;Show("BackToActivity",false);
        workflowFilter.SelectedIndex=5; // Rediscover opens unfiltered details. Resume the Ready to run test.
        foreach(string term in new[]{"earlier.xml","--limit 12"}){
            query.Text=term;
            if(Current==null||Current.visible.Length!=1||displayedWorkflow.runner!=older||versions.SelectedItem!=olderVersion)
                throw new Exception("Search selected the wrong historical commands for "+term);
            day=recentVersion.Date;Refilter();
            if(list.Items.Count!=0)throw new Exception("Historical match leaked onto a different date.");
            day="";Refilter();
        }
        query.Text="articles.xml --limit 12";
        if(list.Items.Count!=0)throw new Exception("Combined search terms matched across versions.");
        query.Text="--limit 40";
        if(Current==null||Current.visible.Length!=1||displayedWorkflow.runner!=recovered)
            throw new Exception("Latest commands leaked into a historical run.");
        query.Clear();
        day=pull.last.Substring(0,10);
        Apply(all,false);
        if(Current==null||Current.workflow.runner!=older||displayedWorkflow.runner!=older||
           versions.SelectedItem!=olderVersion||Get<TextBlock>("WorkflowNotice").Visibility==Visibility.Visible||
           Btn("WorkflowRun").Content.ToString()!="Review 2 steps…"||
           !Get<StackPanel>("WorkflowFiles").Children.OfType<DockPanel>().Any(r=>r.ToolTip.ToString().EndsWith("earlier.xml")))
            throw new Exception("Selecting a day did not select that day's workflow steps.");
        Preview(1134,870,"synthetic-version.png");
        foreach(var mode in new[]{"run","schedule"}){
            var check=BuildWorkflowDialog(Current,mode,noAction,displayedWorkflow);
            if(!check.Title.Contains("2 steps on Windows")||!FormBody(check).Children.OfType<TextBox>()
                .Where(b=>b.Name.StartsWith("RecoveredStep")).Select(b=>b.Text).SequenceEqual(older.commands))
                throw new Exception("Wrong workflow version reviewed for "+mode);
            if(mode=="run")Preview(675,590,"synthetic-version-review.png",check);
            CheckDialog(check);
        }
        versions.SelectedItem=recentVersion;
        var notice=Get<TextBlock>("WorkflowNotice");
        if(displayedWorkflow.runner!=recovered||notice.Visibility!=Visibility.Visible||
           !notice.Text.Contains(olderVersion.Date)||!notice.Text.Contains(recentVersion.Date))
            throw new Exception("Selecting a different version obscured the date mismatch.");
        Preview(1134,870,"synthetic-version-warning.png");
        Apply(all,true);
        if(displayedWorkflow.runner!=recovered)throw new Exception("Scan lost the explicit selection.");
        versions.SelectedItem=olderVersion;
        olderVersion.runner=null;
        olderVersion.issue="No complete steps for that date.";
        Apply(all,true);
        if(list.Items.Count!=0)throw new Exception("Unavailable date was silently replaced with a newer version.");
        workflowFilter.SelectedIndex=0;
        if(displayedWorkflow.runner!=null||Btn("WorkflowRun").IsEnabled||Btn("WorkflowSchedule").IsEnabled)
            throw new Exception("Stale selected version remains actionable after refresh.");
        ResetFilters();
        day=olderVersion.Date;Refilter();
        if(displayedWorkflow.runner!=null||!Get<TextBlock>("WorkflowTimes").Text.Contains(olderVersion.issue))
            throw new Exception("An incomplete date lost its explanation.");
        versions.SelectedItem=recentVersion;
        if(displayedWorkflow.runner!=recovered||notice.Visibility!=Visibility.Visible)
            throw new Exception("Explicitly selecting a complete version failed.");
        olderVersion.runner=older;olderVersion.issue=null;
        archive.workflow.runner=runner;
        ResetFilters();Apply(all,true);
        if(displayedWorkflow.runner!=runner||!displayedWorkflow.selected.saved)
            throw new Exception("A recovered version replaced a saved schedule.");
        versions.SelectedItem=olderVersion;
        if(displayedWorkflow.runner!=older||Btn("WorkflowSchedule").Visibility==Visibility.Visible||
           !Btn("WorkflowRun").IsEnabled||archive.workflow.runner!=runner)
            throw new Exception("Choosing a historical version changed the scheduled plan.");
        var receipt=new Use{at=archive.last,source="Service Board",fingerprint=older.fingerprint};
        if(archive.workflow.ForHistory(new[]{receipt},"").runner!=older||
           !archive.workflow.SearchPlan(receipt).Contains("earlier.xml")||archive.workflow.SearchPlan(receipt).Contains("articles.xml"))
            throw new Exception("Receipt does not resolve the reviewed version.");
        archive.workflow.runner=recovered;
        archive.workflow.versions=null;
        versionChoice=null;
        workflowFilter.SelectedIndex=5;
        recovered.commands=Enumerable.Range(1,15).Select(i=>"python batch.py --step "+i).ToArray();
        CheckDialog(BuildWorkflowDialog(archive,"schedule",noAction));
        recovered.commands=null;
        Apply(all,true);
        if(list.Items.Count!=0)throw new Exception("Incomplete step list offered as ready.");
        workflowFilter.SelectedIndex=0;
        if(Btn("WorkflowRun").IsEnabled||Btn("WorkflowSchedule").IsEnabled)
            throw new Exception("Incomplete step list can run.");
        ResetFilters();
        var noRuns=new View{services=jobs.Take(1).ToArray(),sources=data.sources};
        Apply(noRuns,true);
        if(list.Items.Count!=1||Filtered||workflowFilter.SelectedIndex!=0)throw new Exception("Schedule without run history disappeared.");
        Section=0;Apply(data,true);
        Console.WriteLine("Passed workflow search, recovered steps, daily scheduling, script confirmations and headless argument checks.");
    }
    void WorkspaceChecks(View data){
        filter.SelectedIndex=0;
        ResetFilters();
        var yearNow=DateTime.Today.Year;
        scope.Text=Current.location;Refilter();
        if(!HasFolder||children.Visibility!=Visibility.Visible)throw new Exception("Folder controls did not expand.");
        ResetFilters();
        if(HasFolder||children.Visibility==Visibility.Visible)throw new Exception("Folder reset failed.");
        query.Text="directory";
        if(list.Items.Count!=1||!Get<TextBlock>("ActivityTitle").Text.StartsWith((yearNow-2).ToString()))
            throw new Exception("Calendar year did not follow matching results.");
        Btn("ClearQuery").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(query.Text!="")throw new Exception("Failed to clear query.");
        sort.SelectedIndex=1;
        if(Current.visible.Length!=2||list.Items.Groups!=null)throw new Exception("Most used order failed.");
        sort.SelectedIndex=2;
        if(Current.title!="Atlas dashboard")throw new Exception("Name sort failed.");
        sort.SelectedIndex=0;
        var id=Current.id;
        Btn("Pin").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Section=7;
        if(list.Items.Count!=1||Current.id!=id||!Current.pinned)throw new Exception("Pinned item missing.");
        Btn("Pin").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=0||pins.Count!=0)throw new Exception("Unpin in pinned view failed.");
        Btn("EmptyReset").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(filter.SelectedIndex!=0)throw new Exception("Empty view exit failed.");
        Get<Expander>("Proof").IsExpanded=true;
        Apply(data,true);
        if(!Get<Expander>("Proof").IsExpanded)throw new Exception("Refresh closed the selected evidence.");
        query.Text="previous service";
        string[] ids={"Local directory","Recipe index","Library","Atlas dashboard"};
        ShowRecall(queryVersion,new RecallResult{ids=ids});
        if(!list.Items.Cast<Project>().Select(p=>p.id).SequenceEqual(ids)||list.Items.Groups!=null)
            throw new Exception("Funes result ordering or coverage changed across months.");
        Btn("Reset").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(Filtered||recallIds!=null)throw new Exception("Could not clear semantic filters.");
        var cal=Get<StackPanel>("Calendar");
        var was=cal.Visibility;
        Btn("Collapse").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(cal.Visibility==was)throw new Exception("Calendar toggle failed.");
        Btn("Collapse").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(cal.Visibility!=was)throw new Exception("Calendar restore failed.");
        var original=Current;
        var example=Sample("Demo preview","ready","Codex Desktop",@"D:\Demo",yearNow);
        example.start="python -m http.server 8765 --bind 127.0.0.1";example.port=8765;
        bool launched=false;
        CheckDialog(BuildRunDialog(example,8766,p=>launched=true));
        var outside=new LiveState{Running=true,Pid=100,Port=8765,Label="Running",Proof="test"};
        example.live=outside;
        LiveDetails(example);
        if(Btn("StopService").Visibility!=Visibility.Visible||Btn("RestartService").Visibility!=Visibility.Visible||
            Btn("RunService").Visibility==Visibility.Visible)throw new Exception("Missing verified external controls.");
        CheckDialog(BuildChangeDialog(example,outside,true,()=>launched=true));
        CheckDialog(BuildChangeDialog(example,outside,false,()=>launched=true));
        if(launched)throw new Exception("Opening or closing a dialog performed an operation.");
        states[original.id]=new LiveState{Running=true,Pid=100,Port=8123,Label="Running",Address=original.url};
        AttachLive();Refilter();
        Btn("LiveOnly").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=1||Current.id!=original.id||Btn("StopService").Visibility==Visibility.Visible)
            throw new Exception("External owner was not isolated");
        Btn("LiveOnly").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        states[original.id].Owned=true;Refilter();
        if(Btn("StopService").Visibility!=Visibility.Visible)throw new Exception("Cannot stop owned service.");
        states.Clear();AttachLive();Refilter();
        var oldTag=detailsKey;
        if(!Has(oldTag))throw new Exception("Expected current service details.");
        CheckDialog(BuildEditorDialog(null));CheckDialog(BuildEditorDialog(Current));CheckDialog(BuildSourcesDialog());
        Console.WriteLine("Passed pins, reset, year, sort, Funes ranking, refresh, calendar and dialog layout checks.");
    }
    public void TestView(){
        BuildWindow();
        OnboardingChecks();LibrarySearchChecks();DatasetExplorerChecks();DatasetChecks();ActivityChecks();
        var viewData=SampleData();
        Apply(viewData,true);
        Preview(1134,870,"synthetic-board.png");
        if(list.Items.Cast<Project>().Any(p=>Category(p)!=0))throw new Exception("Non-local activity on startup.");
        Console.WriteLine(Get<TextBlock>("Count").Text);
        if(Btn("More").Visibility==Visibility.Visible){
            int before=list.Items.Count;
            Btn("More").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            if(before>=list.Items.Count)throw new Exception("Pagination failed.");
        }
        var target=list.Items.Cast<Project>().FirstOrDefault(p=>Has(p.location));
        if(target!=null){
            scope.Text=target.location;Refilter();
            if(list.Items.Count==0||list.Items.Cast<Project>().Any(p=>!InScope(p.location)))throw new Exception("Path isolation failed.");
            Btn("ResetPath").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        }
        scope.Text=@"C:\Dev\App";children.IsChecked=true;
        if(!InScope("/mnt/c/dev/app")||!InScope(@"C:\DEV\app\web")||InScope(@"C:\Dev\App2"))throw new Exception("Folder boundaries.");
        children.IsChecked=false;
        if(InScope(@"C:\DEV\app\web"))throw new Exception("Exact path filter.");
        scope.Text=AllFolders;children.IsChecked=true;Refilter();
        Console.WriteLine("Passed monthly timeline, paging and path filters.");
        var uses=viewData.services.Where(p=>Category(p)==0).SelectMany(x=>x.uses).Where(x=>x.at.Length>=10).ToArray();
        if(uses.Length>0){
        var when=uses[0].at.Substring(0,10);
        year.SelectedItem=when.Substring(0,4);
        var grid=(Grid)Get<StackPanel>("Calendar").Children[0];
        var cell=grid.Children.OfType<Button>().Single(b=>(int)b.Tag==DateTime.Parse(when).DayOfYear-1);
        cell.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(day!=when||list.Items.Count==0||list.Items.Cast<Project>().SelectMany(p=>p.visible).Any(u=>!u.at.StartsWith(when)))throw new Exception("Date filter failed.");
        Btn("ClearDate").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(day!="")throw new Exception("Clear date failed.");
        var copy=uses[0].at;
        uses[0].at="2024-02-29 12:00";
        Apply(viewData,true);
        year.SelectedItem="2024";
        if(grid.Children.OfType<Button>().Count()!=366 || list.Items.Count==0) throw new Exception("Leap year unavailable");
        uses[0].at=copy;
        year.SelectedIndex=0;
        Apply(viewData,true);
        }
        for(int i=0;i<7;i++){
            Section=i;
            if(list.Items.Cast<Project>().Any(p=>i==5?!p.Due:Category(p)!=i))throw new Exception("Mixed activity categories");
            if(list.Items.Count==0)throw new Exception("Empty category "+i);
        }
        query.Text="no-match__for-this-token";
        if(list.Items.Count!=0) throw new Exception("Search filter failed");
        Console.WriteLine("Passed calendar, yearly filtering, category and literal search checks.");
        query.Clear();filter.SelectedIndex=0;
        if(!Get<TextBlock>("Tag").Text.StartsWith("Launch command succeeded") ||
           !Get<TextBlock>("Count").Text.StartsWith("6 items") ||
           !SourceSummary(viewData.sources[0]).Contains("2 without transcripts"))throw new Exception("Dispatch status, counts or coverage missing.");
        if(provider.Items.Cast<SourceChoice>().Any(o=>o.Name=="MCP agent")||scope.Items.Contains(@"D:\Samples\Studio")||
           year.Items.Contains((DateTime.Today.Year-6).ToString()))throw new Exception("Other categories leaked into menus.");
        Preview(844,625,"synthetic-sources.png");
        Func<string,SourceChoice> choice=key=>provider.Items.Cast<SourceChoice>().Single(s=>s.Name==key);
        if(choice("").Count!=6||choice("Codex Desktop").Count!=3||choice("Codex CLI").Count!=2||
           Current.agentText!="Codex Desktop +1"||!Current.subtitle.Contains("Codex CLI")||
           !Current.activityText.EndsWith("2 events"))throw new Exception("Distinct service or mixed agent count failed.");
        provider.SelectedItem=choice("Codex Desktop");
        if(!Get<TextBlock>("Dates").Text.StartsWith("Codex Desktop")||!Get<TextBlock>("Dates").Text.EndsWith("1 total"))
            throw new Exception("Details counted a launch from a different client.");
        if(list.Items.Count!=3||list.Items.Cast<Project>().Any(p=>p.visible.Any(u=>u.source!="Codex Desktop"))||
           !Get<TextBlock>("ActivityTitle").Text.Contains("3 events"))throw new Exception("Desktop isolation failed.");
        foreach(var label in new[]{"Local app used","Launcher returned local URL"}){
            list.SelectedItem=list.Items.Cast<Project>().First(p=>Label(p.status)==label);
            if(!Get<TextBlock>("Tag").Text.StartsWith(label)||Btn("Link").Visibility!=Visibility.Collapsed)
                throw new Exception("Portless app status was not shown.");
        }
        query.Text="Atlas dashboard";
        if(choice("").Count!=1||choice("Codex CLI").Count!=1||choice("Claude Code").Count!=0)
            throw new Exception("Search didn't narrow source totals.");
        query.Clear();
        provider.SelectedItem=choice("Codex CLI");
        year.SelectedItem=(DateTime.Today.Year-2).ToString();
        if(choice("").Count!=1||choice("Codex Desktop").Count!=0||list.Items.Count!=1||!Current.subtitle.Contains("Codex CLI"))
            throw new Exception("Year and agent filters failed.");
        Apply(viewData,true);
        if(SelectedSource!="Codex CLI"||list.Items.Count!=1)throw new Exception("Refresh lost the agent filter.");
        year.SelectedIndex=0;
        provider.SelectedIndex=0;
        Console.WriteLine("Passed per-source counts, Desktop vs CLI isolation and portless app checks.");
        filter.SelectedIndex=1;
        if(Current.status!="artifact"||Get<TextBlock>("Artifact").Text!=Current.artifact||
           Get<StackPanel>("ArtifactBox").Visibility!=Visibility.Visible||Btn("Link").Visibility!=Visibility.Collapsed)
            throw new Exception("Artifact details are incomplete.");
        Preview(844,625,"synthetic-narrow.png");
        provider.SelectedItem=choice("Studio agent");
        scope.Text=Current.location;
        year.SelectedItem=(DateTime.Today.Year-3).ToString();
        query.Text="semantic query";
        if(list.Items.Count!=0)throw new Exception("Unexpected literal match.");
        int version=queryVersion;
        ShowRecall(version,new RecallResult{ids=new[]{"Poster.pdf","Render","Sample tool"}});
        if(list.Items.Count!=1||Current.name!="Poster.pdf"||year.SelectedIndex==0||
            scope.Text!=Current.location||provider.SelectedIndex==0)throw new Exception("Funes changed active filters.");
        query.Text="Exports";
        ShowRecall(version,new RecallResult{ids=new string[0]});
        if(recallIds!=null||list.Items.Count!=1)throw new Exception("Stale Funes result overrode typed search.");
        ShowRecall(queryVersion,new RecallResult{error="Unavailable"});
        if(list.Items.Count!=1||Get<TextBlock>("SearchStatus").Visibility!=Visibility.Visible)
            throw new Exception("Funes failure did not preserve literal search.");
        filter.SelectedIndex=0;
        if(scope.Text!=AllFolders||provider.SelectedIndex!=0||year.SelectedIndex!=0)throw new Exception("Stale dropdown selections.");
        Console.WriteLine("Passed synthetic Funes, artifact, source coverage and menu isolation checks.");
        WorkspaceChecks(viewData);
        GuideChecks();
        WorkflowChecks(viewData);
    }
}
class BoardViewTest {
    [STAThread] public static void Main(string[] args){
        try {
            if(args.Contains("--screenshots"))new Board().Demo();
            else if(args.Contains("--recall")||args.Contains("--mixed"))new Board().TestRetrieval(args.Contains("--mixed"));
            else new Board().TestView();
        }
        catch(Exception e){Console.Error.WriteLine(e);Environment.ExitCode=1;}
    }
}
