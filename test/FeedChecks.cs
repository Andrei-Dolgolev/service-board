using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    void FeedChecks(){
        const string folder=@"D:\Demo\newsletter",codex="Codex Desktop",claude="Claude Code";
        var when=new DateTime(2026,5,4,15,30,0);
        var app=Sample("Newsletter dashboard","ready",codex,folder,when.Year);
        var job=Sample("Publish digest","workflow",codex,folder,when.Year);
        app.port=5173;app.url="http://127.0.0.1:5173/";app.family="Dev server";app.start="npm run dev -- --port 5173";
        app.purpose="Preview this week's newsletter before publication.";
        states[app.id]=new LiveState{Port=5173,Label="Stopped",Note="No listener on port 5173."};
        job.workflow=new WorkflowInfo{kind="once",state="completed",scripts=new[]{folder+@"\publish.py"}};
        job.family="Workflow";job.start="";job.workflow.outputs=new[]{folder+@"\articles.xml",folder+@"\index.html"};
        var launch=ActivityUse(app,when,codex,"Launched a preview");
        var check=ActivityUse(app,when.AddMinutes(-5),claude,"Checked the preview");
        var run=ActivityUse(job,when.AddHours(-1),codex,"publish.py · Completed");
        var previous=ActivityUse(app,when.AddDays(-1),codex,"Started a preview");
        foreach(var u in new[]{launch,run,previous}){
            u.sessionKind="codex";u.sessionKey=new string('a',32);
            u.sessionId="00000000-0000-4000-8000-000000000001";
        }
        check.sessionKind="claude";check.sessionKey=new string('a',32);
        check.sessionId="00000000-0000-4000-8000-000000000002";
        ActivityHistory(app,launch,check,previous);
        ActivityHistory(job,run);
        var items=new List<Project>{app,job};
        for(int i=1;i<=52;i++){
            string label="Report "+i.ToString("D2");
            var p=ExampleDataset(label,"SQLite",folder+"\\"+label+".sqlite",4,"SQLite",1);
            var use=ActivityUse(p,when.AddMinutes(2),codex,"Mentioned in a completed command");
            use.sessionKind="codex";use.sessionKey=new string('b',32);
            use.sessionId="00000000-0000-4000-8000-000000000003";
            ActivityHistory(p,use);items.Add(p);
        }
        var input=new View{services=items.ToArray(),sources=new[]{
            new Source{status="Connected",kind="codex",label="Codex"},
            new Source{status="Connected",kind="claude",label=claude}}};
        Apply(input,false);Layout(1270,882);Section=ActivitySection;
        Func<FeedLine[]> lines=()=>feedRows.Items.Cast<FeedLine>().ToArray();
        Action<string,int,int> capture=(name,width,height)=>{
            Layout(width,height);Preview(width,height,"synthetic-"+name+".png");
        };
        capture("timeline",1270,882);
        if(lines().Count(r=>r.Kind=="Action")!=3||!lines().Any(r=>r.Title=="Mentioned 52 datasets")||
            !lines().Any(r=>r.Meta!=null&&r.Meta.Contains(claude)&&r.Meta.Contains(codex)))
            throw new Exception("Daily summaries must group mentions and show both agents.");
        if(SessionRecords(app,launch).Length!=3||SessionRecords(app,check).Length!=1||
           SessionRecords(app,new Use()).Length!=1||CodexSessionLink(check)!=null||CodexSessionLink(launch)==null)
            throw new Exception("Session inspector lost cross-day history or combined unrelated origins.");
        var inspector=BuildOriginalSession(app,launch);
        Preview(786,705,"synthetic-session.png",inspector);inspector.Close();
        query.Text="Report 52";
        if(!lines().Any(r=>r.Kind=="Event"&&r.Title.Contains("52")))throw new Exception("Search failed to reveal a hidden file.");
        query.Clear();
        SelectDate(when);
        var group=lines().Single(r=>r.Kind=="Action"&&r.Record.Item.id==app.id);
        expandedFeed.Add(group.Key);
        RenderFeed(list.Items.Cast<Project>().ToArray(),true);
        capture("focused-day",1270,882);
        if(lines().Count(r=>r.Kind=="Event")!=2)throw new Exception("Expansion must show both source events.");
        feedFocusKey=group.Key+"|Current";OpenFromActivity(group.Record.Item);
        if(!Btn("BackToActivity").Content.ToString().Contains("4 May"))throw new Exception("Missing day link.");
        capture("back-service",1270,882);
        Btn("BackToActivity").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(day!="2026-05-04"||!InFeed||lines().Count(r=>r.Kind=="Event")!=2)
            throw new Exception("Activity return lost open groups or selected day.");
        capture("timeline-small",860,635);
        SetFeedMode(true);
        if(lines().Count(r=>r.Kind=="Event")!=55)throw new Exception("Expected one line for every recorded use.");
        capture("events",1270,882);
        SetFeedMode(false);
        ResetFilters();
        int extra=0;
        foreach(var name in new[]{"reports","app-status","lab-notes","daily-planner","team-wiki","bike-map","field-notes","link-archive","analytics"}){
            var other=Sample(name,"script",claude,@"D:\Demo\"+name,when.Year);
            var runList=Enumerable.Range(0,12-extra).Select(i=>ActivityUse(other,when.AddMinutes((name=="analytics"?5:0)-i*22),claude,"Ran export")).ToArray();
            ActivityHistory(other,runList);items.Add(other);extra++;
        }
        var inside=ExampleDataset("Export file","CSV",folder+@"\reports\digest.csv",4,"CSV",1);
        ActivityHistory(inside,ActivityUse(inside,when,claude,"Output target"));items.Add(inside);
        input.services=items.ToArray();
        Apply(input,false);
        if(lines().First(r=>r.Kind=="Folder").Title!="Demo/analytics"||!lines().First(r=>r.Kind=="Folder").Contents.Contains("May 4"))
            throw new Exception("Recent work should appear first, with its date.");
        feedOrder.SelectedIndex=1;
        capture("projects",1270,882);
        var top=lines().First(r=>r.Kind=="Folder");
        if(top.Meta!="57 events"||top.Title!="Demo/newsletter"||lines().Count(r=>r.Kind=="Folder")!=8||
           !lines().Any(r=>r.Title=="Show 2 more projects"))throw new Exception("Monthly project counts or grouping failed.");
        Action<FeedLine,string> act=(line,uid)=>{
            var container=feedRows.ItemContainerGenerator.ContainerFromItem(line);
            if(container==null)throw new Exception("Missing rendered project.");
            var target=FindFeedButton(container,uid);
            if(target==null)throw new Exception("No project button.");
            target.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            feedRows.UpdateLayout();
        };
        act(top,"Folder");
        if(!lines().Any(r=>r.Title=="Mentioned 52 datasets")||lines().Count(r=>r.Kind=="Action")!=4)
            throw new Exception("Expanding one project mixed in another folder.");
        capture("project-open",1270,882);
        capture("project-compact",860,635);
        var actions=lines().Single(l=>l.Kind=="Action"&&l.Record.Item.id==app.id);
        if(actions.DayLabel!="May 3–4")throw new Exception("Repeated work did not show its full date range.");
        act(actions,"Expand");
        capture("project-days",1270,882);
        var earlier=lines().Single(l=>l.Kind=="Event"&&l.Record.Event==previous);
        if(earlier.DayLabel!="May 3")throw new Exception("Missing original date under project.");
        act(earlier,"Day");
        if(day!="2026-05-03")throw new Exception("Day link opened the wrong date.");
        act(lines().Single(l=>l.Kind=="Action"),"Current");
        if(Section!=0||Current.id!=app.id)throw new Exception("Service drilldown failed.");
        Btn("BackToActivity").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!InFeed||day!="2026-05-03"||lines().Count(l=>l.Kind=="Folder")!=1)
            throw new Exception("Back failed to restore the project's original day.");
        feedOrder.SelectedIndex=0;
        var past=new RediscoverView(this);
        Preview(785,705,"synthetic-rediscover.png",past.Dialog);
        if(past.Results.Length!=3||!past.Results.Any(r=>r.Card.id==inside.id))throw new Exception("Export target missing or noisy mentions included.");
        past.Mode.SelectedIndex=4;
        if(past.Results.Length!=55)throw new Exception("All files lost the dataset references.");
        past.Mode.SelectedIndex=1;
        if(!past.Results.Any(r=>r.Card.id==app.id))throw new Exception("Rediscover must surface a recorded service.");
        past.Dialog.Close();
        var setup=BuildAgentSetup();
        var client=Descendant<ComboBox>(FormBody(setup));
        var configBox=Descendant<TextBox>(FormBody(setup));
        if(!configBox.Text.Contains("mcp_servers.service_board"))throw new Exception("Missing Codex connection settings.");
        client.SelectedIndex=2;
        if(!configBox.Text.Contains("/mnt/")||!configBox.Text.Contains("mcpServers"))throw new Exception("Missing Ubuntu connection settings.");
        setup.Close();
        var report=new CoverageReport{first="2026-03-05",firstService="2026-05-04",records=23,
            library=new LibraryCounts{services=2,scripts=15,workflows=7,attempts=1},
            sources=new[]{new CoverageRow{label=claude,records=23,status="Connected",commands=163,services=2,first="2026-03-05",last="2026-05-04",events=4,candidates=1}},
            signals=new[]{new Signal{source=claude,latest="2026-05-03",month="2026-05",count=1,family="Web dev server",reason="No matching service"}},
            months=new[]{new CoverageRow{source="All sources",month="2026-05",commands=163,records=23,events=4,services=2,pending=2,candidates=1,gap="2 pending · 1 unmatched signal"}}};
        var diag=BuildCoverageDialog(Json().Serialize(report));
        Preview(880,820,"synthetic-diagnostics.png",diag);
        CheckDialog(diag);
        Console.WriteLine("Passed rediscovery, project ranking and discovery diagnostics.");
        Console.WriteLine("Passed full-width summaries, session isolation, file search, event drilldown and day restoration.");
    }
}
