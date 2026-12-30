using System;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    static DatasetPage ExampleRecords(){
        return new DatasetPage{
            table="articles",tables=new[]{"articles","publications","collections"},
            columns=new[]{"published","headline","category","source","views"},
            types=new[]{"DATE","TEXT","TEXT","TEXT","INTEGER"},
            total=126,limit=10,offset=0,
            rows=new[]{
                new[]{"2026-12-18","Field notes from the winter launch","Product","Field notes","1240"},
                new[]{"2026-12-17","A small team’s guide to developer tools","Engineering","Atlas Labs","820"},
                new[]{"2026-12-16","Publishing an RSS feed with Python","Tutorial","Paper Trail","462"},
                new[]{"2026-12-16","How we run search locally","Engineering","Atlas Labs","1802"},
                new[]{"2026-12-14","Finding a useful metric for retention","Research","Week in Data","436"},
                new[]{"2026-12-12","Notes on the community survey","Research","Field notes","814"},
                new[]{"2026-12-10","Shipping the first Windows release","Product","Atlas Labs","680"},
                new[]{"2026-12-08","Revisiting our backup strategy","Engineering","Paper Trail","278"},
                new[]{"2026-12-05","A first look at the new data browser","Product","Week in Data","960"},
                new[]{"2026-12-01","Building a newsletter archive","Tutorial","Field notes","1632"}
            }};
    }
    void DatasetExplorerChecks(){
        DatasetRequest routed=null;
        var through=new DatasetExplorer(w,"Example","table.db","SQLite","sample-id",r=>{
            routed=r;return Task.FromResult(ExampleRecords());
        });
        through.Search.Text="Paper Trail";
        through.LoadPage(0,"articles","source");
        if(routed==null||routed.search!="Paper Trail"||routed.table!="articles"||routed.column!="source"||
            through.Fields.SelectedItem as string!="source")throw new Exception("Lost field or value on comparison drilldown.");
        var matched=new OverlapField{table="articles",column="source",field="source.title",keys=new[]{"title"},rows=150};
        through.LoadComparison(matched,"Paper Trail",126);
        if(routed.match==null||routed.match.expected!=126||routed.match.rows!=150||routed.match.keys.Single()!="title")
            throw new Exception("Lost exact comparison scope on load.");
        through.Next.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(routed.match==null||routed.offset==0)throw new Exception("Paging changed exact matching.");
        through.SearchButton.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(routed.match!=null)throw new Exception("Text search retained comparison filter.");
        through.LoadComparison(matched,"Paper Trail",0);
        if(routed.match==null||routed.match.rows!=0||routed.match.expected!=0)throw new Exception("Missing full check.");
        through.Dialog.Close();
        DatasetRequest last=null;
        bool fail=false;
        int countRequests=0;
        var counts=new TaskCompletionSource<DatasetCounts>();
        var ui=new DatasetExplorer(w,"Newsletter archive",@"D:\Demo\newsletter\articles.sqlite","SQLite","sample-id",
            request=>{
                last=request;
                if(fail)throw new InvalidOperationException("The selected file is no longer available.");
                var result=ExampleRecords();
                if(request.table!="")result.table=request.table;
                result.offset=request.offset;
                if(request.search=="absent"){result.total=0;result.rows=new string[0][];}
                return Task.FromResult(result);
            },()=>{countRequests++;return counts.Task;});
        ui.LoadPage(0);
        if(last.id!="sample-id"||last.search!=""||last.sort!=""||!ui.GridView.IsReadOnly||
           ui.GridView.Columns.Count!=5||ui.Tables.Items.Count!=3||ui.Value.Text!="2026-12-18"||!ui.Copy.IsEnabled||
           !ui.Next.IsEnabled||ui.Previous.IsEnabled||!ui.Count.Text.Contains("126"))
            throw new Exception("Read-only dataset view did not initialize. "+ui.Count.Text);
        if(countRequests!=1||!ui.Tables.IsEnabled||!ui.Tables.Items[0].ToString().Contains("126 rows")||
           !ui.Tables.Items[1].ToString().Contains("Counting"))throw new Exception("Counting blocked the table picker.");
        ui.Tables.SelectedIndex=1;ui.Search.Text="draft";
        counts.SetResult(Json().Deserialize<DatasetCounts>(
            "{\"tables\":[\"collections\",\"articles\",\"publications\",\"omitted\"],\"counts\":[0,126,1,null]}"));
        System.Windows.Threading.Dispatcher.CurrentDispatcher.Invoke(
            System.Windows.Threading.DispatcherPriority.Background,new Action(delegate{}));
        if(!ui.Tables.Items[2].ToString().Contains("0 rows")||!ui.Tables.Items[1].ToString().Contains("1 row")||
           ui.Search.Text!="draft"||last.table!="publications"||ui.Tables.SelectedIndex!=1||countRequests!=1)
            throw new Exception("Asynchronous counts replaced a query, lost selection or used table positions.");
        ui.Tables.SelectedIndex=0;
        ui.GridView.CurrentCell=new DataGridCellInfo(ui.GridView.Items[0],ui.GridView.Columns[1]);
        ui.GridView.SelectedCells.Clear();
        ui.GridView.SelectedCells.Add(ui.GridView.CurrentCell);
        if(!ui.Value.Text.Contains("winter launch"))throw new Exception("Cell inspector did not follow selection.");
        Preview(1040,686,"synthetic-dataset-explorer.png",ui.Dialog);
        Preview(605,500,"synthetic-dataset-explorer-small.png",ui.Dialog);
        if(ui.Search.ActualWidth<150||ui.GridView.ActualHeight<120||((FrameworkElement)ui.Dialog.Content).ActualWidth>605)
            throw new Exception("Dataset controls overflow a small window.");
        ui.Next.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(last.offset!=10||!ui.Previous.IsEnabled)throw new Exception("Dataset pagination lost the returned page size.");
        ui.Fields.SelectedIndex=2;ui.Search.Text="absent";
        if(ui.Next.IsEnabled)throw new Exception("Paging a pending filter would skip results.");
        ui.SearchButton.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(last.search!="absent"||last.column!="headline"||last.offset!=0||ui.GridView.Items.Count!=0||ui.Copy.IsEnabled)
            throw new Exception("Filtering records did not clear the previous page.");
        if(!ui.Tables.Items[0].ToString().Contains("126 rows")||countRequests!=1)
            throw new Exception("Search replaced or recomputed table totals.");
        ui.Reset.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(last.search!=""||last.column!=""||ui.GridView.Items.Count!=10)throw new Exception("Clear did not restore data.");
        ui.Sort(ui.GridView.Columns[4]);
        if(last.sort!="views"||last.desc)throw new Exception("Missing full dataset sort request.");
        ui.Sort(ui.GridView.Columns[4]);
        if(!last.desc)throw new Exception("Missing descending sort request.");
        ui.Tables.SelectedIndex=1;
        if(last.table!="publications"||last.sort!=""||last.offset!=0)throw new Exception("Stale filter on a new table.");
        fail=true;ui.LoadPage(0);
        if(ui.GridView.Items.Count!=0||ui.Value.Text!=""||ui.Copy.IsEnabled||ui.Next.IsEnabled)
            throw new Exception("A failed read left stale data visible.");
        ui.Dialog.Close();
        CheckJsonCells();
        Console.WriteLine("Passed dataset table counts, JSON inspection, field search, sorting, paging and empty/error checks.");
    }

    void CheckJsonCells(){
        const string raw="{\"id\":900719925474099312345,\"meta\":[true,null,{\"note\":\"\\\"quoted\\\",{}:[]\\u2605\"}],\"id\":1.00e+3}";
        var result=new DatasetPage{tables=new[]{"samples","slow"},table="samples",total=1,limit=1,
            columns=new[]{"details","extra","invalid","large"},types=new[]{"JSONB","TEXT","JSON","TEXT"},
            rows=new[]{new[]{raw,"[{\"n\":0}]","{\"a\":1,…","{\"body\":\""+new string('b',90000)+"\"}"}}};
        var ui=new DatasetExplorer(w,"Results",@"D:\Demo\research\sample.db","SQLite","sample-id",
            request=>Task.FromResult(result),()=>{throw new InvalidOperationException("timeout");});
        ui.LoadPage(0);
        if(!ui.Tables.Items[1].ToString().Contains("Unavailable")||!ui.Tables.IsEnabled||!ui.Copy.IsEnabled||
           !ui.Value.Text.Contains("\n  \"id\": 900719925474099312345")||!ui.Value.Text.Contains("1.00e+3")||
           !ui.Value.Text.Contains("\\\"quoted\\\",{}:[]\\u2605")||ui.ToggleJson.Visibility!=Visibility.Visible)
            throw new Exception("Count failures should leave JSONB readable with precise values.");
        Preview(1040,686,"synthetic-dataset-json.png",ui.Dialog);
        Preview(605,500,"synthetic-dataset-json-small.png",ui.Dialog);
        if(ui.GridView.ActualHeight<100||ui.Value.ActualHeight<70)throw new Exception("JSON cells overflowed a compact window.");
        ui.ToggleJson.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(ui.Value.Text!=raw)throw new Exception("Show original did not preserve the raw value.");
        ui.ToggleJson.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(ui.Value.Text==raw)throw new Exception("Formatting was not restored.");
        ui.GridView.CurrentCell=new DataGridCellInfo(ui.GridView.Items[0],ui.GridView.Columns[1]);
        if(!ui.Value.Text.Contains("\n    \"n\": 0"))throw new Exception("JSON in a text column was not indented.");
        ui.GridView.CurrentCell=new DataGridCellInfo(ui.GridView.Items[0],ui.GridView.Columns[2]);
        if(ui.Value.Text!=result.rows[0][2]||ui.ToggleJson.Visibility!=Visibility.Collapsed)
            throw new Exception("Truncated JSON was changed.");
        ui.GridView.CurrentCell=new DataGridCellInfo(ui.GridView.Items[0],ui.GridView.Columns[3]);
        if(ui.Value.Text.Length<90000||!ui.Value.Text.Contains("\n  \"body\": "))throw new Exception("Long JSON was shortened.");
        foreach(var invalid in new[]{"[1,]","{text:3}","[01]","[\"unterminated]","{ \"a\":2 } more","[\"\\q\"]",new string('[',1000)})
            if(JsonCell.Pretty(invalid)!=null)throw new Exception("Malformed JSON should remain plain text.");
        ui.Dialog.Close();
    }
}
