using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Input;
using Avalonia.Interactivity;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Threading;

namespace Meowcord.Native;

public partial class Shell : Window
{
    internal static SolidColorBrush Paint(string hex) => new(Color.Parse(hex));
    internal static readonly IBrush Pink=Paint("#FFA4C7"), Ink=Paint("#F5F4FC"), Muted=Paint("#ADAABD"),
        Dark=Paint("#1D1C26"), Soft=Paint("#3B303E"), Clear=Brushes.Transparent;
    internal static TextBlock Label(string value,double size=14,IBrush? color=null,bool bold=false) =>
        new(){Text=value,FontSize=size,Foreground=color??Ink,FontWeight=bold?FontWeight.SemiBold:FontWeight.Normal,
            VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};
    private static Button Btn(object content,Action action,bool primary=false,string? tip=null) {
        var b=new Button{Content=content,VerticalAlignment=VerticalAlignment.Center};
        if(tip!=null) ToolTip.SetTip(b,tip);
        if(primary){b.Background=Pink;b.Foreground=Dark;}
        b.Click+=(_,_)=>action();return b;
    }

    // The Windows toolbar uses private glyphs from a Windows-only font.
    // Draw these at the same sizes without depending on the desktop font set.
    internal static Control Symbol(string glyph,IBrush color,double size=18) {
        var shape=glyph switch {
            "\uE80F"=>"M2,11 L12,3 L22,11 M5,9 V21 H10 V15 H14 V21 H19 V9",
            "\uE8FD"=>"M10,3 L6,21 M18,3 L14,21 M4,9 H21 M3,15 H20",
            "\uE76E"=>"M22,12 A10,10 0 1 1 2,12 A10,10 0 1 1 22,12 Z M8,9 V10 M16,9 V10 M8,14 Q12,19 16,14",
            "\uE72E"=>"M12,2 L21,6 V11 Q21,18 12,22 Q3,18 3,11 V6 Z M8,11 L11,14 L16,9",
            "\uE81C"=>"M3,12 H7 L10,4 L14,20 L17,12 H21",
            "\uE710"=>"M12,3 V21 M3,12 H21",
            "\uE9D2"=>"M3,19 V4 M3,19 H22 M8,15 V11 M13,15 V5 M18,15 V9",
            "\uE8C3"=>"M16,21 H6 Q3,21 3,18 V6 Q3,3 6,3 H18 Q21,3 21,6 V16 L16,21 V16 H21 M8,9 V10 M15,9 V10 M9,14 Q11,16 13,14",
            "\uE899"=>"M22,12 A10,10 0 1 1 2,12 A10,10 0 1 1 22,12 Z M8,9 V10 M16,9 V10 M8,14 Q12,19 16,14",
            "\uE724"=>"M2,10 L22,2 L14,22 L11,13 Z M11,13 L22,2",
            "\uE711"=>"M5,5 L19,19 M19,5 L5,19",
            "\uE713"=>"M10,2 H14 L15,5 L17,6 L20,5 L22,9 L20,11 V13 L22,15 L20,19 L17,18 L15,19 L14,22 H10 L9,19 L7,18 L4,19 L2,15 L4,13 V11 L2,9 L4,5 L7,6 L9,5 Z M16,12 A4,4 0 1 1 8,12 A4,4 0 1 1 16,12 Z",
            "\uE839"=>"M2,4 H22 V17 H2 Z M12,17 V21 M7,21 H17 M6,8 V12 M10,8 V12",
            "\uE716"=>"M14,8 A4,4 0 1 1 6,8 A4,4 0 1 1 14,8 M2,21 V19 Q2,15 6,15 H14 Q18,15 18,19 V21 M18,5 Q23,8 18,11 M20,15 Q23,16 23,21",
            "\uE721"=>"M17,10 A7,7 0 1 1 3,10 A7,7 0 1 1 17,10 M15,15 L22,22",
            "\uE718"=>"M14,3 L21,10 L18,11 L13,16 V20 L4,11 H8 L13,6 Z M8,16 L2,22",
            "\uE717"=>"M3,5 L6,2 L11,7 L8,10 Q10,14 14,16 L17,13 L22,18 L19,21 Q10,22 3,9 Z",
            "\uE8F2"=>"M3,3 H18 V14 H9 L5,18 V14 H3 Z M21,8 V18 H18 V22 L14,18 H11 M7,7 H14 M7,10 H11",
            "\uE8FA"=>"M13,8 A4,4 0 1 1 5,8 A4,4 0 1 1 13,8 M2,21 V19 Q2,15 6,15 H12 Q16,15 16,19 V21 M19,8 V14 M16,11 H22",
            "\uE72B"=>"M12,4 L4,12 L12,20 M4,12 H21",
            "\uE8BD"=>"M20,17 Q24,11 19,6 Q14,1 7,5 Q0,9 5,17 L3,21 L9,19 Q15,21 20,17 Z",
            "\uE767"=>"M3,9 H7 L12,4 V20 L7,15 H3 Z M16,8 Q20,12 16,16 M19,5 Q26,12 19,19",
            "\uE751"=>"M4,5 V12 Q4,15 7,15 H20 M15,10 L20,15 L15,20",
            _=>null
        };
        if(shape==null) return Label(glyph,size,color);
        return new Avalonia.Controls.Shapes.Path {
            Data=Geometry.Parse(shape),Stroke=color,StrokeThickness=1.75,Width=size,Height=size,
            StrokeJoin=PenLineJoin.Round,StrokeLineCap=PenLineCap.Round,
            Stretch=Stretch.Uniform,VerticalAlignment=VerticalAlignment.Center
        };
    }
    private static Button Tool(string glyph,string name,Action action,bool primary=false) {
        var b=Btn(Symbol(glyph,primary?Dark:Muted),action,primary,name);
        AutomationProperties.SetName(b,name);
        if(!primary){b.Background=Clear;b.Foreground=Muted;}
        b.Width=36;b.Height=36;b.Padding=new(0);return b;
    }
    private static T Add<T>(Panel panel,T item,Thickness? margin=null) where T:Control {
        if(margin.HasValue)item.Margin=margin.Value;
        panel.Children.Add(item);return item;
    }
    private static void Visible(Control el,bool on) => el.IsVisible=on;
    private async void Copy(string? value,Action<string> message) {
        try {
            if(Clipboard==null)throw new InvalidOperationException();
            await Clipboard.SetTextAsync(value??"");
            message("Copied to clipboard");
        }catch{message("Clipboard busy. Try again.");}
    }
    private readonly DispatcherTimer noticeTimer=new(){Interval=TimeSpan.FromSeconds(4)};
    private readonly CancellationTokenSource closing=new();
    private DesktopHost? host;
    private bool hostingBusy;
    private NativeContext ctx=null!;
    private MeowClient? connection;
    private Calls? calls;
    private string setup="",invite="",accountInvite="";
    private static readonly string SettingsFolder=Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.LocalApplicationData,Environment.SpecialFolderOption.DoNotVerify),"Meowcord","Native");
    private static readonly string LastServer=Path.Combine(SettingsFolder,"address.txt");
    private bool Remembered;
    private bool Active => Workspace.IsVisible && connection!=null;
    private Point? menuPosition;

    public Shell()
    {
        InitializeComponent();
        Title="Meowcord";
        if(Screens.Primary is { } monitor) {
            Width=Math.Min(Width,monitor.WorkingArea.Width/monitor.Scaling);
            Height=Math.Min(Height,monitor.WorkingArea.Height/monitor.Scaling-44);
        }
        SizeChanged+=(_,e)=>WelcomeBrand.Margin=e.NewSize.Width<880?new Thickness(20,25):new Thickness(36);
        AddHandler(PointerPressedEvent,(_,e)=>menuPosition=e.GetPosition(Sheets),RoutingStrategies.Tunnel);
        AddHandler(KeyDownEvent,(_,_)=>menuPosition=null,RoutingStrategies.Tunnel);
        using(var icon=new MemoryStream(NativeContext.Resource("Meowcord.ico")))
            Icon=new WindowIcon(icon);
        noticeTimer.Tick+=(_,_)=>{noticeTimer.Stop();Visible(Notice,false);};
        bool quitApproved=false;
        Closing+=(_,e)=>{
            if(hostingBusy){e.Cancel=true;Notify("Please wait for the hosting change to finish.");return;}
            if(TopSheet is { } current){e.Cancel=true;current.RequestClose(false);return;}
            if(!quitApproved&&host?.Running==true){
                e.Cancel=true;
                Act(async()=>{
                    if(!await ConfirmAsync("Closing Meowcord will stop the host for everyone. Minimize the window to stay online.","Stop hosting?","Quit Meowcord"))return;
                    quitApproved=true;Close();
                });
                return;
            }
            closing.Cancel();Disconnect();host?.Dispose();
        };
        if(NativeContext.Decode(NativeContext.Resource("banner.webp"),1600) is { } banner) {
            var background=new ImageBrush(banner){Stretch=Stretch.Fill};
            Landscape.Background=background;
            Landscape.SizeChanged+=(_,e)=>{
                // Keep the rooftop cat in frame as the sign-in panel gets narrower.
                var size=e.NewSize;
                if(size.Width<=0||size.Height<=0)return;
                double scale=Math.Max(size.Width/banner.Size.Width,size.Height/banner.Size.Height);
                double width=Math.Min(1,size.Width/(banner.Size.Width*scale));
                double height=Math.Min(1,size.Height/(banner.Size.Height*scale));
                double x=Math.Clamp(0.78-width*0.58,0,1-width);
                double y=Math.Clamp(0.43-height*0.5,0,1-height);
                background.SourceRect=new RelativeRect(x,y,width,height,RelativeUnit.Relative);
            };
            Closed+=(_,_)=>banner.Dispose();
        }
        WireChat();
        StartPage();
        if(DesktopHost.Installed && Environment.GetCommandLineArgs() is [_, "--host"])
            Loaded+=(_,_)=>Act(()=>StartHost(true));
    }
    internal void Notify(string text)
    {
        if(!Dispatcher.UIThread.CheckAccess()){Dispatcher.UIThread.Post(()=>Notify(text));return;}
        NoticeText.Text=text;Visible(Notice,true);noticeTimer.Stop();noticeTimer.Start();
    }
    internal async void Act(Func<Task> task)
    {
        try{await task();}catch(OperationCanceledException){if(!closing.IsCancellationRequested)Notify("The request was cancelled.");}
        catch(Exception ex){Notify(ex.Message);}
    }
    private void Page(string title,string hint)
    {
        Visible(Gate,true);Visible(Workspace,false);Title="Meowcord";
        Access.Children.Clear();
        Add(Access,Label(title,29,Ink,true));
        var note=Add(Access,Label(hint,15,Muted),new(0,6,0,15));note.TextWrapping=TextWrapping.Wrap;
    }
    private static TextBlock Caption(Panel panel,string title) => Add(panel,Label(title.ToUpperInvariant(),11.5,Muted,true),new(1,12,0,6));
    private TextBox Field(string title,string value="") {
        Caption(Access,title);return Add(Access,new TextBox{Text=value,MaxLength=1024});
    }
    private TextBox Secret(string title,int limit=128){
        Caption(Access,title);return Add(Access,new TextBox{PasswordChar='●',MaxLength=limit,Text=""});
    }
    private Button Forward(string text,Action action) {
        var b=Add(Access,Btn(text,action,true),new(0,21,0,6));b.Height=43;b.FontSize=16;b.IsDefault=true;return b;
    }
    private void Back(string text,Action action){
        var b=Add(Access,Btn(text,action),new(0,3,0,0));b.Background=Clear;b.Foreground=Pink;
    }
    private string LastAddress(){
        if(host?.Running==true)return DesktopHost.Local;
        try {if(File.Exists(LastServer))return File.ReadAllText(LastServer).Trim();}catch{}
        try {if(DesktopHost.Installed)return QuickTunnel.NamedOrigin;}catch{}
        return "";
    }
    private void StartPage()
    {
        Disconnect();
        Page("Welcome to Meowcord","Connect to your host or paste a private invite from a friend.");
        var address=Field("Server address or invite link",LastAddress());
        address.Watermark="https://chat.example.org";
        address.Loaded+=(_,_)=>{address.SelectAll();address.Focus();};
        Forward("Connect",()=>Act(()=>Connect(address.Text??"")));
        Back("About Meowcord  ·  "+App.VersionName,About);
        if(DesktopHost.Installed) {
            Add(Access,new Border{Height=1,Background=Paint("#40404C")},new(0,22,0,9));
            if(host?.Running==true){
                Caption(Access,host.Public==""?"Hosting on this PC":"Hosting over the internet");
                Add(Access,Btn("Open my host",()=>Act(()=>Connect(host.OwnerUrl(),true))));
                Back("Manage hosting",HostWindow);
            }else{
                Caption(Access,"Host on this computer");
                var hint=Add(Access,Label("Your accounts and chats stay on this PC. Keep Meowcord running while friends are connected.",13,Muted),new(0,2,0,13));
                hint.TextWrapping=TextWrapping.Wrap;
                if(QuickTunnel.Installed) Add(Access,Btn("Start internet host",()=>Act(()=>StartHost(true))),new(0,0,0,8));
                Add(Access,Btn("Start on this PC only",()=>Act(()=>StartHost(false))));
                Back("Connect to a running local host",()=>Act(()=>Connect(DesktopHost.Local)));
            }
        }
    }
    private void About(){
        var box=new StackPanel{Margin=new(20)};
        Add(box,Label("Meowcord for Linux   ·   "+App.VersionName,19,Pink,true));
        Caption(box,"Third-party notices");
        Add(box,new TextBox{Text=System.Text.Encoding.UTF8.GetString(NativeContext.Resource("NOTICES.txt")),
            IsReadOnly=true,Height=350,AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,FontSize=12});
        OpenSheet("About Meowcord",box,600);
    }
    private async Task StartHost(bool internet){
        if(hostingBusy)return;
        hostingBusy=true;Access.IsEnabled=false;
        host?.Dispose();
        var next=host=new DesktopHost();
        try {
            Page(internet?"Starting internet host…":"Starting local host…","Preparing your server. This may take a minute.");
            string url=await Task.Run(()=>{next.Start();if(internet)next.Share(closing.Token);return next.OwnerUrl();});
            await Connect(url,true);
        }catch{next.Dispose();host=null;StartPage();throw;}
        finally{hostingBusy=false;Access.IsEnabled=true;}
    }
    private void HostWindow()
    {
        if(host==null)return;
        var box=new StackPanel{Margin=new(24)};
        var dialog=OpenSheet("Hosting",box,464);
        var status=Add(box,Label("",18,Ink,true));
        void Status() => status.Text=!host.Running?"Host stopped":host.Public==""?"Hosting on this PC":host.LostConnection?"Internet connection lost":
            host.Link==DesktopHost.Reachability.Online?"Internet sharing is on":host.Link==DesktopHost.Reachability.Unreachable?"Address unreachable":"Checking public address…";
        Status();
        var timer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(2)};
        timer.Tick+=(_,_)=>Status();timer.Start();dialog.Closed+=(_,_)=>timer.Stop();
        string url=host.Public==""?DesktopHost.Local:host.Public;
        Caption(box,"Sign-in address");
        Add(box,new TextBox{Text=url,IsReadOnly=true});
        Add(box,Btn("Copy address",()=>Copy(url,m=>status.Text=m)),new(0,10,0,8));
        if(QuickTunnel.Installed)Add(box,Btn(host.Public==""?"Start internet sharing":"Stop sharing",()=>{
            dialog.Close();Act(async()=>{
                if(hostingBusy)return;
                try{hostingBusy=true;await Task.Run(()=>{if(host.Public=="")host.Share(closing.Token);else host.Unshare();});
                    if(!Active)StartPage();Notify(host.Public==""?"Local hosting only":"Internet sharing started.");}
                finally{hostingBusy=false;}
            });
        }),new(0,0,0,8));
        Add(box,Btn("Stop host",async()=>{
            if(hostingBusy||!await ConfirmAsync("Disconnect everyone and stop the host?","Stop hosting","Stop host"))return;
            dialog.Close();Disconnect();host.Dispose();host=null;StartPage();
        }));
    }
    private static string Parameter(Uri uri,string name)
    {
        foreach(string s in new[]{uri.Fragment.TrimStart('#'),uri.Query.TrimStart('?')})
            foreach(var part in s.Split('&'))if(part.StartsWith(name+"=",StringComparison.Ordinal))
                return Uri.UnescapeDataString(part[(name.Length+1)..]);
        return "";
    }
    private async Task Connect(string input,bool owned=false)
    {
        input=input.Trim();
        if(!input.Contains("://"))input="https://"+input;
        if(!Uri.TryCreate(input,UriKind.Absolute,out var url)||url.UserInfo!=""||url.AbsolutePath!="/")
            throw new ArgumentException("Paste the HTTPS address or a Meowcord invitation.");
        var c=new MeowClient(new Uri(url.GetLeftPart(UriPartial.Authority)));
        Access.IsEnabled=false;
        try{
            setup=owned?Parameter(url,"setup"):"";
            accountInvite=Parameter(url,"account");invite=accountInvite==""?Parameter(url,"invite"):"";
            Remembered=c.Restore();
            var session=await c.SessionAsync();
            if(!session.ContainsKey("setupRequired"))throw new InvalidDataException("This address did not return a Meowcord session.");
            connection=c;
            ctx=new NativeContext(this,c);
            if(session["account"]!=null)StartChat();
            else Login(session.Flag("setupRequired")||invite!=""||accountInvite!=""?"register":"login",session.Flag("setupRequired"));
        }catch{c.Dispose();throw;}
        finally{Access.IsEnabled=true;}
    }
    private void Login(string mode,bool first=false)
    {
        var c=ctx.Client;
        bool create=mode=="register",recover=mode=="recover";
        Page(first?"Set up your host":create?"Create your account":recover?"Reset password":"Welcome back",ctx.Origin);
        if(create&&accountInvite!=""){
            var hint=Add(Access,Label("Account only. You won’t join any servers.",14,Pink));hint.TextWrapping=TextWrapping.Wrap;
        }
        var invitation=create&&!first?Field("Private invite link or code",accountInvite!=""?ctx.Origin+"/#account="+accountInvite:invite):null;
        var setupBox=first&&setup==""?Secret("Setup key",1024):null;
        var username=Field("Username");username.MaxLength=25;
        var name=create?Field("Display name (optional)"):null;
        var key=recover?Secret("Recovery key",512):null;
        var password=Secret(create||recover?"Password  ·  12–128 characters":"Password");
        var confirm=create||recover?Secret("Confirm password"):null;
        var save=Add(Access,new CheckBox{Content="Keep me signed in on this PC",IsChecked=Remembered},new(0,15,0,0));
        username.Loaded+=(_,_)=>username.Focus();
        Forward(first?"Create owner account":create?"Create account":recover?"Reset password":"Sign in",()=>Act(async()=>{
            if(confirm!=null&&password.Text!=confirm.Text)throw new Exception("Passwords don’t match.");
            var user=(username.Text??"").Trim().TrimStart('@');
            var token=invitation?.Text?.Trim()??"";
            if(Uri.TryCreate(token,UriKind.Absolute,out var provided)&&provided.GetLeftPart(UriPartial.Authority)!=ctx.Origin)
                throw new Exception("That invite belongs to another host. Connect using the full invitation.");
            var account=token.Contains("#account=");
            object body=mode switch {
                "register"=>new {username=user,name=name?.Text?.Trim(),password=password.Text,
                    setupKey=setupBox?.Text??setup,invite=account?"":token,accountInvite=account?token:""},
                "recover"=>new {username=user,newPassword=password.Text,recoveryKey=key!.Text?.Trim()??""},
                _=>new {username=user,password=password.Text}
            };
            Access.IsEnabled=false;
            try{
                var result=await c.AuthAsync(mode,body);
                if(save.IsChecked==true){
                    if(!c.Remember())Notify("Session could not be saved.");
                    try{Directory.CreateDirectory(SettingsFolder);File.WriteAllText(LastServer,ctx.Origin);}catch{}
                }else c.Forget();
                setup=accountInvite="";
                if(create)invite="";
                if(result.S("recoveryKey") is {Length:>0} recovery){
                    Page("Save your recovery key","You’ll need this key to reset your password. It’s shown only once. Store it somewhere private.");
                    Add(Access,new TextBox{IsReadOnly=true,Text=recovery,TextWrapping=TextWrapping.Wrap,FontFamily=new("monospace")});
                    Add(Access,Btn("Copy recovery key",()=>Copy(recovery,Notify)),new(0,10,0,0));
                    Forward("I’ve saved it  ·  Continue",StartChat);
                }else StartChat();
            }finally{Access.IsEnabled=true;}
        }));
        if(!first){
            Back(create||recover?"Back to sign in":"Create account",()=>Login(create||recover?"login":"register"));
            if(mode=="login")Back("Forgot password?",()=>Login("recover"));
        }
        Back("Change host",StartPage);
    }
    private void Disconnect()
    {
        CloseAllSheets();
        calls?.Dispose();calls=null;
        var old=connection;connection=null;old?.Dispose();
        ClearChat();
    }
    internal void SignOut()=>Act(async()=>{
        var c=connection;
        if(c==null)return;
        c.Forget();
        try{await c.AuthAsync("logout",new{});}
        catch{Notify("Signed out on this PC. Couldn’t contact the host to revoke the session.");}
        if(c==connection)StartPage();
    });
}
