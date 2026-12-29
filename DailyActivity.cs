using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Automation;
using System.Windows.Media;

public sealed class ActivityMonth {
    public string Title {get;set;}
    public string Summary {get;set;}
    public bool Open {get;set;}
}

public partial class Project {
    internal string dailyCaption,activityDay,dayFolder;
    public string rowTitle {get{return shortTitle+dayFolder;}}
    public bool IsDayRow {get{return activityDay!=null;}}
    public ActivityMonth activityMonth {get;set;}
    public string dayHeading {get;set;}
}

partial class Board {
    const int ActivitySection=10;
    const string DayFormat="dddd, d MMMM yyyy";
    static readonly int[] daySections={0,1,WorkflowSection,DatasetSection,2,3,4,6};
    readonly Dictionary<string,ActivityMonth> monthGroups=new Dictionary<string,ActivityMonth>();
    bool dailyMode,dailyStyle;
    int eventLimit;
    ComboBox dayCategory;
    GroupStyle browseGroup;
    bool Daily {get{return !allMatches&&!liveOnly&&!manualOnly&&(Section==ActivitySection||dailyMode);}}
    bool HasDayCategory {get{return Section==ActivitySection&&Daily&&dayCategory.SelectedIndex>0;}}
    static bool IsDated(Use u){
        DateTime date;
        return DateTime.TryParseExact(u.at,"yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out date);
    }

    void WireDailyActivity(){
        browseGroup=list.GroupStyle[0];
        foreach(string name in new[]{"Evidence","DayEvents"})
            Get<ItemsControl>(name).AddHandler(Button.ClickEvent,new RoutedEventHandler((sender,e)=>{
                var button=e.OriginalSource as Button;
                var use=button==null?null:button.CommandParameter as Use;
                if(button!=null&&button.Uid=="InspectSession"&&HasSession(use)){
                    e.Handled=true;
                    ShowOriginalSession(Current,use);
                }
            }));
        dayCategory=Get<ComboBox>("DayCategory");
        dayCategory.ItemsSource=new[]{"All categories"}.Concat(daySections.Select(i=>sections[i])).ToArray();
        dayCategory.SelectedIndex=0;
        dayCategory.SelectionChanged+=delegate{if(!updating){preferred="";monthLimit=2;Refilter();}};
        Btn("BrowseMode").Click+=delegate{SwitchMode(false);};
        Btn("ActivityMode").Click+=delegate{SwitchMode(true);};
        Btn("AllActivity").Click+=delegate{Section=ActivitySection;};
        list.AddHandler(Button.ClickEvent,new RoutedEventHandler((sender,e)=>{
            var button=e.OriginalSource as Button;
            if(button==null||button.Uid!="FocusDay")return;
            DateTime date;
            if(!DateTime.TryParseExact(button.CommandParameter as string,DayFormat,CultureInfo.InvariantCulture,DateTimeStyles.None,out date))return;
            e.Handled=true;
            SelectDate(date);
        }));
        Btn("ViewItem").Click+=delegate{
            var p=Current;
            if(p!=null&&p.IsDayRow)OpenFromActivity(p);
        };
        Btn("CopyDayPath").Click+=delegate{
            if(Current!=null&&Current.IsDayRow)CopyText(Get<TextBlock>("DayPath").Text,"Path copied");
        };
        Btn("DayExplore").Click+=delegate{
            if(Current==null||!Current.IsDayRow||!Current.IsDataset)return;
            editing=true;
            try{ExploreDataset(Current);}catch(Exception ex){Error(ex);}
            finally{editing=false;}
        };
        Btn("DayRelated").Click+=OpenRelatedDatasets;
        Btn("DayMore").Click+=delegate{
            if(Current==null||!Current.IsDayRow)return;
            eventLimit+=25;DisplayEvents(Current);
        };
    }

    void ResetDailyScope(){
        bool wasUpdating=updating;
        updating=true;
        try{dayCategory.SelectedIndex=0;monthGroups.Clear();}
        finally{updating=wasUpdating;}
    }
    void SwitchMode(bool daily){
        if(Daily==daily)return;
        preferred=Current==null?"":Current.id;
        dailyMode=daily;
        monthLimit=2;
        monthGroups.Clear();
        Refilter();
    }
    void DisplayModes(){
        bool global=Section==ActivitySection;
        bool modes=!global&&!allMatches&&!liveOnly&&!manualOnly;
        Show("DayCategory",global);
        Show("AllActivity",modes&&Daily);
        Show("Modes",modes);
        Show("ResultsTitle",!modes);
        if(global)Text("ResultsTitle","By day");
        if(!modes)return;
        Btn("BrowseMode").Content=OnDatasets?"By format":"Browse";
        foreach(var b in new[]{Btn("BrowseMode"),Btn("ActivityMode")}){
            bool active=(b==Btn("ActivityMode"))==Daily;
            b.Background=ColorBrush(active?"#DDF1E9":"#FFFFFF");
            b.Foreground=ColorBrush(active?"#075E4A":"#324C5B");
            b.BorderBrush=ColorBrush(active?"#92CDB6":"#D7E1E7");
            AutomationProperties.SetName(b,(active?"Selected, ":"")+b.Content);
        }
    }
    void SetGroupingStyle(){
        if(dailyStyle==Daily)return;
        list.ItemsSource=null;
        list.GroupStyle.Clear();
        if(Daily){
            list.GroupStyle.Add(new GroupStyle{ContainerStyle=(Style)w.FindResource("activityMonth")});
            list.GroupStyle.Add(new GroupStyle{HeaderTemplate=(DataTemplate)w.FindResource("dayHeader")});
        }else list.GroupStyle.Add(browseGroup);
        dailyStyle=Daily;
    }

    // Only the recorded uses belong to this day. Never attach a live listener
    // or a current run action to a copy of an earlier working directory.
    Project DayRow(Project p,Use[] records){
        var first=records[0];
        string key=first.at.Substring(0,10);
        var row=p.Slice(records,key);
        row.live=null;
        row.location=first.location;
        row.activityDay=key;
        row.dailyCaption=sections[Category(p)];
        row.dateLabel=first.at.Substring(11,5);
        row.dayHeading=DateTime.ParseExact(key,"yyyy-MM-dd",CultureInfo.InvariantCulture).ToString(DayFormat,CultureInfo.InvariantCulture);
        ActivityMonth group;
        if(!monthGroups.TryGetValue(row.month,out group))
            monthGroups[row.month]=group=new ActivityMonth{Title=row.month,Open=true};
        if(day!=""||!preserveList)group.Open=true;
        row.activityMonth=group;
        return row;
    }
    void ShowDayRow(Project p){
        var identity=p.rowKey+"|"+SelectedSource;
        if(detailsKey!=identity){
            eventLimit=25;
            Get<ScrollViewer>("DailyDetail").ScrollToTop();
        }
        detailsKey=identity;
        var glyph=Get<System.Windows.Shapes.Path>("DayGlyph");
        glyph.Data=Geometry.Parse(p.glyph);
        glyph.Stroke=ColorBrush(p.tone);
        Get<Border>("DayMark").Background=ColorBrush(p.tint);
        Text("DayTitle",p.shortTitle);
        Get<TextBlock>("DayTitle").ToolTip=p.name;
        Text("DayMeta",p.dailyCaption+(Has(p.family)?"   ·   "+p.family:""));
        bool file=p.IsDataset&&Has(p.artifact);
        Text("DayPathLabel",file?"Dataset path":"Working folder");
        Text("DayPath",file?p.artifact:p.pathLabel);
        Show("CopyDayPath",file||Has(p.location));
        Show("DayFileDate",p.IsDataset);
        if(p.IsDataset)Text("DayFileDate","Agent references are dated below. "+
            (Has(p.dataset.modified)?"File modified "+p.dataset.modified+".":"File time unavailable."));
        Text("DayHeading",p.dayHeading);
        Text("DayCount",p.visible.Length.ToString("N0")+(p.visible.Length==1?" event":" events"));
        DisplayEvents(p);
        Btn("ViewItem").Content=p.state=="archived"?"View in archive":p.IsDataset?"View dataset":p.IsWorkflow?"View workflow":Category(p)==0?"View service":"View item";
        bool canExplore=p.IsDataset&&!Has(p.dataset.issue);
        Show("DayExplore",canExplore);
        Show("DayRelated",canExplore);
    }
    void DisplayEvents(Project p){
        Get<ItemsControl>("DayEvents").ItemsSource=p.visible.Take(eventLimit).Select(u=>new{
            Receipt=u,SessionAvailable=HasSession(u)?Visibility.Visible:Visibility.Collapsed,
            Time=u.at.Substring(11,5),Source=Has(u.source)?u.source:"Source unknown",
            Detail=Has(u.why)?u.why:Label(u.status),Reference=u.@ref,
            HasRef=Has(u.@ref)?Visibility.Visible:Visibility.Collapsed
        }).ToArray();
        Show("DayMore",p.visible.Length>eventLimit);
    }
}
