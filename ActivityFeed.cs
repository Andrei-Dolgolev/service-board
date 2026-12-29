using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;

partial class Board {
    // Each event remains independently addressable. A summary is only a way
    // of reading similar records on a given day, never a new task or session.
    sealed class FeedRecord {
        internal Project Item;
        internal Use Event;
        internal string Key;
    }
    sealed class FeedLine {
        internal string Kind,Key,Group;
        internal FeedRecord Record;
        internal bool Expanded,Many,MultipleOrigins;
        public string Title {get;set;}
        public string Meta {get;set;}
        public string Contents {get;set;}
        public string Time {get;set;}
        public string DayLabel {get;set;}
        public string DayHelp {get;set;}
        public Thickness Indent {get;set;}
        public double BarWidth {get;set;}
        public Visibility ShowDate {get{return Has(DayLabel)?Visibility.Visible:Visibility.Collapsed;}}
        public string SessionLabel {get;set;}
        public string Hint {get;set;}
        public string SessionHelp {get;set;}
        public string Arrow {get{return Expanded?"M5 8L10 13L15 8":"M8 5L13 10L8 15";}}
        public string Access {get{return Title+", "+Meta+(Kind=="Day"?", filter to this day":(Expanded?", expanded":", collapsed"));}}
        public string Icon {get{return Record.Item.glyph;}}
        public string Tint {get{return Record.Item.tint;}}
        public string Tone {get{return Record.Item.tone;}}
        public Visibility Single {get{return Many?Visibility.Collapsed:Visibility.Visible;}}
        public string OpenLabel {get{
            var p=Record.Item;
            return p.state=="archived"?"View archive":p.IsDataset?"View dataset":p.IsWorkflow?"View workflow":Category(p)==0?"View service":"View item";
        }}
        public string OpenHelp {get{return "Open the current item in "+sections[Category(Record.Item)]+"\n"+Record.Item.pathLabel;}}
    }
    sealed class FeedTemplates:DataTemplateSelector {
        public override DataTemplate SelectTemplate(object value,DependencyObject container){
            var row=value as FeedLine;
            return row==null?null:(DataTemplate)((FrameworkElement)container).FindResource("Feed"+row.Kind);
        }
    }
    bool InFeed {get{return Daily&&Section==ActivitySection;}}
    bool feedShowEvents;
    ComboBox feedOrder;
    string feedFocusKey;
    readonly HashSet<string> expandedFeed=new HashSet<string>();
    readonly HashSet<string> closedFeedMonths=new HashSet<string>();
    ItemsControl feedRows;
    ScrollViewer FeedScroll {get{
        feedRows.ApplyTemplate();
        return feedRows.Template.FindName("ActivityFeed",feedRows) as ScrollViewer;
    }}
    Window BuildRediscover() {
        var panel=new DialogSurface(w,"Rediscover","Browse past work across all folders. Choose an item to inspect it without starting it.",790,750);
        var mode=new ComboBox{Style=(Style)w.FindResource(typeof(ComboBox)),ItemsSource=new[]{"Workflows","Local services"},SelectedIndex=0,Width=143,Margin=new Thickness(0,0,10,0)};
        var order=new ComboBox{Style=(Style)w.FindResource(typeof(ComboBox)),ItemsSource=new[]{"Oldest activity first","Latest activity first"},SelectedIndex=0,Width=179};
        AutomationProperties.SetName(mode,"Items to rediscover");
        AutomationProperties.SetName(order,"Order by last recorded activity");
        var toolbar=new DockPanel{Margin=new Thickness(0,1,0,8)};
        toolbar.Children.Add(mode);toolbar.Children.Add(order);
        var counter=new TextBlock{VerticalAlignment=VerticalAlignment.Center,TextAlignment=TextAlignment.Right,Foreground=ColorBrush("#546C7C")};
        toolbar.Children.Add(counter);
        panel.Body.Children.Add(toolbar);
        var rows=new StackPanel();
        panel.Body.Children.Add(rows);
        Action render=()=>{
            rows.Children.Clear();
            var items=view.services.Where(p=>Category(p)==(mode.SelectedIndex==0?WorkflowSection:0)&&Has(p.last))
                .OrderBy(p=>p.last,StringComparer.Ordinal).ThenBy(p=>p.name).ToArray();
            if(order.SelectedIndex==1)Array.Reverse(items);
            counter.Text=items.Length.ToString("N0")+" recorded";
            if(items.Length==0)rows.Children.Add(new TextBlock{Text="No dated items yet. Try another category or connect more history.",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,24,0,0)});
            string previous=null;
            foreach(var p in items){
                DateTime stamp;
                if(!DateTime.TryParseExact(p.last,"yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out stamp))continue;
                var month=stamp.ToString("MMMM yyyy",CultureInfo.InvariantCulture);
                if(previous!=month){
                    previous=month;
                    rows.Children.Add(new TextBlock{Text=month,FontSize=14,FontWeight=FontWeights.SemiBold,Foreground=ColorBrush("#12765F"),Margin=new Thickness(0,18,0,4)});
                }
                var row=new DockPanel{LastChildFill=true};
                var open=new Button{Content=p.IsWorkflow?"View workflow":"View service",Style=(Style)w.FindResource("ghost"),MinWidth=112,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(12,0,0,0)};
                AutomationProperties.SetName(open,open.Content+" "+p.name);
                DockPanel.SetDock(open,Dock.Right);
                open.Click+=delegate{panel.Dialog.Close();GoToCard(Category(p),p.id);};
                row.Children.Add(open);
                var info=new StackPanel();
                var label=FeedJoin(stamp.ToString("MMM d",CultureInfo.InvariantCulture),p.name);
                info.Children.Add(new TextBlock{Text=label,TextWrapping=TextWrapping.Wrap,FontSize=15,FontWeight=FontWeights.SemiBold});
                string[] output=p.IsWorkflow?p.workflow.outputs:null;
                var files=(output??new string[0]).Select(FeedFolder).Where(Has).Distinct().ToArray();
                var details=files.Length==0?p.purpose:"Outputs    "+String.Join(", ",files.Take(4))+(files.Length>4?" +"+(files.Length-4):"");
                info.Children.Add(new TextBlock{Text=details,TextWrapping=TextWrapping.Wrap,FontSize=13,Margin=new Thickness(0,4,0,3)});
                var sub=FeedJoin(String.Join(", ",(p.uses??new Use[0]).Select(FeedAgent).Distinct().Take(3)),FeedFolder(p.location),p.IsWorkflow?p.workflow.state:p.family);
                info.Children.Add(new TextBlock{Text=sub,FontSize=12,Foreground=ColorBrush("#546C7C"),TextTrimming=TextTrimming.CharacterEllipsis,ToolTip=p.location});
                row.Children.Add(info);
                rows.Children.Add(new Border{Child=row,BorderThickness=new Thickness(0,0,0,1),BorderBrush=ColorBrush("#DFE7EA"),Padding=new Thickness(0,11,0,11)});
            }
        };
        mode.SelectionChanged+=delegate{render();};
        order.SelectionChanged+=delegate{render();};
        render();
        panel.Action("Done",true).IsCancel=true;
        return panel.Dialog;
    }

    Window BuildAgentSetup() {
        var panel=new DialogSurface(w,"Agent access","Let a connected agent look up previous work. No background server is required.",744,665);
        var mode=new ComboBox{Style=(Style)w.FindResource(typeof(ComboBox)),ItemsSource=new[]{"Codex  ·  Windows","Claude Code  ·  Windows","Claude Code  ·  Ubuntu on WSL"},SelectedIndex=0};
        panel.Field(panel.Body,"Agent",mode);
        panel.Section("Read-only MCP connection");
        var instructions=new TextBlock{TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,6,0,8)};
        panel.Body.Children.Add(instructions);
        var snippet=panel.Selectable("","MCP connection configuration");
        panel.Body.Children.Add(new Border{Child=snippet,Background=ColorBrush("#F1F6F7"),Padding=new Thickness(12,7,12,12),CornerRadius=new CornerRadius(8)});
        panel.Section("What the agent receives");
        panel.Body.Children.Add(new TextBlock{Text="Search returns titles, types and dates. Details can include recorded ports, script and output filenames, agents and outcomes. Your AI provider can see returned results. Only connect trusted clients.",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,5,0,7)});
        panel.Body.Children.Add(new TextBlock{Text="These tools cannot run jobs, change schedules, read file contents or retrieve chats. Remove the service_board entry from the client to disconnect.",TextWrapping=TextWrapping.Wrap});
        var copy=panel.Action("Copy configuration");
        copy.Click+=delegate{try{Clipboard.SetText(snippet.Text);copy.Content="Copied";}catch{panel.Feedback("Select and copy the configuration text.");}};
        panel.Action("Done",true).IsCancel=true;
        Action refresh=()=>{
            instructions.Text=mode.SelectedIndex==0?"Add this section to your Codex config.toml and restart Codex.":
                "Save this JSON as board-mcp.json and start Claude Code with claude --mcp-config board-mcp.json. Keep the file private.";
            copy.Content="Copy configuration";
            try{snippet.Text=Run("agent-config "+new[]{"codex","claude","wsl"}[mode.SelectedIndex]).Trim();copy.IsEnabled=true;}
            catch{snippet.Text="Could not read the local configuration. Check your installation.";copy.IsEnabled=false;}
        };
        mode.SelectionChanged+=delegate{refresh();};
        refresh();
        return panel.Dialog;
    }
    void WireFeed(){
        feedRows=Get<ItemsControl>("FeedRows");
        feedOrder=Get<ComboBox>("FeedOrder");
        feedOrder.ItemsSource=new[]{"Recently active","Most events"};
        feedOrder.SelectedIndex=0;
        feedOrder.SelectionChanged+=delegate{if(InFeed&&!updating)RenderFeed(list.Items.Cast<Project>().ToArray());};
        Btn("Rediscover").Click+=delegate{if(view!=null)BuildRediscover().ShowDialog();};
        feedRows.ItemTemplateSelector=new FeedTemplates();
        feedRows.AddHandler(Button.ClickEvent,new RoutedEventHandler(FeedClick));
        Btn("FeedReset").Click+=delegate{if(Filtered)ResetFilters();else ShowSources();};
        Btn("FeedGrouped").Click+=delegate{SetFeedMode(false);};
        Btn("FeedEvents").Click+=delegate{SetFeedMode(true);};
    }
    void SetFeedMode(bool raw){
        if(feedShowEvents==raw)return;
        feedShowEvents=raw;
        feedFocusKey=null;
        RenderFeed(list.Items.Cast<Project>().ToArray());
    }
    void FeedClick(object sender,RoutedEventArgs e){
        var button=e.OriginalSource as Button;
        var line=button==null?null:button.DataContext as FeedLine;
        if(!InFeed||line==null)return;
        e.Handled=true;
        var record=line.Record;
        feedFocusKey=line.Key+"|"+button.Uid;
        switch(button.Uid){
            case "Older":
                Btn("More").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                return;
            case "Day":
                if(day==line.Group){day="";Refilter();}
                else SelectDate(DateTime.ParseExact(line.Group,"yyyy-MM-dd",CultureInfo.InvariantCulture));
                return;
            case "Month":
                if(!closedFeedMonths.Add(line.Group))closedFeedMonths.Remove(line.Group);
                break;
            case "Current":
                OpenFromActivity(record.Item);
                return;
            case "Session":
                if(!line.MultipleOrigins){
                    ShowOriginalSession(record.Item,record.Event);
                    return;
                }
                goto case "Expand";
            case "Folder":
            case "Breakdown":
            case "Remainder":
            case "Expand":
                if(!expandedFeed.Add(line.Key))expandedFeed.Remove(line.Key);
                break;
        }
        RenderFeed(list.Items.Cast<Project>().ToArray(),true);
    }
    // Virtualized rows wrap at different heights. The panel estimates its
    // pixel offset, so remember a visible row's actual position as well.
    sealed class FeedAnchor {
        public string Key;
        public double Y;
        public int Insertion=-1;
    }
    FeedAnchor VisibleFeedAnchor(string key){
        var scroll=FeedScroll;
        var panel=Descendant<VirtualizingStackPanel>(feedRows);
        if(scroll==null||panel==null)return null;
        var focused=Keyboard.FocusedElement as Button;
        var focus=focused==null?null:focused.DataContext as FeedLine;
        if(!Has(key)&&feedRows.IsKeyboardFocusWithin&&focus!=null)key=focus.Key+"|"+focused.Uid;
        FeedAnchor top=null;
        foreach(FrameworkElement container in panel.Children){
            var line=container.DataContext as FeedLine;
            if(line==null||line.Kind=="Older")continue;
            double y=container.TranslatePoint(new Point(),scroll).Y;
            if(y+container.ActualHeight<=0||y>=scroll.ViewportHeight)continue;
            if(Has(key)&&key.StartsWith(line.Key+"|",StringComparison.Ordinal))
                return new FeedAnchor{Key=key,Y=y,Insertion=line.Kind=="Remainder"?feedRows.Items.IndexOf(line):-1};
            if(top==null||y<top.Y)top=new FeedAnchor{Key=line.Key+"|",Y=y};
        }
        return top;
    }
    void FocusFeed(string key,double? anchorY=null){
        if(!InFeed||feedRows.Items.Count==0)return;
        var scroll=FeedScroll;
        if(scroll==null)return;
        if(!Has(key))scroll.ScrollToTop();
        feedRows.UpdateLayout();
        var rows=feedRows.Items.Cast<FeedLine>();
        int split=Has(key)?key.LastIndexOf('|'):-1;
        string id=split<0?null:key.Substring(0,split);
        var match=id!=null?rows.FirstOrDefault(l=>l.Key==id):rows.FirstOrDefault(l=>l.Kind=="Folder"||l.Kind=="Action"||l.Kind=="Event");
        if(match==null)return;
        int index=feedRows.Items.IndexOf(match);
        var gen=feedRows.ItemContainerGenerator;
        if(gen.ContainerFromIndex(index)==null){
            var panel=Descendant<VirtualizingStackPanel>(feedRows);
            if(panel==null)return;
            panel.BringIndexIntoViewPublic(index);
            feedRows.UpdateLayout();
        }
        string uid=split<0?null:key.Substring(split+1);
        if(uid!=""&&gen.ContainerFromIndex(index)!=null){
            var button=FindFeedButton(gen.ContainerFromIndex(index),uid);
            if(button!=null)button.Focus();
        }
        for(int pass=0;anchorY.HasValue&&pass<3;pass++){
            feedRows.UpdateLayout();
            var container=gen.ContainerFromIndex(index) as FrameworkElement;
            if(container==null)return;
            double delta=container.TranslatePoint(new Point(),scroll).Y-anchorY.Value;
            if(Math.Abs(delta)<1)return;
            scroll.ScrollToVerticalOffset(scroll.VerticalOffset+delta);
        }
    }
    static Button FindFeedButton(DependencyObject root,string uid){
        var b=root as Button;
        if(b!=null&&(uid==null||uid==b.Uid))return b;
        for(int i=0;i<VisualTreeHelper.GetChildrenCount(root);i++){
            var hit=FindFeedButton(VisualTreeHelper.GetChild(root,i),uid);
            if(hit!=null)return hit;
        }
        return null;
    }
    // Count distinct items, not the number of receipts per run. In particular
    // one workflow may record several script steps and one mention may name
    // many data files. Neither is evidence of a successful file write.
    static string ActionPhrase(Use u){
        switch(u.status){
            case "dataset":
                var why=u.why??"";
                if(why.StartsWith("Mentioned"))return "Mentioned";
                if(why.StartsWith("Linked"))return "Linked";
                if(why.StartsWith("Created or edited"))return "Created or edited";
                if(why.StartsWith("Output target"))return "Output target  · ";
                if(why.StartsWith("Input argument")||why.StartsWith("Database argument"))return "Input  · ";
                return "Referenced";
            case "script":return "Ran";
            case "workflow":return (u.why??"").EndsWith(" · Completed")?"Ran":"Workflow activity";
            case "tool":return "Called";
            case "artifact":return "File activity";
            case "attempt":return "Tried to launch";
            case "contact":return "Received a response from";
            case "opened":return "Opened";
            case "available":return "Found a local address for";
            case "dispatched":return "Sent a launch command for";
            case "process":case "ready":return "Launched";
            default:return "Recorded";
        }
    }
    static string FeedNoun(Use u,int count){
        string noun;
        switch(u.status){
            case "script":noun="script";break;
            case "artifact":noun="file";break;
            case "tool":noun="MCP tool";break;
            case "dataset":noun="dataset";break;
            case "workflow":noun="workflow";break;
            case "contact":noun="endpoint";break;
            default:noun="service";break;
        }
        return count.ToString("N0")+" "+noun+(count==1?"":"s");
    }
    static string FeedSummary(Use u,string subject){
        switch(u.status){
            case "workflow":return ActionPhrase(u)=="Ran"?"Ran "+subject:"Workflow activity  ·  "+subject;
            case "artifact":return "File activity  ·  "+subject;
            default:return ActionPhrase(u)+" "+subject;
        }
    }
    static string EventCount(int n){return n.ToString("N0")+(n==1?" event":" events");}
    static string FeedFolder(string path){
        if(!Has(path))return "";
        return path.TrimEnd('/','\\').Split('/','\\').Last();
    }
    static string FeedJoin(params string[] texts){return String.Join("   ·   ",texts.Where(Has));}
    static string FeedAgent(Use u){return Has(u.source)?u.source:"Source unknown";}
    static string SessionTip(Use u){
        if(!HasSession(u))return "Inspect the recorded source. No verified session link is available.";
        if(!Has(u.sessionId)&&Has(u.sessionFile))return "Inspect the original transcript. Its conversation ID could not be verified.";
        return "See recorded activity from this original session"+(Has(u.sessionId)?"\n"+u.sessionId:"");
    }
    static string SessionAction(Use u){
        if(!HasSession(u))return "Source";
        if(Has(u.sessionId))return "Session";
        return Has(u.sessionFile)?"Transcript":"History";
    }
    FeedLine EventLine(FeedRecord entry){
        var p=entry.Item;
        var u=entry.Event;
        return new FeedLine{Kind="Event",Key=entry.Key,Record=entry,Time=u.at.Substring(11,5),
            Indent=new Thickness(feedShowEvents?33:76,0,12,0),Group=p.activityDay,DayHelp="Show "+p.dayHeading,
            DayLabel=feedShowEvents||Has(day)?null:DateTime.ParseExact(p.activityDay,"yyyy-MM-dd",CultureInfo.InvariantCulture).ToString("MMM d",CultureInfo.InvariantCulture),
            Title=p.rowTitle,Meta=FeedJoin(FeedAgent(u),Has(u.why)?u.why:Label(u.status),FeedFolder(u.location)),
            SessionLabel=SessionAction(u),SessionHelp=SessionTip(u),Hint=p.pathLabel+"\n"+u.@ref};
    }

    FeedLine SummaryLine(string key,FeedRecord[] entries){
        var first=entries[0];
        var u=first.Event;
        var items=entries.GroupBy(e=>e.Item.id).Select(g=>g.First().Item).ToArray();
        var actors=entries.Select(e=>FeedAgent(e.Event)).Distinct().ToArray();
        int linked=entries.Where(e=>HasSession(e.Event)).Select(e=>e.Event.sessionKind+e.Event.sessionKey).Distinct().Count();
        bool multi=entries.Length>1&&(linked!=1||entries.Any(e=>!HasSession(e.Event)));
        bool many=items.Length>1;
        string subject=many?FeedNoun(u,items.Length):first.Item.rowTitle;
        string label=multi?(linked>1&&entries.All(e=>Has(e.Event.sessionId))?linked+" sessions":EventCount(entries.Length)):SessionAction(u);
        string sources=String.Join(", ",actors);
        int days=entries.Select(e=>e.Item.activityDay).Distinct().Count();
        string info=many?String.Join(", ",items.Take(2).Select(p=>p.shortTitle))+(items.Length>2?" +"+(items.Length-2):""):
            (entries.Length>1?EventCount(entries.Length):FeedFolder(u.location));
        bool reveal=expandedFeed.Contains(key) ^ Has(query.Text);
        var title=FeedSummary(u,subject);
        var lastDay=DateTime.ParseExact(first.Item.activityDay,"yyyy-MM-dd",CultureInfo.InvariantCulture);
        string dateLabel=lastDay.ToString("MMM d",CultureInfo.InvariantCulture);
        if(days>1){
            var firstDay=DateTime.ParseExact(entries.Last().Item.activityDay,"yyyy-MM-dd",CultureInfo.InvariantCulture);
            dateLabel=firstDay.ToString("MMM d",CultureInfo.InvariantCulture)+"–"+lastDay.Day;
        }
        return new FeedLine{Kind="Action",Key=key,Record=first,Expanded=reveal,Many=many,MultipleOrigins=multi,
            Group=first.Item.activityDay,DayHelp=(days>1?"Most recent event. ":"")+"Show "+first.Item.dayHeading,
            DayLabel=Has(day)?null:dateLabel,
            Title=title,Meta=FeedJoin(sources,days>1?days+" days":u.at.Substring(11,5),info),
            SessionLabel=label,SessionHelp=multi?"Expand to inspect the source of each event":SessionTip(u),
            Hint=title+"\n"+sources+"\n"+(reveal?"Collapse":"Show")+" "+EventCount(entries.Length)};
    }
    // Use recorded working folders directly, including work outside a repository.
    // A folder count measures indexed events, never commits or completed tasks.
    static string FolderName(string path){
        if(!Has(path))return "Folder not recorded";
        string[] parts=path.Replace('\\','/').Split(new[]{'/'},StringSplitOptions.RemoveEmptyEntries);
        return parts.Length<2?path:String.Join("/",parts.Skip(parts.Length-2));
    }
    // A project is anchored to a recorded working directory. Attach common
    // subfolders only when their parent is also known. Never group on a leaf
    // name alone or look for repositories outside the connected history.
    static readonly HashSet<string> subordinateFolders=new HashSet<string>(new[]{
        "data","exports","output","outputs","dist","reports","scripts","src","tools","public","artifacts"
    },StringComparer.OrdinalIgnoreCase);
    Dictionary<string,string> ProjectFolders(){
        var known=new Dictionary<string,string>();
        foreach(var p in view.services){
            foreach(var u in p.uses)if(Has(u.location))known[Canonical(u.location)]=u.location;
        }
        var result=new Dictionary<string,string>();
        foreach(var pair in known){
            string item=pair.Key,root=pair.Value;
            int slash;
            while((slash=item.LastIndexOf('/'))>0&&subordinateFolders.Contains(item.Substring(slash+1))){
                item=item.Substring(0,slash);
                if(known.ContainsKey(item))root=known[item];
            }
            result[pair.Key]=root;
        }
        return result;
    }
    static string ProjectContents(IEnumerable<Project> projects){
        var items=projects.GroupBy(p=>p.id).Select(g=>g.First());
        return FeedJoin(items.GroupBy(p=>Category(p)==6?"archived item":p.IsDataset?"dataset":p.IsWorkflow?"workflow":
            Category(p)==0?"service":p.status=="artifact"?"file":p.status=="script"?"script":
            p.status=="tool"?"tool":p.status=="contact"?"response":"attempt")
            .Select(g=>g.Count()+" "+g.Key+(g.Count()==1?"":"s")).ToArray());
    }
    IEnumerable<FeedLine> ProjectTimeline(IEnumerable<Project> projects,string period,Dictionary<string,string> roots){
        var groups=projects.GroupBy(p=>Canonical(p.location)==""?"":Canonical(roots[Canonical(p.location)]))
            .Select(g=>new{Id=g.Key,Path=Has(g.Key)?roots[g.Key]:"",Name=FolderName(Has(g.Key)?roots[g.Key]:""),
                Records=g.ToArray(),Latest=g.Max(p=>p.visible.Max(u=>u.time)),Count=g.Sum(p=>p.visible.Length)})
            .OrderByDescending(g=>feedOrder.SelectedIndex==1?g.Count:g.Latest).ThenByDescending(g=>g.Count).ThenBy(g=>g.Name,StringComparer.OrdinalIgnoreCase).ToArray();
        if(groups.Length==0)yield break;
        int maxCount=groups.Max(g=>g.Count);
        string key="ranking:"+period;
        bool open=!expandedFeed.Contains(key);
        int known=groups.Count(g=>Has(g.Id));
        int n=groups.Where(g=>Has(g.Id)).Sum(g=>g.Count);
        int unknown=groups.Where(g=>!Has(g.Id)).Sum(g=>g.Count);
        string title=known>0?"Recorded "+EventCount(n)+(known==1?" in 1 project":" across "+known.ToString("N0")+" projects"):"";
        if(unknown>0)title=FeedJoin(title,EventCount(unknown)+" without a recorded folder");
        yield return new FeedLine{Kind="Breakdown",Key=key,Expanded=open,Title=title};
        if(!open)yield break;
        const int initial=8;
        string more="folders:"+period;
        bool all=expandedFeed.Contains(more)||Has(query.Text);
        var collisions=new HashSet<string>(groups.GroupBy(g=>g.Name,StringComparer.OrdinalIgnoreCase).Where(g=>g.Count()>1).Select(g=>g.Key),StringComparer.OrdinalIgnoreCase);
        foreach(var g in groups.Take(all?groups.Length:initial)){
            string projectKey="folder:"+period+"~"+g.Id;
            bool byDefault=groups.Length==1||Has(query.Text)||Has(day)&&groups.Length<=3;
            bool expanded=byDefault^expandedFeed.Contains(projectKey);
            string last=g.Records.Select(p=>p.activityDay).OrderByDescending(d=>d).First();
            string contents=FeedJoin(Has(day)?"":DateTime.ParseExact(last,"yyyy-MM-dd",CultureInfo.InvariantCulture).ToString("MMM d",CultureInfo.InvariantCulture),ProjectContents(g.Records));
            string name=collisions.Contains(g.Name)?g.Path:g.Name;
            yield return new FeedLine{Kind="Folder",Key=projectKey,Expanded=expanded,Title=name,
                Meta=EventCount(g.Count),BarWidth=Math.Max(4,104.0*g.Count/maxCount),
                Contents=contents,Hint=(Has(g.Path)?g.Path:"Folder not recorded")+"\n"+contents+"\n"+(expanded?"Collapse":"Show project activity")};
            if(!expanded)continue;
            var entries=FeedEntries(g.Records);
            foreach(var action in entries.GroupBy(e=>Category(e.Item)+"~"+e.Event.status+"~"+ActionPhrase(e.Event))){
                var line=SummaryLine("a:"+projectKey+"~"+action.Key,action.ToArray());
                yield return line;
                if(line.Expanded)foreach(var entry in action)yield return EventLine(entry);
            }
        }
        int hidden=groups.Length-initial;
        if(hidden>0&&!Has(query.Text))yield return new FeedLine{Kind="Remainder",Key=more,
            Title=all?"Show fewer projects":"Show "+hidden.ToString("N0")+" more "+(hidden==1?"project":"projects")};
    }
    static FeedRecord[] FeedEntries(IEnumerable<Project> projects){
        return projects.SelectMany(FeedRecords).OrderByDescending(e=>e.Event.time)
            .ThenByDescending(e=>e.Event.at,StringComparer.Ordinal).ToArray();
    }
    static IEnumerable<FeedRecord> FeedRecords(Project item){
        var seen=new Dictionary<string,int>();
        foreach(var u in item.visible){
            string key="e:"+item.rowKey+"\n"+u.time+"\n"+u.source+"\n"+u.status+"\n"+u.@ref;
            int n;
            seen.TryGetValue(key,out n);
            seen[key]=n+1;
            yield return new FeedRecord{Item=item,Event=u,Key=key+"\n"+n};
        }
    }
    IEnumerable<FeedLine> Timeline(Project[] projects){
        var roots=feedShowEvents?null:ProjectFolders();
        foreach(var month in projects.GroupBy(p=>p.month)){
            if(day==""){
                bool open=!closedFeedMonths.Contains(month.Key);
                yield return new FeedLine{Kind="Month",Key="m:"+month.Key,Group=month.Key,Expanded=open,
                    Title=month.Key,Meta=month.First().activityMonth.Summary};
                if(!open)continue;
            }
            if(!feedShowEvents){
                foreach(var row in ProjectTimeline(month,Has(day)?day:month.Key,roots))yield return row;
                continue;
            }
            foreach(var date in month.GroupBy(p=>p.activityDay)){
                var entries=FeedEntries(date);
                var heading=DateTime.ParseExact(date.Key,"yyyy-MM-dd",CultureInfo.InvariantCulture);
                if(day=="")yield return new FeedLine{Kind="Day",Key="d:"+date.Key,Group=date.Key,
                    Title=heading.ToString("dddd, d MMMM",CultureInfo.InvariantCulture),Meta=EventCount(entries.Length)};
                foreach(var entry in entries)yield return EventLine(entry);
            }
        }
        if(Btn("More").Visibility==Visibility.Visible)
            yield return new FeedLine{Kind="Older",Key="Older",Title=Btn("More").Content.ToString()};
    }
    void RenderFeed(Project[] projects,bool toggle=false){
        Show("FeedPanel",InFeed);
        Show("FeedOrder",InFeed&&!feedShowEvents);
        Show("BrowserPanels",!InFeed);
        if(!InFeed){
            feedRows.ItemsSource=null;
            return;
        }
        var scroll=FeedScroll;
        var offset=scroll.VerticalOffset;
        bool keep=preserveList||toggle;
        var anchor=keep&&!restoringActivity&&(toggle||offset>0||feedRows.IsKeyboardFocusWithin)
            ?VisibleFeedAnchor(toggle?feedFocusKey:null):null;
        if(!keep&&!restoringActivity){
            expandedFeed.Clear();closedFeedMonths.Clear();feedFocusKey=null;
        }
        Text("FeedHeading",day!=""?DateTime.ParseExact(day,"yyyy-MM-dd",CultureInfo.InvariantCulture).ToString(DayFormat,CultureInfo.InvariantCulture):
            feedShowEvents?"Event history":"Contribution activity");
        foreach(var b in new[]{Btn("FeedEvents"),Btn("FeedGrouped")}){
            bool active=(b==Btn("FeedEvents"))==feedShowEvents;
            b.Background=ColorBrush(active?"#DDF1E9":"#FFFFFF");
            b.Foreground=ColorBrush(active?"#075E4A":"#324C5B");
            b.BorderBrush=ColorBrush(active?"#92CDB6":"#D7E1E7");
            AutomationProperties.SetName(b,(active?"Selected, ":"")+b.Content);
        }
        Show("FeedRows",projects.Length>0);
        Show("FeedEmpty",projects.Length==0);
        if(projects.Length==0){
            Text("FeedNoResults",Get<TextBlock>("EmptyHeading").Text);
            Text("FeedEmptyHint",Get<TextBlock>("EmptyHint").Text);
            Btn("FeedReset").Content=Btn("EmptyReset").Content;
        }
        var rendered=Timeline(projects).ToArray();
        // Show more projects inserts above its button. Follow the first new
        // project in that slot rather than jumping past the revealed rows.
        if(toggle&&anchor!=null&&anchor.Insertion>=0&&anchor.Insertion<rendered.Length&&rendered[anchor.Insertion].Kind=="Folder")
            anchor.Key=rendered[anchor.Insertion].Key+"|Folder";
        feedRows.ItemsSource=rendered;
        scroll.ScrollToVerticalOffset(keep?offset:0);
        if(anchor!=null){
            Action resume=()=>{if(feedRows.ItemsSource==rendered)FocusFeed(anchor.Key,anchor.Y);};
            if(w.IsLoaded)w.Dispatcher.BeginInvoke(resume,DispatcherPriority.Loaded);
            else resume();
        }
    }
}
