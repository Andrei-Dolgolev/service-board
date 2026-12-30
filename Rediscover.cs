using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;

partial class Board {
    // Only the bookmark survives closing this dialog or replacing the index.
    sealed class RediscoverState {
        public string Query="",Key="",Action="";
        public int Mode,Order,Shown=30;
        public double Offset;
    }
    readonly RediscoverState rediscover=new RediscoverState();
    bool rediscoverBack;
    static readonly string[] rediscoverModes={"Outputs","Local services","Workflows","Scripts","All files"};

    sealed class PastItem {
        public string Key,Title,Path,Folder,At,Agent,Proof,Keywords;
        public Project Card,Workflow,Origin;
        public Use Event;
        public string Version;
        public FileTrace[] Traces;
        public bool Output;
        public IEnumerable<PastItem> SelectEvents(string[] terms,bool outputs,bool byYear,bool oldest){
            // A month clue can identify more than one visit to the same file.
            // Keep one entry per matching year while preserving normal path grouping.
            var seen=new HashSet<string>();
            var common=String.Join(" ",Title,Path,Folder,Keywords);
            var events=oldest?Traces.OrderBy(t=>t.Event==null?Int64.MaxValue:t.Event.time).AsEnumerable():Traces;
            foreach(var t in events){
                if(outputs&&!t.Output)continue;
                var u=t.Event;
                string extra=u==null?"":FeedJoin(u.source,u.at,u.why,MonthLabel(u.at));
                string text=common+" "+extra+" "+t.Proof;
                if(!terms.All(s=>text.IndexOf(s,StringComparison.OrdinalIgnoreCase)>=0))continue;
                var year=byYear&&u!=null&&IsDated(u)?u.at.Substring(0,4):"";
                if(!seen.Add(year))continue;
                var row=(PastItem)MemberwiseClone();
                if(Has(year))row.Key+="|"+year;
                row.Origin=t.Card;row.Event=u;row.Agent=u==null?"":FeedAgent(u);row.At=u==null?"":u.at;
                row.Proof=t.Proof;
                if(t.Version!=null)row.Version=t.Version;
                else if(Workflow!=null&&Version!=null&&u!=null){
                    var trace=Traces.FirstOrDefault(e=>e.Card==Workflow&&e.Event!=null&&e.Event.time==u.time&&
                        e.Event.source==u.source&&e.Event.@ref==u.@ref);
                    row.Version=trace==null?"unverified":trace.Version;
                }
                yield return row;
                if(!byYear)yield break;
            }
        }
    }
    static string MonthLabel(string at){
        DateTime date;
        return DateTime.TryParseExact(at,"yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out date)?
            date.ToString("MMMM yyyy",CultureInfo.InvariantCulture):"";
    }
    sealed class FileTrace {
        public string Version,Proof;
        public string Path;
        public Project Card;
        public Use Event;
        public bool Output;
    }
    static bool OutputEvidence(Project p,Use u){
        if(p.IsWorkflow)return true;
        if(p.IsDataset){
            var why=u.why??"";
            return why.StartsWith("Output target")||why.StartsWith("Created or edited")||why.StartsWith("File activity");
        }
        return p.status=="artifact"&&p.family!="Opened file";
    }
    static IEnumerable<FileTrace> FileTraces(Project item){
        if(Category(item)==6)yield break;
        if(item.IsWorkflow){
            foreach(var path in (item.workflow.outputs??new string[0]).Where(Has)){
                // A workflow can have produced different files on earlier runs.
                // A use without an associated version is not proof of that run's output.
                var versions=item.workflow.versions??new WorkflowVersion[0];
                var relevant=versions.Where(v=>(v.outputs??new string[0]).Any(s=>Canonical(s)==Canonical(path))).ToArray();
                var uses=item.uses.Where(u=>u.outputs!=null?u.outputs.Any(s=>Canonical(s)==Canonical(path)):
                    relevant.Any(v=>v.Matches(u))||versions.Length==0&&item.uses.Length==1&&item.workflow.kind=="once");
                foreach(var use in uses.DefaultIfEmpty()){
                    var version=use==null?null:relevant.FirstOrDefault(v=>v.Matches(use));
                    yield return new FileTrace{Path=path,Card=item,Event=use,Output=true,
                        Version=version!=null?version.Key:versions.Length>0?"unverified":null};
                }
            }
        }else if(item.IsDataset||item.status=="artifact"){
            string path=item.IsDataset?item.dataset.path:item.artifact;
            if(!Has(path))yield break;
            foreach(var use in item.uses.DefaultIfEmpty())
                yield return new FileTrace{Path=path,Card=item,Event=use,Output=use!=null&&OutputEvidence(item,use)};
        }
    }
    static string FileIdentity(FileTrace trace){
        string path=Canonical(trace.Path);
        // Keep relative targets from unrelated projects separate.
        if(!path.StartsWith("/")&&!(path.Length>=3&&path[1]==':'&&path[2]=='/'))
            path=Canonical(trace.Card.location)+"/"+path;
        return path;
    }
    static PastItem FileItem(IGrouping<string,FileTrace> group){
        var traces=group.OrderByDescending(t=>t.Output).ThenByDescending(t=>t.Event==null?0:t.Event.time).ToArray();
        var primary=traces.FirstOrDefault(t=>t.Card.IsDataset)??traces.FirstOrDefault(t=>!t.Card.IsWorkflow)??traces[0];
        var best=traces[0];
        var flows=traces.Where(t=>t.Card.IsWorkflow).Select(t=>t.Card).Distinct().ToArray();
        var flow=flows.Length==1?flows[0]:null;
        var card=primary.Card;
        var file=card.dataset;
        string status=file==null?"":Has(file.issue)?"Unavailable":file.Pending?"Needs review":
            Has(file.modified)||file.size>0?"File found":"";
        foreach(var trace in traces){
            var evidence=trace.Card.IsWorkflow||trace.Card.family=="Script output target"?"Output target":
                trace.Card.IsDataset&&trace.Event!=null?(trace.Event.why??"").Split('·')[0].Trim():trace.Card.family;
            trace.Proof=FeedJoin(file==null?"":file.format,evidence,status);
        }
        var folder=flow==null?card.location:flow.location;
        return new PastItem{Card=card,Key=group.Key,Path=primary.Path,Title=FeedFolder(primary.Path),
            Origin=best.Card,Event=best.Event,Workflow=flow,Folder=folder,Output=best.Output,
            At=best.Event==null?"":best.Event.at,Agent=best.Event==null?"":FeedAgent(best.Event),
            Proof=best.Proof,Traces=traces,Version=traces.Where(t=>t.Card==flow).Select(t=>t.Version).FirstOrDefault(),
            Keywords=String.Join(" ",traces.Select(t=>t.Card).Distinct().Select(p=>String.Join(" ",p.name,p.purpose,p.family,p.location)))};
    }
    static PastItem PastCard(Project p){
        var use=p.uses.FirstOrDefault();
        var files=p.IsWorkflow?p.workflow.outputs:null;
        var item=new PastItem{Key=p.id,Title=p.name,Folder=p.location,Origin=p,Card=p,Event=use,At=p.last,
            Agent=use==null?p.WorkflowSource:FeedAgent(use),
            Proof=files!=null&&files.Length>0?"Targets · "+String.Join(", ",files.Select(FeedFolder).Distinct().Take(4)):
                p.IsWorkflow?p.workflow.StateLabel:p.family,
            Keywords=String.Join(" ",p.purpose,p.start,p.artifact,p.url,p.port>0?p.port.ToString():"",
                p.IsWorkflow?p.workflow.SearchPlan(null):"")};
        item.Traces=p.uses.DefaultIfEmpty().Select(u=>new FileTrace{Card=p,Event=u,Proof=item.Proof}).ToArray();
        return item;
    }

    void OpenPastItem(Project p,string version){
        bool persist=remember;
        string source=lastSource;
        remember=false;
        try{
            manualOnly=liveOnly=false;
            GoToCard(Category(p),p.id);
            if(p.IsWorkflow&&Current!=null&&Current.id==p.id){
                // Re-resolve the exact version on the refreshed card. A removed
                // version uses the same blocked selection as a stale review.
                versionChoice=version;
                WorkflowDetails(Current);
            }
        }finally{remember=persist;lastSource=source;}
        activityBack=null;
        rediscoverBack=true;
        var back=Btn("BackToActivity");
        back.Content="Back to Rediscover";
        back.ToolTip="Return to your results in Rediscover (Alt+Left)";
        AutomationProperties.SetName(back,(string)back.ToolTip);
        Show("BackToActivity",true);
    }
    void ShowRediscover(){
        if(view==null)return;
        rediscoverBack=false;
        if(activityBack==null)Show("BackToActivity",false);
        BuildRediscover().ShowDialog();
    }
    Window BuildRediscover(){return new RediscoverView(this).Dialog;}

    sealed class RediscoverView {
        readonly Board board;
        readonly RediscoverState state;
        readonly DialogSurface panel;
        readonly ScrollViewer scroll;
        readonly StackPanel rows=new StackPanel();
        readonly TextBlock count=DatasetCaption("");
        readonly PastItem[] files;
        readonly Project[] cards;
        public readonly TextBox Find=new TextBox{Padding=new Thickness(9,6,9,6)};
        public readonly ComboBox Mode=new ComboBox{Width=140},Order=new ComboBox{Width=158};
        public PastItem[] Results;
        public Window Dialog {get{return panel.Dialog;}}
        public RediscoverView(Board board){
            this.board=board;state=board.rediscover;
            panel=new DialogSurface(board.w,"Rediscover",
                "Browse past work across folders. An output target is a recorded path. Viewing details won’t run anything.",825,760);
            Dialog.MinWidth=610;
            var layout=(DockPanel)Dialog.Content;
            scroll=(ScrollViewer)layout.Children[layout.Children.Count-1];
            cards=board.view.services.Where(p=>Category(p)!=6).ToArray();
            files=cards.SelectMany(FileTraces).GroupBy(FileIdentity).Select(FileItem).ToArray();
            var header=new StackPanel{Margin=new Thickness(25,10,25,4)};
            DockPanel.SetDock(header,Dock.Top);
            layout.Children.Insert(layout.Children.Count-1,header);
            var toolbar=new DockPanel();
            header.Children.Add(toolbar);
            Mode.ItemsSource=rediscoverModes;
            Order.ItemsSource=new[]{"Latest first","Oldest first"};
            Mode.SelectedIndex=state.Mode;Order.SelectedIndex=state.Order;
            foreach(var box in new[]{Mode,Order}){
                box.Style=(Style)board.w.FindResource(typeof(ComboBox));
                box.Margin=new Thickness(0,0,9,0);
                box.Padding=new Thickness(8,5,8,5);
                toolbar.Children.Add(box);
            }
            AutomationProperties.SetName(Mode,"Items to rediscover");
            AutomationProperties.SetName(Order,"Order by last recorded activity");
            Find.Text=state.Query;
            var input=new Grid();
            input.Children.Add(Find);
            var hint=DatasetCaption("Search by file, project, agent or date");
            hint.Margin=new Thickness(12,0,3,0);
            hint.VerticalAlignment=VerticalAlignment.Center;
            hint.IsHitTestVisible=false;hint.TextWrapping=TextWrapping.NoWrap;hint.TextTrimming=TextTrimming.CharacterEllipsis;
            input.Children.Add(hint);toolbar.Children.Add(input);
            AutomationProperties.SetName(Find,hint.Text);
            count.Margin=new Thickness(0,7,0,2);
            AutomationProperties.SetLiveSetting(count,AutomationLiveSetting.Polite);
            header.Children.Add(count);
            panel.Body.Children.Add(rows);
            Action changed=()=>{
                state.Mode=Mode.SelectedIndex;state.Order=Order.SelectedIndex;state.Query=Find.Text;
                state.Shown=30;state.Offset=0;state.Key="";
                Render();scroll.ScrollToHome();
            };
            Mode.SelectionChanged+=delegate{changed();};
            Order.SelectionChanged+=delegate{changed();};
            Find.TextChanged+=delegate{hint.Visibility=Find.Text.Length>0?Visibility.Collapsed:Visibility.Visible;changed();};
            hint.Visibility=Find.Text.Length>0?Visibility.Collapsed:Visibility.Visible;
            Dialog.PreviewKeyDown+=(s,e)=>{
                if(e.Key==Key.F&&Keyboard.Modifiers==ModifierKeys.Control){Find.Focus();Find.SelectAll();e.Handled=true;}
                if(e.Key==Key.Escape&&Find.IsKeyboardFocusWithin&&Find.Text.Length>0){e.Handled=true;Find.Clear();}
            };
            panel.Action("Done",true).IsCancel=true;
            Render();
            Dialog.Loaded+=delegate{Restore();};
        }
        public void Restore(){
            scroll.ScrollToVerticalOffset(state.Offset);
            scroll.UpdateLayout();
            if(selected!=null){selected.Focus();selected.BringIntoView();}
            else Find.Focus();
        }
        Button selected;
        void Render(){
            rows.Children.Clear();selected=null;
            bool output=state.Mode==0;
            IEnumerable<PastItem> items=output?files.Where(f=>f.Output):state.Mode==4?files:
                cards.Where(p=>state.Mode==3?p.status=="script":state.Mode==1?Category(p)==0:p.IsWorkflow).Select(PastCard);
            var terms=Find.Text.Split((char[])null,StringSplitOptions.RemoveEmptyEntries);
            bool byYear=terms.Any(t=>CultureInfo.InvariantCulture.DateTimeFormat.MonthNames.Contains(t,StringComparer.OrdinalIgnoreCase)||
                CultureInfo.InvariantCulture.DateTimeFormat.AbbreviatedMonthNames.Contains(t,StringComparer.OrdinalIgnoreCase));
            if(terms.Length>0)items=items.SelectMany(r=>r.SelectEvents(terms,output,byYear,state.Order==1));
            var ordered=items.OrderBy(r=>!Has(r.At)).ThenBy(r=>state.Order==1?r.At:"",StringComparer.Ordinal)
                .ThenByDescending(r=>r.At,StringComparer.Ordinal).ThenBy(r=>r.Title);
            Results=terms.Length==0?ordered.ToArray():ordered.OrderByDescending(r=>MatchWeight(terms,r.Folder,r.Path,r.Title)).ToArray();
            int selectedIndex=Array.FindIndex(Results,r=>r.Key==state.Key);
            if(selectedIndex>=state.Shown)state.Shown=selectedIndex+1;
            count.Text=FeedJoin(Results.Length.ToString("N0")+(Results.Length==1?" result":" results"),
                byYear?"Matching years shown separately":terms.Length>0?"Best matches first":"",output?"Choose All files to include input files and mentions.":"");
            if(Results.Length==0){
                rows.Children.Add(DatasetCaption(terms.Length>0?"Try one word, a folder or a month. Use Search by meaning on the main board for related words.":"No records in this category yet."));
                return;
            }
            string previous=null;
            foreach(var r in Results.Take(state.Shown)){
                DateTime date;
                bool dated=DateTime.TryParseExact(r.At,"yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out date);
                string month=dated?date.ToString("MMMM yyyy",CultureInfo.InvariantCulture):"Undated";
                if(terms.Length==0&&previous!=month){
                    previous=month;
                    rows.Children.Add(new TextBlock{Text=month,FontSize=14,FontWeight=FontWeights.SemiBold,
                        Foreground=ColorBrush("#10705A"),Margin=new Thickness(0,16,0,2)});
                }
                AddRow(r,dated?date.ToString(terms.Length==0?"d MMM":"d MMM yyyy",CultureInfo.InvariantCulture):"Undated");
            }
            if(Results.Length>state.Shown){
                var more=new Button{Content="Show more  ·  "+(Results.Length-state.Shown)+" remaining",Margin=new Thickness(0,12,0,0)};
                more.Click+=delegate{int n=state.Shown;state.Shown+=30;Render();rows.Children.OfType<Border>().ElementAt(n).BringIntoView();};
                rows.Children.Add(more);
            }
        }
        void AddRow(PastItem r,string date){
            var row=new DockPanel{LastChildFill=true};
            bool current=r.Key==state.Key;
            var bar=new StackPanel{VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(8,0,0,0)};
            DockPanel.SetDock(bar,Dock.Right);row.Children.Add(bar);
            Action<string,Project> action=(title,project)=>{
                var button=new Button{Content=title,Style=(Style)board.w.FindResource("ghost"),HorizontalAlignment=HorizontalAlignment.Right,
                    Padding=new Thickness(7,3,7,3),FontSize=13,Foreground=ColorBrush("#07604D")};
                if(current&&state.Action==title)selected=button;
                AutomationProperties.SetName(button,FeedJoin(title,r.Title,r.Folder,date));
                button.Click+=delegate{
                    if(project==null){
                        var source=board.BuildOriginalSession(r.Origin,r.Event);
                        if(Dialog.IsLoaded)source.Owner=Dialog;
                        source.ShowDialog();return;
                    }
                    var latest=board.view.services.FirstOrDefault(p=>p.id==project.id&&Category(p)==Category(project));
                    if(latest==null){panel.Feedback("This item changed. Reopen Rediscover to refresh the list.");return;}
                    state.Offset=scroll.VerticalOffset;state.Key=r.Key;state.Action=title;
                    Dialog.Close();
                    board.OpenPastItem(latest,r.Version);
                };
                bar.Children.Add(button);
            };
            action(r.Card.IsDataset?"View dataset":r.Card.IsWorkflow?"View workflow":Category(r.Card)==0?"View service":"View details",r.Card);
            if(r.Workflow!=null&&r.Card!=r.Workflow)action("Workflow",r.Workflow);
            if(r.Event!=null&&Has(r.Event.@ref))action(SessionAction(r.Event),null);
            var info=new StackPanel();
            var titleRow=new DockPanel();
            var when=DatasetCaption(date);
            when.Margin=new Thickness(7,1,0,0);DockPanel.SetDock(when,Dock.Right);titleRow.Children.Add(when);
            titleRow.Children.Add(new TextBlock{Text=r.Title,FontWeight=FontWeights.SemiBold,FontSize=15,TextTrimming=TextTrimming.CharacterEllipsis});
            info.Children.Add(titleRow);
            var sub=DatasetCaption(FeedJoin(FeedFolder(r.Folder),r.Agent,r.Proof));
            sub.Margin=new Thickness(0,4,0,0);
            info.Children.Add(sub);
            string context=FeedJoin(r.Workflow!=null&&r.Card!=r.Workflow?r.Workflow.name:"",Has(r.Path)?r.Path:r.Folder);
            info.Children.Add(new TextBlock{Text=context,ToolTip=context,TextTrimming=TextTrimming.CharacterEllipsis,Margin=new Thickness(0,4,0,0),
                Foreground=ColorBrush("#526979"),FontSize=12});
            row.Children.Add(info);
            rows.Children.Add(new Border{Child=row,Tag=r,BorderThickness=new Thickness(0,0,0,1),BorderBrush=ColorBrush("#DFE7EA"),
                Padding=new Thickness(8,9,5,9),Background=ColorBrush(current?"#E5F5EF":"#FFFFFF")});
        }
    }
}
