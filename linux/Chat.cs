using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

using Avalonia;
using Avalonia.Interactivity;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Layout;
using Avalonia.Input;
using Avalonia.Media;
using Avalonia.Threading;
using Avalonia.VisualTree;
using Avalonia.Platform.Storage;

namespace Meowcord.Native;

public partial class Shell
{
    private string reply="",edit="",filter="",messageEnd="",beforeEdit="";
    private bool pinned,sending;
    private long lastTyped;
    private int renderLimit=90;
    private readonly List<string> files=new();
    private readonly Dictionary<string,Control> rows=new();
    private readonly DispatcherTimer typingTimer=new(){Interval=TimeSpan.FromSeconds(4)};
    private void WireChat()
    {
        Add(BeforeText,Tool("\uE710","Attach files",()=>Act(async()=>{
            var target=room;
            var paths=await StorageProvider.OpenFilePickerAsync(new FilePickerOpenOptions{
                Title="Attach files", AllowMultiple=true
            });
            if(target==room)Attach(paths.Select(f=>f.TryGetLocalPath()).OfType<string>().ToArray());
        })));
        Add(BeforeText,Tool("\uE9D2","Create poll",async()=>{
            var target=room;
            if(await Panels.Poll(ctx,reply==""?null:reply)&&room==target)ClearComposer();
        }));
        var gif=Add(AfterText,Btn("GIF",()=>Picker.Gifs(ctx,SendGif),false,"Search GIFs"));
        gif.Background=Clear;gif.Padding=new(6,4,6,4);gif.Foreground=Muted;gif.FontSize=13;
        Add(AfterText,Tool("\uE8C3","Stickers",()=>Picker.Stickers(ctx,Insert)));
        Add(AfterText,Tool("\uE899","Emoji",()=>Picker.Emoji(ctx,Insert)));
        Add(AfterText,Tool("\uE724","Send",()=>Act(()=>Send()),true),new(5,0,0,0));
        Unread.Click+=(_,_)=>Bottom();
        SizeChanged+=(_,_)=>{if(connection!=null)ShowMembers();};
        History.ScrollChanged+=(_,_)=>{if(AtEnd)Visible(Unread,false);};
        Draft.TextChanged+=(_,_)=>{
            Visible(Placeholder,(Draft.Text??"").Length==0);
            if(Draft.IsFocused&&(Draft.Text??"").Length>0&&connection?.Connected==true&&room!=""&&Environment.TickCount64-lastTyped>2500){
                lastTyped=Environment.TickCount64;_ = TypeAsync(connection,room,true);
            }
        };
        Draft.AddHandler(KeyDownEvent,(_,e)=>{
            if(e.Key==Key.Enter&&!e.KeyModifiers.HasFlag(KeyModifiers.Shift)){e.Handled=true;Act(()=>Send());}
            else if(e.Key==Key.Up&&Draft.Text==""&&files.Count==0){
                var m=ctx.State.Rows("messages").LastOrDefault(m=>m.S("channelId")==room&&m.S("authorId")==ctx.Me.S()&&m["poll"]==null);
                if(m!=null){e.Handled=true;Compose(m.S(),true);}
            }
        },RoutingStrategies.Tunnel);
        AddHandler(KeyDownEvent,(_,e)=>{
            if(TopSheet is { } sheet){
                if(e.Key==Key.Escape){e.Handled=true;sheet.RequestClose(true);}
                return;
            }
            if(!Active)return;
            if(e.Key==Key.F&&e.KeyModifiers==KeyModifiers.Control){Filter(false);e.Handled=true;}
            if(e.Key==Key.Escape){
                if(edit!=""||reply!=""){bool restore=edit!="";ClearComposer();if(restore)Draft.Text=beforeEdit;}
                else ClearFilter();
                Draft.Focus();e.Handled=true;
            }
        },RoutingStrategies.Tunnel);
        DragDrop.SetAllowDrop(Workspace,true);
        Workspace.AddHandler(DragDrop.DragOverEvent,(_,e)=>{
            e.DragEffects=Composer.IsEnabled && e.DataTransfer.Contains(DataFormat.File)?DragDropEffects.Copy:DragDropEffects.None;
            e.Handled=true;
        });
        Workspace.AddHandler(DragDrop.DropEvent,(_,e)=>{
            if(Composer.IsEnabled && e.DataTransfer.TryGetFiles() is { } paths)
                Attach(paths.OfType<IStorageFile>().Select(f=>f.TryGetLocalPath()).OfType<string>().ToArray());
            e.Handled=true;
        });
        typingTimer.Tick+=(_,_)=>{Typing.Text="";typingTimer.Stop();};
    }
    private static async Task TypeAsync(MeowClient c,string channelId,bool active){
        try{await c.SendAsync("typing",new{channelId,active});}catch{}
    }
    private void OnTyping(JsonObject payload){
        if(payload.S("channelId")!=room||!ctx.Users.TryGetValue(payload.S("userId"),out var u))return;
        typingTimer.Stop();
        Typing.Text=payload.Flag("active")?u.S("name")+" is typing…":"";
        typingTimer.Start();
    }
    private void Attach(string[] paths){
        if(edit!=""||room==""||!Composer.IsEnabled)return;
        foreach(var path in paths){
            if(files.Count>=8){Notify("Attach up to eight files.");break;}
            if(File.Exists(path))files.Add(path);
        }
        UpdatePending();Draft.Focus();
    }
    private void Insert(string text){
        int pos=Math.Min(Draft.SelectionStart,Draft.SelectionEnd);
        if((Draft.Text??"").Length-Math.Abs(Draft.SelectionEnd-Draft.SelectionStart)+text.Length>4000){Notify("Messages can have up to 4,000 characters.");return;}
        Draft.SelectedText=text;Draft.CaretIndex=pos+text.Length;Draft.Focus();
    }
    internal void Compose(string id,bool editing){
        var message=ById("messages",id);
        if(message==null||message.S("channelId")!=room)return;
        if(edit!="")Draft.Text=beforeEdit;
        edit=reply="";
        if(editing){
            if(files.Count>0){Notify("Finish attaching files before editing a message.");return;}
            edit=id;beforeEdit=Draft.Text??"";Draft.Text=message.S("text");Draft.SelectAll();
        }else reply=id;
        UpdatePending();Draft.Focus();
    }
    private void UpdatePending(){
        Pending.Children.Clear();
        if(edit!=""||reply!=""){
            var msg=ById("messages",reply);
            string who=ctx.Users.TryGetValue(msg.S("authorId"),out var u)?u.S("name"):"message";
            Add(Pending,Btn((edit!=""?"Editing message":"Reply to "+who)+"   ×",()=>{
                if(edit!="")Draft.Text=beforeEdit;reply=edit="";UpdatePending();
            }),new(0,0,5,6));
        }
        foreach(var path in files){
            var b=Add(Pending,Btn(Path.GetFileName(path)+"   ×",()=>{files.Remove(path);UpdatePending();}),new(0,0,5,6));b.MaxWidth=250;
        }
    }
    private void ClearComposer(){
        reply=edit="";files.Clear();Pending.Children.Clear();Typing.Text="";typingTimer.Stop();
    }
    private void SendGif(string url)=>Act(()=>Send(url));
    private async Task Send(string? gif=null){
        if(sending||room==""||connection==null||!Composer.IsEnabled)return;
        if(gif!=null&&edit!="")throw new Exception("Finish editing before sending a GIF.");
        var c=connection;
        var channelId=room;
        var text=Draft.Text??"";
        if(gif==null&&text.Trim()==""&&files.Count==0&&edit=="")return;
        string? replyTo=reply==""?null:reply;
        string? temp=null;
        try{
            sending=true;Composer.IsEnabled=false;
            if(edit!="")await c.SendAsync("edit",new{id=edit,text});
            else{
                var attachments=new List<object>();
                string[] queue=files.ToArray();
                if(gif!=null){
                    queue=[];text=gif;
                    byte[]? bytes=null;
                    if(Regex.IsMatch(gif,@"\Ameow:(hello|yay|love|lol|nope|wow|sleep|gg)\z"))bytes=NativeContext.Resource("loops/"+gif[5..]+".gif");
                    else if(Regex.IsMatch(gif,@"\A/uploads/[0-9a-f]{48}\z"))bytes=await c.GetFileAsync(gif,12582912);
                    else if(!Uri.TryCreate(gif,UriKind.Absolute,out var target)||target.Scheme!="https")throw new InvalidDataException("Invalid GIF link.");
                    if(bytes!=null){
                        if(!bytes.AsSpan().StartsWith("GIF8"u8))throw new InvalidDataException("Invalid GIF.");
                        var folder=Directory.CreateTempSubdirectory("Meowcord-");
                        temp=Path.Combine(folder.FullName,gif.StartsWith("meow:")?gif[5..]+".gif":"favorite.gif");
                        await File.WriteAllBytesAsync(temp,bytes);queue=[temp];text="";
                    }
                }
                foreach(string path in queue){
                    var attachment=await c.UploadAsync(path);
                    attachments.Add(new{url=attachment.S("url")});
                }
                await c.SendAsync("send",new{channelId,text,replyTo,attachments});
            }
            _=TypeAsync(c,channelId,false);
            if(channelId==room&&connection==c){
                if(gif==null){Draft.Text=edit!=""?beforeEdit:"";ClearComposer();}
                else {reply="";UpdatePending();}
                Bottom();
            }
        }finally{
            if(temp!=null)try{File.Delete(temp);Directory.Delete(Path.GetDirectoryName(temp)!);}catch{}
            sending=false;
            if(c==connection){Composer.IsEnabled=room!=""&&MessageView.CanPost(ctx);Draft.Focus();}
        }
    }
    private void ClearFilter(){
        filter="";pinned=false;FilterBar.Children.Clear();DrawMessages(true);
    }
    private void Filter(bool pins){
        FilterBar.Children.Clear();filter="";pinned=pins;
        var bar=Add(FilterBar,new DockPanel(),new(0,9,0,2));
        DockPanel.SetDock(Add(bar,Tool("\uE711","Close",ClearFilter)),Dock.Right);
        if(pinned)Add(bar,Label("Pinned messages",16,Pink,true));
        else{
            Add(bar,Label("Search",14,Muted,true),new(2,0,12,0));
            var input=Add(bar,new TextBox{MaxLength=120});
            input.TextChanged+=(_,_)=>{filter=(input.Text??"").Trim();DrawMessages(true);};
            input.Focus();
        }
        DrawMessages(true);
    }
    private void NewThread()=>MessageView.NewThread(ctx,room);
    private bool AtEnd=>History.Extent.Height-History.Viewport.Height-History.Offset.Y<40;
    private void Bottom(){Visible(Unread,false);Dispatcher.UIThread.InvokeAsync(()=>History.ScrollToEnd(),DispatcherPriority.Loaded);}
    private static DateTime DateOf(JsonObject msg)=>DateTimeOffset.FromUnixTimeMilliseconds(msg["createdAt"]!.GetValue<long>()).LocalDateTime;
    internal void Jump(string id){
        var m=ById("messages",id);if(m==null){Notify("Message unavailable.");return;}
        if(m.S("channelId")!=room)SelectRoom(m.S("channelId"));
        filter="";pinned=false;FilterBar.Children.Clear();
        renderLimit=Math.Max(renderLimit,ctx.State.Rows("messages").SkipWhile(x=>x.S()!=id).Count(x=>x.S("channelId")==room));
        DrawMessages(false);
        if(rows.TryGetValue(id,out var row))Dispatcher.UIThread.InvokeAsync(()=>row.BringIntoView(),DispatcherPriority.Loaded);
    }
    private void DrawMessages(bool moved)
    {
        bool follow=AtEnd||moved;
        var offset=History.Offset.Y;
        var all=ctx.State.Rows("messages").Where(m=>m.S("channelId")==room&&(!pinned||m.Flag("pinned"))&&
            (filter==""||m.S("text").Contains(filter,StringComparison.OrdinalIgnoreCase)||
            m.Rows("attachments").Any(f=>f.S("name").Contains(filter,StringComparison.OrdinalIgnoreCase))||
            ctx.Users.TryGetValue(m.S("authorId"),out var author)&&author.S("name").Contains(filter,StringComparison.OrdinalIgnoreCase))).ToList();
        var latest=all.LastOrDefault().S();
        bool added=latest!=messageEnd;
        messageEnd=latest;
        // A reaction or another update can rebuild the row that just regained
        // keyboard focus. Keep typing in chat possible when that button goes away.
        if(TopSheet==null&&Messages.IsKeyboardFocusWithin&&Draft.IsVisible&&Draft.IsEnabled)
            Draft.Focus();
        rows.Clear();Messages.Children.Clear();
        Messages.VerticalAlignment=room==""||ctx.Channel.Flag("forum")?VerticalAlignment.Top:VerticalAlignment.Bottom;
        if(room==""){
            var pane=Add(Messages,new StackPanel{Margin=new(23,32,23,20)});
            Add(pane,Label("Friends",30,Ink,true));
            var info=Add(pane,Label("Add a friend by username or start a group conversation.",15,Muted),new(0,5,0,15));info.TextWrapping=TextWrapping.Wrap;
            var actions=Add(pane,new WrapPanel());
            Add(actions,Btn("Find friends",()=>Panels.Friends(ctx),true),new(0,0,8,8));
            Add(actions,Btn("New group DM",()=>Panels.NewGroup(ctx)),new(0,0,8,8));
            Add(actions,Btn("Create or join a server",()=>Panels.AddServer(ctx)),new(0,0,8,8));
            if(ctx.State.S("accountInvite")!="")Add(actions,Btn("Invite to Meowcord",AccountLink),new(0,0,8,8));
            foreach(var rel in ctx.State.Rows("relationships").Where(x=>x.S("status") is "friend" or "incoming")){
                if(!ctx.Users.TryGetValue(rel.S("userId"),out var friend))continue;
                bool incoming=rel.S("status")=="incoming";
                var item=Add(pane,new DockPanel(),new(0,10,0,0));
                DockPanel.SetDock(Add(item,Btn(incoming?"Review request":"Message",()=>{if(incoming)Panels.Friends(ctx);else ctx.Direct(friend.S());})),Dock.Right);
                Nav(item,Person(friend),()=>ctx.Profile(friend.S()));
            }
            History.ScrollToHome();return;
        }
        if(all.Count==0){
            var pane=Add(Messages,new StackPanel{Margin=new(23,32,23,22)});
            if(filter!=""||pinned){Add(pane,Label(pinned?"No pinned messages":"No messages found",20,Muted,true));return;}
            if(ctx.Channel.Flag("forum")){
                Add(pane,Label(NameOf(ctx.Channel),27,Ink,true));
                Add(pane,Btn("Create post",NewThread,true),new(0,12,0,16)).HorizontalAlignment=HorizontalAlignment.Left;
                foreach(var t in ctx.State.Rows("channels").Where(x=>x.S("parentId")==room).Reverse())
                    Nav(pane,t.S("name")+(t.Flag("archived")?"   ·   Archived":""),()=>SelectRoom(t.S()));
            }else{
                Add(pane,Label(server==""?"@":"#",49,Muted,true));
                Add(pane,Label(server==""?NameOf(ctx.Channel):"Welcome to #"+NameOf(ctx.Channel)+"!",25,Ink,true));
                Add(pane,Label("This is the start of the conversation.",15,Muted),new(0,7,0,16));
                if(ctx.Server.S("invite")!="")Add(pane,Btn("Invite to server",()=>Panels.Invite(ctx),true)).HorizontalAlignment=HorizontalAlignment.Left;
            }
            return;
        }
        if(all.Count>renderLimit){
            var anchor=all[all.Count-renderLimit].S();
            Add(Messages,Btn("Load earlier messages",()=>{
                renderLimit+=90;DrawMessages(false);
                if(rows.TryGetValue(anchor,out var el))Dispatcher.UIThread.InvokeAsync(()=>el.BringIntoView(),DispatcherPriority.Loaded);
            }));
        }
        JsonObject? prev=null;
        foreach(var m in all.TakeLast(renderLimit)){
            var when=DateOf(m);
            bool day=prev==null||DateOf(prev).Date!=when.Date;
            if(day){
                var stamp=Add(Messages,Label(when.Date==DateTime.Today?"Today":when.ToString("D"),12,Muted,true),new(0,14,0,12));
                stamp.HorizontalAlignment=HorizontalAlignment.Center;
            }
            bool compact=!day&&prev.S("authorId")==m.S("authorId")&&m.S("replyTo")==""&&(when-DateOf(prev!)).TotalMinutes<5;
            try{rows[m.S()]=Add(Messages,MessageView.Create(ctx,m,compact));}
            catch{Add(Messages,Label("Couldn’t display this message.",13,Muted));}
            prev=m;
        }
        if(follow)Bottom();
        else{History.Offset=new Vector(0,offset);if(added)Visible(Unread,true);}
    }
}
