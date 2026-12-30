using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;

// Geometries share the same 20 x 20 view box in the sidebar and inspector.
static class Icons {
    public const string database="M2.5 5A7.5 3 0 1 1 17.5 5A7.5 3 0 1 1 2.5 5 M2.5 5V15A7.5 3 0 0 0 17.5 15V5 M2.5 10A7.5 3 0 0 0 17.5 10";
    public const string down="M5 8L10 13L15 8";
    public const string up="M5 12L10 7L15 12";
    public const string right="M8 5L13 10L8 15";
    public const string clock="M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10Z M10 5V10L13 12";
    public const string star="M10 2L12.5 7L18 8L14 12L15 17.5L10 15L5 17.5L6 12L2 8L7.5 7Z";
    public const string grid="M2 3H8V9H2Z M12 3H18V9H12Z M2 13H8V18H2Z M12 13H18V18H12Z";
    public const string code="M6 5L2 10L6 15M14 5L18 10L14 15M12 3L8 17";
    public const string workflow="M2 3H8V8H2Z M12 12H18V17H12Z M5 8V13Q5 15 7 15H12 M10 13L12 15L10 17";
    public const string http="M2 6H17L13 2M18 14H3L7 18";
    public const string tool="M3 3H8V8H3Z M12 12H17V17H12Z M8 5.5H13Q15 5.5 15 7.5V12 M5.5 8V13Q5.5 15 7.5 15H12";
    public const string attempt="M3.3 7A7.2 7.2 0 1 1 3.3 13 M3 2.8V7.5H7.7 M10 6.5V10.3 M10 13V13.3";
    public const string archive="M2 3H18V7H2Z M3.5 7V16.5H16.5V7 M8 10.5H12";
    public const string desktop="M2 3.5H18V14H2Z M10 14V17M6 17H14";
    public const string cli="M3 5L8 10L3 15 M10 15H17";
    public const string agent="M4 4H16Q18 4 18 6V12Q18 14 16 14H9L4 17V14Q2 14 2 12V6Q2 4 4 4Z M6 9H6.1M10 9H10.1M14 9H14.1";
    public const string feed="M4 3A13 13 0 0 1 17 16 M4 8A8 8 0 0 1 12 16 M6 15A1 1 0 1 1 4 15A1 1 0 1 1 6 15Z";
    public const string work="M3.5 6H16.5Q18 6 18 7.5V15Q18 16.5 16.5 16.5H3.5Q2 16.5 2 15V7.5Q2 6 3.5 6Z M7 6V3.5H13V6 M2 9L10 11L18 9 M10 10.5V12.5";
    public const string mobile="M6 2H14Q15 2 15 3V17Q15 18 14 18H6Q5 18 5 17V3Q5 2 6 2Z M9 15H11";
    public const string server="M3 3H17Q18 3 18 4V8Q18 9 17 9H3Q2 9 2 8V4Q2 3 3 3Z M3 11H17Q18 11 18 12V16Q18 17 17 17H3Q2 17 2 16V12Q2 11 3 11Z M5 6H6M5 14H6";
    public const string map="M2 5L7 2.5L13 5L18 2.5V15L13 17.5L7 15L2 17.5Z M7 2.5V15M13 5V17.5";
    public const string video="M4 4H16Q18 4 18 6V14Q18 16 16 16H4Q2 16 2 14V6Q2 4 4 4Z M8 7L13 10L8 13Z";
    public const string globe="M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10Z M2 10H18M10 2Q3.5 10 10 18Q16.5 10 10 2Z";
    public const string book="M10 5Q6 2 2 4V16Q6 14 10 17Q14 14 18 16V4Q14 2 10 5V17";
    public const string file="M4 2H12L16 6V18H4Z M12 2V6H16 M7 10H13 M7 13H11";
    public const string all="M10 2L18 6L10 10L2 6Z M2 10L10 14L18 10 M2 14L10 18L18 14";
    public static string Agent(string label) {
        if(label=="")return all;
        if(label=="Codex Desktop")return desktop;
        if(label.Contains("CLI"))return cli;
        return agent;
    }
}

