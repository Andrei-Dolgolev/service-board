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
        if(dialog==null&&(query.ActualWidth<240||list.ActualHeight<105))throw new Exception("Search or list clipped.");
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
        filter.SelectedIndex=7;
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
            filter.SelectedIndex=i;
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
    }
}
class BoardViewTest {
    [STAThread] public static void Main(string[] args){
        try {
            if(args.Contains("--screenshots"))new Board().Demo();
            else new Board().TestView();
        }
        catch(Exception e){Console.Error.WriteLine(e);Environment.ExitCode=1;}
    }
}
