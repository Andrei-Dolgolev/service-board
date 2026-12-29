using System;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

public sealed class DatasetInfo {
    public string path,format,role,system,modified,issue,workflowId,workflowName,group,reason;
    public string[] scripts;
    public int siblings;
    public long size;
    public bool needsReview,confirmed;
    public bool Pending {get{return needsReview&&!confirmed;}}
}
public sealed class DatasetCoverageReport {
    public DatasetCoverageSource[] sources;
    public int discovered,review,unavailable,groups;
}
public sealed class DatasetCoverageSource {
    public string id,label,status;
    public int scanned,skipped,events,candidates,missing,excluded;
}
public partial class Project {
    public DatasetInfo dataset;
    public void LabelFileDate(bool byFile){
        DateTime changed;
        if(byFile&&DateTime.TryParseExact(dataset.modified,"yyyy-MM-dd HH:mm",System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None,out changed)){
            dateLabel="Modified "+changed.ToString(changed.Year==DateTime.Today.Year?"d MMM":"d MMM yyyy",System.Globalization.CultureInfo.InvariantCulture);
        }else dateLabel=String.IsNullOrEmpty(dateLabel)?"Undated":"Seen "+dateLabel;
    }
    public bool IsDataset {get{return dataset!=null;}}
    public string datasetGroup {get{return dataset==null?"":dataset.group;}}
}

