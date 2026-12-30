using System;
using System.ComponentModel;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Data;
using System.Windows.Input;
using System.Windows.Media;

partial class Board {
    void ExploreDataset(Project p,Window owner=null,OverlapField field=null,string term="",int expected=0){
        if(p==null||p.dataset==null)return;
        var browser=new DatasetExplorer(w,p.name,p.dataset.path,p.dataset.format,p.id,
            request=>Task.Run(()=>Json().Deserialize<DatasetPage>(Run("dataset-query",request))),
            ()=>Task.Run(()=>Json().Deserialize<DatasetCounts>(Run("dataset-counts",new{id=p.id}))));
        if(owner!=null&&owner.IsLoaded)browser.Dialog.Owner=owner;
        browser.Dialog.Loaded+=delegate{
            if(field==null)browser.LoadPage(0);
            else browser.LoadComparison(field,term,expected);
        };
        browser.Dialog.ShowDialog();
    }

    sealed class ComparisonScope {
        public string[] keys;
        public int rows,expected;
    }
    sealed class DatasetRequest {
        public ComparisonScope match;
        public string id,table,search,column,sort;
        public bool desc;
        public int offset,limit;
    }

    sealed class DatasetPage {
        public string table {get;set;}
        public string[] tables {get;set;}
        public string[] columns {get;set;}
        public string[] types {get;set;}
        public string[][] rows {get;set;}
        public long total {get;set;}
        public int offset {get;set;}
        public int limit {get;set;}
        public string notice {get;set;}
    }

    sealed class DatasetCounts {
        public string[] tables {get;set;}
        public long?[] counts {get;set;}
    }

    // Validate the JSON grammar and change only whitespace. Round-tripping
    // through objects would alter large numbers, escapes and duplicate keys.
    sealed class JsonCell {
        static readonly Regex scalar=new Regex(
            @"\G(?:""(?:[^""\\\x00-\x1f]|\\(?:[""\\/bfnrt]|u[0-9a-fA-F]{4}))*""|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null)",
            RegexOptions.CultureInvariant,TimeSpan.FromMilliseconds(200));
        readonly StringBuilder result=new StringBuilder();
        readonly string raw;
        int at;
        JsonCell(string raw){this.raw=raw;}
        public static string Pretty(string text){
            if(String.IsNullOrEmpty(text)||text.Length>262144)return null;
            var parser=new JsonCell(text);
            if(parser.Peek()!='{'&&parser.Peek()!='[')return null;
            try{
                parser.Value(0);
                parser.Peek();
                return parser.at==text.Length?parser.result.ToString():null;
            }catch(FormatException){return null;}
             catch(RegexMatchTimeoutException){return null;}
        }
        char Peek(){
            while(at<raw.Length&&" \r\n\t".IndexOf(raw[at])>=0)at++;
            return at<raw.Length?raw[at]:'\0';
        }
        void Scalar(){
            var m=scalar.Match(raw,at);
            if(!m.Success)throw new FormatException();
            result.Append(raw,at,m.Length);at+=m.Length;
        }
        void Value(int depth){
            if(depth>64||result.Length>1048576)throw new FormatException();
            char open=Peek();
            if(open!='{'&&open!='['){Scalar();return;}
            char close=open=='{'?'}':']';
            at++;result.Append(open);
            if(Peek()!=close){
                for(;;){
                    result.AppendLine().Append(' ',2*depth+2);
                    if(open=='{'){
                        if(Peek()!='"')throw new FormatException();
                        Scalar();
                        if(Peek()!=':')throw new FormatException();
                        at++;result.Append(": ");
                    }
                    Value(depth+1);
                    if(Peek()==close)break;
                    if(Peek()!=',')throw new FormatException();
                    at++;result.Append(',');
                }
                result.AppendLine().Append(' ',2*depth);
            }
            at++;result.Append(close);
        }
    }

