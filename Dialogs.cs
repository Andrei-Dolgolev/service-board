using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

partial class Board {
    // Both dialogs keep the actions and any validation feedback in view at
    // small window heights. Only the form or list of sources scrolls.
    sealed class DialogSurface {
        static Brush BrushFor(string hex) {
            var brush = (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
            brush.Freeze();
            return brush;
        }
        static readonly Brush Ink=BrushFor("#182630"), Muted=BrushFor("#607080"),
            Line=BrushFor("#E1E7EB"), Canvas=BrushFor("#F5F7F9"), Accent=BrushFor("#12765F"),
            Warning=BrushFor("#995619"), Failure=BrushFor("#B33431");
        static readonly FontFamily Mono=new FontFamily("Cascadia Mono, Consolas");
        readonly Window board;
        public readonly Window Dialog;
        public readonly StackPanel Body=new StackPanel{Margin=new Thickness(25,2,25,20)};
        public readonly StackPanel Actions=new StackPanel{Orientation=Orientation.Horizontal};
        readonly TextBlock message=Caption("",13,Failure);
        TextBox invalid;

        static TextBlock Caption(string text,double size,Brush color,bool bold=false) {
            return new TextBlock{Text=text,Foreground=color,FontSize=size,TextWrapping=TextWrapping.Wrap,
                FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal,VerticalAlignment=VerticalAlignment.Center};
        }
        public DialogSurface(Window owner,string title,string hint,double width,double height) {
            board=owner;
            var layout=new DockPanel();
            Dialog=new Window{Title=title,Content=layout,Width=Math.Min(width,SystemParameters.WorkArea.Width-24),
                Height=Math.Min(height,SystemParameters.WorkArea.Height-32),MinWidth=440,MinHeight=400,
                FontFamily=owner.FontFamily,FontSize=14,Foreground=Ink,Background=Brushes.White,
                WindowStartupLocation=WindowStartupLocation.CenterOwner,UseLayoutRounding=true};
            if(owner.IsLoaded)Dialog.Owner=owner;
            TextOptions.SetTextFormattingMode(Dialog,TextFormattingMode.Display);
            var intro=new StackPanel{Margin=new Thickness(25,18,25,16)};
            intro.Children.Add(Caption(title,22,Ink,true));
            var lead=Caption(hint,13,Muted);
            lead.Margin=new Thickness(0,4,0,0);
            intro.Children.Add(lead);
            var header=new Border{Child=intro,BorderBrush=Line,BorderThickness=new Thickness(0,0,0,1)};
            DockPanel.SetDock(header,Dock.Top);
            layout.Children.Add(header);
            var bar=new DockPanel();
            DockPanel.SetDock(Actions,Dock.Right);
            bar.Children.Add(Actions);
            message.Name="InlineError";
            message.Margin=new Thickness(0,0,12,0);
            bar.Children.Add(message);
            var footer=new Border{Child=bar,Background=Canvas,Padding=new Thickness(25,13,25,13),
                BorderBrush=Line,BorderThickness=new Thickness(0,1,0,0)};
            DockPanel.SetDock(footer,Dock.Bottom);
            layout.Children.Add(footer);
            layout.Children.Add(new ScrollViewer{Content=Body,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});
        }
        public Button Action(string caption,bool primary=false) {
            var button=new Button{Content=caption,Style=(Style)board.FindResource(primary?"primary":"ghost"),
                Margin=new Thickness(6,0,0,0),Padding=new Thickness(16,7,16,7),VerticalAlignment=VerticalAlignment.Center};
            Actions.Children.Add(button);
            return button;
        }
        public void Feedback(string text,TextBox field=null) {
            if(invalid!=null)invalid.ClearValue(Control.BorderBrushProperty);
            message.Text=text;
            invalid=field;
            if(field==null)return;
            field.BorderBrush=Failure;
            field.Focus();
            field.BringIntoView();
        }
        public void Section(string title) {
            var heading=Caption(title,14,Accent,true);
            heading.Margin=new Thickness(0,16,0,0);
            Body.Children.Add(heading);
        }
        public void Field(Panel parent,string title,Control input) {
            var label=Caption(title,13,Ink,true);
            label.Margin=new Thickness(0,10,0,5);
            parent.Children.Add(label);
            AutomationProperties.SetLabeledBy(input,label);
            input.MinHeight=34;
            input.Style=board.TryFindResource(input.GetType()) as Style;
            parent.Children.Add(input);
        }
        public TextBox Input(string title,string text,int limit,bool multiline=false,bool code=false,Panel parent=null) {
            var box=new TextBox{Text=text??"",MaxLength=limit,AcceptsReturn=multiline,
                TextWrapping=multiline?TextWrapping.Wrap:TextWrapping.NoWrap,
                VerticalScrollBarVisibility=multiline?ScrollBarVisibility.Auto:ScrollBarVisibility.Disabled,
                MinLines=multiline?2:1,MaxHeight=multiline?106:38,Padding=new Thickness(9,6,9,6)};
            if(code){box.FontFamily=Mono;box.FontSize=13;}
            Field(parent??Body,title,box);
            box.TextChanged+=delegate{if(invalid==box)Feedback("");};
            return box;
        }
        TextBox Selectable(string text,string label) {
            var box=new TextBox{Text=text??"",IsReadOnly=true,FontFamily=Mono,FontSize=12.5,
                TextWrapping=TextWrapping.Wrap,BorderThickness=new Thickness(0),Foreground=Muted,
                Background=Brushes.Transparent,Padding=new Thickness(0),Margin=new Thickness(0,5,0,0)};
            AutomationProperties.SetName(box,label);
            return box;
        }
        public void AddSource(Source source) {
            var row=new StackPanel();
            var title=new DockPanel();
            var color=source.status=="Connected"?Accent:source.status=="Catching up"?Muted:Warning;
            var status=Caption(source.status,13,color,true);
            status.Margin=new Thickness(12,0,0,0);
            status.MaxWidth=185;
            DockPanel.SetDock(status,Dock.Right);
            title.Children.Add(status);
            title.Children.Add(Caption(source.label,15,Ink,true));
            row.Children.Add(title);
            if(Has(source.coverage)) {
                var coverage=Caption(source.coverage,13,Muted);
                coverage.Margin=new Thickness(0,5,0,0);
                row.Children.Add(coverage);
            }
            row.Children.Add(Selectable(source.root,source.label+" history folder"));
            Body.Children.Add(new Border{Child=row,BorderBrush=Line,BorderThickness=new Thickness(0,0,0,1),
                Padding=new Thickness(0,14,0,14)});
        }
        public void ConnectionHelp(Action<string> connect) {
            Section("Connect a Windows history folder");
            var hint=Caption("Choose an agent to index its local tool records. The board keeps launch history on this computer. Existing connections are refreshed.",13,Muted);
            hint.Margin=new Thickness(0,5,0,10);
            Body.Children.Add(hint);
            var choices=new WrapPanel();
            Body.Children.Add(choices);
            foreach(var kind in new[]{"codex","claude","agy"}){
                string id=kind;
                var button=new Button{Content=kind=="codex"?"Codex":kind=="claude"?"Claude Code":"Antigravity",
                    Style=(Style)board.FindResource("ghost"),Margin=new Thickness(0,1,7,5),Padding=new Thickness(13,7,13,7)};
                button.Click+=delegate{connect(id);};
                choices.Children.Add(button);
            }
            Body.Children.Add(Caption("For Ubuntu and other folders, use service-board add with --root.",12,Muted));
        }
    }

