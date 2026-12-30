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
public class Use { public string[] outputs; public string sessionKey,sessionKind,sessionId,sessionFile,sessionTitle;
    public string at, source, status, why, @ref,location,fingerprint; public long time; }
public class WorkflowRunner {
    public string script, interpreter, directory, problem, schedule, next, last, state, message, fingerprint, timerIssue;
    public bool timerEnabled, recovered;
    public string[] commands;
    public string provenance;
    public string SystemName {get{return (directory??"").StartsWith("/")?"Ubuntu (WSL)":"Windows";}}
    public string Steps {
        get{int n=commands==null?0:commands.Length;
            return recovered?n+(n==1?" step":" steps"):"script";}
    }
    public bool HasTimer {get{return !String.IsNullOrEmpty(schedule);}}
    public bool IncompleteReview {
        get{return recovered&&(commands==null||commands.Length==0||commands.Any(String.IsNullOrWhiteSpace)||
            !Regex.IsMatch(fingerprint??"",@"\A[a-f0-9]{64}\z"));}
    }
    public bool ScriptBlocked {get{return IncompleteReview||!String.IsNullOrEmpty(problem)&&problem!=timerIssue;}}
}
public class WorkflowVersion {
    public string at,source,issue;
    public long[] times;
    public string[] refs,scripts,outputs;
    public WorkflowRunner runner;
    public bool saved;
    internal int attempt;
    internal bool Matches(Use u){
        if(source!=u.source||times==null)return false;
        for(int i=0;i<times.Length;i++)
            if(times[i]==u.time&&(refs==null||i<refs.Length&&refs[i]==u.@ref))return true;
        return false;
    }
    public string Date {get{return String.IsNullOrEmpty(at)?"":at.Split(' ')[0];}}
    public string Key {get{return (saved?"saved":at)+"|"+source+"|"+(runner==null?"":runner.fingerprint)+"|"+
        (times==null?"":String.Join(",",times))+"|"+String.Join(",",refs??new string[0]);}}
    public string Caption {
        get{
            if(saved)return runner.HasTimer?"Saved daily schedule":"Saved script";
            return at+(attempt>0?"   ·   Attempt "+attempt:"")+"   ·   "+(runner==null?"Unavailable":runner.Steps)+(String.IsNullOrEmpty(source)?"":"   ·   "+source);
        }
    }
}
public class WorkflowInfo {
    public string kind, state, schedule, scheduler, next, outcome, lastSuccess, recoveryIssue;
    public string[] scripts, outputs;
    public WorkflowRunner runner;
    public WorkflowVersion[] versions;
    public bool busy;
    // Keep view selection separate from the catalog, including any pinned timer.
    internal WorkflowVersion selected,saved;
    internal string activityDate;
    public bool Scheduled {get{return kind=="scheduled"||runner!=null&&runner.HasTimer||saved!=null&&saved.runner.HasTimer;}}
    public bool ReadyToRun {get{return kind=="once"&&runner!=null&&!runner.ScriptBlocked&&CurrentState!="running";}}
    public bool MayRun {get{return ReadyToRun||kind=="once"&&CurrentState!="running"&&versions!=null&&versions.Any(v=>v.runner!=null&&!v.runner.ScriptBlocked);}}
    public string Availability {
        get{return kind!="once"||CurrentState=="running"?StateLabel:ReadyToRun?"Can run":runner==null?"Needs setup":"Needs review";}
    }
    internal WorkflowInfo WithVersion(WorkflowVersion v){
        var item=(WorkflowInfo)MemberwiseClone();
        item.selected=v;
        item.runner=v.runner;
        item.recoveryIssue=v.issue;
        return item;
    }
    // The catalog combines files across runs. Only search commands and files
    // belonging to this event so a hit selects the version that produced it.
    internal string SearchPlan(Use use){
        WorkflowVersion version=null;
        var plan=runner;
        if(use!=null){
            bool receipt=use.source=="Service Board"&&!String.IsNullOrEmpty(use.fingerprint);
            version=(versions??new WorkflowVersion[0]).FirstOrDefault(v=>receipt?
                v.runner!=null&&v.runner.fingerprint==use.fingerprint:v.Matches(use));
            if(version==null&&(!receipt||runner==null||runner.fingerprint!=use.fingerprint))return "";
            if(version!=null)plan=version.runner;
        }
        var files=use==null?outputs:version==null?null:version.outputs;
        var steps=use==null?scripts:version==null?null:version.scripts;
        return String.Join(" ",files??new string[0])+" "+String.Join(" ",steps??new string[0])+
            (plan==null?"":" "+plan.script+(plan.recovered?" recovered "+plan.provenance+" "+String.Join(" ",plan.commands??new string[0]):""));
    }
    public WorkflowInfo ForHistory(Use[] visible,string day,bool narrowed=true) {
        if(kind!="once")return this;
        bool filtered=narrowed||!String.IsNullOrEmpty(day);
        var options=versions??new WorkflowVersion[0];
        var item=(WorkflowInfo)MemberwiseClone();
        if(runner!=null&&(runner.HasTimer||!runner.recovered))
            item.saved=new WorkflowVersion{saved=true,runner=runner};
        if(!filtered){
            item.selected=item.saved??options.FirstOrDefault();
            return item;
        }
        var latest=visible.FirstOrDefault();
        item.activityDate=!String.IsNullOrEmpty(day)?day:latest==null?"":(latest.at??"").Split(' ')[0];
        WorkflowVersion match=null;
        if(latest!=null&&latest.source=="Service Board"){
            if(!String.IsNullOrEmpty(latest.fingerprint)){
                match=item.saved!=null&&item.saved.runner.fingerprint==latest.fingerprint?item.saved:
                    options.FirstOrDefault(v=>v.runner!=null&&v.runner.fingerprint==latest.fingerprint);
            }
        }else if(latest!=null){
            var matches=options.Where(v=>v.Matches(latest)).Take(2).ToArray();
            if(matches.Length==1)match=matches[0];
        }
        if(match!=null)return item.WithVersion(match);
        // A pre-upgrade catalog can lack the date index. Expose the stored
        // commands as an explicit choice, never silently attach them to a date.
        if(options.Length==0&&item.saved==null&&runner!=null)
            item.versions=new[]{new WorkflowVersion{at="Latest recovered steps",runner=runner}};
        return item.WithVersion(new WorkflowVersion{at=item.activityDate,
            issue="No verified steps for this activity. Choose another version or set up a script."});
    }
    public string CurrentState {
        get {
            if(busy)return "running";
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
    public string rowKey {get{return id+"|"+month+"|"+location+(IsDayRow?"|"+activityDay:"");}}
    public Project Slice(Use[] events,string day="") {
        var row=(Project)MemberwiseClone();
        row.visible=events;
        if(row.workflow!=null)row.workflow=workflow.ForHistory(events,day,events.Length!=uses.Length);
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
public class View { public Project[] services; public Source[] sources; public ScheduleCheck[] scheduleChecks; public DatasetCoverageReport datasetCoverage; }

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
        return RunCancelable(action,input,System.Threading.CancellationToken.None);
    }
    static string RunCancelable(string action,object input,System.Threading.CancellationToken token) {
        token.ThrowIfCancellationRequested();
        // Only fixed verbs go on the command line. Editable fields travel on stdin.
        var info=new ProcessStartInfo(Node,"--disable-warning=ExperimentalWarning board.mjs "+action) {
            WorkingDirectory=Root,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardOutput=true,RedirectStandardInput=true,RedirectStandardError=true,
            StandardOutputEncoding=Utf8,StandardErrorEncoding=Utf8
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        using (var proc=Process.Start(info))
        using (token.Register(delegate{
            try{if(!proc.HasExited)proc.Kill();}
            catch(InvalidOperationException){} catch(System.ComponentModel.Win32Exception){}
        })) {
            var output=proc.StandardOutput.ReadToEndAsync();
            var error=proc.StandardError.ReadToEndAsync();
            if(input!=null) {
                var bytes=Utf8.GetBytes(Json().Serialize(input));
                proc.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
            }
            proc.StandardInput.Close();
            bool daily=action.StartsWith("workflow-daily ",StringComparison.Ordinal);
            bool historyScan=action.StartsWith("sync ",StringComparison.Ordinal)||action.StartsWith("add ",StringComparison.Ordinal);
            if(!proc.WaitForExit(daily?29*60000:historyScan?600000:action.StartsWith("coverage")?180000:90000)) {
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
        switch(state){case "dataset":return "Data file";case "workflow":return "Workflow activity";case "tool":return "Agent tool call";case "process":return "Process started";case "ready":return "Reported ready";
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
            case "dataset":return DatasetSection;
            default:return -1;
        }
    }
    void QueryChanged() {
        queryVersion++;
        recallIds=null;
        Show("SearchStatus",false);
        Btn("Funes").Content="Search by meaning";
        Btn("Funes").IsEnabled=!recalling&&Has(query.Text);
        monthLimit=2;
        if(allMatches&&!Has(query.Text)){
            SetLibraryScope(false);
            if(!updating){RefreshMenus(false);return;}
        }
        if(!Has(query.Text))scopedQuery=false;
        if(!updating&&view!=null&&Has(query.Text)&&!Daily&&!allMatches&&!scopedQuery&&Section==0&&
           !liveOnly&&!manualOnly&&!HasFolder&&SelectedSource==null&&year.SelectedIndex<=0&&day==""){
            ShowAllMatches();
            return;
        }
        Refilter();
    }
    void ShowRecall(int version,RecallResult result) {
        if(version!=queryVersion)return;
        bool ok=result!=null&&!Has(result.error)&&result.ids!=null;
        recallIds=ok?new HashSet<string>(result.ids):null;
        rankedIds=ok?result.ids:null;
        if(ok)preferred="";
        Btn("Funes").Content=ok?"Clear Funes":"Search by meaning";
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
        var prev=preferred??(Current==null?"":Current.IsDayRow?Current.rowKey:Current.IsWorkflow||Current.IsDataset?Current.id:Current.rowKey); preferred=null;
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
        AttachLive();
        bool library=allMatches&&Has(query.Text);
        Text("ListTitle",library?"All matches":liveOnly?"Running now":manualOnly?"Manual start":sections[Section]);
        var matches=Has(query.Text)?view.services:category;
        var sourceCounts=provider.Items.Cast<SourceChoice>().ToDictionary(s=>s.Name,s=>new HashSet<string>());
        Func<Use,bool> fromSource=u=>selected==null||u.source==selected;
        Func<string,bool> search=value=>recallIds!=null||terms.All(t=>value.IndexOf(t,StringComparison.OrdinalIgnoreCase)>=0);
        bool grouped=!Daily&&!library&&!OnDatasets&&!Has(query.Text)&&!liveOnly&&!manualOnly&&recallIds==null&&sort.SelectedIndex==0;
        var searchCounts=new int[sections.Length];
        int runningHere=0,manualHere=0,discoveredHere=0,reviewHere=0;
        var calendarEvents=new List<Use>();
        var timeline=new List<Project>();
        foreach(var p in matches){
            if(recallIds!=null&&!recallIds.Contains(p.id))continue;
            int section=Category(p);
            if(HasDayCategory&&section!=daySections[dayCategory.SelectedIndex-1])continue;
            bool local=InSection(p,Section);
            if(section<0&&!local)continue;
            var common=String.Join(" ",new[]{p.name,p.shortTitle,p.purpose,p.start,p.status=="tool"?"":p.customTags,p.url,p.family,p.artifact,
                p.port>0?":"+p.port:"",p.live!=null&&p.live.Running?p.live.Address+" :"+p.live.Port:""});
            if(p.IsDataset)common+=" "+p.tags+" "+p.dataset.group+" "+p.dataset.reason;
            bool versioned=false;
            if(p.workflow!=null&&Has(query.Text)&&recallIds==null){
                common+=" "+String.Join(" ",new[]{p.workflow.scheduler,p.workflow.schedule,p.workflow.StateLabel,p.workflow.outcome,p.location});
                var runner=p.workflow.runner;
                if(runner!=null&&runner.HasTimer)common+=" daily "+runner.schedule;
                versioned=p.workflow.versions!=null&&p.workflow.versions.Length>0&&p.uses.Length>0;
                if(!versioned)common+=" "+p.workflow.SearchPlan(null);
                else if(runner!=null&&!runner.recovered)common+=" "+runner.script;
            }
            var filtered=p.uses.Where(u=>(!Daily||IsDated(u))&&(InScope(u.location)||!Daily&&p.IsWorkflow&&InScope(p.location))&&
                search(common+" "+u.at+" "+u.location+" "+u.why+" "+u.source+" "+u.@ref+" "+u.sessionId+" "+u.sessionKey+" "+u.sessionFile+
                    (versioned?" "+p.workflow.SearchPlan(u):""))).ToArray();
            var period=filtered.Where(u=>day!=""?u.at.StartsWith(day):year.SelectedIndex<=0||u.at.StartsWith((string)year.SelectedItem)).ToArray();
            bool undated=!Daily&&(p.status=="manual"||p.IsWorkflow&&p.uses.Length==0)&&day==""&&year.SelectedIndex<=0&&InScope(p.location)&&search(common+" "+p.location);
            string origin=p.IsWorkflow?p.WorkflowSource:"Manual";
            bool found=period.Any(fromSource)||undated&&(selected==null||selected==origin);
            if(found&&section>=0)searchCounts[section]++;
            if(!library&&!local)continue;
            bool running=p.live!=null&&p.live.Running&&p.live.AliasOf==null;
            if(found&&section==0){
                if(running)runningHere++;
                if(ManualStart(p))manualHere++;
            }
            if(OnDatasets){
                if(!DatasetFormatMatches(p))continue;
                if(found){
                    if(p.dataset.Pending)reviewHere++;
                    else discoveredHere++;
                }
                if(!DatasetQualityMatches(p.dataset))continue;
            }
            if(!library&&(liveOnly&&!running||manualOnly&&!ManualStart(p)||OnWorkflows&&!WorkflowMatch(p)))continue;
            calendarEvents.AddRange(filtered.Where(u=>fromSource(u)&&u.at.Length>=10));
            if(!library&&OnWorkflows&&workflowFilter.SelectedIndex==5&&!p.Slice(period.Where(fromSource).ToArray(),day).workflow.ReadyToRun)continue;
            if(period.Length>0||undated)sourceCounts[""].Add(p.id);
            foreach(var key in period.Select(u=>u.source).Where(Has).Distinct())if(sourceCounts.ContainsKey(key))sourceCounts[key].Add(p.id);
            if(undated&&sourceCounts.ContainsKey(origin))sourceCounts[origin].Add(p.id);
            if(Daily){
                foreach(var group in period.Where(fromSource).GroupBy(u=>u.at.Substring(0,10)+"|"+Canonical(u.location)))
                    timeline.Add(DayRow(p,group.OrderByDescending(u=>u.time).ToArray()));
                continue;
            }
            // A workflow can span directories and months. Keep it together under its latest matching date.
            var groups=period.Where(fromSource).GroupBy(u=>p.IsWorkflow?"":(grouped&&u.at.Length>=7?u.at.Substring(0,7):"")+"|"+Canonical(u.location));
            foreach(var group in groups)timeline.Add(p.Slice(group.ToArray(),day));
            if(undated&&(selected==null||selected==origin))
                timeline.Add(p.Slice(new Use[0]));
        }
        ShowSearchGroups(searchCounts,library);
        LiveFilters(runningHere,manualHere,library);
        ShowDatasetFilters(discoveredHere,reviewHere);
        foreach(var row in timeline){
            row.singleSource=selected!=null;
            if(Has(query.Text)&&!row.IsDayRow)
                row.matchHint=recallIds!=null?"Matched by meaning":ExplainMatch(row,terms);
            if(row.IsDataset&&!row.IsDayRow)row.LabelFileDate(OnDatasets&&sort.SelectedIndex!=3);
        }
        foreach(SourceChoice choice in provider.Items)choice.Count=sourceCounts[choice.Name].Count;
        var ordered=timeline
            .OrderByDescending(p=>p.visible.Length==0?0:p.visible[0].time).ThenBy(p=>p.name).ToArray();
        if(Daily)ordered=ordered.OrderByDescending(p=>p.visible[0].at,StringComparer.Ordinal).ToArray();
        else if(recallIds!=null)ordered=ordered.OrderBy(p=>Array.IndexOf(rankedIds,p.id)).ToArray();
        else if(sort.SelectedIndex==1)ordered=ordered.OrderByDescending(p=>p.visible.Length).ToArray();
        else if(sort.SelectedIndex==2)ordered=ordered.OrderBy(p=>p.title,StringComparer.CurrentCultureIgnoreCase).ToArray();
        else if(OnDatasets&&sort.SelectedIndex==0)
            ordered=ordered.OrderByDescending(p=>p.dataset.modified??"",StringComparer.Ordinal).ToArray();
        if(library&&sort.SelectedIndex==0&&recallIds==null)
            ordered=ordered.OrderByDescending(p=>MatchWeight(terms,p.location,p.artifact,p.name)).ToArray();
        var months=ordered.Where(p=>p.visible.Length>0).Select(p=>p.month).Distinct().ToArray();
        bool page=(Daily||grouped&&ordered.Length>60)&&months.Length>monthLimit;
        var show=new HashSet<string>(months.Take(monthLimit));
        if(library&&recallIds==null)ordered=ordered.OrderBy(p=>Array.IndexOf(navigation,Category(p))).ToArray();
        matches=page?ordered.Where(p=>show.Contains(p.month)||p.visible.Length==0).ToArray():ordered;
        Show("More",page);
        if(page)Btn("More").Content=Daily?"Show more activity  ·  "+(months.Length-monthLimit)+" older "+(months.Length-monthLimit==1?"month":"months"):
            "Show older activity  ·  "+(ordered.Length-matches.Length)+" more";
        Show("Sort",recallIds==null&&!Daily);
        if(!OnDatasets)((ComboBoxItem)sort.Items[0]).Content=library?"Best match":"Latest first";
        Text("ResultsTitle",recallIds!=null?"Funes results":library?"By category":OnDatasets?"By format":grouped?"Timeline":"Results");
        DisplayModes();
        var newest=calendarEvents.OrderByDescending(u=>u.time).FirstOrDefault();
        var periodYear=day!=""?day.Substring(0,4):year.SelectedIndex>0?(string)year.SelectedItem:
            newest!=null?newest.at.Substring(0,4):year.Items.Count>1?(string)year.Items[1]:DateTime.Today.Year.ToString();
        int y=Int32.Parse(periodYear);
        var counts=calendarEvents.Where(u=>u.at.StartsWith(periodYear)).GroupBy(u=>u.at.Substring(0,10)).ToDictionary(g=>g.Key,g=>g.Count());
        calendar.Draw(y,counts,day);
        SyncDatePicker(y);
        Show("ClearDate",day!="");
        if(day!="")Btn("ClearDate").Content=DateTime.ParseExact(day,"yyyy-MM-dd",CultureInfo.InvariantCulture).ToString("d MMM yyyy",CultureInfo.InvariantCulture);
        CalendarLayout();
        int yearCount=counts.Values.Sum();
        Text("ActivityTitle",y+"    ·    "+yearCount.ToString("N0")+(OnDatasets?(yearCount==1?" reference":" references"):(yearCount==1?" event":" events"))+" across "+counts.Count+(counts.Count==1?" day":" days"));
        Get<Border>("ActivityPanel").ToolTip=OnDatasets?"Agent references by day. File modification dates are shown separately.":null;
        var total=ordered.Select(p=>p.id).Distinct().Count();
        var events=ordered.Sum(p=>p.visible.Length);
        if(Daily){
            int days=ordered.Select(p=>p.activityDay).Distinct().Count();
            int sessions=ordered.SelectMany(p=>p.visible).Where(HasSession).Select(u=>u.sessionKind+u.sessionKey).Distinct().Count();
            string middle=InFeed?sessions.ToString("N0")+(sessions==1?" linked session":" linked sessions"):total.ToString("N0")+(total==1?" item":" items");
            Text("Count",days.ToString("N0")+(days==1?" day":" days")+"   ·   "+middle+"   ·   "+EventCount(events));
        }else if(OnWorkflows&&!library){
            int scheduled=ordered.Count(p=>p.workflow!=null&&p.workflow.Scheduled);
            Text("Count",(total-scheduled).ToString("N0")+" on demand   ·   "+scheduled.ToString("N0")+" scheduled");
        }else Text("Count",total.ToString("N0")+(total==1?" item":" items")+"   ·   "+events.ToString("N0")+(events==1?" event":" events"));
        AnnounceResults(total,Get<TextBlock>("ListTitle").Text);
        var collection=new ListCollectionView(matches);
        if(library&&recallIds==null){
            foreach(var row in matches)row.month=sections[Category(row)];
            collection.GroupDescriptions.Add(new PropertyGroupDescription("month"));
        }
        if(Daily){
            foreach(var same in matches.GroupBy(p=>new{p.activityDay,p.shortTitle}).Where(g=>g.Count()>1)){
                foreach(var row in same)
                    row.dayFolder="   ·   "+row.pathLabel.TrimEnd('/','\\').Split('/','\\').Last();
            }
            foreach(var group in matches.GroupBy(p=>p.activityMonth)){
                int activeDays=group.Select(p=>p.activityDay).Distinct().Count();
                group.Key.Summary=activeDays+(activeDays==1?" day":" days");
            }
            collection.GroupDescriptions.Add(new PropertyGroupDescription("activityMonth"));
            collection.GroupDescriptions.Add(new PropertyGroupDescription("dayHeading"));
        }else if(OnDatasets)collection.GroupDescriptions.Add(new PropertyGroupDescription("datasetGroup"));
        if(grouped)collection.GroupDescriptions.Add(new PropertyGroupDescription("month"));
        changingList=true;
        try {
            SetGroupingStyle();
            list.ItemsSource=collection;
            list.SelectedItem=matches.FirstOrDefault(p=>p.rowKey==prev||p.id==prev)??matches.FirstOrDefault();
        } finally {changingList=false;}
        if(preserveList&&scroller!=null)scroller.ScrollToVerticalOffset(offset);
        else if(Current!=null&&!InFeed)list.ScrollIntoView(Current);
        EmptyState(Current==null);
        if(Current==null)OfferSearchResults(searchCounts);
        Details();
        RenderFeed(matches);
    }
    void Details() {
        var p=Current;
        Show("DailyDetail",p!=null&&p.IsDayRow);
        Show("Detail",p!=null&&!p.IsDayRow); Show("Empty",p==null);
        if(p!=null&&p.IsDayRow){ShowDayRow(p);return;}
        if(p==null){detailsKey=null;return;}
        var latest=p.visible.FirstOrDefault();
        var activityLabel=Label(latest==null?p.status:latest.status);
        if((p.status=="artifact"||p.IsWorkflow||p.IsDataset) && Has(p.family))activityLabel=p.family;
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
        bool reason=!p.IsWorkflow&&!p.IsDataset&&latest!=null&&Has(latest.why)&&latest.why!=p.purpose&&p.status!="opened";
        Show("Why",reason);
        if(reason)Text("Why",(p.status=="tool"?"Operation   ·   ":"Reason   ·   ")+latest.why);
        var source=SelectedSource;
        var history=source==null?p.uses:p.uses.Where(u=>u.source==source).ToArray();
        Show("Dates",history.Length>0);
        var dated=history.Where(u=>Has(u.at)).ToArray();
        Text("Dates",history.Length==0?"":(source??"All activity")+
            (dated.Length==0?"    ·    Date not recorded":"    ·    First "+dated.Last().at+"    ·    Last "+dated.First().at)+
            "    ·    "+history.Length.ToString("N0")+" total");
        Show("FolderBox",Has(p.location));
        Text("PathLabel",p.IsDataset?"Data folder":p.family=="Static HTTP server"?"Served folder":p.family=="Python preview"?"Script folder":"Working folder");
        Show("FocusPath",Has(p.location));
        Show("RecipeHead",!p.IsWorkflow&&Has(p.start));Show("RecipeBox",!p.IsWorkflow&&Has(p.start));
        Show("ArtifactBox",!p.IsWorkflow&&Has(p.artifact));Text("Artifact",p.artifact);
        Text("Recipe",p.status=="opened"?"How to open":p.status=="script"||p.status=="artifact"?"Recorded script":p.PortChanged?"Recorded command   ·   port "+p.port:"Start instructions");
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
        bool busy=p.live!=null&&p.live.Busy;
        Show("CollisionIcon",busy);
        Get<Border>("Warning").Background=ColorBrush(busy?"#FFF6E5":"#F1F5F7");
        Get<TextBlock>("Collision").Foreground=ColorBrush(busy?"#84530F":"#49606F");
        if(busy&&launch!=null&&launch.Flexible)
            warning+=" You can change the port in Run.";
        Text("Collision",warning);
        Show("Warning",others.Length>0);
        var groups=p.visible.GroupBy(u=>new {date=u.at.Split(' ')[0],u.source,u.sessionKey,u.sessionKind,description=Has(u.why)?u.why:Label(u.status)}).ToArray();
        Get<ItemsControl>("Evidence").ItemsSource=groups.Take(30).Select(g=>new {
            Receipt=g.First(),SessionAvailable=HasSession(g.First())?Visibility.Visible:Visibility.Collapsed,
            Text=(Has(g.Key.date)?g.Key.date:"Undated")+"   ·   "+g.Key.source+(g.Key.description==activityLabel?"":"   ·   "+g.Key.description),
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
        Show("Remind",!p.IsWorkflow&&!p.IsDataset&&p.state!="archived");
        Show("Folder",SafeFolder(p.location)!=null);
        Show("Link",!p.IsWorkflow&&SafeLink(p.url)!=null);
        Show("Copy",Has(p.start));
        Btn("Copy").Content="Copy";
        Show("Edit",!p.IsWorkflow&&!p.IsDataset);Show("CopyAddress",Has(p.url));
        WorkflowDetails(p);
        DatasetDetails(p);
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
        Show("Coverage",true);
        Text("AgentCaption",OnWorkflows?"Sources":"Agents");
        SearchHint();
        if(changedCategory){workflowFilter.SelectedIndex=0;ResetDatasetFilters();}
        foreach(var item in view.services)item.pinned=pins.Contains(item.id);
        foreach(var item in filter.Items.Cast<SourceChoice>()){
            int i=Array.IndexOf(sections,item.Name);
            item.Count=view.services.Count(p=>InSection(p,i));
        }
        category=view.services.Where(p=>allMatches?Category(p)>=0:InSection(p,index)).ToArray();
        Text("ListTitle",sections[index]);
        var prev=OnWorkflows&&changedCategory&&!searchJump?null:SelectedSource;
        var labels=category.SelectMany(p=>p.uses.Select(u=>u.source)).Where(Has).ToList();
        if(changedCategory&&!searchJump&&!labels.Contains(prev))prev=null;
        // Keep supported agents discoverable even before a first connection.
        // Use the true source key for filtering, including custom/Ubuntu labels.
        labels.AddRange(view.sources.Where(s=>s.kind=="claude"||s.kind=="agy").Select(s=>s.label).Where(Has));
        labels.AddRange(new[]{"Codex Desktop","Codex CLI"});
        if(view.services.Any(p=>p.uses.Any(u=>u.source=="Codex")))labels.Add("Codex");
        foreach(var key in new[]{"Claude Code","Antigravity CLI","Antigravity Desktop"})
            if(!labels.Any(x=>x==key||x.StartsWith(key+" · ",StringComparison.Ordinal)||
                key=="Antigravity CLI"&&(x=="Antigravity"||x=="Antigravity · Ubuntu")))labels.Add(key);
        if(!OnDatasets&&sort.SelectedIndex==3)sort.SelectedIndex=0;
        ((ComboBoxItem)sort.Items[0]).Content=OnDatasets?"Last modified":"Latest first";
        ((ComboBoxItem)sort.Items[3]).Visibility=OnDatasets?Visibility.Visible:Visibility.Collapsed;
        labels.AddRange(category.Where(p=>p.IsWorkflow&&p.uses.Length==0).Select(p=>p.WorkflowSource));
        if(category.Any(p=>p.status=="manual"))labels.Add("Manual");
        var options=new[]{""}.Concat(labels.Distinct().OrderBy(x=>x=="Codex Desktop"?0:x=="Codex CLI"?1:x=="Manual"?3:2)
            .ThenBy(x=>x)).Select(x=>new SourceChoice{Name=x,Icon=Icons.Agent(x),Title=SourceTitle(x,labels)}).ToArray();
        provider.ItemsSource=options;
        if(w.ActualHeight>0)SizeAgentRail(((FrameworkElement)w.Content).ActualHeight);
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
            if(!searchJump&&index!=ActivitySection)day="";monthLimit=2;
            if(!folders.Skip(1).Any(folder=>InScope(folder==Unknown?"":folder)))existing=AllFolders;
        }
        if(changedCategory||(!scope.IsKeyboardFocusWithin&&!scope.IsDropDownOpen)){
            scope.ItemsSource=folders;scope.Text=Has(existing)?existing:AllFolders;
        }
        if(restoringActivity)RestoreActivityFilters();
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
        UpdateOnboarding();
    }
    static string SourceSummary(Source s) {
        return s.label+"   ·   "+s.status+(Has(s.coverage)?"\n"+s.coverage:"")+"\n"+s.root;
    }
    void SetScanning(bool value){
        scanning=value;
        Btn("Refresh").IsEnabled=Btn("ReviewDataset").IsEnabled=Btn("DatasetCoverage").IsEnabled=!value;
    }
    async void Reload(bool scan) {
        if(scanning||editing)return;
        SetScanning(true);
        if(scan)Text("Status","Scanning local history…");
        var source=view;
        try {
            string command=scan?(OnWorkflows?"sync --all --workflows --sessions --json":"sync --all --sessions --json"):"status --all --sessions --json";
            var data=await Task.Run(()=>Json().Deserialize<View>(Run(command)));
            if(!editing&&view==source){Apply(data,scan);Poll();}
        } catch(Exception e) {Text("Status",e.Message);}
        finally {SetScanning(false);}
    }
    void Save(object raw) {
        var saved=Json().Deserialize<Project>(Run("save",raw));
        var updated=Json().Deserialize<View>(Run("status --all --sessions --json"));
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
        WireOnboarding();
        scope.Text=AllFolders;
        scope.AddHandler(TextBox.TextChangedEvent,new TextChangedEventHandler(delegate {
            if(!updating)scope.Dispatcher.BeginInvoke(new Action(delegate{monthLimit=2;Refilter();}),DispatcherPriority.DataBind);
        }));
        scope.DropDownClosed+=delegate{monthLimit=2;Refilter();};
        children.Click+=delegate{Refilter();};
        Btn("ResetPath").Click+=delegate{scope.Text=AllFolders;Refilter();};
        Btn("FocusPath").Click+=delegate{if(Current!=null){scope.Text=Current.location;Refilter();}};
        Btn("More").Click+=delegate{
            if(Daily){
                monthLimit+=3;preserveList=true;
                try{Refilter();}finally{preserveList=false;}
                return;
            }
            var old=new HashSet<string>(list.Items.Cast<Project>().Select(p=>p.month));
            monthLimit+=3;Refilter();
            var next=list.Items.Cast<Project>().FirstOrDefault(p=>!old.Contains(p.month));
            if(next!=null){list.SelectedItem=next;list.ScrollIntoView(next);}
        };
        year=Get<ComboBox>("Year");
        calendar=new ActivityGrid(Get<StackPanel>("Calendar"),value=>{day=day==value?"":value;Refilter();});
        Btn("ClearDate").Click+=delegate{day="";Refilter();};
        year.SelectionChanged+=delegate{if(!updating){day="";monthLimit=2;Refilter();}};
        WireSearch();
        WireDatasets();
        WireActivityNavigation();
        WireFeed();
        query.TextChanged+=delegate{if(!updating)preferred="";QueryChanged();};
        Btn("Funes").IsEnabled=false;
        Btn("Funes").Click+=delegate{Recall();};
        query.KeyDown+=(s,e)=>{if(e.Key==Key.Enter){
            e.Handled=true;
            if(Keyboard.Modifiers==ModifierKeys.Shift)Recall();
            else SubmitSearch();
        }};
        filter.SelectionChanged+=delegate{
            if(changingSearchScope)return;
            if(ActivityNavigationChanged())return;
            scopedQuery=Has(query.Text)&&!searchJump;
            manualOnly=liveOnly=allMatches=dailyMode=false;
            ResetDailyScope();
            RefreshMenus(true);
        };
        provider.SelectionChanged+=delegate{if(!updating){monthLimit=2;preferred="";lastSource=SelectedSource;StoreOptions();Refilter();}};
        list.SelectionChanged+=delegate{if(!changingList)Details();};
        Btn("Refresh").Click+=delegate{Poll();Reload(true);};
        Btn("Sources").Click+=delegate{if(view!=null)ShowSources();};
        Btn("New").Click+=delegate{Editor(null);};
        Btn("Edit").Click+=delegate{if(Current!=null&&!Current.IsDayRow&&!Current.IsWorkflow&&!Current.IsDataset)Editor(Current);};
        Btn("Remind").Click+=delegate{
            try{if(Current!=null&&!Current.IsWorkflow&&!Current.IsDataset)Save(new{id=Current.id,review=Current.Due?"":DateTime.Today.AddDays(7).ToString("yyyy-MM-dd")});}catch(Exception e){Error(e);}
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
            SetScanning(true);Btn("New").IsEnabled=false;
            try {
                Apply(await Task.Run(()=>Json().Deserialize<View>(Run("status --all --sessions --json"))),false);
                var args=Environment.GetCommandLineArgs();
                string target=args.Contains("--desktop")?"Codex Desktop":args.Contains("--cli")?"Codex CLI":lastSource;
                if(args.Contains("--activity")){Section=ActivitySection;ResetFilters();}
                else if(args.Contains("--datasets")){Section=DatasetSection;ResetFilters();}
                else if(args.Contains("--workflows")){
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
            finally{remember=true;SetScanning(false);Btn("New").IsEnabled=true;}
            FocusStartingControl();timer.Start();heartbeat.Start();Poll();Reload(true);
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