    // Only numeric indexes go into binding paths. Names and values from the
    // file remain plain text, including markup, URLs and spreadsheet formulas.
    sealed class DatasetExplorer {
        readonly Window owner;
        public readonly Window Dialog;
        readonly string id;
        readonly bool database;
        readonly Func<DatasetRequest,Task<DatasetPage>> read;
        readonly Func<Task<DatasetCounts>> countTables;
        TableChoice[] choices;
        public readonly ComboBox Tables,Fields;
        public readonly TextBox Search;
        public readonly DataGrid GridView;
        public readonly Button SearchButton,Reset,Previous,Next,Copy,ToggleJson;
        public readonly TextBlock Count;
        public readonly TextBox Value;
        readonly TextBlock message,notice,cell,placeholder;
        readonly Grid toolbar;
        readonly FrameworkElement tableArea,searchArea;
        readonly ProgressBar progress;
        readonly Button retry;
        DatasetPage page;
        OverlapField compared;
        int expected;
        public void LoadComparison(OverlapField field,string term,int count){
            Search.Text=term;
            compared=field;expected=count;
            LoadPage(0);
        }
        void RunTextSearch(){
            compared=null;
            LoadPage(0);
        }
        string order="",applied="";
        string original="",pretty;
        bool descending,busy,closed,setting,showingOriginal;

        static readonly Brush Ink=ColorBrush("#182630"),Muted=ColorBrush("#536A79"),
            Line=ColorBrush("#DFE6EB"),Green=ColorBrush("#0C6954"),Surface=ColorBrush("#F4F7F9");

