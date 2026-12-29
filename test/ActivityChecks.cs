using System;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    void ActivityChecks(){
        var board=new Board();
        board.BuildWindow();
        board.CheckDailyActivity();
        ActivityNavigationChecks();
        var feed=new Board();
        feed.BuildWindow();
        feed.FeedChecks();
    }

    static Use ActivityUse(Project p,DateTime at,string agent,string detail,string folder=null){
        return new Use{at=at.ToString("yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture),time=at.Ticks,
            source=agent,status=p.status,location=folder??p.location,why=detail,@ref="example.jsonl"};
    }

    static void ActivityHistory(Project p,params Use[] events){
        p.uses=events;p.count=events.Length;
        p.first=events.Last().at;p.last=events.First().at;
    }

    void CheckDailyActivity(){
        const string main=@"D:\Demo\newsletter",other=@"D:\Demo\research";
        const string desktop="Codex Desktop",claude="Claude Code",agy="Antigravity CLI";
        var recent=new DateTime(DateTime.Today.Year,5,4,15,30,0);
        string today=recent.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture);
        string prior=recent.AddDays(-1).ToString("yyyy-MM-dd",CultureInfo.InvariantCulture);
        var app=Sample("Newsletter dashboard","ready",desktop,main,recent.Year);
        var script=Sample("Make charts","script",claude,other,recent.Year);
        var wf=Sample("Publish digest","workflow",desktop,main,recent.Year);
        var mcp=Sample("Reference lookup","tool",agy,other,recent.Year);
        var http=Sample("Preview response","contact",desktop,main,recent.Year);
        var attempt=Sample("Preview attempt","attempt",desktop,main,recent.Year);
        var archived=Sample("Earlier preview","ready",desktop,other,recent.Year);
        var file=ExampleDataset("Article index","SQLite",main+@"\articles.sqlite",4,"SQLite",1);
        var manual=Sample("Manual draft","manual","Manual",main,recent.Year);
        var undated=ExampleDataset("Undated export","CSV",other+@"\undated.csv",3,"CSV",1);
        app.port=5173;app.url="http://127.0.0.1:5173/";app.family="Dev server";
        app.start="npm run dev -- --port 5173";
        app.review="2000-01-01";
        pins.Add(app.id);
        archived.state="archived";
        script.start="python charts.py";script.family="Python";
        wf.workflow=new WorkflowInfo{kind="once",state="completed",scripts=new[]{main+@"\publish.py"}};
        wf.family="Workflow";wf.start="";
        mcp.family="Research tools";mcp.start="";
        ActivityHistory(app,ActivityUse(app,recent,desktop,"Launch preview"),
            ActivityUse(app,recent.AddMinutes(-5),claude,"Check preview"),
            ActivityUse(app,recent.AddDays(-1),desktop,"Prepare preview"));
        ActivityHistory(file,ActivityUse(file,recent.AddMinutes(-12),claude,"Output target"),
            ActivityUse(file,recent.AddDays(-1),desktop,"Database argument"));
        ActivityHistory(undated,new Use{at="",time=0,status="dataset",location=other,source=desktop,why="Date not recorded"});
        ActivityHistory(script,ActivityUse(script,recent.AddMinutes(-20),claude,"Make charts"),
            ActivityUse(script,recent.AddMinutes(-25),claude,"Make charts",main));
        ActivityHistory(wf,ActivityUse(wf,recent.AddHours(-1),desktop,"Run workflow"));
        ActivityHistory(mcp,ActivityUse(mcp,recent.AddMonths(-1),agy,"Find sources"),
            ActivityUse(mcp,recent.AddMonths(-3),agy,"Check sources"));
        ActivityHistory(http,ActivityUse(http,recent.AddMonths(-5),desktop,"Request succeeded"));
        ActivityHistory(attempt,ActivityUse(attempt,recent.AddMonths(-7),desktop,"Attempted start"));
        ActivityHistory(archived,ActivityUse(archived,recent.AddMonths(-9),desktop,"Earlier preview"));
        var data=new View{services=new[]{app,script,wf,mcp,http,attempt,archived,file,manual,undated},
            sources=new[]{new Source{status="Connected",kind="codex",label="Codex"},
                new Source{status="Connected",kind="claude",label=claude},
                new Source{status="Connected",kind="agy",label=agy}}};
        Apply(data,false);
        if(Section!=0)throw new Exception("Daily history changed the startup view.");
        Section=ActivitySection;
        Func<Project[]> rows=()=>list.Items.Cast<Project>().ToArray();
        Action<string> click=name=>Btn(name).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        var first=rows();
        if(first.Length!=8||first.Any(p=>p.visible.Length==0||p.visible.Any(u=>!Has(u.at)))||
           first.Select(p=>p.rowKey).Distinct().Count()!=8||Btn("More").Visibility!=Visibility.Visible)
            throw new Exception("Activity must keep two active months, distinct dates and folders without duplicating pins or undated cards.");
        var shared=first.Single(p=>p.id==app.id&&p.visible[0].at.StartsWith(today));
        if(shared.visible.Length!=2||shared.visible.Select(u=>u.source).Distinct().Count()!=2||
           first.Where(p=>p.id==script.id).Select(p=>p.rowTitle).Distinct().Count()!=2)
            throw new Exception("Activity lost an agent or combined different working folders.");
        if(!Current.IsDayRow||Current.CanRun||Get<ScrollViewer>("Detail").Visibility!=Visibility.Collapsed||
           Get<ScrollViewer>("DailyDetail").Visibility!=Visibility.Visible||Get<ItemsControl>("DayEvents").Items.Count!=2)
            throw new Exception("The daily inspector must show both events and keep current service controls separate.");
        Action<bool> checkDatasetActions=available=>{
            var explore=Btn("DayExplore");
            var related=Btn("DayRelated");
            var actions=(WrapPanel)explore.Parent;
            var expected=available?Visibility.Visible:Visibility.Collapsed;
            if(explore.Visibility!=expected||related.Visibility!=expected||
               actions.Children.IndexOf(related)!=actions.Children.IndexOf(explore)+1||
               (available&&(!related.IsEnabled||related.Content.ToString()!="Find related")))
                throw new Exception("Activity must offer Find related beside Explore current data only for available datasets.");
        };
        checkDatasetActions(false);
        Layout(875,635);
        Preview(875,635,"synthetic-daily-compact.png");
        dayCategory.SelectedItem=sections[DatasetSection];
        if(rows().Length!=2||rows().Any(p=>!p.IsDataset)||Get<ItemsControl>("DayEvents").Items.Count!=1)
            throw new Exception("Filtering by category leaked activity or lost a dataset reference.");
        checkDatasetActions(true);
        click("Reset");
        list.SelectedItem=first.Single(p=>p.id==file.id&&p.visible[0].at.StartsWith(prior));
        var selected=Current.rowKey;
        Layout(1270,882);
        Preview(1270,882,"synthetic-daily-activity.png");
        click("More");
        if(rows().Length!=11||Current==null||Current.rowKey!=selected||Btn("More").Visibility!=Visibility.Visible)
            throw new Exception("Show more must add three older active months without changing the selected day.");
        Apply(data,true);
        if(Current==null||Current.rowKey!=selected||rows().Length!=11)
            throw new Exception("Automatic refresh lost the selected daily dataset or older months.");
        click("More");
        if(rows().Length!=12||rows().Select(Category).Distinct().Count()!=8||
           !rows().Any(p=>p.id==archived.id)||Btn("More").Visibility==Visibility.Visible)
            throw new Exception("The global view must include all dated categories and stop at the last month.");
        year.SelectedItem=(recent.Year-1).ToString(CultureInfo.InvariantCulture);
        if(Btn("More").Visibility==Visibility.Visible)click("More");
        if(rows().Length!=3||rows().SelectMany(p=>p.visible).Any(u=>!u.at.StartsWith((recent.Year-1).ToString())))
            throw new Exception("Daily activity ignored the requested year.");

        SelectDate(recent);
        if(rows().Length!=5||rows().SelectMany(p=>p.visible).Any(u=>!u.at.StartsWith(today)))
            throw new Exception("The selected day must scope every category.");
        provider.SelectedItem=provider.Items.Cast<SourceChoice>().Single(s=>s.Name==claude);
        if(rows().Length!=4||rows().SelectMany(p=>p.visible).Any(u=>u.source!=claude))
            throw new Exception("Agent selection leaked another agent's activity.");
        scope.Text=main;Refilter();
        if(rows().Length!=3||rows().Any(p=>p.location!=main))throw new Exception("Daily activity ignored the folder filter.");
        query.Text="Article index";
        if(allMatches||Section!=ActivitySection||list.Items.Count!=1||Current.id!=file.id||
           day!=today||SelectedSource!=claude||scope.Text!=main)
            throw new Exception("Search left Activity or dropped its filters.");
        ResetFilters();
        Section=DatasetSection;
        click("ActivityMode");
        if(rows().Length!=2||rows().Any(p=>p.id!=file.id)||rows().Select(p=>p.rowKey).Distinct().Count()!=2)
            throw new Exception("Dataset activity must split dates and exclude undated evidence.");
        list.SelectedItem=rows().Single(p=>p.visible[0].at.StartsWith(prior));
        checkDatasetActions(true);
        Layout(1305,760);
        Preview(1305,760,"synthetic-dataset-activity.png");
        if(Btn("DayRelated").ActualWidth<70||
            Btn("DayRelated").TranslatePoint(new Point(),Btn("DayExplore")).Y!=0)
            throw new Exception("The comparison button must fit beside Explore current data at desktop width.");
        file.dataset.issue="File unavailable";
        Refilter();checkDatasetActions(false);
        file.dataset.issue="";
        Refilter();checkDatasetActions(true);
        click("BrowseMode");
        if(rows().Length!=2||Current==null||Current.id!=file.id||Current.visible.Length!=2||
           !rows().Any(p=>p.id==undated.id))throw new Exception("By format did not restore the full catalog.");
        Section=0;
        click("ActivityMode");
        if(rows().Length!=2||rows().Any(p=>p.id!=app.id))throw new Exception("Service activity leaked another category.");
        click("BrowseMode");
        if(rows().Count(p=>p.id==app.id)!=1||!rows().Any(p=>p.id==manual.id))
            throw new Exception("Browse did not restore the ordinary service list.");
        click("ActivityMode");
        SelectDate(recent);
        click("AllActivity");
        if(Section!=ActivitySection||day!=today||rows().Length!=5)
            throw new Exception("Opening all activity did not preserve the current day.");
        list.SelectedItem=rows().Single(p=>p.IsDataset);
        click("ViewItem");
        if(Daily||day!=""||Section!=DatasetSection||Current.id!=file.id||Current.IsDayRow)
            throw new Exception("The current dataset did not open from the historical reference.");
        Console.WriteLine("Passed cross-category daily activity, paging, refresh, scoped search and category switches.");
    }
}