public partial class Project {
    public bool pinned;
    public Visibility pinVisibility {get{return pinned?Visibility.Visible:Visibility.Collapsed;}}
    public string title {
        get {
            string suffix=" · "+port;
            return port>0 && name.EndsWith(suffix,StringComparison.Ordinal)?name.Substring(0,name.Length-suffix.Length):name;
        }
    }
    public bool singleSource;
    public string shortTitle {
        get {

            if(family=="Docker Compose"&&title.Contains(" · docker compose ")&&!String.IsNullOrEmpty(start))
                return title.Split('·')[0].Trim()+" · "+start.Split(' ').Last()+" · Docker";
            if(family=="Dev server"&&title.Contains(" · npm run dev -w "))
                return title.Split('·')[0].Trim()+" · "+title.Split(' ').Last()+" workspace";
            if(family=="Dev server"&&title.EndsWith(" · npm run dev"))
                return title.Split('·')[0].Trim()+" · direct";
            const string preview=" · HTTP preview";
            return title.EndsWith(preview)?title.Substring(0,title.Length-preview.Length):title;
        }
    }
    public string portLabel {get{return IsDayRow?"":live!=null&&live.Running?":"+live.Port+"  ":port>0?":"+port+"  ":"";}}
    public string rowHint {get{return liveHint+name+"\n"+subtitle+"\n"+pathLabel;}}
    public string rowLine {
        get {
            if(IsDayRow)return agentText+"   ·   "+dailyCaption;
            if(IsDataset)return dataset.system+"   ·   "+agentText;
            if(workflow!=null)return (workflow.Scheduled?"Scheduled":"On demand")+"   ·   "+agentText;
            var tail=pathLabel.TrimEnd('\\','/').Split('\\','/').Last();
            if(singleSource&&tail.Length>0)return tail;
            string client=agentText=="Codex"?"Unknown client":agentText;
            if(tail.Length==0||tail.Equals(shortTitle,StringComparison.OrdinalIgnoreCase))return client;
            return client+"   ·   "+tail;
        }
    }
    public bool PortChanged {get{return live!=null&&live.Running&&port>0&&live.Port>0&&live.Port!=port;}}
    public string frequency {
        get {
            if(IsDayRow)return visible.Length>1?visible.Length.ToString("N0")+" events":"";
            if(IsDataset)return !String.IsNullOrEmpty(dataset.issue)?"Unavailable":dataset.Pending?"Needs review":dataset.confirmed?"Confirmed":dataset.format;
            if(workflow!=null)return workflow.kind=="scheduled"?workflow.StateLabel:workflow.Availability;
            if(live!=null){
                if(live.Running)return "Running";
                if(live.Busy)return "Port busy";
                if(!String.IsNullOrEmpty(live.Label))return live.Label;
            }
            return visible.Length==0?"":visible.Length+(visible.Length==1?" event":" events");
        }
    }
    public string rowStatusInk { get {
        if(IsDayRow)return "#506471";
        if(IsDataset&&(dataset.Pending||!String.IsNullOrEmpty(dataset.issue)))return "#905000";
        if(live!=null&&live.Busy&&!live.Running)return "#905000";
        if(live!=null&&live.Running||workflow!=null&&workflow.ReadyToRun)return "#116650";
        return "#506471";
    }}
    public string matchHint {get;set;}
    public Visibility matchVisibility {get{return String.IsNullOrEmpty(matchHint)?Visibility.Collapsed:Visibility.Visible;}}
    public string accessibleRow {get{return String.Join(", ",new[]{shortTitle,frequency,portLabel.Trim(),agentText,pathLabel,dateLabel,matchHint}.Where(s=>!String.IsNullOrEmpty(s)));}}
    public string dateLabel {get;set;}
    public string glyph {get;set;}
    public string tone {get;set;}
    public string tint {get;set;}
    void SetIcon(string shape,string color,string background) {glyph=shape;tone=color;tint=background;}
    void Decorate(DateTime date,bool dated) {
        dateLabel=dated?date.ToString(date.Year==DateTime.Today.Year?"d MMM":"d MMM yyyy",CultureInfo.InvariantCulture):"";
        var text=(name+" "+family).ToLowerInvariant();
        if(workflow!=null) {
            var shape=workflow.Scheduled?Icons.clock:Icons.workflow;
            if(workflow.NeedsAttention)SetIcon(shape,"#A05619","#FFF1DB");
            else if(workflow.CurrentState=="running")SetIcon(shape,"#14785A","#D5F2E6");
            else if(workflow.Scheduled)SetIcon(shape,"#3667B0","#DFEAFF");
            else SetIcon(shape,"#694FAD","#F0EBFC");
        }
        else if(IsDataset){
            if(dataset.format=="RSS"||dataset.format=="Atom")SetIcon(Icons.feed,"#13745C","#D5F2E6");
            else if(dataset.format=="SQLite")SetIcon(Icons.database,"#22648D","#E3F1FC");
            else SetIcon(Icons.file,"#6F56A0","#F1ECFD");
        }
        else if(status=="script")SetIcon(Icons.code,"#336EA9","#E4F0FC");
        else if(status=="artifact")SetIcon(Icons.file,"#8152A5","#F2EBFA");
        else if(status=="contact")SetIcon(Icons.http,"#366DB5","#E8F0FB");
        else if(status=="tool")SetIcon(Icons.tool,"#6E59AC","#F0EBFC");
        else if(status=="attempt")SetIcon(Icons.attempt,"#996224","#FAEFDC");
        else if(text.Contains("feed")||text.Contains("news"))SetIcon(Icons.feed,"#13745C","#D5F2E6");
        else if(text.Contains("dashboard")||text.Contains("admin"))SetIcon(Icons.work,"#3667B0","#DFEAFF");
        else if(text.Contains("android")||text.Contains("mobile"))SetIcon(Icons.mobile,"#975A18","#FDEED6");
        else if(text.Contains("map"))SetIcon(Icons.map,"#147486","#DBF1F4");
        else if(text.Contains("youtube")||text.Contains("video"))SetIcon(Icons.video,"#BC4848","#FBE4E4");
        else if(text.Contains("docs")||text.Contains("book"))SetIcon(Icons.book,"#805690","#F3E9F8");
        else if(text.Contains("preview")||text.Contains("http"))SetIcon(Icons.globe,"#28728C","#DEF1F8");
        else SetIcon(Icons.server,"#6556A3","#EEEAFD");
    }
}

