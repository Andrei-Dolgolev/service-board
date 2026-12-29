using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

partial class Board {
    bool allMatches,otherResults,searchJump,changingSearchScope;
    int libraryHome;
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
