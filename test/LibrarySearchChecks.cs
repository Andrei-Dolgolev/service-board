using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    void LibrarySearchChecks(){
        var b=new Board();b.BuildWindow();b.CheckLibraryState();
    }
    void CheckLibraryState(){
        const string folder=@"D:\Demo\metrics";
        const string author="Codex Desktop";
        int y=DateTime.Today.Year;
        var app=Sample("Metrics dashboard","ready",author,folder,y);
        app.port=5173;app.url="http://127.0.0.1:5173/";app.start="npm run dev -- --port 5173";
        app.family="Dev server";
        var other=Sample("Weather preview","ready","Claude Code",@"D:\Demo\weather",y);
        other.port=8080;other.url="http://localhost:8080/";other.start="python -m http.server 8080";
        var output=Sample("articles.xml","artifact",author,folder,y);
        output.artifact=folder+@"\articles.xml";
        var wf=Sample("Newsletter archive","workflow",author,folder,y);
        wf.workflow=new WorkflowInfo{kind="once",scripts=new[]{folder+@"\publish.py"},outputs=new[]{output.artifact},
            state="completed",runner=new WorkflowRunner{script=folder+@"\publish.py",directory=folder}};
        var data=new View{services=new[]{app,other,wf,output},sources=new[]{new Source{status="Connected",label=author}}};
        states[app.id]=new LiveState{Port=5199,Running=true,Label="Running",Proof="fixture",Address="http://127.0.0.1:5199/"};
        states[other.id]=new LiveState{Port=8080,Running=true,Label="Running",Proof="fixture",Address=other.url};
        Apply(data,false);
        Preview(1270,882,"synthetic-live-port.png");
        foreach(string value in new[]{"5199","5173",":5199","127.0.0.1:5199"}){
            query.Text=value;
            if(list.Items.Count!=1||Current.id!=app.id||!Current.accessibleRow.Contains("5199")||
               !Current.accessibleRow.Contains("Running")||!Get<TextBlock>("LiveLabel").Text.Contains("5173"))
                throw new Exception("Live address or recorded port missing.");
        }
        query.Text="Metrics";
        if(!allMatches||list.Items.Count!=3)throw new Exception("A local service hid a workflow or output.");
        groupLinks[0].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        scope.Text=folder;
        provider.SelectedItem=provider.Items.Cast<SourceChoice>().Single(s=>s.Name==author);
        SelectDate(new DateTime(y,5,4));
        if(Btn("LiveOnly").Content.ToString()!="1 running")throw new Exception("Running count ignored scope");
        for(int i=0;i<2;i++){
            Btn("LiveOnly").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            if(list.Items.Count!=1||Current.id!=app.id||query.Text!="Metrics"||scope.Text!=folder||
               SelectedSource!=author||day==""||year.SelectedIndex==0||liveOnly!=(i==0))throw new Exception("Running lost active scope.");
            if(liveOnly){
                if(Get<StackPanel>("Calendar").Visibility!=Visibility.Collapsed)throw new Exception("Live calendar takes up space.");
                Preview(1270,882,"synthetic-live-scope.png");
                Preview(844,625,"synthetic-live-narrow.png");
                var ports=Get<TextBlock>("LiveLabel");
                if(ports.Text!="Live 5199\nSaved 5173"||ports.ActualHeight>40||
                   !System.Windows.Automation.AutomationProperties.GetName(ports).Contains("Recorded on port 5173"))
                    throw new Exception("Compact port summary should fit on two lines and keep both ports accessible.");
            }
        }
        ResetFilters();
        query.Text="articles.xml";
        if(!allMatches||filter.SelectedIndex!=-1||groupLinks[WorkflowSection].Visibility!=Visibility.Visible)
            throw new Exception("No cross-category hit");
        query.Clear();
        if(allMatches||filter.SelectedIndex!=0||category.Any(p=>p.IsWorkflow))throw new Exception("Clearing search did not restore Local services.");
        query.Text="articles.xml";
        filter.SelectedIndex=0;
        if(list.Items.Count!=0||!otherResults||allMatches)throw new Exception("Could not return to services.");
        Preview(1270,882,"synthetic-search-links.png");
        Btn("EmptyReset").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=2||list.Items.Groups.Count!=2||!allMatches)throw new Exception("Group search failed.");
        Preview(1270,882,"synthetic-library-search.png");
        groupLinks[WorkflowSection].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=1||Current.id!=wf.id||!OnWorkflows||query.Text!="articles.xml")throw new Exception("Cannot open workflow hits");
        workflowFilter.SelectedIndex=5;
        if(Get<StackPanel>("Calendar").Visibility!=Visibility.Collapsed||Current==null)throw new Exception("Ready to run missing");
        Preview(905,665,"synthetic-ready-narrow.png");
        ShowAllMatches();ResetFilters();
        if(allMatches||query.Text!=""||category.Any(p=>!p.IsWorkflow))throw new Exception("Reset did not restore category");
        var rss=ExampleDataset("Newsletter archive","RSS",output.artifact,3,"RSS",1);
        rss.id="feed-output";rss.dataset.workflowId=wf.id;rss.dataset.workflowName=wf.name;
        wf.purpose="Update the RSS feed.";app.name="Change feed";
        Section=0;
        Apply(new View{services=new[]{app,wf,rss},sources=data.sources},true);
        foreach(char c in "feed")query.Text+=c;
        if(!allMatches||list.Items.Count!=3||list.Items.Cast<Project>().Any(p=>String.IsNullOrEmpty(p.matchHint)||!p.accessibleRow.Contains(p.matchHint)))
            throw new Exception("Typing did not find and explain all matches.");
        Preview(1200,820,"synthetic-feed-results.png");
        query.Text="entries";
        if(!Current.matchHint.StartsWith("Purpose")||!Current.matchHint.Contains("entries"))
            throw new Exception("Purpose match did not explain the term.");
        query.Text="publish.py";
        if(!Current.matchHint.Contains("publish.py"))throw new Exception("Script match missing.");
        query.Text="feed";
        SelectSearchGroup(WorkflowSection);
        query.Text="rss";
        if(allMatches||!OnWorkflows||list.Items.Count!=1)throw new Exception("User-selected search scope changed.");
        SubmitSearch();
        if(!allMatches||list.Items.Count!=2)throw new Exception("Enter did not broaden a mixed query.");
        query.Clear();
        if(!OnWorkflows)throw new Exception("Clearing global search lost the category.");
        Console.WriteLine("Passed universal results, category links, status text, recorded and live ports, date entry, scoped running and adaptive calendar checks.");
    }
}
