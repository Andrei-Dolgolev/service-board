using System;
using System.Windows;
using System.Windows.Controls;

partial class Board {
    void OnboardingChecks(){
        // Use a clean, disconnected instance. No actual agent folders are opened.
        var start=new Board();
        start.BuildWindow();
        var initial=new View{services=new Project[0],sources=new Source[0]};
        start.Apply(initial,false);
        if(!start.WelcomeVisible||start.Get<DockPanel>("LibraryBody").Visibility!=Visibility.Collapsed)
            throw new Exception("Fresh libraries need a connection prompt.");
        start.Preview(1134,795,"synthetic-onboarding.png",start.w);
        start.Preview(844,585,"synthetic-onboarding-small.png",start.w);
        foreach(var id in new[]{"WelcomeCodex","WelcomeClaude","WelcomeAgy","WelcomeFolder","WelcomeAdd"}){
            var action=start.Btn(id);
            if(!action.IsEnabled||action.Visibility!=Visibility.Visible||action.ActualWidth<90||action.ActualHeight<25)
                throw new Exception("Missing first-launch action "+id);
        }
        CheckDialog(start.BuildHistoryFolderDialog((kind,root)=>{throw new Exception("Unexpected connection.");}));
        var sources=new[]{new Source{id="demo",kind="codex",label="Codex",status="Waiting for folder"}};
        start.recentSource="demo";
        start.Apply(new View{services=new Project[0],sources=sources},true);
        if(!start.WelcomeVisible||!start.Get<TextBlock>("WelcomeStatus").Text.Contains("Waiting for folder"))
            throw new Exception("Unavailable source must explain how to choose another folder.");
        sources[0].status="Catching up";
        var data=new View{services=new[]{Sample("Library","ready","Codex Desktop",@"D:\Demo",DateTime.Today.Year)},sources=sources};
        start.Apply(data,true);
        if(start.WelcomeVisible||!start.Get<ProgressBar>("SourceActivity").IsIndeterminate)
            throw new Exception("In-progress scan must reveal partial results.");
        sources[0].status="Connected";
        start.Apply(data,true);
        if(start.Get<ProgressBar>("SourceActivity").IsIndeterminate||!start.Get<TextBlock>("SourceUpdate").Text.Contains("1 service"))
            throw new Exception("Initial connection summary must show results.");
        start.Preview(1134,795,"synthetic-first-result.png");
        start.Apply(new View{services=new[]{ExampleDataset("Archive","CSV",@"D:\Demo\archive.csv",5,"CSV",1),
            ExampleDataset("Latest","CSV",@"D:\Demo\latest.csv",1,"CSV",1)},sources=sources},true);
        if(!start.Get<TextBlock>("SourceUpdate").Text.Contains("2 datasets")||
            start.Get<TextBlock>("EmptyHeading").Text!="2 datasets found")throw new Exception("Dataset-only scan looks empty.");
        start.Preview(1140,790,"synthetic-only-datasets.png");
        ((Button)start.Get<WrapPanel>("SourceLinks").Children[0]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!start.OnDatasets||start.list.Items.Count!=2)throw new Exception("Dataset scan shortcut failed.");
        start.Section=0;
        start.Btn("DismissSourceNotice").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        start.Apply(data,true);
        if(start.Get<Border>("SourceNotice").Visibility!=Visibility.Collapsed)throw new Exception("Dismissed summary reappeared.");
        start.Apply(new View{services=new[]{Sample("Local","manual","Manual",@"D:\Demo",DateTime.Today.Year)},sources=new Source[0]},false);
        if(start.WelcomeVisible)throw new Exception("Manual services must remain accessible without connections.");
        if(HistoryFolder("codex","/home/demo/.codex/sessions")!=@"\\wsl.localhost\Ubuntu\home\demo\.codex\sessions"||
           HistoryFolder("claude",@"D:\Agent Logs\projects\")!=@"D:\Agent Logs\projects"||
           HistoryFolder("agy",@"\\wsl$\Ubuntu\home\demo\.gemini\antigravity-cli\brain")==null)
            throw new Exception("Supported custom history folder rejected.");
        foreach(var path in new[]{@"C:\",@"C:\Users\..\Windows",@"\\server\logs",@"\\?\C:\logs","/home/demo/.claude/projects",
            "/home/demo/.codex/sessions/../../keys","/etc","abc","D:\\logs\" --agent claude","D:\\a:stream"})
            if(HistoryFolder("codex",path)!=null)throw new Exception("Invalid history folder accepted.");
        Console.WriteLine("Passed first use, connection progress, first results, manual access and history path checks.");
    }
}
