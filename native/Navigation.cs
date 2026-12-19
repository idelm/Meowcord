using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;

namespace Meowcord.Native;

public partial class Shell
{
    private string room="",server="",lastServer="";
    private bool initial,memberList=true;
    private readonly Dictionary<string,int> unread=new();
    private readonly Dictionary<string,string> drafts=new();
    private readonly HashSet<string> known=new();
    private IEnumerable<JsonObject> RoomsFor(string serverId)=>ctx.State.Rows("channels").Where(c=>c.S("serverId")==serverId);
    private JsonObject? ById(string key,string id)=>ctx.State.Rows(key).FirstOrDefault(x=>x.S()==id);
    private string NameOf(JsonObject item){
        if(item.S("name")!="")return item.S("name");
        var names=item.Ids().Where(id=>id!=ctx.Me.S()).Select(id=>ctx.Users.TryGetValue(id,out var u)?u.S("name"):"Member");
        return names.Any()?string.Join(", ",names):"Saved messages";
    }
    private void StartChat(){
        Access.Children.Clear();
        Visible(Gate,false);Visible(Workspace,true);Visible(Connectivity,true);
        var c=ctx.Client;
        initial=true;
        calls=new Calls(ctx);
        calls.Changed+=()=>Dispatcher.InvokeAsync(()=>{if(c==connection&&ctx.Me.S()!="")Navigation();});
        c.ConnectionChanged+=online=>Dispatcher.InvokeAsync(()=>{
            if(c==connection)Visible(Connectivity,!online);
        });
        c.Received+=(name,payload)=>Dispatcher.InvokeAsync(()=>{
            if(c!=connection)return;
            switch(name){
                case "sessionExpired": StartPage();Notify("Your session ended. Please sign in again.");return;
                case "state":
                    ctx.State=payload;
                    ctx.Users=payload.Rows("users").ToDictionary(x=>x.S());
                    if(!ctx.Users.TryGetValue(payload.S("meId"),out var me))return;
                    ctx.Me=me;
                    foreach(var msg in payload.Rows("messages")){
                        if(known.Add(msg.S())&&!initial&&msg.S("channelId")!=room&&msg.S("authorId")!=me.S()){
                            string ch=msg.S("channelId");
                            unread[ch]=unread.GetValueOrDefault(ch)+1;
                        }
                    }
                    if(initial){
                        initial=false;
                        SelectRoom(payload.Rows("channels").FirstOrDefault(x=>x.S("type")=="text"&&x.S("parentId")=="").S());
                        var join=invite;invite="";
                        if(join!="")Act(async()=>{var ack=await c.SendAsync("join",new {invite=join});if(c==connection)SelectRoom(ack.S("channelId"));});
                    }
                    else if(room!=""&&ById("channels",room)==null)SelectServer(server);
                    else Refresh(false);
                    break;
                case "voiceUpdates":
                    ctx.State["voice"]=payload["voice"]?.DeepClone();
                    if(!initial)Navigation();
                    break;
                case "typing": OnTyping(payload);break;
            }
            calls?.Received(name,payload);
        });
        Act(()=>c.StartAsync());
    }
    private void ClearChat(){
        room=server=lastServer=invite=setup=accountInvite="";
        unread.Clear();drafts.Clear();known.Clear();
        foreach(var panel in new Panel[]{Rail,HostTools,Members,Rooms,AccountBar,SideTop,Messages,Header,FilterBar,Pending})
            panel.Children.Clear();
        ClearComposer();rows.Clear();Draft.Text="";filter="";pinned=false;messageEnd=beforeEdit="";
        ctx=null!;
    }
    internal void SelectServer(string id){
        if(ById("servers",id)==null)id="";
        server=id;
        var next=id==""?"":RoomsFor(id).FirstOrDefault(c=>c.S("type")=="text"&&c.S("parentId")=="").S();
        SelectRoom(next,id);
    }
    internal void SelectRoom(string id,string fallback="")
    {
        var channel=ById("channels",id);
        if(channel?.S("type")=="voice"){Call(id);return;}
        if(id!=""&&channel==null)return;
        if(room!=""&&edit=="")drafts[room]=Draft.Text;
        ClearComposer();
        room=id;server=channel==null?fallback:channel.S("serverId");
        if(server!="")lastServer=server;
        unread.Remove(room);
        filter="";pinned=false;FilterBar.Children.Clear();renderLimit=90;
        Draft.Text=drafts.GetValueOrDefault(room,"");Draft.CaretIndex=Draft.Text.Length;
        Refresh(true);
        Draft.Focus();
    }
    private void Call(string id)=>Act(async()=>{if(calls!=null)await calls.JoinAsync(id);});
    private void Refresh(bool moved){
        ctx.Channel=ById("channels",room)??new();
        ctx.Server=ById("servers",server);
        if(ctx.Server==null)server="";
        Title=(unread.Values.Sum()>0?"("+unread.Values.Sum()+") ":"")+(room==""?"Friends":NameOf(ctx.Channel))+" · Meowcord";
        Navigation();DrawHeader();DrawMessages(moved);
        bool can=room!=""&&MessageView.CanPost(ctx)&&!ctx.Channel.Flag("forum");
        Visible(Composer,room!=""&&!ctx.Channel.Flag("forum"));
        Composer.IsEnabled=can&&!sending;
        Placeholder.Text=can?"Message "+(server==""?"":"#")+NameOf(ctx.Channel):"You can’t post here";
        Placeholder.Visibility=Draft.Text.Length==0?Visibility.Visible:Visibility.Collapsed;
        ShowMembers();
    }
    private Button Nav(Panel parent, object text,Action click,bool selected=false){
        var b=Add(parent,Btn(text,click),new(0,1,0,1));
        b.Background=selected?Soft:Clear;b.Foreground=selected?Pink:Muted;
        b.HorizontalContentAlignment=HorizontalAlignment.Left;b.Padding=new(10,8,7,8);
        return b;
    }
    private void Navigation(){
        foreach(var p in new Panel[]{Rail,HostTools,SideTop,Rooms,AccountBar,Members})p.Children.Clear();
        var idServer=ctx.Server??ById("servers",lastServer)??ctx.State.Rows("servers").FirstOrDefault();
        var identities=Add(HostTools,new StackPanel{VerticalAlignment=VerticalAlignment.Center});
        if(ctx.State.S("accountInvite")!=""){
            var button=Add(identities,Btn("＋ Invite",AccountLink,false,"Invite to Meowcord without joining a server"));
            button.Foreground=Pink;button.Background=Soft;button.Padding=new(11,4,11,4);button.FontSize=13;
        }
        if(idServer!=null){
            var key=idServer.S();
            var b=Add(identities,Btn("ID "+key[..Math.Min(8,key.Length)],()=>Copy(key,Notify),false,idServer.S("name")+" · Copy server ID"));
            b.Background=Clear;b.FontFamily=new("Consolas");b.Foreground=Muted;b.FontSize=11;b.Padding=new(2,2,2,2);
        }
        void ServerButton(string text,string name,Action click,bool current=false){
            var b=Add(Rail,Btn(text,click,current,name),new(0,0,0,10));b.Height=50;b.Padding=new(0);b.FontSize=21;
            if(!current)b.Background=Paint("#2D2D39");
        }
        ServerButton("\uE8BD","Friends and direct messages",()=>SelectServer(""),server=="");
        ((Button)Rail.Children[0]).FontFamily=new("Segoe Fluent Icons, Segoe MDL2 Assets");
        Add(Rail,new Border{Height=1,Background=Paint("#363643")},new(9,0,9,10));
        foreach(var s in ctx.State.Rows("servers")){
            var title=s.S("name");
            int count=RoomsFor(s.S()).Sum(r=>unread.GetValueOrDefault(r.S()));
            ServerButton(count>0?count.ToString():System.Globalization.StringInfo.GetNextTextElement(title).ToUpperInvariant(),
                title,()=>SelectServer(s.S()),server==s.S());
        }
        ServerButton("＋","Create or join a server",()=>Panels.AddServer(ctx));
        if(server==""){
            Nav(SideTop,"   Friends",()=>SelectServer(""),room=="");
            Nav(SideTop,"＋ New group DM",()=>Panels.NewGroup(ctx));
            Nav(SideTop,"＋ Add a friend",()=>Panels.Friends(ctx));
            Caption(Rooms,"   Direct messages");
            foreach(var dm in RoomsFor("").Where(x=>x.S("type")=="dm")){
                var other=dm.Ids().FirstOrDefault(id=>id!=ctx.Me.S());
                var row=new DockPanel();
                if(!dm.Flag("group")&&other!=null&&ctx.Users.TryGetValue(other,out var person))Add(row,Portrait(person,30),new(0,0,10,0));
                if(unread.ContainsKey(dm.S()))DockPanel.SetDock(Add(row,Label(unread[dm.S()].ToString(),13,Pink)),Dock.Right);
                Add(row,Label(NameOf(dm),14,room==dm.S()?Pink:Ink,true));
                Nav(Rooms,row,()=>SelectRoom(dm.S()),dm.S()==room);
            }
        }else if(ctx.Server is JsonObject s){
            var banner=new DockPanel();
            DockPanel.SetDock(Add(banner,Label("⌄",19,Pink)),Dock.Right);
            Add(banner,Label(s.S("name"),19,Ink,true));
            Button? menu=null;
            menu=Nav(SideTop,banner,()=>{
                var options=new List<(string,Action?)>();
                if(s.S("invite")!="")options.Add(("Invite to server",()=>Panels.Invite(ctx)));
                options.Add(("Server settings",()=>Panels.ServerSettings(ctx)));
                if(s.S("ownerId")==ctx.Me.S())options.Add(("Create channel",()=>Panels.AddChannel(ctx)));
                options.Add(("",null));
                options.Add(("Copy server ID",()=>Copy(s.S(),Notify)));
                Menu(menu,options.ToArray());
            });
            menu.HorizontalContentAlignment=HorizontalAlignment.Stretch;menu.Background=Paint("#45354F");menu.Padding=new(12,16,12,16);menu.ToolTip="Server menu";
            if(s.S("invite")!="") {
                var b=Nav(SideTop,"＋ Invite to server",()=>Panels.Invite(ctx));b.Foreground=Pink;b.ToolTip="Register and join "+s.S("name");
            }
            var list=RoomsFor(server).ToList();
            foreach(var group in list.Where(c=>c.S("parentId")=="").GroupBy(c=>c.S("category"))){
                var bar=Add(Rooms,new DockPanel(),new(10,10,0,1));
                if(s.S("ownerId")==ctx.Me.S())DockPanel.SetDock(Add(bar,Tool("\uE710","Create channel",()=>Panels.AddChannel(ctx))),Dock.Right);
                Add(bar,Label(group.Key.ToUpperInvariant(),11.5,Muted,true));
                void Row(JsonObject c){
                    bool voice=c.S("type")=="voice";
                    var row=new DockPanel();
                    int count=unread.GetValueOrDefault(c.S());
                    if(count>0)DockPanel.SetDock(Add(row,Label(count.ToString(),13,Pink,true)),Dock.Right);
                    string icon=voice?"\uE767":c.Flag("forum")?"\uE8BD":c.S("parentId")!=""?"\uE751":"#";
                    var symbol=Add(row,Label(icon,voice?16:18,c.S()==room?Pink:Muted),new(c.S("parentId")==""?0:14,0,10,0));
                    if(icon!="#")symbol.FontFamily=new("Segoe Fluent Icons, Segoe MDL2 Assets");
                    Add(row,Label(c.S("name"),15,c.S()==room?Pink:count>0?Ink:Muted,count>0||c.S()==room));
                    var r=Nav(Rooms,row,()=>SelectRoom(c.S()),room==c.S()||calls?.ChannelId==c.S());
                    r.HorizontalContentAlignment=HorizontalAlignment.Stretch;
                    r.ToolTip=voice?"Join voice · "+c.S("name"):c.S("name");
                    if(s.S("ownerId")==ctx.Me.S()&&c.S("parentId")==""){
                        void EditMenu(FrameworkElement? target)=>Menu(target,("Edit channel",()=>Panels.EditChannel(ctx,c.S())));
                        r.MouseRightButtonUp+=(_,e)=>{e.Handled=true;EditMenu(null);};
                        r.PreviewKeyDown+=(_,e)=>{
                            if(e.Key!=Key.Apps&&!(e.Key==Key.F10&&Keyboard.Modifiers==ModifierKeys.Shift))return;
                            e.Handled=true;EditMenu(r);
                        };
                    }
                    foreach(var v in ctx.State.Rows("voice").Where(x=>x.S("channelId")==c.S()))
                        if(ctx.Users.TryGetValue(v.S("userId"),out var member))
                            Add(Rooms,Label(member.S("name")+(v.Flag("muted")?"  · muted":""),13,v.Flag("speaking")?Paint("#67DEAB"):Muted),new(37,1,0,4));
                }
                foreach(var ch in group){
                    Row(ch);
                    foreach(var child in list.Where(c=>c.S("parentId")==ch.S()&&(!c.Flag("archived")||room==c.S())))Row(child);
                }
            }
        }
        if(calls!=null)DockPanel.SetDock(Add(AccountBar,calls.Controls),Dock.Top);
        DockPanel.SetDock(Add(AccountBar,Tool("\uE713","Settings",async()=>{
            var current=ctx;
            bool previews=current.ShowPreviews;
            await Panels.Settings(current);
            // Profile changes arrive via state updates. Only local preview
            // changes need a redraw, so Cancel keeps focus on the gear.
            if(connection!=null&&ctx==current&&previews!=current.ShowPreviews)DrawMessages(false);
        })),Dock.Right);
        if(host?.Running==true)DockPanel.SetDock(Add(AccountBar,Tool("\uE839","Manage hosting",HostWindow)),Dock.Right);
        var me=Person(ctx.Me);Nav(AccountBar,me,()=>ctx.Profile(ctx.Me.S())).Padding=new(1,2,1,2);
        var members=(ctx.Server??ctx.Channel).Ids().Where(ctx.Users.ContainsKey).Select(id=>ctx.Users[id]).OrderBy(u=>u.S("name"));
        foreach(var offline in new[]{false,true}){
            var group=members.Where(u=>(u.S("status")=="offline")==offline).ToList();
            if(group.Count==0)continue;
            Add(Members,Label((offline?"OFFLINE":"ONLINE")+"  —  "+group.Count,11.5,Muted,true),new(11,12,0,9));
            foreach(var u in group){
                var row=Nav(Members,Person(u),()=>ctx.Profile(u.S()));
                if(offline)row.Opacity=.62;
            }
        }
    }
    private Grid Portrait(JsonObject user,int size){
        var grid=new Grid{Width=size,Height=size};
        Add(grid,ctx.Avatar(user,size));
        var color=user.S("status") switch {"online"=>"#53CC96","idle"=>"#F9C263","dnd"=>"#F26D83",_=>"#858293"};
        Add(grid,new Border{Background=Paint(color),BorderBrush=Dark,BorderThickness=new(2),CornerRadius=new(10),
            HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Bottom,Width=13,Height=13},new(0,0,-1,-1));
        return grid;
    }
    private DockPanel Person(JsonObject user){
        var row=new DockPanel();
        Add(row,Portrait(user,36),new(0,0,10,0));
        var stack=Add(row,new StackPanel{VerticalAlignment=VerticalAlignment.Center});
        var color=user.S("color");Brush brush=Ink;
        if(System.Text.RegularExpressions.Regex.IsMatch(color,"^#[0-9a-fA-F]{6}$"))brush=Paint(color);
        Add(stack,Label(user.S("name")+(user.S()==ctx.Server.S("ownerId")?"  ♛":""),14,brush,true));
        var note=user.S("activity");
        if(user.S()==ctx.Me.S()&&note=="")note=user.S("status") switch {"offline"=>"Invisible","dnd"=>"Do not disturb","idle"=>"Idle",_=>"Online"};
        if(note!="")Add(stack,Label(note,12,Muted));
        return row;
    }
    private void ShowMembers()=>Visible(MemberBar,memberList&&ActualWidth>=1070&&room!=""&&(server!=""||ctx.Channel.Flag("group")));
    private void DrawHeader(){
        Header.Children.Clear();
        void Right(FrameworkElement el)=>DockPanel.SetDock(Add(Header,el),Dock.Right);
        if(room!=""){
            if(server!=""||ctx.Channel.Flag("group"))Right(Tool("\uE716","Members",()=>{
                if(ActualWidth<1070){
                    var copy=new StackPanel{Margin=new(12)};
                    foreach(var id in (ctx.Server??ctx.Channel).Ids().Where(ctx.Users.ContainsKey))
                        Nav(copy,Person(ctx.Users[id]),()=>ctx.Profile(id));
                    OpenSheet("Members",copy,332);
                }
                else {memberList=!memberList;ShowMembers();}
            }));
            Right(Tool("\uE721","Search in conversation",()=>Filter(false)));
            Right(Tool("\uE718","Pinned messages",()=>Filter(true)));
            if(server==""){
                if(ctx.Channel.Flag("group"))Right(Tool("\uE713","Group settings",()=>Panels.GroupSettings(ctx)));
                Right(Tool("\uE717","Join voice call",()=>Call(room)));
            }else if(ctx.Channel.S("parentId")==""){
                if(ctx.Channel.Flag("forum")||MessageView.CanPost(ctx))Right(Tool("\uE8F2","Create thread or post",NewThread));
                if(ctx.Server.S("invite")!="")Right(Tool("\uE8FA","Invite to this server",()=>Panels.Invite(ctx)));
            }else{
                var c=ctx.Channel;
                Right(Tool("\uE72B","Return to parent",()=>SelectRoom(c.S("parentId"))));
                if(c.S("ownerId")==ctx.Me.S()||MessageView.CanManage(ctx))Right(Btn(c.Flag("archived")?"Reopen":"Archive",()=>
                    Act(()=>ctx.Client.SendAsync("editThread",new{id=c.S(),archived=!c.Flag("archived")}))));
            }
        }else Right(Btn("Add friend",()=>Panels.Friends(ctx),true));
        var title=room==""?"Friends":(server==""?"":"#   ")+NameOf(ctx.Channel);
        Add(Header,Label(title,18,Ink,true),new(0,0,18,0));
        Add(Header,Label(ctx.Channel.S("topic"),13,Muted));
    }
    private void AccountLink(){
        var panel=new StackPanel{Margin=new(24)};
        var note=Add(panel,Label("Anyone with this private link can create an account. They start on Friends without joining any servers.",15,Muted),new(0,12,0,14));
        note.TextWrapping=TextWrapping.Wrap;
        var origin=ctx.State.S("publicUrl");
        if(origin==""){origin=ctx.Origin;Add(panel,Label("Local only. Start internet sharing first.",13,Pink),new(0,0,0,10));}
        string Url()=>origin+"/#account="+ctx.State.S("accountInvite");
        var field=Add(panel,new TextBox{Text=Url(),IsReadOnly=true});
        var result=Label("",13,Pink);
        Add(panel,Btn("Copy account invite",()=>Copy(field.Text,t=>result.Text=t),true),new(0,12,0,8));
        Add(panel,Btn("Reset account link",()=>Act(async()=>{
            if(!await ConfirmAsync("Existing accounts will stay. Disable the previous account invite?","Replace link","Replace link"))return;
            await ctx.Client.SendAsync("rotateAccountInvite",new{});field.Text=Url();result.Text="Link replaced.";
        })));
        Add(panel,result,new(0,8,0,0));OpenSheet("Invite to Meowcord",panel,464);
    }
}