partial class Board {
    const int DatasetSection=9;
    enum DatasetQuality { All, Discovered, NeedsReview }
    DatasetQuality datasetQuality;
    ComboBox datasetFormat;
    bool OnDatasets {get{return Section==DatasetSection&&!allMatches;}}
    bool DatasetFiltered {get{return OnDatasets&&(datasetQuality!=DatasetQuality.All||datasetFormat!=null&&datasetFormat.SelectedIndex>0);}}
    void WireDatasets(){
        datasetFormat=Get<ComboBox>("DatasetFormat");
        datasetFormat.ItemsSource=new[]{"All formats","SQLite","RSS & Atom","CSV & TSV","JSON","JSONL","Unavailable"};
        datasetFormat.SelectedIndex=0;
        datasetFormat.SelectionChanged+=delegate{if(!updating){preferred="";Refilter();}};
        Btn("DatasetAll").Click+=delegate{SelectDatasetQuality(DatasetQuality.All);};
        Btn("DatasetDiscovered").Click+=delegate{SelectDatasetQuality(DatasetQuality.Discovered);};
        Btn("DatasetNeedsReview").Click+=delegate{SelectDatasetQuality(DatasetQuality.NeedsReview);};
        Btn("ReviewDataset").Click+=delegate{ReviewDataset();};
        Btn("DatasetCoverage").Click+=delegate{
            editing=true;
            try{BuildDatasetCoverage().ShowDialog();}
            finally{editing=false;}
        };
        Btn("ExploreDataset").Click+=delegate{
            if(Current!=null&&Current.IsDataset&&!Has(Current.dataset.issue)){
                editing=true;
                try{ExploreDataset(Current);}
                catch(Exception e){Error(e);}
                finally{editing=false;}
            }
        };
        Btn("RelatedDatasets").Click+=OpenRelatedDatasets;
        Btn("DatasetWorkflow").Click+=delegate{
            if(Current==null||!Current.IsDataset)return;
            GoToCard(WorkflowSection,Current.dataset.workflowId);
        };
        Btn("WorkflowDatasets").Click+=delegate{
            if(Current==null||!Current.IsWorkflow)return;
            var target=LinkedDataset(Current.id);
            if(target!=null)GoToCard(DatasetSection,target.id);
        };
    }
    void OpenRelatedDatasets(object sender,RoutedEventArgs args){
        var dataset=Current;
        if(dataset==null||!dataset.IsDataset||Has(dataset.dataset.issue))return;
        editing=true;
        try{new RelatedView(this,dataset).Dialog.ShowDialog();}
        catch(Exception e){Error(e);}
        finally{editing=false;}
    }
    void GoToCard(int section,string id){
        if(!Has(id))return;
        dailyMode=false;
        ResetFilters();
        Section=section;
        preferred=id;monthLimit=Int32.MaxValue;Refilter();
        list.Focus();
    }
    Project LinkedDataset(string id){
        return view.services.Where(p=>p.IsDataset&&p.dataset.workflowId==id)
            .OrderByDescending(p=>p.dataset.format=="RSS"||p.dataset.format=="Atom").FirstOrDefault();
    }
    void ResetDatasetFilters(){
        datasetQuality=DatasetQuality.All;
        datasetFormat.SelectedIndex=0;
    }
    void SelectDatasetQuality(DatasetQuality value){
        datasetQuality=value;
        Refilter();
    }
    void DatasetFilterButton(string key,DatasetQuality quality,string label,int count){
        var button=Btn(key);
        bool selected=datasetQuality==quality;
        bool pending=quality==DatasetQuality.NeedsReview;
        button.Content=label+"   "+count.ToString("N0");
        button.Background=ColorBrush(selected?(pending?"#FFF0D6":"#DDF1E9"):"#FFFFFF");
        button.Foreground=ColorBrush(pending?"#854900":selected?"#075E4A":"#324C5B");
        button.BorderBrush=ColorBrush(selected?(pending?"#D69C4A":"#92CDB6"):"#D7E1E7");
        AutomationProperties.SetName(button,(selected?"Selected, ":"")+label+", "+count+" files");
    }
    void ShowDatasetFilters(int discovered,int pending){
        Show("DatasetFilters",OnDatasets);
        Show("DatasetCoverage",OnDatasets);
        Btn("Coverage").Content=OnDatasets?"Diagnostics":"Discovery diagnostics";
        if(!OnDatasets)return;
        DatasetFilterButton("DatasetAll",DatasetQuality.All,"All",discovered+pending);
        DatasetFilterButton("DatasetDiscovered",DatasetQuality.Discovered,"Discovered",discovered);
        DatasetFilterButton("DatasetNeedsReview",DatasetQuality.NeedsReview,"Needs review",pending);
    }
    bool DatasetQualityMatches(DatasetInfo d){
        return datasetQuality==DatasetQuality.All||d.Pending==(datasetQuality==DatasetQuality.NeedsReview);
    }
    bool DatasetFormatMatches(Project p){
        if(!p.IsDataset)return false;
        if(datasetFormat.SelectedIndex<=0)return true;
        string format=p.dataset.format;
        switch(datasetFormat.SelectedIndex){
            case 2:return format=="RSS"||format=="Atom";
            case 3:return format=="CSV"||format=="TSV";
            case 6:return Has(p.dataset.issue);
            default:return format==(string)datasetFormat.SelectedItem;
        }
    }
    static string DataSize(long bytes){
        double n=bytes;
        int i=0;
        string[] units={"B","KiB","MiB","GiB","TiB"};
        while(n>=1024&&i<units.Length-1){n/=1024;i++;}
        return n.ToString(i==0?"N0":"0.#")+" "+units[i];
    }
    void DatasetDetails(Project p){
        Show("DatasetPanel",p.IsDataset);
        var target=p.IsWorkflow?LinkedDataset(p.id):null;
        Show("WorkflowDatasets",target!=null);
        if(target!=null)Btn("WorkflowDatasets").Content="View dataset   ·   "+target.dataset.format;
        if(!p.IsDataset)return;
        var d=p.dataset;
        bool available=!Has(d.issue);
        Text("DatasetState",String.Join("   ·   ",new[]{d.format,d.system,d.size>0?DataSize(d.size):"",available?"Read only":""}.Where(Has)));
        var reference=p.visible.FirstOrDefault(u=>Has(u.at));
        var label=reference!=null&&((reference.why??"").StartsWith("Mentioned")||(reference.why??"").StartsWith("Linked"))?
            "Last mention":"Last agent activity";
        Text("DatasetModified",(Has(d.modified)?"File modified   "+d.modified:"File time unavailable")+
            "\n"+(reference==null?"Agent date not recorded":label+"   "+reference.at));
        Get<TextBlock>("DatasetModified").ToolTip="The first date comes from the file. The second comes from the matching agent history. A mention can be a read-only check.";
        Show("DatasetIssue",!available);
        Text("DatasetIssue",d.issue);
        Btn("ExploreDataset").IsEnabled=available;
        Btn("RelatedDatasets").IsEnabled=available;
        bool inferred=d.Pending||d.confirmed;
        Show("ReviewDataset",d.confirmed||d.Pending&&available);
        Btn("ReviewDataset").Content=d.confirmed?"Undo confirmation":"Confirm file";
        Show("DatasetReviewPath",inferred);
        Text("DatasetReviewPath",d.path);
        Show("DatasetReviewNote",inferred);
        Text("DatasetDiscovery",d.Pending?"Needs review":d.confirmed?"Confirmed by you":"Discovered");
        Get<TextBlock>("DatasetDiscovery").Foreground=ColorBrush(d.Pending?"#854900":"#0F6252");
        Show("DatasetReason",Has(d.reason)&&d.reason!=d.role);
        Text("DatasetReason",d.reason);
        Show("DatasetWorkflow",Has(d.workflowId));
        Show("DatasetOrigin",Has(d.role));
        Text("DatasetOrigin",d.role);
        Text("DatasetScript",String.Join("   ·   ",(d.scripts??new string[0]).Select(s=>s.Split('\\','/').Last()).Distinct().Take(3)));
        Get<TextBlock>("DatasetScript").ToolTip=String.Join("\n",d.scripts??new string[0]);
        Show("DatasetScript",d.scripts!=null&&d.scripts.Length>0);
        Text("DatasetRelation",d.workflowName);
        Show("DatasetRelation",Has(d.workflowName));
        Show("DatasetGroupNote",d.siblings>1);
        Text("DatasetGroupNote",d.siblings+" related files. Only this file will be queried.");
    }
    async void ReviewDataset(){
        var item=Current;
        if(scanning||item==null||!item.IsDataset)return;
        var d=item.dataset;
        if(!d.confirmed&&(!d.Pending||Has(d.issue)))return;
        bool confirm=!d.confirmed;
        SetScanning(true);
        Text("Status","Updating the file label…");
        var source=view;
        try{
            var refreshed=await Task.Run(()=>{
                var result=Json().Deserialize<System.Collections.Generic.Dictionary<string,bool>>(
                    Run("dataset-review",new{id=item.id,confirmed=confirm}));
                bool ok;
                if(result==null||!result.TryGetValue("ok",out ok)||!ok)
                    throw new InvalidOperationException("The file label could not be saved.");
                return Json().Deserialize<View>(Run("status --all --sessions --json"));
            });
            if(source==view){
                Apply(refreshed,false);
                Text("Status",confirm?"File confirmed. Find it in Discovered.":"Confirmation removed.");
                return;
            }
        }catch(Exception e){Text("Status","Could not update the file label.");Error(e);}
        finally{SetScanning(false);}
        Reload(false);
    }
    void OpenDatasetSubset(DatasetQuality quality,bool unavailable){
        dailyMode=false;
        ResetFilters();
        if(Section!=DatasetSection)Section=DatasetSection;
        datasetFormat.SelectedIndex=unavailable?6:0;
        SelectDatasetQuality(quality);
        list.Focus();
    }
    void CoverageLink(WrapPanel links,Window dialog,string label,int count,DatasetQuality quality,bool unavailable=false){
        var link=new Button{Content=label+"   "+count.ToString("N0"),Style=(Style)w.FindResource(typeof(Button)),
            Margin=new Thickness(0,0,8,6),Padding=new Thickness(12,7,12,7),IsEnabled=count>0,
            ToolTip="Clear current filters and show these files in Datasets"};
        bool warning=unavailable||quality==DatasetQuality.NeedsReview;
        link.Foreground=ColorBrush(warning?"#854900":"#075E4A");
        link.Background=ColorBrush(warning?"#FFF7E9":"#E5F5EF");
        link.BorderBrush=ColorBrush(warning?"#EBD9B6":"#C6E5D8");
        link.Click+=delegate{dialog.Close();OpenDatasetSubset(quality,unavailable);};
        links.Children.Add(link);
    }
    static TextBlock DatasetCaption(string text,bool warning=false){
        return new TextBlock{Text=text,TextWrapping=TextWrapping.Wrap,FontSize=13,
            Foreground=ColorBrush(warning?"#854900":"#486472"),VerticalAlignment=VerticalAlignment.Center};
    }
    static Border DatasetSourceRow(DatasetCoverageSource source){
        var row=new Grid();
        bool header=source==null;
        string[] labels={"History source","Scanned","Skipped","Mentions","Paths","Missing","Excluded"};
        int[] counts=header?null:new[]{source.scanned,source.skipped,source.events,source.candidates,source.missing,source.excluded};
        for(int i=0;i<labels.Length;i++){
            row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(i==0?2.45:1,GridUnitType.Star)});
            string value=header?labels[i]:i==0?source.label:counts[i-1].ToString("N0");
            bool warning=!header&&(i==2||i>=5)&&counts[i-1]>0;
            var text=DatasetCaption(value,warning);
            if(i!=0)text.TextAlignment=TextAlignment.Right;
            if(header||i==0)text.FontWeight=FontWeights.SemiBold;
            FrameworkElement cell=text;
            if(!header&&i==0){
                var name=new StackPanel();
                name.Children.Add(text);
                var state=DatasetCaption(source.status,source.status!="Connected");
                state.FontSize=12;
                name.Children.Add(state);
                cell=name;
            }
            Grid.SetColumn(cell,i);row.Children.Add(cell);
        }
        return new Border{Child=row,Background=ColorBrush(header?"#F4F7F9":"#FFFFFF"),
            Padding=new Thickness(10,9,10,9),BorderBrush=ColorBrush("#E1E7EB"),BorderThickness=new Thickness(0,0,0,1)};
    }
    void RenderDatasetCoverage(DialogSurface ui){
        ui.Body.Children.Clear();
        var data=view.datasetCoverage;
        if(data==null||data.sources==null){
            ui.Section("Coverage hasn’t been calculated yet.");
            ui.Body.Children.Add(DatasetCaption("Rescan local history to check which files were found or skipped."));
            return;
        }
        ui.Section("Files in the library");
        var links=new WrapPanel{Margin=new Thickness(0,8,0,0)};
        CoverageLink(links,ui.Dialog,"Discovered",data.discovered,DatasetQuality.Discovered);
        CoverageLink(links,ui.Dialog,"Needs review",data.review,DatasetQuality.NeedsReview);
        CoverageLink(links,ui.Dialog,"Unavailable",data.unavailable,DatasetQuality.All,true);
        ui.Body.Children.Add(links);
        ui.Body.Children.Add(DatasetCaption("Discovered includes files you confirmed. Needs review contains inferred files. Unavailable files can appear in either set."));
        if(data.groups>0)ui.Body.Children.Add(DatasetCaption(data.groups.ToString("N0")+
            (data.groups==1?" group":" groups")+" of related files. Each file opens separately."));
        ui.Section("Evidence by source");
        if(data.sources.Length==0)ui.Body.Children.Add(DatasetCaption("Connect an agent in History sources to scan its activity."));
        else{
            var header=DatasetSourceRow(null);header.Margin=new Thickness(0,8,0,0);ui.Body.Children.Add(header);
            foreach(var source in data.sources)ui.Body.Children.Add(DatasetSourceRow(source));
        }
        ui.Section("What the scan covers");
        var notes=DatasetCaption("Scanned and skipped count history files, including session databases. Mentions count retained references. Paths count distinct local file paths per source. Multiple sources can mention the same file.");
        notes.Margin=new Thickness(0,5,0,6);ui.Body.Children.Add(notes);
        ui.Body.Children.Add(DatasetCaption("Missing paths could not be found. Excluded files were invalid or unsupported. Files without a trace in agent history can be missed."));
        if(data.sources.Any(s=>s.skipped>0||s.status!="Connected")){
            var warning=DatasetCaption("Some history could not be checked. Verify the folders in History sources, then rescan.",true);
            warning.Margin=new Thickness(0,8,0,0);ui.Body.Children.Add(warning);
        }
    }
    Window BuildDatasetCoverage(){
        var ui=new DialogSurface(w,"Dataset coverage",
            "All sources and dates. Choose a count to clear filters and browse those files.",812,690);
        ui.Dialog.MinWidth=665;
        RenderDatasetCoverage(ui);
        var rescan=ui.Action("Rescan datasets");
        ui.Action("Done",true).IsCancel=true;
        bool closed=false;
        ui.Dialog.Closed+=delegate{closed=true;};
        rescan.Click+=async delegate{
            if(scanning)return;
            SetScanning(true);
            rescan.IsEnabled=false;
            Text("Status","Rescanning dataset history…");
            ui.Body.Children.Clear();
            ui.Body.Children.Add(new ProgressBar{IsIndeterminate=true,Height=4,Foreground=ColorBrush("#12765F"),
                BorderThickness=new Thickness(0),Margin=new Thickness(0,10,0,0)});
            ui.Section("Checking local history for data files…");
            ui.Body.Children.Add(DatasetCaption("This may take several minutes. You can close this dialog while the scan continues. No workflows will run."));
            var source=view;
            bool changed=false;
            try{
                var refreshed=await Task.Run(()=>Json().Deserialize<View>(Run("sync --all --rescan-datasets --sessions --json")));
                changed=view!=source;
                if(!changed)Apply(refreshed,true);
                if(!closed)RenderDatasetCoverage(ui);
            }catch(Exception e){
                Text("Status","Dataset scan failed. "+e.Message);
                if(!closed){
                    ui.Body.Children.Clear();
                    ui.Section("Could not rescan datasets");
                    ui.Body.Children.Add(DatasetCaption(e.Message,true));
                }
            }finally{SetScanning(false);rescan.IsEnabled=true;}
            if(changed)Reload(false);
        };
        return ui.Dialog;
    }
}
