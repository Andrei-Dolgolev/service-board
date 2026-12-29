using System;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

partial class Board {
    // These records are filled by JavaScriptSerializer.
#pragma warning disable 0649
    public sealed class CoverageReport {
        public string first,last,firstService,lastService,summary;
        public CoverageRow[] sources,months;
    }
    public sealed class CoverageRow {
        public string label,status,first,last,firstService,lastService,note,month,source,gap;
        public int records,events,services,commands,compressed,pending,candidates;
    }

#pragma warning restore 0649
    // Keep an immutable comparison separate from the service filters. Reapplying
    // a source or year only redraws the table, never rescans a history folder.
    sealed class CoverageView {
        const string AllSources="All sources", AllYears="All years";
        readonly DialogSurface panel;
        readonly Brush ink,muted,accent,line;
        readonly Brush amber=new SolidColorBrush(Color.FromRgb(143,84,17));
        readonly Brush soft=new SolidColorBrush(Color.FromRgb(244,247,249));
        readonly ComboBox year,source;
        readonly StackPanel rows=new StackPanel();
        readonly Button refresh;
        CoverageReport report;
        bool updating,closed;
        public Window Dialog {get{return panel.Dialog;}}

        static TextBlock Label(string value,Brush color,double size=13,bool strong=false) {
            return new TextBlock{Text=value??"",FontSize=size,Foreground=color,
                FontWeight=strong?FontWeights.SemiBold:FontWeights.Normal,
                TextWrapping=TextWrapping.Wrap,VerticalAlignment=VerticalAlignment.Center};
        }
        static string Number(int n){return n.ToString("N0");}
        static string Date(string text) {
            DateTime d;
            return DateTime.TryParseExact(text,"yyyy-MM-dd",CultureInfo.InvariantCulture,
                DateTimeStyles.None,out d)?d.ToString("d MMM yyyy",CultureInfo.InvariantCulture):"";
        }
        static string Range(string first,string last) {
            var start=Date(first);var end=Date(last);
            if(start=="")return "No dated records";
            return end==""||end==start?start:start+" – "+end;
        }
        static string Month(string key) {
            DateTime date;
            return DateTime.TryParseExact(key+"-01","yyyy-MM-dd",CultureInfo.InvariantCulture,
                DateTimeStyles.None,out date)?date.ToString("MMM yyyy",CultureInfo.InvariantCulture):key;
        }

