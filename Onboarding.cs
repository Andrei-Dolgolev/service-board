using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

partial class Board {
    static readonly string[] AgentKinds={"codex","claude","agy"};
    static string AgentTitle(string kind){
        return kind=="codex"?"Codex":kind=="claude"?"Claude Code":"Antigravity";
    }
    class ConnectionReceipt { public string id { get; set; } }
    string recentSource;
    bool connecting;
    bool WelcomeVisible { get {return Get<ScrollViewer>("StartupPanel").Visibility==Visibility.Visible;} }

    void WireOnboarding(){
        Btn("WelcomeCodex").Click+=delegate{ConnectAgent("codex");};
        Btn("WelcomeClaude").Click+=delegate{ConnectAgent("claude");};
        Btn("WelcomeAgy").Click+=delegate{ConnectAgent("agy");};
        Btn("WelcomeFolder").Click+=delegate{ConnectAgent("folder");};
        Btn("WelcomeAdd").Click+=delegate{Editor(null);};
        Btn("WelcomeGuide").Click+=delegate{BuildLibraryGuide().ShowDialog();};
        Btn("WelcomeSources").Click+=delegate{ShowSources();};
        Btn("ManageSources").Click+=delegate{ShowSources();};
        Btn("DismissSourceNotice").Click+=delegate{recentSource=null;Show("SourceNotice",false);query.Focus();};
    }
    void FocusStartingControl(){
        if(WelcomeVisible)Btn("WelcomeCodex").Focus();
        else query.Focus();
    }
    void ConnectionMessage(string text,bool busy){
        bool first=WelcomeVisible;
        string progress=first?"WelcomeProgress":"SourceActivity";
        Text(first?"WelcomeStatus":"SourceUpdate",text);
        Show(first?"WelcomeFeedback":"SourceNotice",Has(text));
        Show(progress,busy);
        Get<ProgressBar>(progress).IsIndeterminate=busy;
    }
    void UpdateOnboarding(){
        bool wasFirst=WelcomeVisible;
        bool first=view.services.Length==0&&!view.sources.Any(s=>s.status=="Connected"||s.status=="Catching up");
        Show("StartupPanel",first);
        Show("LibraryRail",!first);
        Show("LibraryBody",!first);
        if(first!=wasFirst&&w.IsLoaded)FocusStartingControl();
        if(connecting)return;
        var source=view.sources.FirstOrDefault(s=>s.id==recentSource&&recentSource!=null);
        if(first&&source==null)source=view.sources.FirstOrDefault();
        if(source==null){ConnectionMessage("",false);return;}
        var title=source.label??AgentTitle(source.kind);
        bool busy=source.status=="Catching up";
        string info;
        if(!busy&&source.status!="Connected"){
            string tip=source.status=="Ubuntu stopped"?"Start Ubuntu and scan again.":
                source.status=="Waiting for folder"||source.status=="No readable transcripts"?
                "Run a session in this agent or choose its history folder.":"Check the folder in History sources.";
            info=title+"  ·  "+source.status+". "+tip;
        }else{
            int apps=view.services.Count(p=>Category(p)==0);
            int flows=view.services.Count(p=>Category(p)==WorkflowSection);
            int files=view.services.Count(p=>Category(p)==1);
            info=title+(busy?" is still scanning. ":" connected. ");
            if(apps+flows+files==0)info+=busy?"Keep this window open for the first results.":"No launches or scripts yet. New activity is checked every minute.";
            else info+="Library totals  ·  "+apps+(apps==1?" service":" services")+"  ·  "+flows+
                (flows==1?" workflow":" workflows")+"  ·  "+files+" in Scripts & files";
        }
        ConnectionMessage(info,busy);
    }

