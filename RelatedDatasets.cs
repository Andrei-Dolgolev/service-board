using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

partial class Board {
    // All values are transient. Nothing here is part of the saved board view.
#pragma warning disable 0649
    sealed class OverlapField {
        public string table,column,field;
        public string[] keys;
        public int total,rows;public bool clipped;
        public string Label {get{return table=="Records"?field:table+"."+field;}}
    }
    sealed class OverlapExample {public string a,b;public int left,right;}
    sealed class Overlap {
        public OverlapField left,right;
        public int shared;
        public OverlapExample[] examples,leftOnly,rightOnly;
    }
    sealed class RelatedItem {public string id;public bool partial;public Overlap[] hits;}
    sealed class RelatedReport {
        public int checkedCount,skipped,partial,limited,excluded,matching,fields;
        public bool anchorPartial;
        public RelatedItem[] matches;
    }
#pragma warning restore 0649

    sealed class RelatedView {
        readonly Board board;
        readonly Project anchor;
        readonly DialogSurface panel;
        readonly CancellationTokenSource stop=new CancellationTokenSource();
        readonly Button include;
        readonly StackPanel comparison=new StackPanel();
        readonly ComboBox datasets=new ComboBox{Name="RelatedFiles"};
        readonly ComboBox fieldPair=new ComboBox{Name="RelatedFields"};
        readonly WrapPanel tabs=new WrapPanel();
        readonly StackPanel values=new StackPanel();
        readonly TextBlock note=DatasetCaption("");
        RelatedItem[] options;
        int section,page;
        const int pageSize=6;
        public Window Dialog {get{return panel.Dialog;}}
        public RelatedView(Board board,Project anchor,RelatedReport example=null){
            this.board=board;this.anchor=anchor;
            panel=new DialogSurface(board.w,"Related datasets",
                "Find shared values across files. The originals stay separate. No values are saved.",865,810);
            Dialog.MinWidth=625;
            var name=DatasetCaption(anchor.name+"   ·   "+anchor.dataset.format);
            name.FontSize=17;name.FontWeight=FontWeights.SemiBold;name.Foreground=ColorBrush("#14293B");
            name.ToolTip=anchor.dataset.path;
            name.Margin=new Thickness(0,12,0,3);
            panel.Body.Children.Add(name);panel.Body.Children.Add(note);
            panel.Body.Children.Add(comparison);
            panel.Field(comparison,"Compare with",datasets);
            panel.Field(comparison,"Matching fields",fieldPair);
            tabs.Margin=new Thickness(0,14,0,8);
            comparison.Children.Add(tabs);comparison.Children.Add(values);
            datasets.SelectionChanged+=delegate{SelectFile();};
            fieldPair.SelectionChanged+=delegate{section=page=0;RenderValues();};
            include=panel.Action("Include files needing review");
            include.ToolTip="Also read local samples from unconfirmed files for this comparison only. This does not confirm them.";
            include.Visibility=Visibility.Collapsed;
            include.Click+=async delegate{await Read(true);};
            panel.Action("Done",true).IsCancel=true;
            Dialog.Closed+=delegate{stop.Cancel();stop.Dispose();};
            if(example==null)Dialog.Loaded+=async delegate{await Read(false);};
            else Apply(example);
        }
        Project Find(string id){return board.view.services.FirstOrDefault(p=>p.IsDataset&&p.id==id);}
        async Task Read(bool includeReview){
            var cancellation=stop.Token;
            comparison.Visibility=Visibility.Collapsed;include.Visibility=Visibility.Collapsed;
            note.Text=includeReview?"Checking local samples, including unconfirmed files…":
                "Checking this file against discovered and confirmed datasets. Close to cancel.";
            var progress=new ProgressBar{IsIndeterminate=true,Height=4,Margin=new Thickness(0,16,0,0)};
            panel.Body.Children.Add(progress);
            try{
                var result=await Task.Run(()=>Json().Deserialize<RelatedReport>(
                    RunCancelable("dataset-related",new{id=anchor.id,includeReview=includeReview},cancellation)));
                if(!cancellation.IsCancellationRequested)Apply(result);
            }catch(Exception e){
                if(!cancellation.IsCancellationRequested)note.Text=Has(e.Message)?e.Message:"Could not compare these files.";
            }finally{if(!cancellation.IsCancellationRequested)panel.Body.Children.Remove(progress);}
        }
        static string FileLabel(Project p,bool folder){
            string path=p.dataset.path.Replace('/','\\');
            if(folder){
                string parent=System.IO.Path.GetDirectoryName(path);
                if(Has(parent))return System.IO.Path.GetFileName(parent)+"/"+System.IO.Path.GetFileName(path);
            }
            return System.IO.Path.GetFileName(path);
        }
        string Label(RelatedItem item){
            var project=Find(item.id);
            bool duplicate=options.Any(other=>other.id!=item.id&&Find(other.id).name==project.name);
            string hint=duplicate?"   ·   "+FileLabel(project,true):"";
            return project.name+"   ·   "+project.dataset.format+hint
                +(project.dataset.Pending?"   ·   Needs review":"");
        }
        void Apply(RelatedReport report){
            datasets.SelectedIndex=-1;fieldPair.SelectedIndex=-1;
            options=report.matches.Where(m=>Find(m.id)!=null&&m.hits.Length>0).ToArray();
            include.Visibility=report.excluded>0&&report.fields>0?Visibility.Visible:Visibility.Collapsed;
            string info=report.checkedCount.ToString("N0")+" other files checked"
                +(report.partial>0?"   ·   "+report.partial+" partial":"")
                +(report.skipped>0?"   ·   "+report.skipped+" skipped":"")
                +(report.limited>0?"   ·   "+report.limited+" outside scan limits":"")
                +(report.excluded>0?"   ·   "+report.excluded+" awaiting review":"");
            if(options.Length==0){
                note.Text=report.fields==0?"No comparable text fields in this sample. Try a dataset with names, links or codes.":
                    info+"\nNo clear overlap in the sampled values. Short codes, dates and numbers alone are weak evidence.";
                comparison.Visibility=Visibility.Collapsed;return;
            }
            note.Text=info+"\n"+(report.matching>options.Length?"Showing "+options.Length+" of "+report.matching:
                report.matching.ToString())+(report.matching==1?" suggested file.":" suggested files.")+
                " Counts are distinct sample values. A value missing from a sample may still exist in the file.";
            comparison.Visibility=Visibility.Visible;
            datasets.ItemsSource=options.Select(Label).ToArray();
            datasets.SelectedIndex=0;
        }
        RelatedItem Selected {get{return options==null||datasets.SelectedIndex<0||datasets.SelectedIndex>=options.Length?null:options[datasets.SelectedIndex];}}
        void SelectFile(){
            if(Selected==null)return;
            datasets.ToolTip=Find(Selected.id).dataset.path;
            fieldPair.ItemsSource=Selected.hits.Select(h=>h.left.Label+"   ↔   "+h.right.Label+"   ·   "+h.shared.ToString("N0")+" in both").ToArray();
            fieldPair.SelectedIndex=0;
        }
        Button ButtonFor(string label,Action choose){
            var button=new Button{Content=label,Style=(Style)board.w.FindResource("ghost"),Padding=new Thickness(10,5,10,5),
                Margin=new Thickness(0,0,6,0),VerticalAlignment=VerticalAlignment.Center};
            button.Click+=delegate{choose();};return button;
        }
        void SelectPart(int part){section=part;page=0;RenderValues();}
        void RenderValues(){
            values.Children.Clear();tabs.Children.Clear();
            if(Selected==null||fieldPair.SelectedIndex<0||fieldPair.SelectedIndex>=Selected.hits.Length)return;
            var item=Selected;var right=Find(item.id);var pair=item.hits[fieldPair.SelectedIndex];
            fieldPair.ToolTip=pair.left.Label+"  ↔  "+pair.right.Label;
            var counts=new[]{pair.shared,pair.left.total-pair.shared,pair.right.total-pair.shared};
            string a=System.IO.Path.GetFileName(anchor.dataset.path),b=System.IO.Path.GetFileName(right.dataset.path);
            bool same=String.Equals(a,b,StringComparison.OrdinalIgnoreCase);
            if(same){a=FileLabel(anchor,true);b=FileLabel(right,true);}
            bool brief=a!=b&&a.Length<21&&b.Length<21;
            var titles=new[]{"In both samples",brief?a+" sample only":"First sample only",brief?b+" sample only":"Second sample only"};
            for(int i=0;i<3;i++){
                int part=i;
                var tab=ButtonFor(titles[i]+"   "+counts[i].ToString("N0"),()=>SelectPart(part));
                tab.Name="OverlapPart"+i;
                tab.ToolTip=i==0?"Distinct values in both samples":(i==1?anchor:right).dataset.path;
                tab.Style=(Style)board.w.FindResource(typeof(Button));
                tab.Foreground=ColorBrush(section==part?"#07604D":"#425769");
                tab.BorderBrush=ColorBrush(section==part?"#99D6C1":"#D7E1E7");
                tab.Background=ColorBrush(section==part?"#DDF1E9":"#FFFFFF");
                tab.IsEnabled=counts[i]>0;
                tabs.Children.Add(tab);
            }
            var sample=section==0?pair.examples:section==1?pair.leftOnly:pair.rightOnly;
            var header=RowLayout();
            header.Background=ColorBrush("#F2F6F8");
            header.Margin=new Thickness(0,1,0,2);
            foreach(int i in new[]{0,1,2}){
                var p=i==1?anchor:right;var side=i==1?pair.left:pair.right;
                string label=i==1?a:b;
                if(!brief)label=(i==1?"1. ":"2. ")+label;
                var caption=DatasetCaption(i==0?"Sample value":label+"   ·   "+side.total.ToString("N0"));
                caption.ToolTip=i==0?"Distinct text values":p.dataset.path+"\n"+side.Label;
                caption.Margin=new Thickness(8,7,6,7);
                caption.TextWrapping=TextWrapping.NoWrap;caption.TextTrimming=TextTrimming.CharacterEllipsis;
                caption.FontWeight=FontWeights.SemiBold;Grid.SetColumn(caption,i);header.Children.Add(caption);
            }
            values.Children.Add(header);
            foreach(var entry in sample.Skip(page*pageSize).Take(pageSize)){
                var line=RowLayout();
                var label=DatasetCaption(entry.a??entry.b);
                label.TextWrapping=TextWrapping.NoWrap;label.TextTrimming=TextTrimming.CharacterEllipsis;
                label.Foreground=ColorBrush("#192E40");label.FontSize=14;label.Margin=new Thickness(8,6,10,6);
                label.ToolTip=Has(entry.a)&&Has(entry.b)&&entry.a!=entry.b?entry.a+"\n"+entry.b:label.Text;
                line.Children.Add(label);
                RenderCell(line,1,anchor,pair.left,entry.a??entry.b,entry.left);
                RenderCell(line,2,right,pair.right,entry.b??entry.a,entry.right);
                values.Children.Add(new Border{Child=line,BorderBrush=ColorBrush("#E6EBF0"),BorderThickness=new Thickness(0,0,0,1)});
            }
            var paging=new DockPanel{Margin=new Thickness(4,6,0,5)};
            var next=ButtonFor("Next",()=>{page++;RenderValues();});next.IsEnabled=(page+1)*pageSize<sample.Length;
            var prev=ButtonFor("Previous",()=>{page--;RenderValues();});prev.IsEnabled=page>0;
            DockPanel.SetDock(next,Dock.Right);paging.Children.Add(next);
            DockPanel.SetDock(prev,Dock.Right);paging.Children.Add(prev);
            paging.Children.Add(DatasetCaption((page*pageSize+1)+"–"+Math.Min((page+1)*pageSize,sample.Length)+" of "+sample.Length+
                (counts[section]>sample.Length?" examples from "+counts[section].ToString("N0")+" values":" values")));
            values.Children.Add(paging);
            bool limited=pair.left.clipped||pair.right.clipped;
            string scope=limited?"Partial comparison. Only the sampled rows are represented. ":"";
            values.Children.Add(DatasetCaption(scope+"Checked "+pair.left.rows.ToString("N0")+" and "+pair.right.rows.ToString("N0")+
                " rows. Open a count to inspect those sample rows. Check field looks for that value in the full column.",limited));
        }
        static Grid RowLayout(){
            var grid=new Grid();
            foreach(double size in new[]{2.1,1,1})
                grid.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(size,GridUnitType.Star)});
            return grid;
        }
        void RenderCell(Grid line,int index,Project p,OverlapField field,string term,int count){
            bool check=count==0;
            string label=check?"Check field":count==1?"1 row  →":count.ToString("N0")+" rows  →";
            var button=ButtonFor(label,()=>{try{board.ExploreDataset(p,Dialog,field,term,count);}catch(Exception e){panel.Feedback(e.Message);}});
            button.HorizontalAlignment=HorizontalAlignment.Left;
            button.Foreground=ColorBrush("#08745B");
            if(check)button.FontWeight=FontWeights.Normal;
            string action=check?"Missing from sample. Check the full field":label.Replace("  →","")+" in the sample";
            button.ToolTip=action+" · "+FileLabel(p,true)+" · "+field.Label+" · "+term;
            AutomationProperties.SetName(button,(string)button.ToolTip);
            Grid.SetColumn(button,index);line.Children.Add(button);
        }
    }
}
