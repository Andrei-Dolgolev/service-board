using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

partial class Board {
    bool allMatches,otherResults,searchJump,changingSearchScope;
    bool scopedQuery;
    int libraryHome;
    // Prefer a whole filename or folder over a longer name containing the
    // same text. Resolve ties by the user's existing order.
    static int MatchWeight(string[] terms,string folder,string file,string title){
        string leaf=FeedFolder(file),project=FeedFolder(folder);
        return terms.Sum(t=>String.Equals(t,project,StringComparison.OrdinalIgnoreCase)?5:
            String.Equals(t,leaf,StringComparison.OrdinalIgnoreCase)||String.Equals(t,title,StringComparison.OrdinalIgnoreCase)?4:
            String.Equals("."+t,(leaf.LastIndexOf('.')<0?"":leaf.Substring(leaf.LastIndexOf('.'))),StringComparison.OrdinalIgnoreCase)?2:
            leaf.StartsWith(t,StringComparison.OrdinalIgnoreCase)?1:0);
    }
    static string MatchSnippet(string text,string word){
        int from=Math.Max(0,text.IndexOf(word,StringComparison.OrdinalIgnoreCase)-15);
        return (from>0?"…":"")+text.Substring(from);
    }
    static string ExplainMatch(Project p,string[] terms){
        var use=p.visible.FirstOrDefault();
        var wf=p.workflow;
        var files=wf==null?null:wf.selected!=null&&wf.selected.outputs!=null?wf.selected.outputs:wf.outputs;
        var reasons=new List<string>();
        foreach(var word in terms){
            Func<string,bool> hit=s=>Has(s)&&s.IndexOf(word,StringComparison.OrdinalIgnoreCase)>=0;
            string output=files==null?null:files.FirstOrDefault(f=>hit(FeedFolder(f)));
            string reason=Has(output)?"Output target · "+FeedFolder(output):
                p.IsDataset&&(hit(p.dataset.format)||hit(FeedFolder(p.artifact)))?
                    FeedJoin(p.dataset.format,FeedFolder(p.artifact)):
                hit(FeedFolder(p.artifact))?"File · "+FeedFolder(p.artifact):
                hit(p.location)?"Folder · "+(hit(FeedFolder(p.location))?FeedFolder(p.location):p.location):
                hit(p.name)||hit(p.shortTitle)?"Name · "+p.shortTitle:
                hit(p.purpose)?"Purpose · "+MatchSnippet(p.purpose,word):
                hit(p.family)?"Type · "+p.family:
                use!=null&&hit(use.why)?"Activity · "+MatchSnippet(use.why,word):
                use!=null&&hit(use.source)?"Agent · "+use.source:
                use!=null&&hit(use.at)?"Date · "+use.at:
                hit(p.customTags)||p.IsDataset&&hit(p.tags)?"Tags · "+word:
                hit(p.url)||hit(p.port.ToString())||p.live!=null&&hit(p.live.Address)?"Address · "+word:
                hit(p.start)||wf!=null&&hit(wf.SearchPlan(use) + " "+(wf.runner==null?"":wf.runner.script))?"Command · "+word:
                "History · "+word;
            if(!reasons.Contains(reason))reasons.Add(reason);
            if(reasons.Count==2)break;
        }
        // Identical titles can represent a runnable workflow and its output.
        if(wf!=null&&files!=null&&files.Length>0&&!reasons.Any(s=>s.StartsWith("Output target")))
            reasons.Add("Output target · "+FeedFolder(files[0]));
        if(p.IsDataset&&!reasons.Any(s=>s.StartsWith(p.dataset.format+" ")))
            reasons.Add(FeedJoin(p.dataset.format,FeedFolder(p.artifact)));
        return String.Join("    /    ",reasons);
    }
    void AnnounceResults(int count,string name){
        var counter=Get<TextBlock>("Count");
        var summary=Has(query.Text)?name+", "+count+(count==1?" match":" matches"):counter.Text;
        if(AutomationProperties.GetName(counter)==summary)return;
        AutomationProperties.SetName(counter,summary);
        if(!w.IsLoaded||!Has(query.Text))return;
        var peer=System.Windows.Automation.Peers.UIElementAutomationPeer.FromElement(counter);
        if(peer!=null)peer.RaiseAutomationEvent(System.Windows.Automation.Peers.AutomationEvents.LiveRegionChanged);
    }