    Window BuildSourcesDialog(Action<string> connect=null) {
        var sources=view.sources;
        int active=sources.Count(s=>s.status=="Connected"||s.status=="Catching up");
        var panel=new DialogSurface(w,"History sources",active+" of "+sources.Length+
            " local folders connected. Service Board checks them every minute while open.",660,735);
        foreach(var source in sources)panel.AddSource(source);
        panel.ConnectionHelp(kind=>{if(connect!=null){connect(kind);panel.Dialog.Close();}});
        panel.Action("Done",true).IsCancel=true;
        return panel.Dialog;
    }
    async void ShowSources() {
        if(view==null||editing||operating)return;
        string kind=null;
        editing=true;
        try{
            BuildSourcesDialog(id=>kind=id).ShowDialog();
            if(kind==null)return;
            operating=true;Text("Status","Connecting history…");
            await Task.Run(()=>Run("add "+kind));
            var data=await Task.Run(()=>Json().Deserialize<View>(Run("status --all --json")));
            Apply(data,true);
            var source=data.sources.FirstOrDefault(row=>row.kind==kind);
            if(source!=null)Text("Status",source.label+"   ·   "+source.status);
        }catch(Exception e){Text("Status",e.Message);Error(e);}
        finally{operating=false;editing=false;Poll();}
    }

