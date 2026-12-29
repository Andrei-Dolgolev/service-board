using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    static Project ExampleDataset(string name,string format,string path,int day,string group,int siblings){
        string location=System.IO.Path.GetDirectoryName(path);
        string agent=day%2==0?"Codex Desktop":"Claude Code";
        var p=Sample(name,"dataset",agent,location,DateTime.Today.Year);
        var date=new DateTime(DateTime.Today.Year,5,day,13,28,0);
        p.uses[0].at=date.ToString("yyyy-MM-dd HH:mm");p.uses[0].time=date.Ticks;
        p.uses[0].why=format=="SQLite"?"Database argument":"Linked in the same turn";
        p.first=p.last=p.uses[0].at;p.family=format;p.port=0;p.url=p.start="";
        p.artifact=path;p.purpose=format=="SQLite"?"Browse tables and filter records in this database.":
            format=="RSS"?"Browse saved entries in this local feed.":"Preview records, filter fields and sort the results.";
        p.dataset=new DatasetInfo{path=path,role=p.uses[0].why,group=group,format=format,system="Windows",
            modified=p.last,siblings=siblings,size=day*102432,scripts=new[]{location+@"\gather.py"}};
        return p;
    }
    static List<Project> ExampleDatasets(){
        var rows=new List<Project>();
        rows.Add(ExampleDataset("Newsletter archive","SQLite",@"D:\Demo\newsletter\articles.sqlite",24,"SQLite",1));
        rows.Add(ExampleDataset("Field notes","SQLite",@"D:\Demo\field-notes\field-notes.db",19,"SQLite",1));
        rows.Add(ExampleDataset("Newsletter archive","RSS",@"D:\Demo\newsletter\feed.xml",23,"RSS",1));
        rows.Add(ExampleDataset("Weekly metrics","CSV",@"D:\Demo\reporting\weekly-metrics.csv",19,"CSV",1));
        rows.Add(ExampleDataset("Traffic sources","CSV",@"D:\Demo\reporting\traffic-sources.csv",16,"CSV",1));
        rows.Add(ExampleDataset("Product catalog","JSON",@"D:\Demo\catalog\products.json",9,"JSON",1));
        rows.Add(ExampleDataset("Region east · reports.db","SQLite",@"D:\Demo\east\reports.db",7,"SQLite  ·  reports.db  (2)",2));
        rows.Add(ExampleDataset("Region west · reports.db","SQLite",@"D:\Demo\west\reports.db",6,"SQLite  ·  reports.db  (2)",2));
        rows.Add(ExampleDataset("Experiment A","TSV",@"D:\Demo\experiments\run-a.tsv",13,"TSV  ·  Experiments  (2)",2));
        rows.Add(ExampleDataset("Experiment B","TSV",@"D:\Demo\experiments\run-b.tsv",11,"TSV  ·  Experiments  (2)",2));
        rows[1].dataset.needsReview=true;
        rows[1].dataset.role="Inferred from script";
        rows[1].dataset.reason="A recorded script referenced a local database. No direct file operation was recorded.";
        rows[8].dataset.needsReview=true;
        rows[8].dataset.reason="A local output path was inferred from the recorded script.";
        rows[4].dataset.issue="No file at the recorded path.";
        foreach(var p in rows)p.id="sample-"+p.artifact;
        return rows;
    }
    static RelatedReport ExampleComparison(Project archive){
        var articleTitles=ExampleRecords().rows.Select(r=>r[1]).ToArray();
        var comparison=new Overlap{
            left=new OverlapField{table="Entries",field="Title",column="Title",total=9,rows=9},
            right=new OverlapField{table="articles",field="headline",column="headline",total=10,rows=11},
            shared=7,examples=articleTitles.Take(7).Select(t=>new OverlapExample{a=t,b=t,left=1,right=t==articleTitles[1]?2:1}).ToArray(),
            leftOnly=new[]{"Working with time zones","Reviewing the next release"}.Select(t=>new OverlapExample{a=t,left=1}).ToArray(),
            rightOnly=articleTitles.Skip(7).Select(t=>new OverlapExample{b=t,right=1}).ToArray()
        };
        return new RelatedReport{checkedCount=6,partial=1,skipped=1,excluded=2,matching=1,fields=3,
            matches=new[]{new RelatedItem{id=archive.id,hits=new[]{comparison}}}};
    }
    void DatasetChecks(){
        var b=new Board();b.BuildWindow();b.CheckDatasetView();
    }
    void CheckDatasetView(){
        var rows=ExampleDatasets();
        var job=Sample("Newsletter builder","workflow","Codex Desktop",@"D:\Demo\newsletter",DateTime.Today.Year);
        job.workflow=new WorkflowInfo{kind="once",state="completed"};
        rows.Add(job);
        var feed=rows[2];
        feed.dataset.workflowId=job.id;feed.dataset.workflowName=job.name;
        var report=new DatasetCoverageReport{discovered=8,review=2,unavailable=1,groups=2,
            sources=new[]{
                new DatasetCoverageSource{label="Codex Desktop",status="Connected",scanned=94,events=19,candidates=8,missing=1},
                new DatasetCoverageSource{label="Claude Code",status="Incomplete",scanned=57,skipped=2,events=12,candidates=6,excluded=1},
                new DatasetCoverageSource{label="Antigravity Desktop",status="Unavailable",skipped=4}
            }};
        Apply(new View{services=rows.ToArray(),datasetCoverage=report,sources=new[]{
            new Source{status="Connected",label="Codex"},
            new Source{kind="agy",status="Unavailable",label="Antigravity Desktop"},
            new Source{kind="claude",status="Connected",label="Claude Code · Ubuntu"}}},false);
        if(Section!=0||list.Items.Count!=0)throw new Exception("Datasets changed the default view");
        foreach(string name in new[]{"Codex Desktop","Codex CLI","Claude Code · Ubuntu","Antigravity CLI","Antigravity Desktop"})
            if(!provider.Items.Cast<SourceChoice>().Any(s=>s.Name==name&&s.Count==0))
                throw new Exception("Supported agent missing from an empty category: "+name);
        Section=DatasetSection;
        var choices=provider.Items.Cast<SourceChoice>().ToArray();
        var absent=choices.Single(s=>s.Name=="Antigravity Desktop");
        if(absent.Count!=0||!choices.Any(s=>s.Name=="Claude Code · Ubuntu"))throw new Exception("Missing sources must remain visible.");
        provider.SelectedItem=absent;
        if(list.Items.Count!=0||!Get<TextBlock>("EmptyHint").Text.Contains("4 session folders"))
            throw new Exception("Explain missing transcripts for an agent with no datasets.");
        provider.SelectedIndex=0;
        if(Current==null||!Current.IsDataset||list.Items.Count!=10||list.Items.Groups.Count!=6||
           Btn("Edit").Visibility==Visibility.Visible||Get<Border>("LivePanel").Visibility==Visibility.Visible)
            throw new Exception("Expected data formats and groups, without service controls.");
        if(Btn("Coverage").Visibility!=Visibility.Visible||Btn("DatasetCoverage").Visibility!=Visibility.Visible||
           Btn("ReviewDataset").Visibility==Visibility.Visible)throw new Exception("Dataset controls are misplaced.");
        Layout(1270,882);
        if(Get<StackPanel>("Calendar").Visibility!=Visibility.Visible)throw new Exception("Dataset activity calendar hidden on a large window.");
        var oldDate=rows[0].dataset.modified;
        rows[0].dataset.modified="2020-01-02 14:25";
        Refilter();
        if(list.Items.Cast<Project>().First().id==rows[0].id)throw new Exception("File modification order ignored.");
        list.SelectedItem=list.Items.Cast<Project>().Single(p=>p.id==rows[0].id);
        if(!Current.dateLabel.StartsWith("Modified 2 Jan")||!Get<TextBlock>("DatasetModified").Text.Contains("Last agent activity"))
            throw new Exception("Missing separate file and agent timestamps.");
        sort.SelectedIndex=3;
        if(list.Items.Cast<Project>().First().id!=rows[0].id||!Current.dateLabel.StartsWith("Seen 24 May"))
            throw new Exception("Agent activity ordering or date label failed.");
        rows[0].dataset.modified=oldDate;
        sort.SelectedIndex=0;
        Preview(1270,882,"synthetic-datasets.png");
        Btn("DatasetNeedsReview").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=2||Current.id!=rows[1].id||!Btn("ExploreDataset").IsEnabled||
           Btn("ReviewDataset").Visibility!=Visibility.Visible||Get<TextBlock>("DatasetReason").Text!=rows[1].dataset.reason)
            throw new Exception("Inferred files need evidence, a confirm action and read-only access.");
        Preview(1134,830,"synthetic-dataset-review.png");
        var inferred=rows[1].dataset;
        inferred.confirmed=true;Refilter();
        if(list.Items.Count!=1||Current.id!=rows[8].id)throw new Exception("Confirmed file stayed in Needs review.");
        Btn("DatasetDiscovered").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=9)throw new Exception("Discovered failed to include confirmed files.");
        list.SelectedItem=list.Items.Cast<Project>().Single(p=>p.id==rows[1].id);
        if((string)Btn("ReviewDataset").Content!="Undo confirmation")throw new Exception("Confirmation cannot be undone.");
        inferred.confirmed=false;Refilter();
        if(list.Items.Count!=8)throw new Exception("Undo failed to restore the previous label.");
        datasetFormat.SelectedIndex=3;
        if(list.Items.Count!=3)throw new Exception("Status and file format filters must combine.");
        var coverage=BuildDatasetCoverage();
        Preview(812,664,"synthetic-dataset-coverage.png",coverage);
        var links=FormBody(coverage).Children.OfType<WrapPanel>().Single().Children.OfType<Button>().ToArray();
        if(links.Length!=3||!(links[1].Content as string).Contains("2"))throw new Exception("Coverage is filtered.");
        links[1].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=2||datasetFormat.SelectedIndex!=0)throw new Exception("Coverage review drilldown failed.");
        OpenDatasetSubset(DatasetQuality.All,true);
        if(list.Items.Count!=1||Current.id!=rows[4].id||Btn("ExploreDataset").IsEnabled)
            throw new Exception("Coverage should identify unavailable files.");
        ResetFilters();
        query.Text="experiments";
        if(list.Items.Count!=2||list.Items.Groups.Count!=1)throw new Exception("Experiment groups should keep both distinct files.");
        ResetFilters();
        datasetFormat.SelectedIndex=1;
        if(list.Items.Count!=4)throw new Exception("SQLite filter failed.");
        query.Text="reports.db";
        if(list.Items.Count!=2||list.Items.Groups.Count!=1)throw new Exception("Sibling databases merged or split.");
        Layout(875,635);Preview(875,635,"synthetic-dataset-siblings.png");
        if(Btn("DatasetNeedsReview").ActualWidth<90||Btn("DatasetCoverage").ActualWidth<100)
            throw new Exception("Narrow layout hides status filters or the coverage button.");
        Layout(1140,770);
        ResetFilters();
        datasetFormat.SelectedIndex=2;
        if(list.Items.Count!=1||Current.id!=feed.id||!Btn("ExploreDataset").IsEnabled)
            throw new Exception("RSS feed unavailable");
        Preview(1140,770,"synthetic-dataset-feed.png");
        Btn("DatasetWorkflow").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!OnWorkflows||Current==null||Current.id!=job.id)throw new Exception("Related workflow is lost.");
        Btn("WorkflowDatasets").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!OnDatasets||Current==null||Current.id!=feed.id)throw new Exception("Workflow link failed.");
        if(!Btn("RelatedDatasets").IsEnabled)throw new Exception("Missing related action.");
        var sample=ExampleComparison(rows[0]);
        var related=new RelatedView(this,feed,sample);
        var body=FormBody(related.Dialog);
        Preview(850,766,"synthetic-related.png",related.Dialog);
        var tabs=Descendant<WrapPanel>(body);
        if(tabs==null||tabs.Children.Count!=3||!((Button)tabs.Children[0]).Content.ToString().Contains("7"))
            throw new Exception("Missing comparison totals.");
        ((Button)tabs.Children[1]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Preview(630,655,"synthetic-related-only.png",related.Dialog);
        var result=body.Children.OfType<StackPanel>().Last().Children.OfType<StackPanel>().Last();
        if(result.Children.OfType<Border>().Count()!=2)throw new Exception("Incorrect left-only examples.");
        ((Button)tabs.Children[2]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(result.Children.OfType<Border>().Count()!=3)throw new Exception("Incorrect right-only examples.");
        related.Dialog.Close();
        var empty=new RelatedView(this,feed,new RelatedReport{matches=new RelatedItem[0],fields=2,checkedCount=5});
        if(!FormBody(empty.Dialog).Children.OfType<TextBlock>().Any(x=>x.Text.Contains("No clear overlap")))
            throw new Exception("Missing comparison empty state.");
        empty.Dialog.Close();
        Console.WriteLine("Passed automatic field suggestions, shared and one-sided views and empty state.");
        feed.dataset.issue="File unavailable";Refilter();
        if(Btn("RelatedDatasets").IsEnabled)throw new Exception("Unavailable file can be compared.");
        if(Btn("ExploreDataset").IsEnabled)throw new Exception("Unavailable file can be explored.");
        Section=0;query.Text="feed.xml";
        if(!allMatches||Current==null||Current.id!=feed.id)throw new Exception("Dataset hidden from library search");
        Console.WriteLine("Passed dataset navigation, related files, discovery labels, coverage drilldown, format filters, linked workflows and search.");
    }
}