    void SetLibraryScope(bool value){
        if(allMatches==value)return;
        if(value)libraryHome=Section;
        allMatches=value;
        changingSearchScope=true;
        try{filter.SelectedIndex=value?-1:Array.IndexOf(navigation,libraryHome);}
        finally{changingSearchScope=false;}
    }
    int activityYear;
    // Keep filters and the query when navigating from a search result group.
    // The All matches view uses the full set of applicable sources and folders.
    void SelectSearchGroup(int index){
        if(!Has(query.Text))return;
        scopedQuery=index>=0;
        preferred="";
        liveOnly=manualOnly=false;
        SetLibraryScope(index<0);
        searchJump=true;
        try{
            if(!allMatches&&Section!=index)Section=index;
            else RefreshMenus(true);
        }finally{searchJump=false;}
        query.Focus();
    }
    void ShowAllMatches(){SelectSearchGroup(-1);}
    void SubmitSearch(){
        if(!Has(query.Text))return;
        if(!Daily&&!allMatches)ShowAllMatches();
        if(InFeed)FocusFeed(null);
        else if(Current!=null)list.Focus();
    }
    const string AllSearchLabel="All matches";
    readonly Dictionary<int,Button> groupLinks=new Dictionary<int,Button>();
    void WireSearch(){
        var panel=Get<WrapPanel>("SearchGroups");
        foreach(int group in new[]{-1,0,WorkflowSection,DatasetSection,1,2,3,4,6}){
            int index=group;
            var link=new Button{Margin=new Thickness(0,0,6,6),Padding=new Thickness(10,5,10,5),
                FontSize=12,Visibility=Visibility.Collapsed};
            link.Click+=delegate{SelectSearchGroup(index);};
            panel.Children.Add(link);
            groupLinks.Add(index,link);
        }
        Btn("PickDate").Click+=delegate{
            if(view==null)return;
            var ui=new DialogSurface(w,"Pick a date","Type a date or open the calendar to select a day.",410,275);
            ui.Dialog.MinWidth=350;ui.Dialog.MinHeight=240;
            var picker=new DatePicker{MinHeight=36,FontSize=15,HorizontalAlignment=HorizontalAlignment.Stretch,
                SelectedDateFormat=DatePickerFormat.Short,DisplayDate=SuggestedDate()};
            if(day!="")picker.SelectedDate=DateTime.ParseExact(day,"yyyy-MM-dd",CultureInfo.InvariantCulture);
            AutomationProperties.SetName(picker,"Activity date");
            ui.Body.Children.Add(picker);
            ui.Action("Cancel").IsCancel=true;
            var accept=ui.Action("Show activity",true);
            accept.IsEnabled=picker.SelectedDate.HasValue;
            picker.SelectedDateChanged+=delegate{accept.IsEnabled=picker.SelectedDate.HasValue;};
            ui.Dialog.Loaded+=delegate{picker.Focus();};
            accept.Click+=delegate{
                if(!picker.SelectedDate.HasValue)return;
                SelectDate(picker.SelectedDate.Value);
                ui.Dialog.Close();
            };
            ui.Dialog.ShowDialog();
        };
    }
    DateTime SuggestedDate(){
        if(day!="")return DateTime.ParseExact(day,"yyyy-MM-dd",CultureInfo.InvariantCulture);
        var now=DateTime.Today;
        return activityYear>0&&activityYear!=now.Year?new DateTime(activityYear,1,1):now;
    }
    void SyncDatePicker(int displayYear){
        activityYear=displayYear;
        Btn("PickDate").Content=day==""?"Pick date":"Change";
    }
    void SelectDate(DateTime date){
        updating=true;
        try{
            string y=date.Year.ToString(CultureInfo.InvariantCulture);
            year.SelectedIndex=year.Items.Contains(y)?year.Items.IndexOf(y):0;
            day=date.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture);
        }finally{updating=false;}
        preferred="";monthLimit=2;Refilter();
    }
    void ShowSearchGroups(int[] counts,bool library){
        otherResults=false;
        bool searching=!Daily&&Has(query.Text);
        int total=counts.Sum();
        bool show=searching&&(library||total>0&&counts[Section]!=total||liveOnly||manualOnly||DatasetFiltered||OnWorkflows&&workflowFilter.SelectedIndex>0&&total>0);
        Show("SearchGroups",show);
        if(!show)return;
        foreach(var entry in groupLinks){
            int group=entry.Key;
            var button=entry.Value;
            int count=group<0?total:counts[group];
            bool current=group<0?library:!library&&Section==group&&!manualOnly&&!liveOnly&&!DatasetFiltered&&(!OnWorkflows||workflowFilter.SelectedIndex<=0);
            button.Visibility=group<0||count>0||current?Visibility.Visible:Visibility.Collapsed;
            string label=group<0?AllSearchLabel:sections[group];
            button.Content=label+"   "+count;
            button.ToolTip=group<0?"Search across the library   (Enter)":("Show matches in "+label);
            button.Background=ColorBrush(current?"#DDF1E9":"#FFFFFF");
            button.Foreground=ColorBrush(current?"#075E4A":"#324C5B");
            button.BorderBrush=ColorBrush(current?"#92CDB6":"#D7E1E7");
            button.FontWeight=current?FontWeights.SemiBold:FontWeights.Normal;
            AutomationProperties.SetName(button,(current?"Selected, ":"")+label+", "+count+" matches");
        }
    }
    void OfferSearchResults(int[] counts){
        int count=counts.Sum();
        if(Daily||!Has(query.Text)||allMatches||count==0)return;
        otherResults=true;
        string places=String.Join(", ",navigation.Where(i=>counts[i]>0).Select(i=>sections[i]));
        Text("ListEmpty","No matches in this view");
        Text("EmptyHeading",count==1?"1 match in the library":count+" matches in the library");
        Text("EmptyHint","Found in "+places+". Your search and folder will stay selected.");
        Btn("EmptyReset").Content=count==1?"View match":"View all matches";
    }
}
