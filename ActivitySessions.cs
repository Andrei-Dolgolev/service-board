using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

partial class Board {
    // Connector keys include the source root. A shared client name, folder,
    // timestamp, display reference or even a raw ID is not a join key.
    static bool HasSession(Use u){
        return u!=null&&(u.sessionKind=="codex"||u.sessionKind=="claude"||u.sessionKind=="agy")&&
            Regex.IsMatch(u.sessionKey??"",@"\A[0-9a-f]{32}\z");
    }
    sealed class SessionRecord {
        public Project Item;
        public Use Event;
    }
    SessionRecord[] SessionRecords(Project project, Use selected){
        var clicked=new SessionRecord{Item=project,Event=selected};
        if(!HasSession(selected)||view==null)return new[]{clicked};
        var rows=new List<SessionRecord>();
        foreach(var p in view.services){
            foreach(var u in p.uses){
                if(u.sessionKey==selected.sessionKey&&u.sessionKind==selected.sessionKind)
                    rows.Add(new SessionRecord{Item=p,Event=u});
            }
        }
        // Activity slices retain the original Use objects. Do not mix an
        // earlier selection with a replacement snapshot after a refresh.
        if(!rows.Any(r=>r.Event==selected))return new[]{clicked};
        return rows.OrderBy(r=>!IsDated(r.Event)).ThenBy(r=>r.Event.time)
            .ThenBy(r=>r.Event.at,StringComparer.Ordinal).ToArray();
    }
    static string CodexSessionLink(Use u){
        Guid id;
        if(!HasSession(u)||u.sessionKind!="codex"||(u.sessionId??"").Length!=36||
            !Guid.TryParseExact(u.sessionId,"D",out id)||id==Guid.Empty)return null;
        return "codex://threads/"+id.ToString("D");
    }

