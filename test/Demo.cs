// Recreate the documentation images with test-ui.cmd --screenshots.
// No discovery, saved settings, actual listener queries or launches.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    static Use DemoEvent(Project row,DateTime date,string agent){
        return new Use{time=date.Ticks,at=date.ToString("yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture),
            source=agent,status=row.status,location=row.location,@ref="example.jsonl",why=row.purpose};
    }
    static void AddEvents(Project row,List<Use> history){
        row.uses=history.OrderByDescending(x=>x.time).ToArray();
        row.count=row.uses.Length;row.first=row.uses.Last().at;row.last=row.uses.First().at;
    }
    static void NoLaunch(int port){throw new Exception("A documentation view attempted to launch a service.");}
    public void Demo(){
        BuildWindow();
        var end=new DateTime(2026,12,16,15,32,0);
        var agents=new[]{"Codex Desktop","Claude Code","Codex CLI","Antigravity CLI"};
        var rows=new List<Project>();
        var random=new Random(424);
        var examples=new[]{
            new{title="Metrics dashboard",folder="metrics",port=5173,agent=0,active=true},
            new{title="Field notes",folder="notes",port=8080,agent=1,active=false},
            new{title="Transit map",folder="transit",port=4173,agent=2,active=true},
            new{title="Mobile preview",folder="mobile",port=8000,agent=1,active=false},
            new{title="Video catalog",folder="catalog",port=3000,agent=3,active=false},
            new{title="Change feed",folder="changes",port=4321,agent=0,active=true},
            new{title="Reference guide",folder="reference",port=8181,agent=2,active=false},
            new{title="Color picker",folder="palette",port=5174,agent=0,active=false},
            new{title="Recipe index",folder="recipes",port=8100,agent=1,active=false},
            new{title="Photo gallery",folder="gallery",port=8089,agent=3,active=false},
            new{title="Local docs",folder="docs",port=8050,agent=0,active=false},
            new{title="Forecast",folder="weather",port=5162,agent=2,active=false}
        };
        for(int i=0;i<examples.Length;i++){
            var item=examples[i];
            string agent=agents[item.agent];
            var row=Sample(item.title,"ready",agent,@"C:\Demo\"+item.folder,end.Year);
            row.port=item.port;
            row.url="http://127.0.0.1:"+item.port+"/";
            bool vite=item.port<6000;
            row.family=vite?"Dev server":"Static HTTP server";
            row.start=vite?"npm run dev -- --port "+item.port:"python -m http.server "+item.port+" --bind 127.0.0.1";
            if(i==0)row.purpose="Compare weekly signups and retention across product releases.";
            if(i==2)row.purpose="Explore bus routes and departures on a local map.";
            int pid=item.active?14812+i*48:0;
            states[row.id]=new LiveState{Port=item.port,Pid=pid,Running=item.active,
                Label=item.active?"Running":"Stopped",Address=item.active?row.url:null,
                Proof=item.active?"fixture":null,Note=item.active?"node (PID "+pid+")   ·   Verified external":"No listener on port "+item.port+"."};
            var history=new List<Use>{DemoEvent(row,end.AddDays(-i),agent)};
            for(int d=12;d<350;d++){
                var date=end.AddDays(-d);
                bool weekend=date.DayOfWeek==DayOfWeek.Saturday||date.DayOfWeek==DayOfWeek.Sunday;
                double rate=(weekend ? .012 : .057)*(1+.45*Math.Sin(d/11.0+i*.25));
                if(random.NextDouble()>rate)continue;
                int repeats=1+random.Next(3);
                for(int j=0;j<repeats;j++)
                    history.Add(DemoEvent(row,date.AddMinutes(random.Next(-370,240)),agent));
            }
            AddEvents(row,history);
            rows.Add(row);
        }
        foreach(string category in new[]{"script","artifact","tool","contact","attempt"}){
            int count=category=="script"?26:category=="artifact"?12:category=="tool"?8:category=="contact"?15:2;
            for(int i=0;i<count;i++){
                var row=Sample(category+" "+i,category,agents[i%4],@"C:\Demo\samples",end.Year);
                rows.Add(row);
            }
        }
        pins.Add(examples[0].title);
        pins.Add(examples[2].title);
        var sources=agents.Select(agent=>new Source{label=agent,status="Connected",root=@"C:\Demo\history"}).ToArray();
        Apply(new View{services=rows.ToArray(),sources=sources},false);
        if(Current.name!=examples[0].title||Btn("StopService").Visibility!=Visibility.Visible)
            throw new Exception("The demo should show the first active service.");
        Preview(1270,882,"overview.png",null,true);
        Btn("LiveOnly").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(list.Items.Count!=3||list.Items.Cast<Project>().Any(p=>!p.live.Running))throw new Exception("Running filter mismatch.");
        list.SelectedItem=list.Items.Cast<Project>().Single(p=>p.port==4173);
        Preview(1220,815,"running.png",null,true);
        var dialog=BuildRunDialog(rows[7],5175,NoLaunch);
        // Keep the command an example even under a custom Node installation.
        var body=((FrameworkElement)dialog.Content);
        var program=FindProgram(body);
        if(program==null)throw new Exception("Review command missing.");
        int split=program.Text.IndexOf('\n');
        if(split<0||!program.Text.Substring(split).Contains(@"C:\Demo\palette\"))
            throw new Exception("Expected the example project after the runtime path.");
        program.Text=@"C:\Program Files\nodejs\node.exe"+program.Text.Substring(split);
        Preview(610,485,"run.png",dialog,true);
        dialog.Close();
        Console.WriteLine("Wrote synthetic documentation screenshots to docs/images.");
    }
    static TextBox FindProgram(DependencyObject node){
        var input=node as TextBox;
        if(input!=null&&input.Text.Contains("--strictPort"))return input;
        foreach(var child in LogicalTreeHelper.GetChildren(node).OfType<DependencyObject>()){
            var match=FindProgram(child);
            if(match!=null)return match;
        }
        return null;
    }
}