    // Ordinary network shares and arbitrary Ubuntu paths are never offered.
    // Normalize only the path the user entered. The indexer checks availability
    // and symlinks, without starting a stopped Ubuntu instance.
    static string HistoryFolder(string kind,string input){
        string path=(input??"").Trim().Replace('/','\\').TrimEnd('\\');
        if(!AgentKinds.Contains(kind)||!Has(path)||path.Length>1024||
            Regex.IsMatch(path,@"[\x00-\x1f""<>|*?]|(?:^|\\)\.{1,2}(?:\\|$)"))return null;
        if(path.StartsWith(@"\home\"))path=@"\\wsl.localhost\Ubuntu"+path;
        if(path.StartsWith(@"\\")){
            string end=kind=="codex"?@"\.codex\\sessions":kind=="claude"?@"\.claude\\projects":@"\.gemini\\antigravity(?:-cli|-ide)?\\brain";
            return Regex.IsMatch(path,@"\A\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\[a-z0-9_-]+\\"+end+@"\z",
                RegexOptions.IgnoreCase|RegexOptions.CultureInvariant)?path:null;
        }
        if(!Regex.IsMatch(path,@"\A[A-Za-z]:\\[^:\\][^:]*\z"))return null;
        try{
            string folder=Path.GetFullPath(path);
            if(String.Equals(folder,Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),StringComparison.OrdinalIgnoreCase)||
                folder==Path.GetPathRoot(folder))return null;
            return folder;
        }catch(ArgumentException){return null;}catch(NotSupportedException){return null;}catch(IOException){return null;}
    }
    Window BuildHistoryFolderDialog(Action<string,string> connect){
        var panel=new DialogSurface(w,"Choose a history folder",
            "Select the agent that created the logs, then choose its history folder or paste an Ubuntu path.",560,430);
        var agent=new ComboBox{ItemsSource=AgentKinds.Select(AgentTitle).ToArray(),SelectedIndex=0,Padding=new Thickness(9,5,9,5)};
        panel.Field(panel.Body,"Agent",agent);
        var input=panel.Input("History folder","",1024,false,true);
        var actions=new DockPanel{Margin=new Thickness(0,10,0,0)};
        var browse=new Button{Content="Browse…",Style=(Style)w.FindResource(typeof(Button)),VerticalAlignment=VerticalAlignment.Top};
        DockPanel.SetDock(browse,Dock.Right);
        actions.Children.Add(browse);
        var example=new TextBlock{Style=(Style)w.FindResource("body"),Foreground=ColorBrush("#496171"),Margin=new Thickness(0,2,12,0)};
        actions.Children.Add(example);
        panel.Body.Children.Add(actions);
        Action update=delegate{
            example.Text="Example   /home/demo/"+new[]{".codex/sessions",".claude/projects",".gemini/antigravity-cli/brain"}[agent.SelectedIndex];
        };
        agent.SelectionChanged+=delegate{if(agent.SelectedIndex>=0)update();};
        update();
        browse.Click+=delegate{
            using(var folder=new System.Windows.Forms.FolderBrowserDialog{Description="Choose a local agent history folder",ShowNewFolderButton=false}){
                if(folder.ShowDialog()==System.Windows.Forms.DialogResult.OK)input.Text=folder.SelectedPath;
            }
        };
        panel.Action("Cancel").IsCancel=true;
        panel.Action("Connect folder",true).Click+=delegate{
            if(agent.SelectedIndex<0)return;
            string kind=AgentKinds[agent.SelectedIndex];
            string folder=HistoryFolder(kind,input.Text);
            if(folder==null){panel.Feedback("Choose a local or matching Ubuntu history folder.",input);return;}
            connect(kind,folder); panel.Dialog.Close();
        };
        return panel.Dialog;
    }

    async void ConnectAgent(string choice){
        if(view==null||editing||operating)return;
        editing=true;
        bool first=WelcomeVisible;
        string kind=choice,root="";
        try{
            if(kind=="folder"){
                kind=null;
                BuildHistoryFolderDialog((agent,path)=>{kind=agent;root=path;}).ShowDialog();
            }
            if(!AgentKinds.Contains(kind))return;
            operating=connecting=true;
            Get<ScrollViewer>("StartupPanel").IsEnabled=false;
            Btn("DismissSourceNotice").IsEnabled=Btn("ManageSources").IsEnabled=false;
            string message="Scanning "+AgentTitle(kind)+" history on this PC…";
            ConnectionMessage(message,true);
            Text("Status",message);
            var receipt=await Task.Run(()=>Json().Deserialize<ConnectionReceipt>(Run("add "+kind+" --input",new{root=root})));
            recentSource=receipt.id;
            var data=await Task.Run(()=>Json().Deserialize<View>(Run("status --all --sessions --json")));
            connecting=false;
            Apply(data,true);
        }catch(Exception e){
            ConnectionMessage(e.Message,false);Text("Status",e.Message);
        }finally{
            operating=editing=connecting=false;
            Get<ScrollViewer>("StartupPanel").IsEnabled=true;
            Btn("DismissSourceNotice").IsEnabled=Btn("ManageSources").IsEnabled=true;
            Get<ProgressBar>(WelcomeVisible?"SourceActivity":"WelcomeProgress").IsIndeterminate=false;
            if(first)FocusStartingControl();
            Poll();
        }
    }
}