    // Only a transcript inside a connected history root can be revealed or
    // viewed. Always use a fixed text editor. Never execute the source file.
    static string SessionPath(string raw){
        const string prefix=@"\\wsl$\Ubuntu\home\";
        if(raw!=null&&raw.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))
            raw=@"\\wsl.localhost\Ubuntu\home\"+raw.Substring(prefix.Length);
        return WorkflowPath(raw);
    }
    string SessionTranscript(Use u){
        if(!HasSession(u)||view==null||view.sources==null)return null;
        string file=SessionPath(u.sessionFile);
        if(file==null||!Regex.IsMatch(file,@"\.jsonl(?:\.zst)?\z",RegexOptions.IgnoreCase))return null;
        var comparison=file.StartsWith(@"\\")?StringComparison.Ordinal:StringComparison.OrdinalIgnoreCase;
        foreach(var source in view.sources.Where(s=>s.kind==u.sessionKind)){
            var root=SessionPath(source.root);
            if(root!=null&&file.StartsWith(root.TrimEnd('\\')+"\\",comparison))return file;
        }
        return null;
    }
    void RevealTranscript(DialogSurface ui, Use u,bool read=false){
        try{
            var file=SessionTranscript(u);
            if(file==null||!file.StartsWith(@"\\")&&new DriveInfo(file).DriveType!=DriveType.Fixed)
                throw new IOException();
            // Check directories before touching the file beyond them.
            var paths=new Stack<string>();
            for(string path=file;path!=null;path=Path.GetDirectoryName(path))paths.Push(path);
            foreach(string path in paths)
                if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new IOException();
            if(!File.Exists(file))throw new IOException();
            if(read){
                if(!file.EndsWith(".jsonl",StringComparison.OrdinalIgnoreCase))throw new IOException();
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"notepad.exe"),
                    "\""+file+"\""){UseShellExecute=false});
            }else Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"),
                    "/select,\""+file+"\""){UseShellExecute=false});
        }catch(Exception){ui.Feedback("Could not locate this transcript safely. Copy its path instead.");}
    }

    TextBlock SessionText(string text,string style="body",int size=13){
        return new TextBlock{Text=text,Style=(Style)w.FindResource(style),FontSize=size,TextWrapping=TextWrapping.Wrap};
    }
    void SessionField(DialogSurface ui,Panel panel,string title,string value,string file=null,Use selected=null){
        if(!Has(value))return;
        var header=new DockPanel{Margin=new Thickness(0,panel.Children.Count>0?7:0,0,1)};
        var copy=new Button{Content="Copy",Style=(Style)w.FindResource("quiet"),FontSize=12,Padding=new Thickness(5,2,5,2)};
        AutomationProperties.SetName(copy,"Copy "+title);
        copy.Click+=delegate{
            try{Clipboard.SetText(value);copy.Content="Copied";ui.Feedback("");}
            catch(Exception){ui.Feedback("Clipboard unavailable. Try copying again.");}
        };
        DockPanel.SetDock(copy,Dock.Right);header.Children.Add(copy);
        if(file!=null){
            var reveal=new Button{Content="Show in folder",Style=(Style)w.FindResource("quiet"),FontSize=12,Padding=new Thickness(5,2,5,2)};
            reveal.Click+=delegate{RevealTranscript(ui,selected);};
            DockPanel.SetDock(reveal,Dock.Right);header.Children.Add(reveal);
        }
        header.Children.Add(SessionText(title,"label",12));
        panel.Children.Add(header);
        panel.Children.Add(SessionText(value,"mono",12));
    }
    static string SessionDate(Use u){
        DateTime date;
        if(!DateTime.TryParseExact(u.at,"yyyy-MM-dd HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out date))
            return "Date not recorded";
        return date.ToString("dddd, d MMMM yyyy",CultureInfo.InvariantCulture);
    }
    Border SessionRow(SessionRecord record,bool current){
        var u=record.Event;
        var p=record.Item;
        var line=new DockPanel();
        var time=SessionText(IsDated(u)?u.at.Substring(11,5):"—","mono",12);
        time.Width=52;time.VerticalAlignment=VerticalAlignment.Top;
        time.Margin=new Thickness(0,1,0,0);
        line.Children.Add(time);
        var body=new StackPanel();
        var title=SessionText(p.shortTitle,"body",14);
        title.FontWeight=FontWeights.SemiBold;
        title.Foreground=ColorBrush("#182934");
        body.Children.Add(title);
        int category=Category(p);
        var meta=String.Join("   ·   ",new[]{current?"Selected":null,u.source,category<0?null:sections[category]}.Where(Has));
        var context=SessionText(meta,"body",12);
        context.Foreground=ColorBrush(current?"#075E4A":"#526673");
        body.Children.Add(context);
        body.Children.Add(SessionText(Has(u.why)?u.why:Label(u.status)));
        // A session can have more than one transcript. Keep event-specific
        // evidence with each row, and show the selected record's ID above.
        var detail=String.Join("\n",new[]{u.location,current?null:u.sessionFile,current?null:u.@ref}.Where(Has));
        if(Has(detail)){
            var toggle=new Expander{Header=current?"Working folder":"Source details",Content=SessionText(detail,"mono",12),
                IsExpanded=current,Margin=new Thickness(0,4,0,0),FontSize=12,Foreground=ColorBrush("#486472")};
            AutomationProperties.SetName(toggle,"Source details for "+p.shortTitle);
            body.Children.Add(toggle);
        }
        line.Children.Add(body);
        return new Border{Child=line,Padding=new Thickness(11,9,10,9),Margin=new Thickness(0,4,0,0),
            BorderBrush=ColorBrush(current?"#138264":"#DCE7E5"),BorderThickness=new Thickness(2,0,0,0),
            Background=ColorBrush(current?"#EAF7F2":"#FFFFFF")};
    }

    Window BuildOriginalSession(Project project,Use selected){
        bool linked=HasSession(selected);
        var rows=SessionRecords(project,selected);
        string hint=linked?"Indexed activity across all dates and categories. Chat messages stay in the original app.":
            "No verified session link was recorded. Only the selected event is shown.";
        bool fileOnly=linked&&!Has(selected.sessionId)&&Has(selected.sessionFile);
        var ui=new DialogSurface(w,fileOnly?"Session transcript":linked?"Agent session":"Source reference",hint,710,735);
        var meta=new StackPanel();
        if(linked&&Has(selected.sessionTitle)){
            var title=SessionText(selected.sessionTitle,"body",16);
            title.FontWeight=FontWeights.SemiBold;
            meta.Children.Add(title);
        }
        var agent=SessionText((Has(selected.source)?selected.source:"Source unknown")+"   ·   "+
            (IsDated(selected)?selected.at:"Date not recorded"));
        agent.Foreground=ColorBrush("#075E4A");agent.FontWeight=FontWeights.SemiBold;
        var origin=new DockPanel();
        var jump=new Button{Content="Jump to event",Style=(Style)w.FindResource("quiet"),
            FontSize=12,Padding=new Thickness(5,2,5,2),ToolTip="Show the selected event in this session"};
        if(rows.Length>2){DockPanel.SetDock(jump,Dock.Right);origin.Children.Add(jump);}
        origin.Children.Add(agent);
        meta.Children.Add(origin);
        if(linked){
            SessionField(ui,meta,"Session ID",selected.sessionId);
            SessionField(ui,meta,"Transcript",selected.sessionFile,SessionTranscript(selected),selected);
            if(!Has(selected.sessionId))meta.Children.Add(SessionText(Has(selected.sessionFile)?
                "Showing records from this transcript. The original session ID is unavailable.":
                "The index links these records, but the original session ID is unavailable.","body",12));
        }
        SessionField(ui,meta,"Source reference",selected.@ref);
        ui.Body.Children.Add(new Border{Child=meta,Padding=new Thickness(14,11,14,12),CornerRadius=new CornerRadius(8),
            Background=ColorBrush("#F1F6F7"),Margin=new Thickness(0,14,0,0)});

        // Bound the visual tree for long sessions. Start at the selected
        // event's page, preserving chronological order across day boundaries.
        int index=Array.FindIndex(rows,r=>r.Event==selected);
        const int size=24;
        int page=Math.Max(0,index)/size;
        var navigation=new DockPanel{Margin=new Thickness(0,15,0,3)};
        var count=SessionText("","label",14);
        var stream=new StackPanel();
        var pages=new StackPanel{Orientation=Orientation.Horizontal};
        DockPanel.SetDock(pages,Dock.Right);navigation.Children.Add(pages);
        navigation.Children.Add(count);
        ui.Body.Children.Add(navigation);
        ui.Body.Children.Add(stream);
        Border target=null;
        Action render=delegate{
            stream.Children.Clear();
            target=null;
            int first=page*size,last=Math.Min(first+size,rows.Length);
            count.Text=rows.Length>size?(first+1)+"–"+last+" of "+rows.Length.ToString("N0"):
                rows.Length+(rows.Length==1?" recorded event":" recorded events");
            string day=null;
            foreach(var row in rows.Skip(first).Take(size)){
                string label=SessionDate(row.Event);
                if(label!=day){
                    day=label;
                    var date=SessionText(day,"label",13);
                    date.Foreground=ColorBrush("#12765F");
                    date.Margin=new Thickness(0,9,0,5);
                    stream.Children.Add(date);
                }
                var entry=SessionRow(row,row.Event==selected);
                if(row.Event==selected)target=entry;
                stream.Children.Add(entry);
            }
            if(pages.Children.Count>0){
                pages.Children[0].IsEnabled=first>0;
                pages.Children[1].IsEnabled=last<rows.Length;
            }
        };
        jump.Click+=delegate{
            if(target==null){page=index/size;render();}
            if(target!=null){
                target.Focusable=true;
                target.Focus();
                target.BringIntoView();
            }
        };
        if(rows.Length>size){
            foreach(int delta in new[]{-1,1}){
                int direction=delta;
                var step=new Button{Content=delta<0?"Earlier":"Later",Style=(Style)w.FindResource("quiet"),
                    Padding=new Thickness(8,4,8,4),FontSize=13};
                step.Click+=delegate{page+=direction;render();navigation.BringIntoView();};
                pages.Children.Add(step);
            }
        }
        render();
        string link=CodexSessionLink(selected);
        var transcript=SessionTranscript(selected);
        if(transcript!=null&&transcript.EndsWith(".jsonl",StringComparison.OrdinalIgnoreCase)){
            var read=ui.Action("View transcript",link==null);
            read.ToolTip="Open the original JSON Lines file in Notepad. It may contain private messages.";
            read.Click+=delegate{RevealTranscript(ui,selected,true);};
        }
        if(link!=null){
            var open=ui.Action("Open in Codex",true);
            open.ToolTip="Open this local chat in the Codex app";
            open.Click+=delegate{
                try{Process.Start(new ProcessStartInfo(link){UseShellExecute=true,Verb="open"});}
                catch(Exception){ui.Feedback("Could not open Codex. Copy the session ID instead.");}
            };
        }
        ui.Action("Done",link==null&&transcript==null).IsCancel=true;
        return ui.Dialog;
    }
    void ShowOriginalSession(Project project,Use selectedUse){
        if(project==null||selectedUse==null)return;
        bool previous=editing;
        editing=true;
        try{BuildOriginalSession(project,selectedUse).ShowDialog();}
        catch(Exception ex){Error(ex);}
        finally{editing=previous;}
    }
}
