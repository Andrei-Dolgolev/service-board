// Timed native retrieval check. Expected answers never enter the search code.
// Input is the output of test/recall-fixture.mjs, never a user's library.
using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;

partial class Board {
#pragma warning disable 0649
    sealed class RecallFixture {public int scanned;public View view;public MemoryClue[] cases;}
    sealed class MemoryClue {public string project,query,mode,expected,evidence;}
#pragma warning restore 0649
    static bool IsAnswer(Project p,MemoryClue clue){
        if(p.location!=clue.project)return false;
        return p.port>0?p.port.ToString()==clue.expected:
            p.status=="script"?p.name==clue.expected:
            p.IsWorkflow?(p.workflow.outputs??new string[0]).Any(s=>FeedFolder(s)==clue.expected):
            FeedFolder(p.artifact)==clue.expected;
    }
    public void TestRetrieval(bool mixed){
        string file=Path.Combine(Root,mixed?@".local\recall-mixed.json":@".local\recall-fixture.json");
        var fixture=Json().Deserialize<RecallFixture>(File.ReadAllText(file));
        if(fixture.scanned!=500||fixture.cases.Length!=10||
            fixture.view.services.SelectMany(p=>p.uses).Select(u=>u.@ref.Split(' ')[0]).Distinct().Count()!=500)
            throw new Exception("The retrieval test requires 500 distinct indexed logs.");
        int passed=0,first=0;
        var runs=new System.Collections.Generic.List<object>();
        foreach(var clue in fixture.cases){
            var b=new Board();b.BuildWindow();b.Apply(fixture.view,false);b.Layout(1200,820);
            var timer=Stopwatch.StartNew();
            int rank=0,total=0;
            if(clue.mode=="All matches"){
                foreach(char c in clue.query)b.query.Text+=c;
                b.Layout(1200,820);
                if(!b.allMatches)throw new Exception("Typing did not reveal the library.");
                total=b.list.Items.Count;
                var top=b.list.Items.Cast<Project>().Take(5).ToArray();
                rank=Array.FindIndex(top,p=>IsAnswer(p,clue))+1;
                if(rank>0)b.list.SelectedItem=top[rank-1];
            }else{
                var past=new RediscoverView(b);
                past.Mode.SelectedItem=clue.mode;
                if(past.Mode.SelectedIndex<0)throw new Exception("Unknown category.");
                foreach(char c in clue.query)past.Find.Text+=c;
                var root=(FrameworkElement)past.Dialog.Content;
                root.Measure(new Size(810,730));root.Arrange(new Rect(0,0,810,730));root.UpdateLayout();
                var rendered=FormBody(past.Dialog).Children.OfType<StackPanel>().Last().Children.OfType<Border>().ToArray();
                total=past.Results.Length;
                rank=Array.FindIndex(rendered.Take(5).ToArray(),border=>{
                    var row=(PastItem)border.Tag;
                    return (!Has(clue.evidence)||row.Event!=null&&row.Event.@ref.Contains(clue.evidence))&&
                        IsAnswer(row.Card,clue)&&(!Has(row.Path)||FeedFolder(row.Path)==clue.expected);
                })+1;
                if(rank>0){
                    var open=Descendant<Button>(rendered[rank-1]);
                    open.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    if(!b.rediscoverBack)throw new Exception("Missing return path.");
                }else past.Dialog.Close();
            }
            b.Layout(1200,820);
            timer.Stop();
            bool ok=rank>0&&b.Current!=null&&IsAnswer(b.Current,clue)&&timer.ElapsedMilliseconds<=30000;
            if(ok){passed++;if(rank==1)first++;}
            runs.Add(new {clue.query,clue.mode,clue.project,clue.expected,total,rank,ms=timer.ElapsedMilliseconds,ok});
            Console.WriteLine("{0}  {1}  {2}  {3}/{4}  {5} ms",ok?"PASS":"MISS",clue.mode,clue.query,rank,total,timer.ElapsedMilliseconds);
            b.w.Close();
        }
        Console.WriteLine("{0}/10 in first five results · {1}/10 first · 500 session logs (automated)",passed,first);
        File.WriteAllText(Path.Combine(Root,mixed?@".local\retrieval-mixed.json":@".local\retrieval.json"),Json().Serialize(new{passed,first,runs}));
        if(passed<8)throw new Exception("Retrieval below 8 of 10.");
    }
}
