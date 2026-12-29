using System;
using System.Globalization;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    // Uses the same isolated fixtures as ActivityChecks and DatasetChecks.
    void ActivityNavigationChecks(){
        var board=new Board();
        board.BuildWindow();
        board.CheckActivityReturn();
    }
    void CheckActivityReturn(){
        const string folder=@"D:\Demo\newsletter",agent="Claude Code";
        var older=new DateTime(2025,5,4,15,30,0);
        string date=older.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture);
        var app=Sample("Newsletter dashboard","ready",agent,folder,older.Year);
        ActivityHistory(app,ActivityUse(app,older.AddMonths(9),"Codex Desktop","Launch"),
            ActivityUse(app,older.AddMonths(1),agent,"Launch"),ActivityUse(app,older,agent,"Check preview"));
        var file=ExampleDataset("Archive","SQLite",folder+@"\archive.sqlite",4,"SQLite",1);
        ActivityHistory(file,ActivityUse(file,older,agent,"Read records"));
        var data=new View{services=new[]{app,file},
            sources=new[]{new Source{status="Connected",kind="claude",label=agent}}};
        Apply(data,false);
        Action<string> click=name=>Btn(name).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Section=ActivitySection;
        SelectDate(older);
        scope.Text=folder;
        children.IsChecked=false;
        dayCategory.SelectedItem=sections[0];
        provider.SelectedItem=provider.Items.Cast<SourceChoice>().Single(s=>s.Name==agent);
        query.Text="article previews";
        ShowRecall(queryVersion,new RecallResult{ids=new[]{app.id}});
        feedShowEvents=true;
        var old=Current.rowKey;
        OpenFromActivity(Current);
        if(Section!=0||Current==null||Current.id!=app.id||Daily||Btn("BackToActivity").Visibility!=Visibility.Visible)
            throw new Exception("Opening a historical service should offer a return to the same day.");
        Apply(data,true);
        click("BackToActivity");
        if(Section!=ActivitySection||day!=date||(string)year.SelectedItem!="2025"||
           dayCategory.SelectedItem as string!=sections[0]||scope.Text!=folder||children.IsChecked!=false||
           SelectedSource!=agent||query.Text!="article previews"||recallIds==null||!recallIds.Contains(app.id)||
           !feedShowEvents||Current==null||Current.rowKey!=old||Btn("BackToActivity").Visibility!=Visibility.Collapsed)
            throw new Exception("Back lost the original day, item, source, folder, event view or semantic query.");

        ResetFilters();
        click("More");
        var historical=list.Items.Cast<Project>().Single(p=>p.id==app.id&&p.activityDay==date);
        OpenFromActivity(historical);
        Section=ActivitySection;
        if(Current==null||Current.rowKey!=historical.rowKey||day!=""||monthLimit!=5)
            throw new Exception("The Activity sidebar did not return to the selected entry on an older page.");
        OpenFromActivity(Current);
        Section=DatasetSection;
        if(Btn("BackToActivity").Visibility!=Visibility.Collapsed)
            throw new Exception("A stale return link survived an unrelated category switch.");
        click("ActivityMode");
        SelectDate(older);
        datasetFormat.SelectedIndex=1;
        SelectDatasetQuality(DatasetQuality.Discovered);
        if(Current==null||Current.id!=file.id)throw new Exception("Missing day-specific dataset fixture.");
        OpenFromActivity(Current);
        click("BackToActivity");
        if(!Daily||Section!=DatasetSection||day!=date||datasetFormat.SelectedIndex!=1||
           datasetQuality!=DatasetQuality.Discovered||Current==null||Current.id!=file.id||!Current.IsDayRow)
            throw new Exception("Opening the current file lost its category-specific daily filters.");
        Console.WriteLine("Passed Activity return, semantic search, older pages, sidebar and category filters.");
    }
}
