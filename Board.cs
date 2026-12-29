using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Collections.Generic;
using System.ComponentModel;
using System.Reflection;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Globalization;
using System.Windows.Markup;
using System.Windows.Threading;
using System.Windows.Input;
using System.Threading.Tasks;
using System.Text.RegularExpressions;

public class Source {
    public string id, kind, label, root, status, checkedAt, coverage;
}
public class RecallResult { public string[] ids; public string error; }
public class Evidence { public string source, clue, @ref; }
public class SourceChoice : INotifyPropertyChanged {
    public string Name { get; set; }
    public string Title { get; set; }
    public string Icon {get;set;}
    public string Description {get;set;}
    public string Hint {get{return Description??(Name=="Codex"?"Codex · Unknown client":Name==""?Title:Name);}}
    int total;
    public int Count {
        get { return total; }
        set {
            if(total==value)return;
            total=value;
            var changed=PropertyChanged;
            if(changed!=null)changed(this,new PropertyChangedEventArgs("Count"));
        }
    }
    public event PropertyChangedEventHandler PropertyChanged;
}
public class Use { public string at, source, status, why, @ref,location; public long time; }
public class WorkflowRunner {
    public string script, interpreter, directory, problem, schedule, next, last, state, message, fingerprint, timerIssue;
    public bool timerEnabled, recovered;
    public string[] commands;
    public string provenance;
    public bool HasTimer {get{return !String.IsNullOrEmpty(schedule);}}
    public bool IncompleteReview {
        get{return recovered&&(commands==null||commands.Length==0||commands.Any(String.IsNullOrWhiteSpace)||
            !Regex.IsMatch(fingerprint??"",@"\A[a-f0-9]{64}\z"));}
    }
    public bool ScriptBlocked {get{return IncompleteReview||!String.IsNullOrEmpty(problem)&&problem!=timerIssue;}}
}
public class WorkflowInfo {
    public string kind, state, schedule, scheduler, next, outcome, lastSuccess, recoveryIssue;
    public string[] scripts, outputs;
    public WorkflowRunner runner;
    public bool Scheduled {get{return kind=="scheduled"||runner!=null&&runner.HasTimer;}}
    public bool ReadyToRun {get{return kind=="once"&&runner!=null&&!runner.ScriptBlocked&&CurrentState!="running";}}
    public string CurrentState {
        get {
            if(kind!="once"||runner==null)return state;
            if(runner.state=="running")return "running";
            if(runner.IncompleteReview||!String.IsNullOrEmpty(runner.problem))return "blocked";
            return String.IsNullOrEmpty(runner.state)?"ready":runner.state;
        }
    }
    public bool NeedsAttention {
        get {
            var value=CurrentState;
            if(value=="ready")value=state;
            return value=="blocked"||value=="failed"||value=="incomplete"||
                (kind=="scheduled"&&Regex.IsMatch(outcome??"",@"^(Failed|Interrupted)\b"));
        }
    }
    public string StateLabel {
        get {
            switch(CurrentState) {
                case "ready":return "Ready";
                case "blocked":return "Needs review";
                case "running":return "Running";
                case "failed":return "Failed";
                case "incomplete":return "Incomplete";
                case "completed":return "Completed";
                case "disabled":return "Disabled";
                case "scheduled":return "Scheduled";
                default:return "No run recorded";
            }
        }
    }
}
public class ScheduleCheck { public string name, status; public int count; }
public partial class Project {
    public string id, purpose, location, tags, state, review, url, start, artifact;
    public string first,last,family,status,why,customTags;
    public int count,port;
    public Use[] uses;
    public Use[] visible;
    public WorkflowInfo workflow;
    public bool IsWorkflow {get{return status=="workflow";}}
    public string WorkflowSource {get{return workflow!=null&&!String.IsNullOrEmpty(workflow.scheduler)?workflow.scheduler:family??"Workflow";}}
    public string month {get;set;}
    public string activityText {get;set;}
    public string pathLabel {get{return String.IsNullOrEmpty(location)?"Folder not recorded":location;}}
    public string rowKey {get{return id+"|"+month+"|"+location;}}
    public Project Slice(Use[] events) {
        var row=(Project)MemberwiseClone();
        row.visible=events;
        var recent=events.FirstOrDefault();
        if(recent!=null&&!IsWorkflow)row.location=recent.location;
        DateTime date;
        bool dated=DateTime.TryParseExact(recent==null?"":recent.at,"yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out date);
        row.Decorate(date,dated);
        row.month=recent==null?(IsWorkflow?"No run recorded":"Saved manually"):dated?date.ToString("MMMM yyyy",CultureInfo.InvariantCulture):"Unknown date";
        row.activityText=recent==null?"":(dated?date.ToString("d MMM HH:mm",CultureInfo.InvariantCulture)+" · ":"")+
            events.Length.ToString("N0")+(events.Length==1?" event":" events");
        return row;
    }
    public string name {get;set;}
    public Evidence[] evidence;
    public string agentText {
        get {
            if(visible.Length==0)return IsWorkflow?WorkflowSource:"Saved manually";
            var agents=visible.Select(u=>u.source).Distinct().ToArray();
            return agents[0]+(agents.Length>1?" +"+(agents.Length-1):"");
        }
    }
    public string subtitle {get{return visible.Length==0?agentText:
        String.Join(", ",visible.Select(u=>u.source).Distinct())+"  ·  "+visible[0].at+"  ·  "+family;}}
    public bool Due { get {return !String.IsNullOrEmpty(review) && String.CompareOrdinal(review,DateTime.Today.ToString("yyyy-MM-dd"))<=0 && state!="archived";} }
}
public class View { public Project[] services; public Source[] sources; public ScheduleCheck[] scheduleChecks; }

partial class Board {
    static readonly string Root=Path.GetDirectoryName(typeof(Board).Assembly.Location);
    static readonly Encoding Utf8=new UTF8Encoding(false);
    internal static readonly string BundledNode=Path.Combine(Root,@"runtime\node.exe");
    internal static readonly string SystemNode=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"nodejs\node.exe");
#if BUNDLED_NODE
    internal static readonly string Node=BundledNode;
#else
    internal static readonly string Node=NodePath();
    static string NodePath(){
        var recorded=Path.Combine(Root,"node.path");
        if(File.Exists(recorded)){
            var path=File.ReadAllText(recorded).Trim();
            if(Regex.IsMatch(path,@"\A[A-Za-z]:\\[^""\r\n]*\\node\.exe\z",RegexOptions.IgnoreCase)&&File.Exists(path))return path;
        }
        return SystemNode;
    }
#endif
    static JavaScriptSerializer Json() {return new JavaScriptSerializer {MaxJsonLength=32000000};}
    static string Run(string action,object input=null) {
        // Only fixed verbs go on the command line. Editable fields travel on stdin.
        var info=new ProcessStartInfo(Node,"--disable-warning=ExperimentalWarning board.mjs "+action) {
            WorkingDirectory=Root,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardOutput=true,RedirectStandardInput=true,RedirectStandardError=true,
            StandardOutputEncoding=Utf8,StandardErrorEncoding=Utf8
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        using (var proc=Process.Start(info)) {
            var output=proc.StandardOutput.ReadToEndAsync();
            var error=proc.StandardError.ReadToEndAsync();
            if(input!=null) {
                var bytes=Utf8.GetBytes(Json().Serialize(input));
                proc.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
            }
            proc.StandardInput.Close();
            bool daily=action.StartsWith("workflow-daily ",StringComparison.Ordinal);
            if(!proc.WaitForExit(daily?29*60000:action.StartsWith("coverage")?180000:90000)) {
                proc.Kill();
                throw new Exception(daily?"The daily workflow timed out.":"Scan took too long. Check your local sources.");
            }
            if(proc.ExitCode!=0) throw new Exception(error.Result.Trim());
            return output.Result;
        }
    }

    Window w;
    ListBox list;
    TextBox query;
    ListBox provider,filter;
    ComboBox year,scope,workflowFilter;
    string SelectedSource {get{return provider.SelectedIndex>0?((SourceChoice)provider.SelectedItem).Name:null;}}
    int monthLimit=2;
    CheckBox children;
    const string AllFolders="All folders";
    const string Unknown="Folder not recorded";
    ActivityGrid calendar;
    string day="";
    View view;
    Project[] category;
    HashSet<string> recallIds;
    string[] rankedIds;
    int queryVersion;
    bool recalling;
    bool updating,scanning,editing;
    string preferred;
    T Get<T>(string key) where T:class {return (T) w.FindName(key);}
    Button Btn(string key) {return Get<Button>(key);}
    void Text(string key,string value) { Get<TextBlock>(key).Text=value??""; }
    void Show(string key,bool visible) { Get<FrameworkElement>(key).Visibility=visible?Visibility.Visible:Visibility.Collapsed; }
    Project Current {get{return list.SelectedItem as Project;}}
    static bool Has(string value) {return !String.IsNullOrWhiteSpace(value);}
    static string Canonical(string value) {
        string path=(value??"").Trim().Trim('"').Replace('\\','/').TrimEnd('/');
        if(path.StartsWith("/mnt/")&&path.Length>=6&&(path.Length==6||path[6]=='/'))path=path[5]+":"+path.Substring(6);
        path=Regex.Replace(path,@"^//(?:wsl\.localhost|wsl\$)/Ubuntu/","/",RegexOptions.IgnoreCase);
        return path.Length>=2&&path[1]==':'?path.ToLowerInvariant():path;
    }
    bool InScope(string location) {
        string target=Canonical(scope.Text);
        if(!Has(target)||target==AllFolders)return true;
        if(target==Unknown)return !Has(location);
        string path=Canonical(location);
        return path==target||children.IsChecked==true&&path.StartsWith(target+"/",StringComparison.Ordinal);
    }
    static string Label(string state) {
        switch(state){case "workflow":return "Workflow activity";case "tool":return "Agent tool call";case "process":return "Process started";case "ready":return "Reported ready";
          case "opened":return "Local app used";case "available":return "Launcher returned local URL";
          case "dispatched":return "Launch command succeeded";case "script":return "Script ran";case "artifact":return "File activity";
          case "attempt":return "Unconfirmed launch";case "contact":return "HTTP response";default:return "Saved manually";}
    }
    static int Category(Project p) {
        if(p.state=="archived")return 6;
        switch(p.status){
            case "ready":case "process":case "dispatched":case "opened":case "available":case "manual":return 0;
            case "script":case "artifact":return 1;
            case "contact":return 2;
            case "tool":return 3;
            case "attempt":return 4;
            case "workflow":return WorkflowSection;
            default:return -1;
        }
    }
    void QueryChanged() {
        queryVersion++;
        recallIds=null;
        Show("SearchStatus",false);
        Btn("Funes").Content="Search Funes";
        Btn("Funes").IsEnabled=!recalling&&Has(query.Text);
        monthLimit=2;Refilter();
    }
    void ShowRecall(int version,RecallResult result) {
        if(version!=queryVersion)return;
        bool ok=result!=null&&!Has(result.error)&&result.ids!=null;
        recallIds=ok?new HashSet<string>(result.ids):null;
        rankedIds=ok?result.ids:null;
        if(ok)preferred="";
        Btn("Funes").Content=ok?"Clear Funes":"Search Funes";
        string problem=result==null?"":(result.error??"").Trim();
        if(problem.Length>180)problem=problem.Substring(0,177)+"…";
        Text("SearchStatus",ok?"Funes results with your current filters. Type to return to word search.":
            "Funes unavailable. Showing word matches. "+problem);
        Show("SearchStatus",true);
        monthLimit=2;Refilter();
    }
    async void Recall() {
        if(recalling||!Has(query.Text))return;
        if(recallIds!=null){QueryChanged();return;}
        var term=query.Text.Trim();
        int version=queryVersion;
        recalling=true;Btn("Funes").IsEnabled=false;
        Text("SearchStatus","Searching with Funes…");Show("SearchStatus",true);
        try {
            var result=await Task.Run(()=>Json().Deserialize<RecallResult>(Run("recall",new {query=term})));
            ShowRecall(version,result);
        }catch(Exception){ShowRecall(version,null);}
        finally{recalling=false;Btn("Funes").IsEnabled=Has(query.Text);}
    }
    static string SafeFolder(string path) {
        if(!Has(path)) return null;
        if(Regex.IsMatch(path,@"^/mnt/[a-zA-Z]/"))path=path[5]+":"+path.Substring(6).Replace('/','\\');
        if(path.StartsWith("/home/")) path=@"\\wsl.localhost\Ubuntu"+path.Replace('/','\\');
        if(!Regex.IsMatch(path,@"^(?:[a-zA-Z]:[\\/]|\\\\wsl\.localhost\\Ubuntu\\home\\)") ||
           path.Contains("\"") || path.Contains("..") || path.Substring(2).Contains(":")) return null;
        return path;
    }
    static Uri SafeLink(string text) {
        Uri u;
        if(!Uri.TryCreate(text,UriKind.Absolute,out u)||u.UserInfo.Length!=0) return null;
        return u.Scheme=="https"||u.Scheme=="http"&&u.IsLoopback?u:null;
    }
    static int Port(Project p) {
        var url=SafeLink(p.url);
        if(url!=null && url.IsLoopback) return url.Port;
        var match=Regex.Match(p.start??"", @"\b[Pp]ort\s+(\d{2,5})");
        return match.Success?Int32.Parse(match.Groups[1].Value):-1;
    }
    void Refilter() {
        if(updating||view==null||category==null) return;
        var prev=preferred??(Current==null?"":Current.IsWorkflow?Current.id:Current.rowKey); preferred=null;
        var scroller=preserveList?Descendant<ScrollViewer>(list):null;
        var offset=scroller==null?0:scroller.VerticalOffset;
        Show("Hint",query.Text.Length==0);
        Show("KeyTip",!compact&&query.Text.Length==0);
        Show("ClearQuery",query.Text.Length>0);
        Show("Reset",Filtered);
        Show("ResetPath",HasFolder);
        Show("Descendants",HasFolder&&scope.Text!=Unknown);
        var terms=Regex.Split(query.Text.Trim(),@"\s+");
        var selected=SelectedSource;
        var matches=category.Where(p=>(!liveOnly||p.live!=null&&p.live.Running&&p.live.AliasOf==null)&&(!manualOnly||ManualStart(p))&&(!OnWorkflows||WorkflowMatch(p))&&(recallIds==null||recallIds.Contains(p.id))).ToArray();
        Text("ListTitle",liveOnly?"Running now":manualOnly?"Manual start":sections[Section]);
        AttachLive();
        var sourceCounts=provider.Items.Cast<SourceChoice>().ToDictionary(s=>s.Name,s=>new HashSet<string>());
        Func<Use,bool> fromSource=u=>selected==null||u.source==selected;
        Func<string,bool> search=value=>recallIds!=null||terms.All(t=>value.IndexOf(t,StringComparison.OrdinalIgnoreCase)>=0);
        bool grouped=!liveOnly&&!manualOnly&&recallIds==null&&sort.SelectedIndex==0;
        var calendarEvents=new List<Use>();
        var timeline=new List<Project>();
        foreach(var p in matches){
            var common=String.Join(" ",new[]{p.name,p.shortTitle,p.purpose,p.start,p.status=="tool"?"":p.customTags,p.url,p.family,p.artifact});
            if(p.workflow!=null)common+=" "+String.Join(" ",new[]{p.workflow.scheduler,p.workflow.schedule,p.workflow.StateLabel,p.workflow.outcome,
                p.location,String.Join(" ",p.workflow.scripts??new string[0]),String.Join(" ",p.workflow.outputs??new string[0])});
            if(p.workflow!=null&&p.workflow.runner!=null){
                var runner=p.workflow.runner;
                common+=" "+runner.script+" "+(runner.HasTimer?"daily "+runner.schedule:"")+
                    (runner.recovered?" recovered "+runner.provenance+" "+String.Join(" ",runner.commands??new string[0]):"");
            }
            var filtered=p.uses.Where(u=>(InScope(u.location)||p.IsWorkflow&&InScope(p.location))&&
                search(common+" "+u.at+" "+u.location+" "+u.why+" "+u.source+" "+u.@ref)).ToArray();
            calendarEvents.AddRange(filtered.Where(u=>fromSource(u)&&u.at.Length>=10));
            var period=filtered.Where(u=>day!=""?u.at.StartsWith(day):year.SelectedIndex<=0||u.at.StartsWith((string)year.SelectedItem)).ToArray();
            bool undated=(p.status=="manual"||p.IsWorkflow&&p.uses.Length==0)&&day==""&&year.SelectedIndex<=0&&InScope(p.location)&&search(common+" "+p.location);
            string origin=p.IsWorkflow?p.WorkflowSource:"Manual";
            if(period.Length>0||undated)sourceCounts[""].Add(p.id);
            foreach(var key in period.Select(u=>u.source).Where(Has).Distinct())sourceCounts[key].Add(p.id);
            if(undated)sourceCounts[origin].Add(p.id);
            // A workflow can span directories and months. Keep it together under its latest matching date.
            var groups=period.Where(fromSource).GroupBy(u=>p.IsWorkflow?"":(grouped&&u.at.Length>=7?u.at.Substring(0,7):"")+"|"+Canonical(u.location));
            foreach(var group in groups)timeline.Add(p.Slice(group.ToArray()));
            if(undated&&(selected==null||selected==origin))
                timeline.Add(p.Slice(new Use[0]));
        }
        foreach(var row in timeline)row.singleSource=selected!=null;
        foreach(SourceChoice choice in provider.Items)choice.Count=sourceCounts[choice.Name].Count;
        var ordered=timeline
            .OrderByDescending(p=>p.visible.Length==0?0:p.visible[0].time).ThenBy(p=>p.name).ToArray();
        if(recallIds!=null)ordered=ordered.OrderBy(p=>Array.IndexOf(rankedIds,p.id)).ToArray();
        else if(sort.SelectedIndex==1)ordered=ordered.OrderByDescending(p=>p.visible.Length).ToArray();
        else if(sort.SelectedIndex==2)ordered=ordered.OrderBy(p=>p.title,StringComparer.CurrentCultureIgnoreCase).ToArray();
        var months=ordered.Where(p=>p.visible.Length>0).Select(p=>p.month).Distinct().ToArray();
        bool page=grouped&&ordered.Length>60&&months.Length>monthLimit;
        var show=new HashSet<string>(months.Take(monthLimit));
        matches=page?ordered.Where(p=>show.Contains(p.month)||p.visible.Length==0).ToArray():ordered;
        Show("More",page);
        if(page)Btn("More").Content="Show older activity  ·  "+(ordered.Length-matches.Length)+" more";
        Show("Sort",recallIds==null);
        Text("ResultsTitle",recallIds!=null?"Funes results":grouped?"Timeline":"Results");
        var newest=calendarEvents.OrderByDescending(u=>u.time).FirstOrDefault();
        var periodYear=day!=""?day.Substring(0,4):year.SelectedIndex>0?(string)year.SelectedItem:
            newest!=null?newest.at.Substring(0,4):year.Items.Count>1?(string)year.Items[1]:DateTime.Today.Year.ToString();
        int y=Int32.Parse(periodYear);
        var counts=calendarEvents.Where(u=>u.at.StartsWith(periodYear)).GroupBy(u=>u.at.Substring(0,10)).ToDictionary(g=>g.Key,g=>g.Count());
        calendar.Draw(y,counts,day);
        Show("ClearDate",day!="");
        if(day!="")Btn("ClearDate").Content=DateTime.ParseExact(day,"yyyy-MM-dd",CultureInfo.InvariantCulture).ToString("d MMM yyyy",CultureInfo.InvariantCulture);
        CalendarLayout();
        int yearCount=counts.Values.Sum();
        Text("ActivityTitle",y+"    ·    "+yearCount.ToString("N0")+(yearCount==1?" event":" events")+" across "+counts.Count+(counts.Count==1?" day":" days"));
        var total=ordered.Select(p=>p.id).Distinct().Count();
        var events=ordered.Sum(p=>p.visible.Length);
        if(OnWorkflows){
            int scheduled=ordered.Count(p=>p.workflow!=null&&p.workflow.Scheduled);
            Text("Count",(total-scheduled).ToString("N0")+" one-time   ·   "+scheduled.ToString("N0")+" scheduled");
        }else Text("Count",total.ToString("N0")+(total==1?" item":" items")+"   ·   "+events.ToString("N0")+(events==1?" event":" events"));
        var collection=new ListCollectionView(matches);
        if(grouped)collection.GroupDescriptions.Add(new PropertyGroupDescription("month"));
        changingList=true;
        try {
            list.ItemsSource=collection;
            list.SelectedItem=matches.FirstOrDefault(p=>p.rowKey==prev||p.id==prev)??matches.FirstOrDefault();
        } finally {changingList=false;}
        if(preserveList&&scroller!=null)scroller.ScrollToVerticalOffset(offset);
        else if(Current!=null)list.ScrollIntoView(Current);
        EmptyState(Current==null);
        Details();
    }
    void Details() {
        var p=Current;
        Show("Detail",p!=null); Show("Empty",p==null);
        if(p==null){detailsKey=null;return;}
        var latest=p.visible.FirstOrDefault();
        var activityLabel=Label(latest==null?p.status:latest.status);
        if((p.status=="artifact"||p.IsWorkflow) && Has(p.family))activityLabel=p.family;
        var identity=p.rowKey+"|"+SelectedSource+"|"+day;
        bool changed=detailsKey!=identity;
        detailsKey=identity;
        Text("Tag",activityLabel);
        Text("Title",p.title.EndsWith(" · HTTP preview")?p.title:p.shortTitle);
        Get<TextBlock>("Title").ToolTip=p.name;
        Show("Pin",p.state!="archived");
        var glyph=Get<System.Windows.Shapes.Path>("Glyph");
        glyph.Data=System.Windows.Media.Geometry.Parse(p.glyph);
        glyph.Stroke=(System.Windows.Media.Brush)new System.Windows.Media.BrushConverter().ConvertFromString(p.tone);
        Get<Border>("Mark").Background=(System.Windows.Media.Brush)new System.Windows.Media.BrushConverter().ConvertFromString(p.tint);
        Text("Agent",p.agentText+(Has(p.family)?"   ·   "+p.family:""));
        System.Windows.Automation.AutomationProperties.SetName(Btn("Pin"),p.pinned?"Unpin":"Pin for later");
        Btn("Pin").ToolTip=(p.pinned?"Unpin":"Pin for later")+"   (Ctrl + D)";
        Btn("Pin").Foreground=p.pinned?System.Windows.Media.Brushes.DarkGoldenrod:(System.Windows.Media.Brush)w.FindResource("muted");
        Btn("Pin").Background=p.pinned?System.Windows.Media.Brushes.Cornsilk:System.Windows.Media.Brushes.Transparent;
        Text("Purpose",p.purpose);
        Show("Purpose",Has(p.purpose));
        bool reason=!p.IsWorkflow&&latest!=null&&Has(latest.why)&&latest.why!=p.purpose&&p.status!="opened";
        Show("Why",reason);
        if(reason)Text("Why",(p.status=="tool"?"Operation   ·   ":"Reason   ·   ")+latest.why);
        var source=SelectedSource;
        var history=source==null?p.uses:p.uses.Where(u=>u.source==source).ToArray();
        Show("Dates",history.Length>0);
        Text("Dates",history.Length==0?"":(source??"All activity")+"    ·    First "+history.Last().at+
            "    ·    Last "+history.First().at+"    ·    "+history.Length.ToString("N0")+" total");
        Show("FolderBox",Has(p.location));
        Text("PathLabel",p.family=="Static HTTP server"?"Served folder":p.family=="Python preview"?"Script folder":"Working folder");
        Show("FocusPath",Has(p.location));
        Show("RecipeHead",!p.IsWorkflow&&Has(p.start));Show("RecipeBox",!p.IsWorkflow&&Has(p.start));
        Show("ArtifactBox",!p.IsWorkflow&&Has(p.artifact));Text("Artifact",p.artifact);
        Text("Recipe",p.status=="opened"?"How to open":p.status=="script"||p.status=="artifact"?"Recorded script":"Start instructions");
        Text("Path",p.location);
        Text("Start",p.start);
        Text("Address",p.url);
        Show("Endpoint",!p.IsWorkflow&&Has(p.url));Show("Review",!p.IsWorkflow&&Has(p.review));
        int port=Port(p);
        var others=view.services.Where(q=>q.id!=p.id && Category(q)==0 && port>0 && Port(q)==port &&
            (p.live==null||q.live==null||(p.live.AliasOf??p.id)!=(q.live.AliasOf??q.id))).Select(q=>q.shortTitle).Distinct().ToArray();
        string warning="Also recorded on port "+port+"   ·   "+String.Join(", ",others.Take(3))+
            (others.Length>3?" and "+(others.Length-3)+" more":"")+".";
        var launch=others.Length>0?LaunchPlan.Make(p,port):null;
        if(launch!=null&&launch.Flexible)
            warning+=" You can change the port in Run.";
        Text("Collision",warning);
        Show("Warning",others.Length>0);
        var groups=p.visible.GroupBy(u=>new {date=u.at.Split(' ')[0],u.source,description=Has(u.why)?u.why:Label(u.status)}).ToArray();
        Get<ItemsControl>("Evidence").ItemsSource=groups.Take(30).Select(g=>new {
            Text=g.Key.date+"   ·   "+g.Key.source+(g.Key.description==activityLabel?"":"   ·   "+g.Key.description),
            Times=g.Count()==1?g.First().at.Split(' ').Last():g.Count()+" events"
        }).ToArray();
        Show("Proof",latest!=null);
        if(changed)Get<Expander>("Proof").IsExpanded=false;
        Text("References",String.Join("\n\n",p.visible.Take(30).Select(u=>u.at+" · "+u.source+"\n"+u.@ref))+
            (p.visible.Length>30?"\n\nShowing the latest 30 references. Choose a day to narrow the history.":""));
        Text("Tags",p.customTags);
        Show("Tags",!p.IsWorkflow&&Has(p.customTags));
        Text("Review",Has(p.review)?(p.Due?"Review due   ":"Review on   ")+p.review:"");
        Btn("Remind").Content=p.Due?"Mark reviewed":"Review in a week";
        Show("Remind",!p.IsWorkflow&&p.state!="archived");
        Show("Folder",SafeFolder(p.location)!=null);
        Show("Link",!p.IsWorkflow&&SafeLink(p.url)!=null);
        Show("Copy",Has(p.start));
        Btn("Copy").Content="Copy";
        Show("Edit",!p.IsWorkflow);Show("CopyAddress",Has(p.url));
        WorkflowDetails(p);
        LiveDetails(p);
        if(changed)Get<ScrollViewer>("Detail").ScrollToTop();
    }
    void RefreshMenus(bool changedCategory) {
        if(updating||view==null)return;
        updating=true;
        int index=Section;
        Show("WorkflowFilter",OnWorkflows);
        Show("LiveOnly",!OnWorkflows);
        Show("Schedules",OnWorkflows);
        Show("Coverage",!OnWorkflows);
        Text("AgentCaption",OnWorkflows?"Sources":"Agents");
        SearchHint();
        if(changedCategory)workflowFilter.SelectedIndex=0;
        foreach(var item in view.services)item.pinned=pins.Contains(item.id);
        foreach(var item in filter.Items.Cast<SourceChoice>()){
            int i=Array.IndexOf(sections,item.Name);
            item.Count=view.services.Count(p=>InSection(p,i));
        }
        category=view.services.Where(p=>InSection(p,index)).ToArray();
        Text("ListTitle",sections[index]);
        var prev=OnWorkflows&&changedCategory?null:SelectedSource;
        var labels=category.SelectMany(p=>p.uses.Select(u=>u.source)).Where(Has).ToList();
        labels.AddRange(category.Where(p=>p.IsWorkflow&&p.uses.Length==0).Select(p=>p.WorkflowSource));
        if(category.Any(p=>p.status=="manual"))labels.Add("Manual");
        var options=new[]{""}.Concat(labels.Distinct().OrderBy(x=>x=="Codex Desktop"?0:x=="Codex CLI"?1:x=="Manual"?3:2)
            .ThenBy(x=>x)).Select(x=>new SourceChoice{Name=x,Icon=Icons.Agent(x),Title=SourceTitle(x,labels)}).ToArray();
        provider.ItemsSource=options;
        provider.SelectedIndex=Math.Max(0,Array.FindIndex(options,s=>s.Name==prev));
        Show("Agents",options.Length>1);
        var current=year.SelectedItem as string;
        var years=new[]{"All years"}.Concat(category.SelectMany(p=>p.uses).Where(u=>u.at.Length>=4)
            .Select(u=>u.at.Substring(0,4)).Distinct().OrderByDescending(x=>x)).ToArray();
        year.ItemsSource=years;year.SelectedIndex=Math.Max(0,Array.IndexOf(years,current));
        var existing=scope.Text;
        var folders=new[]{AllFolders}.Concat(category.SelectMany(p=>p.uses.Select(u=>u.location).Concat(new[]{p.location}))
            .Select(s=>Has(s)?s:Unknown).GroupBy(Canonical).Select(g=>g.First()).OrderBy(x=>x)).ToArray();
        if(changedCategory){
            day="";monthLimit=2;
            if(!folders.Skip(1).Any(folder=>InScope(folder==Unknown?"":folder)))existing=AllFolders;
        }
        if(changedCategory||(!scope.IsKeyboardFocusWithin&&!scope.IsDropDownOpen)){
            scope.ItemsSource=folders;scope.Text=Has(existing)?existing:AllFolders;
        }
        updating=false;
        Refilter();
    }
    bool preserveList;
    void Apply(View data,bool checkedNow) {
        preserveList=view!=null&&checkedNow;
        view=data;
        AttachLive();
        try{RefreshMenus(false);}finally{preserveList=false;}
        int active=view.sources.Count(s=>s.status=="Connected"||s.status=="Catching up");
        Text("Connected",active+" of "+view.sources.Length+" connected");
        Text("Status",(checkedNow?"Last scan at "+DateTime.Now.ToString("HH:mm"):"Local index")+"    ·    Auto-scan every minute");
    }
    static string SourceSummary(Source s) {
        return s.label+"   ·   "+s.status+(Has(s.coverage)?"\n"+s.coverage:"")+"\n"+s.root;
    }
    async void Reload(bool scan) {
        if(scanning||editing)return;
        scanning=true;
        Btn("Refresh").IsEnabled=false;
        if(scan)Text("Status","Scanning local history…");
        var source=view;
        try {
            string command=scan?(OnWorkflows?"sync --all --workflows --json":"sync --all --json"):"status --all --json";
            var data=await Task.Run(()=>Json().Deserialize<View>(Run(command)));
            if(!editing&&view==source){Apply(data,scan);Poll();}
        } catch(Exception e) {Text("Status",e.Message);}
        finally {scanning=false;Btn("Refresh").IsEnabled=true;}
    }
    void Save(object raw) {
        var saved=Json().Deserialize<Project>(Run("save",raw));
        var updated=Json().Deserialize<View>(Run("status --all --json"));
        var target=updated.services.FirstOrDefault(p=>p.id==saved.id);
        // Editing or scheduling a review should keep the active search and
        // client. A newly added service has no historical date or client.
        if(view!=null&&view.services.Any(p=>p.id==saved.id)){
            Apply(updated,false);
            Text("Status",list.Items.Cast<Project>().Any(p=>p.id==saved.id)?"Changes saved":"Changes saved. This item is outside the current view.");
            return;
        }
        preferred=saved.id;
        updating=true; day="";year.SelectedIndex=0;scope.Text=AllFolders;
        Section=target==null?0:Math.Max(0,Category(target));
        provider.SelectedIndex=0;query.Clear();monthLimit=10000;updating=false;
        Apply(updated,false);
    }
    void Error(Exception err){MessageBox.Show(w,err.Message,"Service Board",MessageBoxButton.OK,MessageBoxImage.Warning);}
    void BuildWindow() {
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Board.xaml")) w=(Window)XamlReader.Load(stream);
        w.MaxHeight=Math.Max(w.MinHeight,SystemParameters.WorkArea.Height-20);
        w.MaxWidth=Math.Max(w.MinWidth,SystemParameters.WorkArea.Width);
        list=Get<ListBox>("List");query=Get<TextBox>("Query");
        provider=Get<ListBox>("Provider");filter=Get<ListBox>("Filter");
        scope=Get<ComboBox>("Scope");children=Get<CheckBox>("Descendants");
        WireWorkspace();WireLive();WireWorkflows();
        scope.Text=AllFolders;
        scope.AddHandler(TextBox.TextChangedEvent,new TextChangedEventHandler(delegate {
            if(!updating)scope.Dispatcher.BeginInvoke(new Action(delegate{monthLimit=2;Refilter();}),DispatcherPriority.DataBind);
        }));
        scope.DropDownClosed+=delegate{monthLimit=2;Refilter();};
        children.Click+=delegate{Refilter();};
        Btn("ResetPath").Click+=delegate{scope.Text=AllFolders;Refilter();};
        Btn("FocusPath").Click+=delegate{if(Current!=null){scope.Text=Current.location;Refilter();}};
        Btn("More").Click+=delegate{
            var old=new HashSet<string>(list.Items.Cast<Project>().Select(p=>p.month));
            monthLimit+=3;Refilter();
            var next=list.Items.Cast<Project>().FirstOrDefault(p=>!old.Contains(p.month));
            if(next!=null){list.SelectedItem=next;list.ScrollIntoView(next);}
        };
        year=Get<ComboBox>("Year");
        calendar=new ActivityGrid(Get<StackPanel>("Calendar"),value=>{day=day==value?"":value;Refilter();});
        Btn("ClearDate").Click+=delegate{day="";Refilter();};
        year.SelectionChanged+=delegate{if(!updating){day="";monthLimit=2;Refilter();}};
        query.TextChanged+=delegate{QueryChanged();};
        Btn("Funes").IsEnabled=false;
        Btn("Funes").Click+=delegate{Recall();};
        query.KeyDown+=(s,e)=>{if(e.Key==Key.Enter){e.Handled=true;Recall();}};
        filter.SelectionChanged+=delegate{manualOnly=liveOnly=false;RefreshMenus(true);};
        provider.SelectionChanged+=delegate{if(!updating){monthLimit=2;preferred="";lastSource=SelectedSource;StoreOptions();Refilter();}};
        list.SelectionChanged+=delegate{if(!changingList)Details();};
        Btn("Refresh").Click+=delegate{Poll();Reload(true);};
        Btn("Sources").Click+=delegate{if(view!=null)ShowSources();};
        Btn("New").Click+=delegate{Editor(null);};
        Btn("Edit").Click+=delegate{if(Current!=null&&!Current.IsWorkflow)Editor(Current);};
        Btn("Remind").Click+=delegate{
            try{if(Current!=null&&!Current.IsWorkflow)Save(new{id=Current.id,review=Current.Due?"":DateTime.Today.AddDays(7).ToString("yyyy-MM-dd")});}catch(Exception e){Error(e);}
        };
        Btn("Folder").Click+=delegate{
            try {
                string folder=SafeFolder(Current.location);
                if(!Directory.Exists(folder))throw new Exception("This folder is unavailable. Check the path or start Ubuntu.");
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"),"\""+folder+"\""){UseShellExecute=false});
            }catch(Exception e){Error(e);}
        };
        Btn("Link").Click+=delegate{OpenCurrent();};
    }
    void Start() {
        BuildWindow();
        LoadOptions();
        CalendarLayout();
        var timer=new DispatcherTimer{Interval=TimeSpan.FromMinutes(1)};
        timer.Tick+=delegate{Reload(true);};
        w.Loaded+=async delegate{
            scanning=true;Btn("Refresh").IsEnabled=false;Btn("New").IsEnabled=false;
            try {
                Apply(await Task.Run(()=>Json().Deserialize<View>(Run("status --all --json"))),false);
                var args=Environment.GetCommandLineArgs();
                string target=args.Contains("--desktop")?"Codex Desktop":args.Contains("--cli")?"Codex CLI":lastSource;
                if(args.Contains("--workflows")){
                    Section=WorkflowSection;
                    // This optional local selection affects only the open window.
                    // Include older months so a deep link survives timeline paging.
                    if(args.Length==3&&args[1]=="--workflows"&&Regex.IsMatch(args[2],@"\A[a-f0-9]{32}\z")){
                        preferred=args[2];
                        monthLimit=Int32.MaxValue;
                        Refilter();
                    }
                }
                else if(args.Contains("--running")){liveOnly=true;ResetFilters();}
                else if(Has(target)){
                    var option=provider.Items.Cast<SourceChoice>().FirstOrDefault(s=>s.Name==target);
                    if(option!=null)provider.SelectedItem=option;
                }
            }catch(Exception e){Text("Status",e.Message);}
            finally{remember=true;scanning=false;Btn("New").IsEnabled=true;Btn("Refresh").IsEnabled=true;}
            query.Focus();timer.Start();heartbeat.Start();Poll();Reload(true);
        };
        w.Closed+=delegate{timer.Stop();};
        new Application().Run(w);
    }
    static string DailyCommand(string[] args){
        if(args.Length!=3||args[0]!="--workflow-run"||
           !Regex.IsMatch(args[1],@"\A[a-f0-9]{32}\z")||!Regex.IsMatch(args[2],@"\A[a-f0-9]{64}\z"))
            throw new ArgumentException("Invalid scheduled workflow.");
        return "workflow-daily "+args[1]+" "+args[2];
    }
    [STAThread] public static void Main(){
        var args=Environment.GetCommandLineArgs().Skip(1).ToArray();
        if(args.Any(a=>a.StartsWith("--workflow-run",StringComparison.OrdinalIgnoreCase))){
            // Task Scheduler expects the worker's exit status. Never display UI here.
            try{Run(DailyCommand(args));}catch(Exception){Environment.ExitCode=1;}
            return;
        }
        try{new Board().Start();}catch(Exception e){MessageBox.Show(e.ToString(),"Service Board");}
    }
}
