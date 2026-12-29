// Recreate the documentation images with test-ui.cmd --screenshots.
// No discovery, saved settings, actual listener queries or launches.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    static Use DemoEvent(Project row,DateTime date,string agent){
        return new Use{time=date.Ticks,at=date.ToString("yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture),
            source=agent,status=row.status,location=row.location,@ref="example.jsonl",why=row.purpose};
    }
    static void AddEvents(Project row,List<Use> history){
        row.uses=history.OrderByDescending(x=>x.time).ToArray();
        row.count=row.uses.Length;row.first=row.uses.Last().at;row.last=row.uses.First().at;
    }
    static void NoLaunch(int port){throw new Exception("A documentation view attempted to launch a service.");}
    static void AddWorkflowExamples(List<Project> rows,DateTime end,string[] agents){
        const string scheduler="Task Scheduler";
        var titles=new[]{"Newsletter archive","Weekly traffic report","Product catalog","Podcast transcripts",
            "Thumbnail generator","Inventory export","Release notes","Map tiles"};
        var sources=new[]{agents[0],agents[1],scheduler,agents[2],agents[3],scheduler,agents[0],agents[1]};
        var outputs=new[]{"articles.xml","traffic.csv","products.sqlite","episodes.json","thumbnails.html","inventory.tsv","changes.md","map.html"};
        var random=new Random(731);
        for(int i=0;i<titles.Length;i++){
            bool timed=sources[i]==scheduler;
            string dir=@"C:\Demo\"+(i==0?"newsletter":"reports");
            var row=Sample(titles[i],"workflow",sources[i],dir,end.Year);
            row.start="";
            row.family=timed?"Scheduled script":"Agent workflow";
            row.purpose=i==0?"Collect new articles and publish the newsletter as an RSS feed.":titles[i];
            row.workflow=new WorkflowInfo{kind=timed?"scheduled":"once",state=timed?"scheduled":"completed",
                scheduler=timed?scheduler:"",schedule=timed?"Daily at 08:00":"No matching schedule found"};
            var events=new List<Use>();
            for(int d=i;d<345;d+=random.Next(5,35)){
                var when=end.AddDays(-d);
                var last=DemoEvent(row,when,sources[i]);
                if(i==0){
                    var first=DemoEvent(row,when.AddMinutes(-2),sources[i]);
                    first.why="gather.py · Completed";last.why="publish.py · Completed";
                    events.Add(first);
                }
                events.Add(last);
            }
            AddEvents(row,events);
            row.workflow.outputs=new[]{Path.Combine(dir,outputs[i])};
            if(i==0){
                row.workflow.scripts=new[]{dir+@"\gather.py",dir+@"\publish.py"};
                row.workflow.outputs=new[]{dir+@"\reports\articles.xml",dir+@"\reports\index.html"};
                row.workflow.runner=new WorkflowRunner{recovered=true,directory=dir,fingerprint=new string('a',64),
                    provenance=sources[i]+" · "+row.last,
                    commands=new[]{@"python gather.py --limit 40",@"python publish.py --output reports\articles.xml"}};

                row.workflow.versions=row.uses.GroupBy(e=>e.at.Substring(0,10)).Select((group,index)=>{
                    var last=group.First();
                    var plan=index==0?row.workflow.runner:new WorkflowRunner{
                        recovered=true,directory=dir,fingerprint=new string('b',64),provenance=sources[i]+" · "+last.at,
                        commands=new[]{@"python gather.py --limit 12",@"python publish.py --output reports\articles.xml"}};
                    return new WorkflowVersion{at=last.at,source=sources[i],runner=plan,
                        times=group.Select(e=>e.time).ToArray(),refs=group.Select(e=>e.@ref).ToArray(),
                        scripts=row.workflow.scripts,outputs=row.workflow.outputs};
                }).ToArray();
            }
            rows.Add(row);
        }
    }
    public void Demo(){
        BuildWindow();

        var welcome=new Board();
        welcome.BuildWindow();
        welcome.Apply(new View{services=new Project[0],sources=new Source[0]},false);
        welcome.Preview(1050,720,"onboarding.png",welcome.w,true);
        var end=new DateTime(2026,12,16,15,32,0);
        var agents=new[]{"Codex Desktop","Claude Code","Codex CLI","Antigravity CLI"};
        var rows=new List<Project>();
        var random=new Random(424);
        var examples=new[]{
            new{title="Metrics dashboard",folder="metrics",port=5173,agent=0,active=true},
            new{title="Field notes",folder="notes",port=8080,agent=1,active=false},
            new{title="Transit map",folder="transit",port=4173,agent=2,active=true},
            new{title="Mobile preview",folder="mobile",port=8000,agent=1,active=false},
            new{title="Video catalog",folder="catalog",port=3000,agent=3,active=false},
            new{title="Change feed",folder="changes",port=4321,agent=0,active=true},
            new{title="Reference guide",folder="reference",port=8181,agent=2,active=false},
            new{title="Color picker",folder="palette",port=5174,agent=0,active=false},
            new{title="Recipe index",folder="recipes",port=8100,agent=1,active=false},
            new{title="Photo gallery",folder="gallery",port=8089,agent=3,active=false},
            new{title="Local docs",folder="docs",port=8050,agent=0,active=false},
            new{title="Forecast",folder="weather",port=5162,agent=2,active=false}
        };
        for(int i=0;i<examples.Length;i++){
            var item=examples[i];
            string agent=agents[item.agent];
            var row=Sample(item.title,"ready",agent,@"C:\Demo\"+item.folder,end.Year);
            row.port=item.port;
            row.url="http://127.0.0.1:"+item.port+"/";
            bool vite=item.port<6000;
            row.family=vite?"Dev server":"Static HTTP server";
            row.start=vite?"npm run dev -- --port "+item.port:"python -m http.server "+item.port+" --bind 127.0.0.1";
            if(i==0)row.purpose="Compare weekly signups and retention across product releases.";
            if(i==2)row.purpose="Explore bus routes and departures on a local map.";
            int pid=item.active?14812+i*48:0;
            states[row.id]=new LiveState{Port=item.port,Pid=pid,Running=item.active,
                Label=item.active?"Running":"Stopped",Address=item.active?row.url:null,
                Proof=item.active?"fixture":null,Note=item.active?"node (PID "+pid+")   ·   Verified external":"No listener on port "+item.port+"."};
            var history=new List<Use>{DemoEvent(row,end.AddDays(-i),agent)};
            for(int d=12;d<350;d++){
                var date=end.AddDays(-d);
                bool weekend=date.DayOfWeek==DayOfWeek.Saturday||date.DayOfWeek==DayOfWeek.Sunday;
                double rate=(weekend ? .012 : .057)*(1+.45*Math.Sin(d/11.0+i*.25));
                if(random.NextDouble()>rate)continue;
                int repeats=1+random.Next(3);
                for(int j=0;j<repeats;j++)
                    history.Add(DemoEvent(row,date.AddMinutes(random.Next(-370,240)),agent));
            }
            AddEvents(row,history);
            rows.Add(row);
        }
        foreach(string category in new[]{"script","artifact","tool","contact","attempt"}){
            int count=category=="script"?26:category=="artifact"?12:category=="tool"?8:category=="contact"?15:2;
            for(int i=0;i<count;i++){
                var row=Sample(category+" "+i,category,agents[i%4],@"C:\Demo\samples",end.Year);
                rows.Add(row);
            }
        }

        var rss=Sample("articles.xml","artifact",agents[0],@"C:\Demo\newsletter",end.Year);
        rss.artifact=rss.location+@"\reports\articles.xml";
        rss.purpose="RSS feed generated by the newsletter workflow.";
        rss.start=@"python publish.py --output reports\articles.xml";
        AddEvents(rss,new List<Use>{DemoEvent(rss,end,agents[0])});
        rows.Add(rss);

        AddWorkflowExamples(rows,end,agents);
        var examplesData=ExampleDatasets();
        var exampleFeed=examplesData.Single(c=>c.dataset.format=="RSS");
        var related=rows.First(c=>c.IsWorkflow&&c.name=="Newsletter archive");
        exampleFeed.dataset.workflowId=related.id;
        exampleFeed.dataset.workflowName=related.name;
        exampleFeed.artifact=exampleFeed.dataset.path=rss.artifact;
        exampleFeed.location=System.IO.Path.GetDirectoryName(rss.artifact);
        exampleFeed.uses[0].location=exampleFeed.location;
        exampleFeed.uses[0].source=agents[0];
        rows.AddRange(examplesData);
        pins.Add(examples[0].title);
        pins.Add(examples[2].title);
        var sources=agents.Select(agent=>new Source{label=agent,status="Connected",root=@"C:\Demo\history"}).ToArray();
        var coverage=new DatasetCoverageReport{discovered=8,review=2,unavailable=1,groups=2,
            sources=new[]{
                new DatasetCoverageSource{label="Codex Desktop",status="Connected",scanned=94,events=19,candidates=8,missing=1},
                new DatasetCoverageSource{label="Claude Code",status="Connected",scanned=57,events=12,candidates=6,excluded=1}
            }};
        Apply(new View{services=rows.ToArray(),sources=sources,datasetCoverage=coverage},false);
        if(Current.name!=examples[0].title||Btn("StopService").Visibility!=Visibility.Visible)
            throw new Exception("The demo should show the first active service.");
        Preview(1270,882,"overview.png",null,true);
        Btn("LiveOnly").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=3||list.Items.Cast<Project>().Any(p=>!p.live.Running))throw new Exception("Running filter mismatch.");
        list.SelectedItem=list.Items.Cast<Project>().Single(p=>p.port==4173);
        Preview(1220,815,"running.png",null,true);
        var dialog=BuildRunDialog(rows[7],5175,NoLaunch);
        // Keep the command an example even under a custom Node installation.
        var body=((FrameworkElement)dialog.Content);
        var program=FindProgram(body);
        if(program==null)throw new Exception("Review command missing.");
        int split=program.Text.IndexOf('\n');
        if(split<0||!program.Text.Substring(split).Contains(@"C:\Demo\palette\"))
            throw new Exception("Expected the example project after the runtime path.");
        program.Text=@"C:\Program Files\nodejs\node.exe"+program.Text.Substring(split);
        Preview(610,485,"run.png",dialog,true);
        dialog.Close();
        Btn("LiveOnly").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));

        query.Text="articles.xml";
        if(!allMatches||list.Items.Count!=3)throw new Exception("Expected workflow, dataset and linked file.");
        list.SelectedItem=list.Items.Cast<Project>().Single(p=>p.IsWorkflow);
        Preview(1270,882,"search.png",null,true);
        query.Clear();
        Section=WorkflowSection;
        if(Current.name!="Newsletter archive"||!Btn("WorkflowRun").IsEnabled||!Btn("WorkflowSchedule").IsEnabled)
            throw new Exception("The demo should show the recovered newsletter workflow.");
        Preview(1270,882,"workflows.png",null,true);
        var review=BuildWorkflowDialog(Current,"run",(action,value)=>{throw new Exception("Unexpected workflow action.");});
        Preview(675,565,"workflow-review.png",review,true);
        review.Close();
        var guide=BuildLibraryGuide();
        Preview(680,890,"guide.png",guide,true);

        guide.Close();

        var rediscover=BuildRediscover();
        var sort=FormBody(rediscover).Children.OfType<DockPanel>().Single().Children.OfType<ComboBox>().Last();
        sort.SelectedIndex=1;
        Preview(785,932,"rediscover.png",rediscover,true);
        rediscover.Close();

        // Never render the developer's local Node or installation path.
        var access=BuildAgentSetup();
        var settings=Descendant<TextBox>(FormBody(access));
        const string example=@"C:\Users\Demo\AppData\Local\Programs\Service Board\";
        settings.Text="[mcp_servers.service_board]\ncommand = "+Json().Serialize(example+@"runtime\node.exe")+
            "\nargs = "+Json().Serialize(new[]{"--no-warnings",example+"board.mjs","mcp"});
        Preview(735,535,"agent-access.png",access,true);
        access.Close();

        var report=new CoverageReport{first="2026-10-03",firstService="2026-10-04",last="2026-12-16",lastService="2026-12-16",records=58,
            library=new LibraryCounts{services=12,workflows=8,scripts=39,attempts=2},
            sources=new[]{
                new CoverageRow{label=agents[0],status="Connected",records=35,commands=280,services=7,events=44,pending=2,
                    first="2026-10-03",last="2026-12-16",firstService="2026-10-04",lastService="2026-12-16",note="2 pending"},
                new CoverageRow{label=agents[1],status="Connected",records=23,commands=163,services=5,events=15,candidates=1,
                    first="2026-10-07",last="2026-12-15",firstService="2026-10-09",lastService="2026-12-15",note="1 unmatched signal"}},
            signals=new[]{new Signal{source=agents[1],latest="2026-12-10",month="2026-12",count=1,family="Web dev server",reason="No matching service"}},
            months=new[]{
                new CoverageRow{source="All sources",month="2026-10",commands=101,records=14,services=6,events=13},
                new CoverageRow{source="All sources",month="2026-11",commands=184,records=23,services=9,events=28},
                new CoverageRow{source="All sources",month="2026-12",commands=158,records=21,services=7,events=18,pending=2,candidates=1,gap="2 pending · 1 unmatched signal"}}};
        var diagnostics=BuildCoverageDialog(Json().Serialize(report));
        Preview(880,1110,"diagnostics.png",diagnostics,true);
        diagnostics.Close();

        // Use fictional local session identifiers only in the documentation fixture.
        int exampleId=0;
        foreach(var entry in rows.SelectMany(p=>p.uses)){
            if(entry.source=="Task Scheduler")continue;
            int id=(entry.source==agents[0]&&entry.at.StartsWith("2026-12-16")&&entry.location.EndsWith("newsletter"))?1:++exampleId+1;
            entry.sessionKind=entry.source=="Claude Code"?"claude":entry.source=="Antigravity CLI"?"agy":"codex";
            entry.sessionKey=id.ToString("x32");
            entry.sessionId="00000000-0000-4000-8000-"+id.ToString("D12");
        }
        Section=ActivitySection;
        var active=feedRows.Items.Cast<FeedLine>().First(l=>l.Kind=="Folder"&&l.Title=="Demo/newsletter");
        if(!active.Expanded)expandedFeed.Add(active.Key);
        RenderFeed(list.Items.Cast<Project>().ToArray(),true);
        // Force a new measure after replacing Workflows in an offscreen window.
        var content=(System.Windows.FrameworkElement)w.Content;
        content.Measure(new System.Windows.Size(1230,840));
        content.Arrange(new System.Windows.Rect(0,0,1230,840));content.UpdateLayout();
        Preview(1270,882,"activity.png",null,true);
        var activityCountLabel=Get<TextBlock>("Count");
        if(activityCountLabel.ActualWidth+1<activityCountLabel.DesiredSize.Width)throw new Exception("Activity summary clipped in the documentation image.");

        var sessionDialog=BuildOriginalSession(related,related.uses[0]);
        Preview(785,785,"session.png",sessionDialog,true);
        sessionDialog.Close();
        Section=DatasetSection;
        if(Current==null||!Current.IsDataset||list.Items.Count!=examplesData.Count)throw new Exception("Expected sample datasets.");
        Preview(1270,882,"datasets.png",null,true);
        var coverageDialog=BuildDatasetCoverage();
        Preview(820,636,"dataset-coverage.png",coverageDialog,true);
        coverageDialog.Close();
        var database=examplesData[0];
        var explorer=new DatasetExplorer(w,database.name,database.dataset.path,database.dataset.format,database.id,
            r=>System.Threading.Tasks.Task.FromResult(ExampleRecords()),
            ()=>System.Threading.Tasks.Task.FromResult(new DatasetCounts{tables=new[]{"articles","publications","collections"},counts=new long?[]{126,5,0}}));
        explorer.LoadPage(0);
        Preview(1040,686,"explorer.png",explorer.Dialog,true);
        explorer.Dialog.Close();

        var comparison=new RelatedView(this,exampleFeed,ExampleComparison(database));
        Preview(850,766,"related-datasets.png",comparison.Dialog,true);
        var tabs=Descendant<WrapPanel>(FormBody(comparison.Dialog));
        ((Button)tabs.Children[1]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Preview(850,640,"related-only.png",comparison.Dialog,true);
        comparison.Dialog.Close();

        SwitchMode(true);
        list.SelectedItem=list.Items.Cast<Project>().Single(p=>p.id==exampleFeed.id);
        if(!Current.IsDayRow||Current.id!=exampleFeed.id||Btn("DayRelated").Visibility!=Visibility.Visible)
            throw new Exception("Missing Find related action in the dataset activity example.");
        Preview(1270,882,"dataset-activity.png",null,true);
        Console.WriteLine("Wrote synthetic documentation screenshots to docs/images.");
    }
    static TextBox FindProgram(DependencyObject node){
        var input=node as TextBox;
        if(input!=null&&input.Text.Contains("--strictPort"))return input;
        foreach(var child in LogicalTreeHelper.GetChildren(node).OfType<DependencyObject>()){
            var match=FindProgram(child);
            if(match!=null)return match;
        }
        return null;
    }
}