    Window BuildEditorDialog(Project existing) {
        bool add=existing==null;
        var p=existing??new Project{state="try"};
        var panel=new DialogSurface(w,add?"Add service":"Edit service",
            add?"Only a name is required. Saved services stay on this computer.":
                "Your changes stay on this computer and keep the original activity history.",600,795);
        var fields=new Dictionary<string,TextBox>();
        fields["name"]=panel.Input("Name",p.name,150);
        fields["name"].Name="ServiceName";
        fields["purpose"]=panel.Input("Purpose",p.purpose,600,true);
        panel.Section("Access");
        fields["url"]=panel.Input("Web address",p.url,2048,false,true);
        fields["url"].Name="ServiceUrl";
        fields["location"]=panel.Input("Working folder",p.location,2048,false,true);
        fields["start"]=panel.Input("Startup instructions · copy only",p.start,4096,true,true);
        panel.Section("Organization");
        fields["tags"]=panel.Input("Tags",p.tags,200);
        var status=new ComboBox{ItemsSource=new Dictionary<string,string>{
            {"using","In use"},{"indexed","Indexed"},{"try","To try"},{"found","Discovered"},{"archived","Archived"}},
            SelectedValuePath="Key",DisplayMemberPath="Value",SelectedValue=p.state??"found"};
        var pair=new Grid();
        pair.ColumnDefinitions.Add(new ColumnDefinition());
        pair.ColumnDefinitions.Add(new ColumnDefinition());
        var left=new StackPanel{Margin=new Thickness(0,0,8,0)};
        var right=new StackPanel{Margin=new Thickness(8,0,0,0)};
        Grid.SetColumn(right,1);
        pair.Children.Add(left);pair.Children.Add(right);panel.Body.Children.Add(pair);
        panel.Field(left,"Status",status);
        fields["review"]=panel.Input("Review date (YYYY-MM-DD)",p.review,10,false,false,right);
        fields["review"].Name="ReviewDate";
        panel.Action("Cancel").IsCancel=true;
        var save=panel.Action(add?"Add service":"Save changes",true);
        save.Name="SaveService";
        save.Click+=delegate{
            var data=fields.ToDictionary(item=>item.Key,item=>item.Value.Text.Trim());
            DateTime date;
            if(!Has(data["name"])){panel.Feedback("Enter a service name.",fields["name"]);return;}
            if(Has(data["url"])&&SafeLink(data["url"])==null){
                panel.Feedback("Use an HTTPS or localhost address without credentials.",fields["url"]);return;
            }
            if(Has(data["review"])&&!DateTime.TryParseExact(data["review"],"yyyy-MM-dd",
                    CultureInfo.InvariantCulture,DateTimeStyles.None,out date)){
                panel.Feedback("Use YYYY-MM-DD or clear the review date.",fields["review"]);return;
            }
            data["id"]=p.id;
            data["state"]=(string)status.SelectedValue??p.state;
            try {Save(data);panel.Dialog.Close();}
            catch(Exception e){panel.Feedback(e.Message);}
        };
        panel.Dialog.Loaded+=delegate{fields["name"].Focus();};
        return panel.Dialog;
    }
    void Editor(Project p) {
        editing=true;
        try {BuildEditorDialog(p).ShowDialog();}
        finally {editing=false;}
    }
}