        static TextBlock Label(string value,int size,Brush color,bool bold=false){
            return new TextBlock{Text=value,FontSize=size,Foreground=color,TextTrimming=TextTrimming.CharacterEllipsis,
                VerticalAlignment=VerticalAlignment.Center,FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal};
        }
        Button Action(string label,string style=null){
            return new Button{Content=label,Style=(Style)owner.FindResource(style==null?(object)typeof(Button):style),
                Padding=new Thickness(12,6,12,6),Height=34,FontSize=13,VerticalAlignment=VerticalAlignment.Center};
        }
        ComboBox Pick(string label){
            var box=new ComboBox{Style=(Style)owner.FindResource(typeof(ComboBox)),Height=34,Padding=new Thickness(9,5,9,5)};
            AutomationProperties.SetName(box,label);
            return box;
        }
        static void DockChild(DockPanel parent,UIElement child,Dock side){
            DockPanel.SetDock(child,side);
            parent.Children.Add(child);
        }
        public DatasetExplorer(Window owner,string title,string path,string format,string id,Func<DatasetRequest,Task<DatasetPage>> read,
            Func<Task<DatasetCounts>> countTables=null){
            this.owner=owner;this.id=id;this.read=read;this.countTables=countTables;
            database=String.Equals(format,"SQLite",StringComparison.OrdinalIgnoreCase);
            var layout=new DockPanel{Margin=new Thickness(20,16,20,12)};
            Dialog=new Window{Title="Explore dataset",Content=layout,Width=Math.Min(1100,SystemParameters.WorkArea.Width-24),
                Height=Math.Min(752,SystemParameters.WorkArea.Height-32),MinWidth=560,MinHeight=470,
                FontFamily=owner.FontFamily,FontSize=13,Foreground=Ink,Background=Brushes.White,
                WindowStartupLocation=WindowStartupLocation.CenterOwner,UseLayoutRounding=true};
            if(owner.IsLoaded)Dialog.Owner=owner;
            TextOptions.SetTextFormattingMode(Dialog,TextFormattingMode.Display);
            Dialog.Closed+=delegate{closed=true;};

            var head=new DockPanel();
            DockChild(layout,head,Dock.Top);
            DockChild(head,new Border{CornerRadius=new CornerRadius(6),Background=ColorBrush("#E6F4EE"),
                Padding=new Thickness(10,4,10,4),Margin=new Thickness(12,0,0,0),Child=Label(format+"   ·   Read-only",12,Green,true)},Dock.Right);
            var name=Label(title,21,Ink,true);name.ToolTip=title;
            head.Children.Add(name);
            var source=Label(path,12,Muted);source.Margin=new Thickness(0,4,0,14);source.ToolTip=path;
            DockChild(layout,source,Dock.Top);

            toolbar=new Grid();
            toolbar.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
            toolbar.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
            toolbar.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Auto)});
            toolbar.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
            DockChild(layout,toolbar,Dock.Top);
            Tables=Pick("Table");
            Tables.SelectedValuePath="Name";
            TextSearch.SetTextPath(Tables,"Name");
            Tables.ItemTemplate=TableTemplate();
            if(database)AutomationProperties.SetHelpText(Tables,"Total rows per table, independent of the current search.");
            var tablePanel=new DockPanel{Width=244,Margin=new Thickness(0,0,12,0)};
            var tableLabel=Label("Table",13,Muted,true);
            tableLabel.Margin=new Thickness(0,0,8,0);
            DockChild(tablePanel,tableLabel,Dock.Left);
            tablePanel.Children.Add(Tables);tableArea=tablePanel;
            toolbar.Children.Add(tableArea);
            var tools=new DockPanel();searchArea=tools;
            toolbar.Children.Add(searchArea);
            Fields=Pick("Search in field");
            Fields.Width=148;Fields.Margin=new Thickness(0,0,8,0);
            DockChild(tools,Fields,Dock.Left);
            Reset=Action("Clear","ghost");Reset.Margin=new Thickness(4,0,0,0);
            Reset.ToolTip="Clear search and sorting";
            DockChild(tools,Reset,Dock.Right);
            SearchButton=Action("Search","primary");SearchButton.Margin=new Thickness(8,0,0,0);
            DockChild(tools,SearchButton,Dock.Right);
            Search=new TextBox{Height=34,MaxLength=200,Style=(Style)owner.FindResource(typeof(TextBox)),Padding=new Thickness(10,4,10,4)};
            AutomationProperties.SetName(Search,"Search records");
            var box=new Grid();box.Children.Add(Search);
            placeholder=Label("Search records",13,Muted);placeholder.Margin=new Thickness(11,0,0,0);placeholder.IsHitTestVisible=false;
            box.Children.Add(placeholder);tools.Children.Add(box);
            toolbar.SizeChanged+=delegate{ArrangeTools();};
            ArrangeTools();

            var stats=new DockPanel{Margin=new Thickness(0,9,0,7)};
            DockChild(layout,stats,Dock.Top);
            Previous=Action("Previous");Next=Action("Next");Next.Margin=new Thickness(6,0,0,0);
            Previous.Height=Next.Height=29;
            Previous.Padding=Next.Padding=new Thickness(10,3,10,3);
            DockChild(stats,Next,Dock.Right);DockChild(stats,Previous,Dock.Right);
            Count=Label("",13,Muted,true);
            AutomationProperties.SetName(Count,"Result count");
            stats.Children.Add(Count);
            notice=Label("",12,Muted);notice.TextWrapping=TextWrapping.Wrap;notice.MaxHeight=48;
            notice.Margin=new Thickness(0,0,0,7);notice.Visibility=Visibility.Collapsed;
            DockChild(layout,notice,Dock.Top);
            progress=new ProgressBar{Height=2,Foreground=Green,Background=Line,Visibility=Visibility.Hidden,BorderThickness=new Thickness(0)};
            DockChild(layout,progress,Dock.Top);

            var footer=new DockPanel{Margin=new Thickness(0,9,0,0)};
            DockChild(layout,footer,Dock.Bottom);
            var close=Action("Close");close.IsCancel=true;close.Margin=new Thickness(10,0,0,0);
            DockChild(footer,close,Dock.Right);
            Copy=Action("Copy value","ghost");Copy.Foreground=Green;
            DockChild(footer,Copy,Dock.Right);
            ToggleJson=Action("Show original","ghost");ToggleJson.Visibility=Visibility.Collapsed;
            DockChild(footer,ToggleJson,Dock.Right);
            cell=Label("Select a cell to inspect its value",12,Muted,true);
            footer.Children.Add(cell);
            Value=new TextBox{IsReadOnly=true,TextWrapping=TextWrapping.Wrap,Height=54,Padding=new Thickness(9,5,9,5),
                Background=Surface,BorderThickness=new Thickness(0),VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
                Foreground=Ink,FontSize=13,Margin=new Thickness(0,4,0,0)};
            AutomationProperties.SetName(Value,"Selected cell value");
            DockChild(layout,Value,Dock.Bottom);
            layout.SizeChanged+=delegate{SizeInspector();};

            GridView=MakeGrid();
            var center=new Grid();
            center.Children.Add(GridView);
            var empty=new StackPanel{Margin=new Thickness(18,0,18,0),VerticalAlignment=VerticalAlignment.Center};
            message=Label("",14,Muted,true);
            message.TextWrapping=TextWrapping.Wrap;message.TextAlignment=TextAlignment.Center;
            retry=Action("Try again");retry.HorizontalAlignment=HorizontalAlignment.Center;retry.Margin=new Thickness(0,10,0,0);
            retry.Visibility=Visibility.Collapsed;
            empty.Children.Add(message);empty.Children.Add(retry);
            center.Children.Add(empty);
            layout.Children.Add(center);

            Search.TextChanged+=delegate{
                if(!setting)compared=null;
                placeholder.Visibility=Search.Text.Length==0?Visibility.Visible:Visibility.Collapsed;
                Controls();
            };
            Tables.SelectionChanged+=delegate{
                if(setting||Tables.SelectedIndex<0)return;
                order="";descending=false;Search.Clear();Fields.SelectedIndex=0;
                LoadPage(0);
            };
            Fields.SelectionChanged+=delegate{if(!setting){compared=null;Controls();}};
            Search.KeyDown+=(s,e)=>{if(e.Key==Key.Enter){e.Handled=true;RunTextSearch();}};
            SearchButton.Click+=delegate{RunTextSearch();};
            Reset.Click+=delegate{Search.Clear();Fields.SelectedIndex=0;order="";descending=false;LoadPage(0);};
            retry.Click+=delegate{LoadPage(0);};
            Previous.Click+=delegate{LoadPage(Math.Max(0,page.offset-page.limit));};
            Next.Click+=delegate{LoadPage(page.offset+page.rows.Length);};
            GridView.CurrentCellChanged+=delegate{if(!setting)SelectedValue();};
            GridView.Sorting+=(s,e)=>{e.Handled=true;Sort(e.Column);};
            Dialog.PreviewKeyDown+=(s,e)=>{
                if(Keyboard.Modifiers!=ModifierKeys.Control)return;
                if(e.Key==Key.F){e.Handled=true;Search.Focus();Search.SelectAll();}
                if(e.Key==Key.S&&GridView.IsKeyboardFocusWithin){e.Handled=true;Sort(GridView.CurrentColumn);}
            };
            ToggleJson.Click+=delegate{ShowValue(showingOriginal);};
            Copy.Click+=delegate{
                try{Clipboard.SetText(original);Copy.Content="Copied";}
                catch(Exception){Copy.Content="Copy failed";}
            };
            Controls();
        }

        void ArrangeTools(){
            bool show=database||Tables.Items.Count>1;
            bool stacked=show&&toolbar.ActualWidth<884;
            tableArea.Visibility=show?Visibility.Visible:Visibility.Collapsed;
            tableArea.Width=stacked?Double.NaN:304;
            tableArea.Margin=stacked?new Thickness(0,0,0,8):new Thickness(0,0,12,0);
            Grid.SetColumnSpan(tableArea,stacked?2:1);
            Grid.SetRow(searchArea,stacked?1:0);
            Grid.SetColumn(searchArea,stacked?0:1);
            Grid.SetColumnSpan(searchArea,stacked?2:1);
        }

        // Keep the table name as the selection key. Count updates can arrive
        // while a user is typing, paging, or looking through the open menu.
        sealed class TableChoice : INotifyPropertyChanged {
            public string Name {get;set;}
            public string Rows {get;private set;}
            public event PropertyChangedEventHandler PropertyChanged;
            public void SetRows(string label){
                if(Rows==label)return;
                Rows=label;
                var changed=PropertyChanged;
                if(changed!=null)changed(this,new PropertyChangedEventArgs("Rows"));
            }
            public override string ToString(){return Name+(Has(Rows)?"   "+Rows:"");}
        }
        static DataTemplate TableTemplate(){
            var panel=new FrameworkElementFactory(typeof(DockPanel));
            var count=new FrameworkElementFactory(typeof(TextBlock));
            count.SetValue(DockPanel.DockProperty,Dock.Right);
            count.SetValue(FrameworkElement.MarginProperty,new Thickness(10,0,0,0));
            count.SetValue(TextBlock.ForegroundProperty,Muted);
            count.SetValue(TextBlock.FontSizeProperty,12.0);
            count.SetValue(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Center);
            count.SetBinding(TextBlock.TextProperty,new Binding("Rows"));
            panel.AppendChild(count);
            var name=new FrameworkElementFactory(typeof(TextBlock));
            name.SetBinding(TextBlock.TextProperty,new Binding("Name"));
            name.SetBinding(FrameworkElement.ToolTipProperty,new Binding("Name"));
            name.SetValue(TextBlock.TextTrimmingProperty,TextTrimming.CharacterEllipsis);
            panel.AppendChild(name);
            return new DataTemplate{VisualTree=panel};
        }
        static string RowCount(long n){return n.ToString("N0")+(n==1?" row":" rows");}
        async void CountEachTable(TableChoice[] current){
            DatasetCounts result=null;
            try{result=await countTables();}
            catch(Exception){/* A slow or changing table must not block reading other tables. */}
            if(closed||choices!=current)return;
            foreach(var item in current){
                int i=result==null||result.tables==null?-1:Array.IndexOf(result.tables,item.Name);
                var n=i>=0&&result.counts!=null&&i<result.counts.Length?result.counts[i]:null;
                if(n.HasValue&&n.Value>=0)item.SetRows(RowCount(n.Value));
                else if(item.Rows=="Counting…")item.SetRows("Unavailable");
            }
        }
        void PresentTables(DatasetPage result,DatasetRequest request){
            var names=result.tables??new string[0];
            bool changed=choices==null||!names.SequenceEqual(choices.Select(c=>c.Name));
            bool count=changed&&database&&countTables!=null&&names.Length>1;
            if(changed){
                choices=names.Select(t=>new TableChoice{Name=t}).ToArray();
                if(count)foreach(var item in choices)item.SetRows("Counting…");
                Tables.ItemsSource=choices;
            }
            Tables.SelectedValue=result.table;
            Tables.ToolTip=result.table;
            var selected=Tables.SelectedItem as TableChoice;
            if(database&&selected!=null&&!Has(request.search))selected.SetRows(RowCount(result.total));
            if(count)CountEachTable(choices);
        }

        static DataGrid MakeGrid(){
            var grid=new DataGrid{
                IsReadOnly=true,AutoGenerateColumns=false,CanUserAddRows=false,CanUserDeleteRows=false,
                CanUserReorderColumns=false,CanUserResizeRows=false,CanUserSortColumns=true,
                EnableRowVirtualization=true,EnableColumnVirtualization=true,SelectionMode=DataGridSelectionMode.Single,
                SelectionUnit=DataGridSelectionUnit.Cell,HeadersVisibility=DataGridHeadersVisibility.Column,
                GridLinesVisibility=DataGridGridLinesVisibility.Horizontal,HorizontalGridLinesBrush=Line,
                BorderBrush=Line,BorderThickness=new Thickness(1),Background=Brushes.White,
                AlternatingRowBackground=ColorBrush("#FAFCFD"),RowHeight=35,ColumnHeaderHeight=50,
                ColumnWidth=new DataGridLength(1,DataGridLengthUnitType.Star)};
            AutomationProperties.SetName(grid,"Results");
            AutomationProperties.SetHelpText(grid,"Use the arrow keys to select a cell. Press Ctrl+S to sort its column.");
            var headers=new Style(typeof(DataGridColumnHeader));
            headers.Setters.Add(new Setter(Control.BackgroundProperty,Surface));
            headers.Setters.Add(new Setter(Control.ForegroundProperty,Ink));
            headers.Setters.Add(new Setter(Control.PaddingProperty,new Thickness(11,3,7,3)));
            headers.Setters.Add(new Setter(Control.BorderBrushProperty,Line));
            headers.Setters.Add(new Setter(Control.BorderThicknessProperty,new Thickness(0,0,1,1)));
            headers.Setters.Add(new Setter(Control.HorizontalContentAlignmentProperty,HorizontalAlignment.Stretch));
            headers.Setters.Add(new Setter(FrameworkElement.CursorProperty,Cursors.Hand));
            grid.ColumnHeaderStyle=headers;
            grid.Resources[SystemColors.HighlightBrushKey]=ColorBrush("#DBF1E9");
            grid.Resources[SystemColors.HighlightTextBrushKey]=Green;
            grid.Resources[SystemColors.InactiveSelectionHighlightBrushKey]=ColorBrush("#E6F3EE");
            grid.Resources[SystemColors.InactiveSelectionHighlightTextBrushKey]=Ink;
            return grid;
        }

        // Large JSON documents belong in the inspector. Keep data-grid
        // measurement and rendering bounded and copy the original cell text.
        sealed class CompactCell : IValueConverter {
            public object Convert(object value,Type type,object parameter,CultureInfo culture){
                string text=value as string;
                if(text==null)return value;
                if(text.Length>512)text=text.Substring(0,Char.IsHighSurrogate(text[511])?511:512)+"…";
                return text.Replace('\n',' ').Replace('\r',' ');
            }
            public object ConvertBack(object value,Type type,object parameter,CultureInfo culture){throw new NotSupportedException();}
        }
        static readonly CompactCell compact=new CompactCell();
        void SetColumns(){
            GridView.Columns.Clear();
            for(int i=0;i<page.columns.Length;i++){
                string name=page.columns[i],kind=page.types!=null&&i<page.types.Length?page.types[i]:"";
                var header=new StackPanel{ToolTip=name+"   ·   Click to sort   (Ctrl + S)"};
                header.Children.Add(Label(name+(name==order?(descending?"  ↓":"  ↑"):""),13,name==order?Green:Ink,true));
                if(Has(kind))header.Children.Add(Label(kind,11,Muted));
                AutomationProperties.SetName(header,name+" "+kind);
                var text=new Style(typeof(TextBlock));
                text.Setters.Add(new Setter(FrameworkElement.MarginProperty,new Thickness(10,0,10,0)));
                text.Setters.Add(new Setter(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Center));
                text.Setters.Add(new Setter(TextBlock.TextTrimmingProperty,TextTrimming.CharacterEllipsis));
                text.Setters.Add(new Setter(TextBlock.TextWrappingProperty,TextWrapping.NoWrap));
                string index="["+i.ToString(CultureInfo.InvariantCulture)+"]";
                var width=page.rows.Select(row=>row.Length>i?(row[i]??"").Length:0).DefaultIfEmpty(0).Max();
                GridView.Columns.Add(new DataGridTextColumn{Header=header,MinWidth=Math.Min(240,Math.Max(112,Math.Max(name.Length,width)*7+32)),
                    CanUserSort=true,SortMemberPath=index,ElementStyle=text,
                    ClipboardContentBinding=new Binding(index){Mode=BindingMode.OneWay},
                    Binding=new Binding(index){Mode=BindingMode.OneWay,TargetNullValue="—",Converter=compact}});
            }
        }

        public void Sort(DataGridColumn column){
            if(busy||page==null||column==null)return;
            var index=GridView.Columns.IndexOf(column);
            if(index<0)return;
            string name=page.columns[index];
            descending=order==name&&!descending;
            order=name;
            LoadPage(0);
        }

        void SelectedValue(){
            var selected=GridView.CurrentCell;
            var row=selected.Item as string[];
            int index=selected.Column==null?-1:GridView.Columns.IndexOf(selected.Column);
            bool valid=row!=null&&page!=null&&index>=0&&index<row.Length&&index<page.columns.Length;
            original=valid?row[index]??"":"";
            pretty=JsonCell.Pretty(original);
            cell.Text=valid?page.columns[index]+(pretty==null?"":"   ·   JSON"):"Select a cell to inspect its value";
            ToggleJson.Visibility=pretty==null?Visibility.Collapsed:Visibility.Visible;
            ShowValue(true);
            Copy.IsEnabled=valid&&original.Length>0&&!busy;
            Copy.Content=pretty==null?"Copy value":"Copy original";
        }
        void SizeInspector(){
            double height=((FrameworkElement)Dialog.Content).ActualHeight;
            Value.Height=pretty==null?54:Math.Max(76,Math.Min(202,(height-276)*0.46));
        }
        void ShowValue(bool format){
            showingOriginal=!format;
            bool json=pretty!=null;
            Value.FontFamily=json?new FontFamily("Consolas"):owner.FontFamily;
            Value.TextWrapping=json?TextWrapping.NoWrap:TextWrapping.Wrap;
            Value.HorizontalScrollBarVisibility=json?ScrollBarVisibility.Auto:ScrollBarVisibility.Disabled;
            Value.Text=json&&format?pretty:original;
            ToggleJson.Content=format?"Show original":"Format JSON";
            SizeInspector();
            Value.ScrollToHome();
        }

        string Field {get{return Fields.SelectedIndex<=0?"":(string)Fields.SelectedItem;}}
        string Filter {get{return (compared==null?"":"exact\n")+Field+"\n"+Search.Text;}}
        void Controls(){
            bool loaded=page!=null&&!busy;
            bool clean=loaded&&applied==Filter;
            progress.IsIndeterminate=busy;
            progress.Visibility=busy?Visibility.Visible:Visibility.Hidden;
            Tables.IsEnabled=!busy&&Tables.Items.Count>1;
            Fields.IsEnabled=!busy&&Fields.Items.Count>1;
            SearchButton.IsEnabled=Search.IsEnabled=!busy;
            SearchButton.Content=compared==null?"Search":"Text search";
            SearchButton.ToolTip=compared==null?"Search for text":"Switch to text search, including partial matches";
            Reset.IsEnabled=!busy&&(Has(order)||Search.Text.Length>0||Fields.SelectedIndex>0||applied!="\n");
            GridView.IsEnabled=loaded;
            Previous.IsEnabled=clean&&page.offset>0;
            Next.IsEnabled=clean&&page.rows.Length>0&&page.offset+page.rows.Length<page.total;
            if(loaded){
                long n=page.total;
                Count.Text=clean?(n>0&&page.rows.Length>0?(page.offset+1).ToString("N0")+"–"+(page.offset+page.rows.Length).ToString("N0")+" of ":"")+
                    n.ToString("N0")+(n==1?" row":" rows")+"    ·    "+page.columns.Length+(page.columns.Length==1?" field":" fields"):
                    "Press Enter to apply your filter";
            }
        }

        void Present(DatasetPage result,DatasetRequest request){
            if(result==null||result.columns==null||result.rows==null||result.limit<1||result.offset<0||result.total<0)
                throw new InvalidOperationException("The dataset did not return a valid result.");
            setting=true;
            try{
                GridView.ItemsSource=null;
                page=result;
                PresentTables(result,request);
                Fields.ItemsSource=new[]{"All fields"}.Concat(page.columns).ToArray();
                Fields.SelectedIndex=Has(request.column)?Array.IndexOf(page.columns,request.column)+1:0;
                applied=Filter;
                ArrangeTools();
                SetColumns();
                GridView.ItemsSource=page.rows;
                message.Text=page.rows.Length>0?"":
                    request.match!=null&&request.match.rows==0?"No exact match found in this field.":
                    Search.Text.Length>0?"No matching rows. Clear the search or choose another field.":
                    page.offset>0?"This page is empty. Go back to the previous page.":"No records in this table.";
                message.Visibility=page.rows.Length>0?Visibility.Collapsed:Visibility.Visible;
                string scope=request.match==null?"":(expected>0?"Exact matches in the first "+request.match.rows.ToString("N0")+" sampled rows":
                    "Full field checked · "+(result.total==0?"No exact matches":"Exact matches found"))+" · "+compared.Label;
                notice.Text=FeedJoin(scope,result.notice);notice.ToolTip=notice.Text;
                notice.Visibility=Has(notice.Text)?Visibility.Visible:Visibility.Collapsed;
                if(page.columns.Length>0&&page.rows.Length>0){
                    var col=GridView.Columns[Math.Max(0,Array.IndexOf(page.columns,order))];
                    GridView.CurrentCell=new DataGridCellInfo(page.rows[0],col);
                    GridView.SelectedCells.Add(GridView.CurrentCell);
                    GridView.ScrollIntoView(page.rows[0],col);
                }
            }finally{setting=false;}
        }

        public async void LoadPage(int offset,string startTable=null,string startField=null){
            if(busy||closed)return;
            bool refocus=Search.IsKeyboardFocusWithin||SearchButton.IsKeyboardFocusWithin;
            var request=new DatasetRequest{id=id,table=startTable??(Tables.SelectedValue as string)??"",column=startField??Field,
                search=Search.Text,sort=order,desc=descending,offset=offset,limit=50};
            if(compared!=null){
                request.table=compared.table;request.column=compared.column;
                request.match=new ComparisonScope{keys=compared.keys??new string[0],expected=expected,rows=expected>0?compared.rows:0};
            }
            busy=true;
            Count.Text=compared!=null&&expected==0?"Checking full field…":"Reading data…";notice.Visibility=Visibility.Collapsed;
            retry.Visibility=message.Visibility=Visibility.Collapsed;
            Copy.IsEnabled=false;
            Controls();
            try{
                var result=await read(request);
                if(!closed)Present(result,request);
            }catch(Exception e){
                if(closed)return;
                page=null;GridView.ItemsSource=null;GridView.Columns.Clear();
                Count.Text=compared==null?"Could not read dataset":"Check incomplete · result unknown";
                string error=Has(e.Message)?e.Message:"Check that the file is available and try again.";
                message.Text=error.Length>240?error.Substring(0,239)+"…":error;
                message.Visibility=retry.Visibility=Visibility.Visible;
            }finally{
                busy=false;
                if(!closed){
                    Controls();SelectedValue();
                    if(refocus)Search.Focus();
                }
            }
        }
    }
}
