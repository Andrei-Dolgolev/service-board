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
    // One in-memory return point. Never keep a Project or a control alive across
    // scans. A return must resolve against the latest copy of the local index.
    sealed class ActivityBookmark {
        public int Section,Category,Workflow,Format,Sort,Months,EventLimit;
        public DatasetQuality Quality;
        public string Year,Day,Source,Path,Query,Row,Focus;
        public bool Descendants,ShowEvents;
        public string[] Ranked,Expanded,ClosedMonths;
        public FeedAnchor Anchor;
        public double Offset,DetailOffset;
    }
    ActivityBookmark activityBack;
    bool restoringActivity;

    void WireActivityNavigation(){
        Btn("BackToActivity").Click+=delegate{if(rediscoverBack)ShowRediscover();else ReturnToActivity();};
        w.PreviewKeyDown+=(sender,e)=>{
            if((activityBack==null&&!rediscoverBack)||e.Handled)return;
            var key=e.Key==Key.System?e.SystemKey:e.Key;
            if(key==Key.BrowserBack||key==Key.Left&&Keyboard.Modifiers==ModifierKeys.Alt){
                e.Handled=true;
                if(rediscoverBack)ShowRediscover();else ReturnToActivity();
            }
        };
    }

    void OpenFromActivity(Project p){
        if(p==null||!p.IsDayRow||!Daily||Category(p)<0)return;
        bool global=Section==ActivitySection;
        var scroll=global?FeedScroll:Descendant<ScrollViewer>(list);
        var saved=new ActivityBookmark{
            Section=Section,Category=dayCategory.SelectedIndex,Workflow=workflowFilter.SelectedIndex,
            Format=datasetFormat.SelectedIndex,Quality=datasetQuality,Sort=sort.SelectedIndex,
            Year=year.SelectedItem as string,Day=day,Source=SelectedSource,Path=scope.Text,
            Descendants=children.IsChecked==true,Query=query.Text,Ranked=recallIds==null?null:rankedIds,
            Row=p.rowKey,Months=monthLimit,EventLimit=eventLimit,Focus=feedFocusKey,
            Anchor=global?VisibleFeedAnchor(feedFocusKey):null,
            ShowEvents=feedShowEvents,Expanded=expandedFeed.ToArray(),
            ClosedMonths=global?closedFeedMonths.ToArray():monthGroups.Values.Where(m=>!m.Open).Select(m=>m.Title).ToArray(),
            Offset=scroll==null?0:scroll.VerticalOffset,DetailOffset=Get<ScrollViewer>("DailyDetail").VerticalOffset
        };
        // GoToCard clears filters to reveal the current item. Drilling into a
        // service should not overwrite the user's saved agent preference.
        bool persist=remember;
        remember=false;
        try{GoToCard(Category(p),p.id);}
        finally{remember=persist;lastSource=saved.Source;}
        rediscoverBack=false;
        activityBack=saved;
        var date=DateTime.ParseExact(p.activityDay,"yyyy-MM-dd",CultureInfo.InvariantCulture);
        var back=Btn("BackToActivity");
        back.Content="Back to "+date.ToString(date.Year==DateTime.Today.Year?"d MMM":"d MMM yyyy",CultureInfo.InvariantCulture);
        back.ToolTip="Return to "+p.dayHeading+" in "+sections[saved.Section]+" (Alt+Left)";
        AutomationProperties.SetName(back,(string)back.ToolTip);
        Show("BackToActivity",true);
    }

    // Treat a direct trip back via the sidebar like the Back button. A jump
    // to any other category starts a fresh route.
    bool ActivityNavigationChanged(){
        if(rediscoverBack&&!updating){
            rediscoverBack=false;
            Show("BackToActivity",false);
        }
        if(activityBack==null||restoringActivity)return false;
        if(!updating&&!searchJump&&Section==ActivitySection&&activityBack.Section==ActivitySection){
            ReturnToActivity();
            return true;
        }
        activityBack=null;
        Show("BackToActivity",false);
        return false;
    }

    // Called by RefreshMenus after rebuilding its choices and before Refilter,
    // with the normal change handlers suppressed by updating.
    void RestoreActivityFilters(){
        var saved=activityBack;
        if(query.Text==saved.Query)QueryChanged();
        else query.Text=saved.Query;
        if(saved.Ranked!=null)ShowRecall(queryVersion,new RecallResult{ids=saved.Ranked});
        year.SelectedIndex=Math.Max(0,year.Items.IndexOf(saved.Year));
        day=saved.Day;
        scope.Text=saved.Path;
        children.IsChecked=saved.Descendants;
        var agent=provider.Items.Cast<SourceChoice>().FirstOrDefault(s=>s.Name==saved.Source);
        provider.SelectedItem=agent??provider.Items[0];
        lastSource=SelectedSource;
        dayCategory.SelectedIndex=saved.Category;
        workflowFilter.SelectedIndex=saved.Workflow;
        datasetFormat.SelectedIndex=saved.Format;
        datasetQuality=saved.Quality;
        sort.SelectedIndex=saved.Sort;
        monthLimit=saved.Months;
        preferred=saved.Row;
        if(Section==ActivitySection){
            feedFocusKey=saved.Focus;
            feedShowEvents=saved.ShowEvents;
            expandedFeed.Clear();expandedFeed.UnionWith(saved.Expanded);
            closedFeedMonths.Clear();closedFeedMonths.UnionWith(saved.ClosedMonths);
        }else{
            monthGroups.Clear();
            foreach(var title in saved.ClosedMonths)
                monthGroups[title]=new ActivityMonth{Title=title,Open=false};
        }
    }

    void ReturnToActivity(){
        var saved=activityBack;
        if(saved==null||restoringActivity||updating)return;
        Show("BackToActivity",false);
        manualOnly=liveOnly=allMatches=false;
        dailyMode=saved.Section!=ActivitySection;
        changingSearchScope=true;
        try{Section=saved.Section;}
        finally{changingSearchScope=false;}
        bool keep=preserveList;
        preserveList=restoringActivity=true;
        try{RefreshMenus(true);}
        finally{preserveList=keep;restoringActivity=false;activityBack=null;}
        if(saved.Section!=ActivitySection&&Current!=null&&saved.EventLimit>eventLimit){
            eventLimit=saved.EventLimit;
            DisplayEvents(Current);
        }
        StoreOptions();
        // Wait until the template and its scroll extent have been measured.
        var restoredRows=feedRows.ItemsSource;
        Action resume=()=>{
            if(!Daily||Section!=saved.Section||activityBack!=null||day!=saved.Day)return;
            if(Section==ActivitySection){
                if(feedRows.ItemsSource!=restoredRows)return;
                var feed=FeedScroll;
                if(feed!=null)feed.ScrollToVerticalOffset(saved.Offset);
                if(saved.Anchor!=null)FocusFeed(saved.Anchor.Key,saved.Anchor.Y);
                else if(Has(saved.Focus))FocusFeed(saved.Focus);
            }else{
                var scroll=Descendant<ScrollViewer>(list);
                if(scroll!=null)scroll.ScrollToVerticalOffset(saved.Offset);
                Get<ScrollViewer>("DailyDetail").ScrollToVerticalOffset(saved.DetailOffset);
                if(Current!=null)Btn("ViewItem").Focus();
            }
        };
        if(w.IsLoaded)w.Dispatcher.BeginInvoke(resume,DispatcherPriority.Loaded);
        else resume();
    }
}