        public CoverageView(Window owner,string stored) {
            panel=new DialogSurface(owner,"History coverage",
                "Compare available local sessions with the services recovered from them.",888,824);
            Dialog.MinWidth=660;
            ink=(Brush)owner.FindResource("ink");muted=(Brush)owner.FindResource("muted");
            accent=(Brush)owner.FindResource("accent");line=(Brush)owner.FindResource("line");
            year=new ComboBox{Name="CoverageYear",MinWidth=115};
            source=new ComboBox{Name="CoverageSource",MinWidth=170};
            var toolbar=new Grid{Margin=new Thickness(0,0,0,14)};
            toolbar.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(3,GridUnitType.Star)});
            toolbar.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
            var left=new StackPanel{Margin=new Thickness(0,0,14,0)};
            var right=new StackPanel();
            Grid.SetColumn(right,1);
            toolbar.Children.Add(left);toolbar.Children.Add(right);
            panel.Field(left,"History source",source);panel.Field(right,"Activity year",year);
            panel.Body.Children.Add(toolbar);
            panel.Body.Children.Add(rows);
            source.SelectionChanged+=delegate{Render();};
            year.SelectionChanged+=delegate{Render();};
            refresh=panel.Action("Check again");
            panel.Action("Done",true).IsCancel=true;
            refresh.Click+=delegate{Read();};
            Dialog.Closed+=delegate{closed=true;};
            if(stored!=null)Apply(Json().Deserialize<CoverageReport>(stored));
            else Dialog.Loaded+=delegate{Read();};
        }

        async void Read() {
            refresh.IsEnabled=source.IsEnabled=year.IsEnabled=false;
            rows.Children.Clear();
            rows.Children.Add(new ProgressBar{IsIndeterminate=true,Height=4,Foreground=accent,
                BorderThickness=new Thickness(0),Margin=new Thickness(0,4,0,14)});
            rows.Children.Add(Label("Comparing the local index with session history…",ink,15,true));
            rows.Children.Add(Label("Large histories can take a few minutes. You can close this window.",muted));
            try {
                var data=await Task.Run(()=>Json().Deserialize<CoverageReport>(Run("coverage --json")));
                if(!closed)Apply(data);
            } catch(Exception error) {
                if(closed)return;
                rows.Children.Clear();
                rows.Children.Add(Label("Could not check history coverage",amber,15,true));
                rows.Children.Add(Label(error.Message,muted));
                rows.Children.Add(Label("Check the registered folders in History sources, then try again.",muted));
            } finally {refresh.IsEnabled=true;}
        }

        void Apply(CoverageReport data) {
            if(data==null||data.sources==null||data.months==null)
                throw new InvalidOperationException("The coverage report is incomplete.");
            report=data;
            updating=true;
            try {
                var previous=source.SelectedItem as string;
                var previousYear=year.SelectedItem as string;
                source.ItemsSource=new[]{AllSources}.Concat(data.sources.Select(s=>s.label).Where(Has)).Distinct().ToArray();
                source.SelectedIndex=Math.Max(0,source.Items.IndexOf(previous??AllSources));
                year.ItemsSource=new[]{AllYears}.Concat(data.months.Where(m=>Has(m.month)&&m.month.Length==7)
                    .Select(m=>m.month.Substring(0,4)).Distinct().OrderByDescending(y=>y)).ToArray();
                year.SelectedIndex=Math.Max(0,year.Items.IndexOf(previousYear??AllYears));
                source.IsEnabled=year.IsEnabled=true;
            } finally {updating=false;}
            Render();
        }

        void TableLine(CoverageRow m) {
            bool heading=m==null;
            var table=new Grid();
            double[] widths={89,67,80,68,61};
            foreach(var width in widths)table.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(width)});
            table.ColumnDefinitions.Add(new ColumnDefinition());
            string[] cells=heading?new[]{"Month","Sessions","Unmatched","Services","Uses","Evidence"}:
                new[]{Month(m.month),Number(m.records),Number(m.candidates),Number(m.services),Number(m.events),
                    Has(m.gap)?m.gap:m.events>0?"Service activity":m.records>0?"No indexed service":"No local records"};
            for(int i=0;i<cells.Length;i++){
                var color=heading?muted:ink;
                if(!heading){
                    if(i==5&&(Has(m.gap)||m.events==0)||i==2&&m.candidates>0)color=amber;
                    if(i==3&&m.services>0)color=accent;
                }
                var text=Label(cells[i],color,heading?12:13,heading||i==0||i==3);
                if(i>0&&i<5)text.TextAlignment=TextAlignment.Right;
                if(i==5)text.Margin=new Thickness(19,0,0,0);
                if(i==2)text.ToolTip="Possible launch commands without matching service evidence";
                Grid.SetColumn(text,i);table.Children.Add(text);
            }
            rows.Children.Add(new Border{Child=table,Padding=new Thickness(10,8,10,8),
                Background=heading?soft:Brushes.Transparent,BorderBrush=line,BorderThickness=new Thickness(0,0,0,1)});
        }

        void SourceLine(CoverageRow item) {
            var title=new DockPanel();
            var status=Label(item.status,item.status=="Connected"?accent:amber,12,true);
            DockPanel.SetDock(status,Dock.Right);title.Children.Add(status);
            title.Children.Add(Label(item.label,ink,14,true));
            var body=new StackPanel();
            body.Children.Add(title);
            var dates=Label("Sessions    "+Range(item.first,item.last)+"       ·       Services    "+
                Range(item.firstService,item.lastService),muted);
            dates.Margin=new Thickness(0,4,0,3);body.Children.Add(dates);
            body.Children.Add(Label(Number(item.records)+" sessions    ·    "+Number(item.services)+
                " services    ·    "+Number(item.events)+" uses"+
                (item.commands>0?"    ·    "+Number(item.commands)+" database commands":"")+
                (item.candidates>0?"    ·    "+Number(item.candidates)+" unmatched":""),ink));
            if(item.pending>0||item.compressed>0)
                body.Children.Add(Label(Number(item.pending)+" changed or unindexed transcripts    ·    "+
                    Number(item.compressed)+" compressed files",amber));
            // Some readers repeat the numeric counters in their status note.
            var note=String.Join(" · ",(item.note??"").Split('·').Select(n=>n.Trim())
                .Where(n=>!System.Text.RegularExpressions.Regex.IsMatch(n,@"^[\d,]+ (database commands|compressed|pending|unmatched signals)$")));
            if(Has(note))body.Children.Add(Label(note,muted));
            rows.Children.Add(new Border{Child=body,Padding=new Thickness(0,11,0,11),
                BorderBrush=line,BorderThickness=new Thickness(0,0,0,1)});
        }

        void Render() {
            if(updating||report==null)return;
            string label=source.SelectedItem as string,period=year.SelectedItem as string;
            if(!Has(label)||!Has(period))return;
            rows.Children.Clear();
            var sources=report.sources.Where(s=>label==AllSources||s.label==label).ToArray();
            var only=label==AllSources?null:sources.FirstOrDefault();
            string first=only==null?report.first:only.first;
            string service=only==null?report.firstService:only.firstService;
            var range=new StackPanel();
            range.Children.Add(Label("Earliest session    "+(Has(first)?Date(first):"Unknown")+
                "        ·        Earliest service    "+(Has(service)?Date(service):"None indexed"),ink,15,true));
            var summary=Label(only==null?report.summary:only.label+"    ·    "+only.status+"    ·    "+
                Number(only.records)+" sessions across all years",muted);
            summary.Margin=new Thickness(0,5,0,0);range.Children.Add(summary);
            rows.Children.Add(new Border{Child=range,Background=soft,Padding=new Thickness(14,12,14,12),CornerRadius=new CornerRadius(8)});
            var heading=Label(period==AllYears?"By month":"By month    ·    "+period,accent,15,true);
            heading.Margin=new Thickness(0,18,0,5);rows.Children.Add(heading);
            var help=Label("Unmatched commands look like launches but lack supporting evidence. A session can span several months.",muted);
            help.Margin=new Thickness(0,0,0,11);rows.Children.Add(help);
            var selected=report.months.Where(m=>m.source==label&&Has(m.month)&&
                (period==AllYears||m.month.StartsWith(period+"-",StringComparison.Ordinal)))
                .OrderBy(m=>m.month).ToArray();
            if(selected.Length==0)rows.Children.Add(Label("No dated history for this source and year.",amber));
            else {
                TableLine(null);
                foreach(var month in selected)TableLine(month);
            }
            var section=Label("Source details    ·    All years",accent,15,true);
            section.Margin=new Thickness(0,18,0,0);rows.Children.Add(section);
            foreach(var s in sources)SourceLine(s);
            var limits=Label("Dates come from file names, session headers and command records. Missing, unreadable or unsupported logs can leave gaps. An empty month cannot establish that nothing ran.",muted);
            limits.Margin=new Thickness(0,14,0,2);rows.Children.Add(limits);
        }
    }
    Window BuildCoverageDialog(string stored=null){return new CoverageView(w,stored).Dialog;}
    void ShowCoverage(){BuildCoverageDialog().ShowDialog();}
}