partial class Board {
    static readonly string Preferences=Path.Combine(Root,".local","board-ui.json");
    public class Options {
        public string[] pins;
        public string source;
        public bool collapsed;
    }
    readonly HashSet<string> pins=new HashSet<string>();
    string lastSource,detailsKey;
    bool compact,hideCalendar,remember,changingList,shortWindow,calendarOverride;
    ComboBox sort;
    const int WorkflowSection=8;
    static readonly string[] sections={"Local services","Scripts & files","HTTP responses","MCP tools","Launch attempts","Review due","Archive","Pinned","Workflows","Datasets","All activity"};
    static readonly string[] sectionHelp={
        "Apps, dashboards and servers that agents launched or you added. Check here to see what’s running.",
        "Individual script calls and files an agent opened or produced. Use this to find a specific file.",
        "Local addresses that answered a request. The agent may have contacted an existing server.",
        "Calls to connected tools, such as a search or file lookup, grouped by tool server.",
        "Commands that tried to start a service without enough evidence to confirm it started.",
        "Items with a review date of today or earlier. A reminder never starts a job.",
        "Items you put away. Their recorded activity stays on this computer.",
        "Items you starred for quick access. They also stay in their original category.",
        "Related steps and files grouped into a job, such as refreshing a feed. Scheduled jobs also appear here.",
        "Databases, feeds and structured files linked to agent activity. Explore read-only data, or check inferred files in Needs review.",
        "Expand a project to see what happened across days and sessions. Pick a date or switch to All events for a timeline."
    };
    static readonly string[] symbols={Icons.grid,Icons.code,Icons.http,Icons.tool,Icons.attempt,Icons.clock,Icons.archive,Icons.star,Icons.workflow,Icons.database,"M2 11H5L8 4L12 16L15 9H18"};
    static readonly int[] navigation={0,1,WorkflowSection,DatasetSection,ActivitySection,2,3,4,5,6,7};
    int Section {
        get{return filter.SelectedIndex<0?(allMatches?libraryHome:0):navigation[filter.SelectedIndex];}
        set{filter.SelectedIndex=Array.IndexOf(navigation,value);}
    }
    bool OnWorkflows {get{return Section==WorkflowSection;}}
    bool WorkflowMatch(Project p) {
        var wf=p.workflow;
        if(workflowFilter.SelectedIndex<=0)return true;
        if(wf==null)return false;
        switch(workflowFilter.SelectedIndex){
            case 1:return !wf.Scheduled;
            case 2:return wf.Scheduled;
            case 3:return wf.CurrentState=="running";
            case 4:return wf.NeedsAttention;
            case 5:return wf.MayRun;
            default:return true;
        }
    }
    bool InSection(Project p,int i) {
        if(i==ActivitySection)return Category(p)>=0&&p.uses.Any(IsDated);
        return i==7?p.pinned&&p.state!="archived":i==5?p.Due:Category(p)==i;
    }
    void LoadOptions() {
        try {
            if(!File.Exists(Preferences)||new FileInfo(Preferences).Length>1048576)return;
            var saved=Json().Deserialize<Options>(File.ReadAllText(Preferences,Utf8));
            pins.UnionWith(saved.pins??new string[0]);
            lastSource=saved.source;
            hideCalendar=saved.collapsed;
        }catch(Exception){Text("Status","Could not load view preferences.");}
    }
    void StoreOptions() {
        if(!remember)return;
        try {
            var saved=new Options{pins=pins.ToArray(),source=lastSource,collapsed=hideCalendar};
            Directory.CreateDirectory(Path.GetDirectoryName(Preferences));
            var temp=Preferences+"."+System.Diagnostics.Process.GetCurrentProcess().Id+".tmp";
            File.WriteAllText(temp,Json().Serialize(saved),Utf8);
            if(File.Exists(Preferences))File.Replace(temp,Preferences,null);
            else File.Move(temp,Preferences);
        }catch(Exception){Text("Status","Could not save your view preferences. Changes are temporary.");}
    }
    void TogglePin() {
        if(Current==null)return;
        string id=Current.id;
        if(Current.state=="archived")return;
        if(!pins.Remove(id))pins.Add(id);
        StoreOptions();
        RefreshMenus(false);
    }
    bool? focusedCalendarVisible;
    bool TaskView {get{return !Daily&&!allMatches&&(liveOnly||OnWorkflows&&workflowFilter!=null&&(workflowFilter.SelectedIndex==5||workflowFilter.SelectedIndex==3));}}
    void CalendarLayout() {
        if(!TaskView)focusedCalendarVisible=null;
        bool hidden=TaskView?focusedCalendarVisible!=true:hideCalendar||shortWindow&&!calendarOverride;
        Show("Calendar",!hidden);
        Show("Legend",!hidden&&!compact&&day=="");
        Btn("Collapse").Tag=hidden?Icons.down:Icons.up;
        Btn("Collapse").ToolTip=hidden?"Show activity calendar":"Hide activity calendar";
        Get<Border>("ActivityPanel").Padding=new Thickness(compact?11:16,hidden?5:9,compact?11:16,hidden?5:10);
    }
    void Layout(double width,double height) {
        compact=width<1060;
        bool low=height<725;
        shortWindow=low;
        Get<ColumnDefinition>("RailWidth").Width=new GridLength(compact?188:width<1210?202:220);
        bool dense=height<900;
        SizeAgentRail(height);
        filter.FontSize=provider.FontSize=compact?12:13;
        Get<StackPanel>("BrandBox").Height=low?50:dense?58:70;
        Get<Border>("RailRule").Margin=dense?new Thickness(10,9,10,9):new Thickness(10,17,10,17);
        Get<TextBlock>("LibCaption").Margin=dense?new Thickness(11,3,0,3):new Thickness(11,12,0,7);
        Get<TextBlock>("AgentCaption").Margin=new Thickness(11,0,0,dense?3:7);
        Get<Border>("SourceFooter").Padding=dense?new Thickness(0,6,0,7):new Thickness(0,10,0,14);
        Get<TextBlock>("Brand").FontSize=compact?16:19;
        int pad=compact?12:width<1210?19:24;
        Get<Border>("PageHeader").Padding=new Thickness(pad,low?9:15,pad,low?9:15);
        Get<Grid>("WorkArea").Margin=new Thickness(pad,0,pad,0);
        Get<DockPanel>("FolderBar").Margin=new Thickness(0,low?8:16,0,low?8:14);
        Get<Border>("ActivityPanel").Margin=new Thickness(0,0,0,low?8:14);
        Get<StackPanel>("Inspector").Margin=new Thickness(compact?13:19,low?12:18,compact?11:17,14);
        Get<TextBlock>("ListTitle").FontSize=compact?21:25;
        Get<TextBlock>("Title").FontSize=compact?18:21;
        SearchHint();
        scope.Width=compact?195:Math.Min(380,width*.28);
        Btn("Refresh").Content=compact?null:"Scan";
        Btn("New").Content=compact?"Add":"Add service";
        Show("KeyTip",!compact&&query.Text.Length==0);
        CalendarLayout();
    }
    void SearchHint(){
        Text("Hint",compact?"Search library":"Search services, workflows, datasets or ports");
        Btn("Reset").Content=compact?"Reset":"Reset filters";
    }
    bool HasFolder { get{return Has(scope.Text)&&scope.Text!=AllFolders;} }
    bool Filtered { get{return HasDayCategory||DatasetFiltered||Has(query.Text)||SelectedSource!=null||year.SelectedIndex>0||HasFolder||day!=""||OnWorkflows&&workflowFilter.SelectedIndex>0;} }
    void ResetFilters() {
        bool fromLibrary=allMatches;
        SetLibraryScope(false);
        updating=true;
        dayCategory.SelectedIndex=0;
        query.Clear();day="";scope.Text=AllFolders;children.IsChecked=true;
        workflowFilter.SelectedIndex=0;ResetDatasetFilters();
        if(year.Items.Count>0)year.SelectedIndex=0;
        if(provider.Items.Count>0)provider.SelectedIndex=0;
        updating=false;preferred="";lastSource=null;
        if(fromLibrary)RefreshMenus(false);
        StoreOptions();QueryChanged();query.Focus();
    }
    void EmptyState(bool empty) {
        Show("ListEmpty",empty);
        if(empty)Text("ListEmpty","No matching activity");
        if(!empty)return;
        if(Daily){
            Text("EmptyHeading",Filtered?"No activity matches these filters":"No dated activity yet");
            Text("EmptyHint",Filtered?"Try another day, agent or folder.":"Connect your agent history to see work by day. Items without a recorded date stay in Browse.");
            Btn("EmptyReset").Content=Filtered?"Reset filters":"History sources";return;
        }
        if(manualOnly){
            Text("EmptyHeading","No matching manual services");
            Text("EmptyHint","Choose All services to return to the full list.");
            Btn("EmptyReset").Content="All services";return;
        }
        if(liveOnly){
            Text("EmptyHeading",Filtered?"No matching service":"No verified services running");
            Text("EmptyHint","Choose All services to start one. Busy ports without a verified owner stay out of this view.");
            Btn("EmptyReset").Content="All services";return;
        }
        if(OnDatasets){
            var origin=view.sources.FirstOrDefault(s=>s.label==SelectedSource&&Has(s.label));
            if(origin==null&&SelectedSource!=null&&!category.Any(p=>p.uses.Any(u=>u.source==SelectedSource))){
                Text("EmptyHeading","No datasets from "+SelectedSource);
                Text("EmptyHint","This agent is supported. Open History sources to connect or check its local history.");
                Btn("EmptyReset").Content="Reset filters";return;
            }
            if(origin!=null&&!category.Any(p=>p.uses.Any(u=>u.source==origin.label))){
                var report=view.datasetCoverage;
                var scan=report==null||report.sources==null?null:report.sources.FirstOrDefault(s=>s.label==origin.label);
                string message=scan==null||scan.status=="Not checked"?"This source has not been scanned yet.":
                    scan.status=="Unavailable"?(origin.kind=="agy"&&scan.skipped>0?
                        "No readable transcripts in "+scan.skipped+" session folders. Antigravity needs local JSONL tool records.":
                        "This history folder is unavailable. Check its location in History sources."):
                    "Checked "+scan.scanned+" history "+(scan.scanned==1?"file":"files")+
                    ". No supported dataset was found in the available records.";
                Text("EmptyHeading",origin.label);
                Text("EmptyHint",message+" Open Dataset coverage below for details.");
                Btn("EmptyReset").Content="Reset filters";return;
            }
            Text("EmptyHeading",Filtered?"No matching datasets":"No datasets found");
            Text("EmptyHint",Filtered?"Try All, another format, folder, agent or day.":"Connect your agent history, or open Dataset coverage below to check for gaps and rescan.");
            Btn("EmptyReset").Content=Filtered?"Reset filters":"History sources";return;
        }
        if(OnWorkflows){
            Text("EmptyHeading",Filtered?"No matching workflows":"No workflows found");
            Text("EmptyHint",Filtered?"Try another status, source, folder or date.":"Connect an agent in History sources, or check Schedule sources below.");
            Btn("EmptyReset").Content=Filtered?"Reset filters":"History sources";return;
        }
        var section=Section;
        if(section==0&&!Filtered&&FirstAvailableSection()>0){
            int next=FirstAvailableSection();
            Text("ListEmpty","No local services yet");
            int found=view.services.Count(p=>Category(p)==next);
            string label=next==DatasetSection?(found==1?"dataset":"datasets"):
                next==WorkflowSection?(found==1?"workflow":"workflows"):(found==1?"item":"items")+" in "+sections[next];
            Text("EmptyHeading",found.ToString("N0")+" "+label+" found");
            Text("EmptyHint","Your connected history includes work you can explore now.");
            Btn("EmptyReset").Content="View "+sections[next].ToLowerInvariant();
            return;
        }
        Text("EmptyHeading",Filtered?"No matching activity":section==7?"Keep a service here":section==5?"All caught up":"No activity yet");
        Text("EmptyHint",Filtered?"Try fewer words, another agent or a wider date range.":
            section==7?"Select the star beside a service or file to pin it here.":section==5?"Use Review in a week on any item to revisit it here.":
            section==6?"Archived items will appear here.":"Check the connected sources, or scan again after your next session.");
        Btn("EmptyReset").Content=Filtered?"Reset filters":section>=5?"Show local services":"History sources";
    }
    void CopyText(string value, string message) {
        try{if(!Has(value))return;Clipboard.SetText(value);Text("Status",message);}
        catch(Exception e){Error(e);}
    }
    void SizeAgentRail(double height){
        // Fit all supported agents on common laptop screens. Keep the
        // enclosing scroll view for smaller windows and custom sources.
        int rows=filter.Items.Count+provider.Items.Count;
        double room=height-(height<725?202:height<900?216:262);
        filter.Tag=provider.Tag=Math.Max(25,Math.Min(36,Math.Floor(room/Math.Max(rows,1))-2));
    }
    static string SourceTitle(string name,List<string> names) {
        if(name=="")return "All sources";
        if(name=="Codex")return "Codex (unknown)";
        if(name=="Antigravity"||name=="Antigravity · Ubuntu")return "Antigravity CLI"+(name!="Antigravity"&&names.Contains("Antigravity")?" · Ubuntu":"");
        var shortName=name.Replace(" · Ubuntu","");
        return name!=shortName&&names.Contains(shortName)?name:shortName;
    }
    static T Descendant<T>(DependencyObject root) where T:DependencyObject {
        if(root is T)return (T)root;
        for(int i=0;i<VisualTreeHelper.GetChildrenCount(root);i++){
            var match=Descendant<T>(VisualTreeHelper.GetChild(root,i));
            if(match!=null)return match;
        }
        return null;
    }
    void WireWorkspace(){
        sort=Get<ComboBox>("Sort");
        WireDailyActivity();
        workflowFilter=Get<ComboBox>("WorkflowFilter");
        workflowFilter.SelectionChanged+=delegate{if(!updating){preferred="";monthLimit=2;Refilter();}};
        Btn("Schedules").Click+=delegate{if(view!=null)BuildSchedulesDialog().ShowDialog();};
        Btn("LibraryGuide").Click+=delegate{BuildLibraryGuide().ShowDialog();};
        filter.ItemsSource=navigation.Select(i=>new SourceChoice{Name=sections[i],Title=sections[i],Icon=symbols[i],Description=sectionHelp[i]}).ToArray();
        filter.SelectedIndex=0;
        sort.SelectionChanged+=delegate{if(!updating){preferred="";monthLimit=2;Refilter();}};
        Btn("Pin").Click+=delegate{TogglePin();};
        Btn("ClearQuery").Click+=delegate{query.Clear();query.Focus();};
        Btn("Reset").Click+=delegate{ResetFilters();};
        Btn("EmptyReset").Click+=delegate{
            if(otherResults){ShowAllMatches();}
            else if(liveOnly||manualOnly){manualOnly=liveOnly=false;Refilter();}
            else if(Filtered)ResetFilters();
            else if(!Daily&&Section==0&&FirstAvailableSection()>0)Section=FirstAvailableSection();
            else if(!Daily&&!OnWorkflows&&!OnDatasets&&Section>=5)filter.SelectedIndex=0;
            else ShowSources();
        };
        Btn("Collapse").Click+=delegate{
            bool visible=Get<StackPanel>("Calendar").Visibility==Visibility.Visible;
            if(TaskView)focusedCalendarVisible=!visible;
            else {hideCalendar=visible;calendarOverride=true;StoreOptions();}
            CalendarLayout();
        };
        Btn("CopyAddress").Click+=delegate{if(Current!=null)CopyText(LinkFor(Current)??Current.url,"Address copied");};
        Btn("Copy").Click+=delegate{if(Current!=null)CopyText(Current.start,"Instructions copied");};
        Btn("CopyPath").Click+=delegate{if(Current!=null)CopyText(Current.artifact,"File path copied");};
        w.PreviewKeyDown+=(s,e)=>{
            if(e.Key==Key.F&&Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)){ResetFilters();e.Handled=true;}
            else if(e.Key==Key.F&&Keyboard.Modifiers==ModifierKeys.Control){query.Focus();query.SelectAll();e.Handled=true;}
            else if(e.Key==Key.D&&Keyboard.Modifiers==ModifierKeys.Control&&!InFeed){TogglePin();e.Handled=true;}
            else if(e.Key==Key.F5){Reload(true);e.Handled=true;}
            else if(e.Key==Key.Escape&&query.IsKeyboardFocusWithin&&query.Text.Length>0){query.Clear();e.Handled=true;}
            else if(e.Key==Key.Down&&query.IsKeyboardFocusWithin&&Current!=null){
                if(InFeed){FocusFeed(null);e.Handled=true;return;}
                list.ScrollIntoView(Current);list.UpdateLayout();
                var item=list.ItemContainerGenerator.ContainerFromItem(Current) as ListBoxItem;
                if(item!=null)item.Focus();else list.Focus();
                e.Handled=true;
            }
        };
        ((FrameworkElement)w.Content).SizeChanged+=(s,e)=>Layout(e.NewSize.Width,e.NewSize.Height);
    }
}
