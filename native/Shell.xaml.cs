using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace Meowcord.Native;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        if(e.Args is ["--check"] or ["--check-connector"]){
            int result=1;
            try{
                if(e.Args[0]=="--check-connector"){
                    var exe=Path.Combine(AppContext.BaseDirectory,"runtime","cloudflared.exe");
                    if(QuickTunnel.VerifyConnector(exe)&&!QuickTunnel.VerifyConnector(Environment.ProcessPath!))result=0;
                }else if(string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MEOWCORD_DATA")))result=2;
                else{
                    using var host=new DesktopHost();
                    host.Start();host.OwnerUrl();result=0;
                }
            }catch{result=1;}
            Shutdown(result);return;
        }
        base.OnStartup(e);
        if(MainWindow==null)new Shell().Show();
    }
}

public partial class Shell : Window
{
    internal static SolidColorBrush Paint(string hex) {
        var brush=new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));brush.Freeze();return brush;
    }
    internal static readonly Brush Pink=Paint("#FFA4C7"), Ink=Paint("#F5F4FC"), Muted=Paint("#ADAABD"),
        Dark=Paint("#1D1C26"), Soft=Paint("#3B303E"), Clear=Brushes.Transparent;
    internal static TextBlock Label(string value,double size=14,Brush? color=null,bool bold=false) =>
        new(){Text=value,FontSize=size,Foreground=color??Ink,FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal,
            VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};
    private static Button Btn(object content,Action action,bool primary=false,string? tip=null) {
        var b=new Button{Content=content,ToolTip=tip,VerticalAlignment=VerticalAlignment.Center};
        if(primary){b.Background=Pink;b.Foreground=Dark;}
        b.Click+=(_,_)=>action();return b;
    }
    private static Button Tool(string glyph,string name,Action action,bool primary=false) {
        var b=Btn(glyph,action,primary,name);
        System.Windows.Automation.AutomationProperties.SetName(b,name);
        if(!primary){b.Background=Clear;b.Foreground=Muted;}
        b.FontFamily=new("Segoe Fluent Icons, Segoe MDL2 Assets");
        b.FontSize=18;b.Width=36;b.Height=36;b.Padding=new(0);return b;
    }
    private static T Add<T>(Panel panel,T item,Thickness? margin=null) where T:FrameworkElement {
        if(margin.HasValue)item.Margin=margin.Value;
        panel.Children.Add(item);return item;
    }
    private static void Visible(UIElement el,bool on) => el.Visibility=on?Visibility.Visible:Visibility.Collapsed;
    private static void Copy(string value,Action<string> message) {
        try {Clipboard.SetText(value);message("Copied to clipboard");}catch{message("Clipboard busy. Try again.");}
    }
    private readonly DispatcherTimer noticeTimer=new(){Interval=TimeSpan.FromSeconds(4)};
    private readonly CancellationTokenSource closing=new();
    private DesktopHost? host;
    private bool hostingBusy;
    private NativeContext ctx=null!;
    private MeowClient? connection;
    private Calls? calls;
    private string setup="",invite="",accountInvite="";
    private static readonly string SettingsFolder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Meowcord","Native");
    private static readonly string LastServer=Path.Combine(SettingsFolder,"address.txt");
    private bool Remembered;
    private bool Active => Workspace.IsVisible && connection!=null;
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle,int attribute,ref int value,int size);

    public Shell()
    {
        InitializeComponent();
        Width=Math.Min(Width,SystemParameters.WorkArea.Width);
        Height=Math.Min(Height,SystemParameters.WorkArea.Height);
        SourceInitialized+=(_,_)=>{int yes=1;DwmSetWindowAttribute(new WindowInteropHelper(this).Handle,20,ref yes,4);};
        noticeTimer.Tick+=(_,_)=>{noticeTimer.Stop();Visible(Notice,false);};
        Closing+=(_,e)=>{
            if(hostingBusy){e.Cancel=true;Notify("Please wait for the hosting change to finish.");return;}
            if(host?.Running==true && MessageBox.Show(this,"Closing Meowcord will stop the host for everyone. Keep the window minimized to stay online. Quit anyway?",
                "Stop hosting?",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes){e.Cancel=true;return;}
            closing.Cancel();Disconnect();host?.Dispose();
        };
        try {Landscape.ImageSource=NativeContext.Decode(NativeContext.Resource("banner.webp"),1600);}catch{}
        WireChat();
        StartPage();
        if(DesktopHost.Installed && Environment.GetCommandLineArgs() is [_, "--host"])
            Loaded+=(_,_)=>Act(()=>StartHost(true));
    }
    internal void Notify(string text)
    {
        if(!Dispatcher.CheckAccess()){Dispatcher.InvokeAsync(()=>Notify(text));return;}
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
    private PasswordBox Secret(string title,int limit=128){
        Caption(Access,title);return Add(Access,new PasswordBox{MaxLength=limit});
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
        address.ToolTip="https://chat.example.org";
        address.SelectAll();address.Focus();
        Forward("Connect",()=>Act(()=>Connect(address.Text)));
        Back("About Meowcord  ·  2.2",About);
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
        Add(box,Label("Meowcord for Windows   ·   2.2.0",19,Pink,true));
        Caption(box,"Third-party notices");
        Add(box,new TextBox{Text=System.Text.Encoding.UTF8.GetString(NativeContext.Resource("NOTICES.txt")),
            IsReadOnly=true,Height=350,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,TextWrapping=TextWrapping.Wrap,FontSize=12});
        Modal("About Meowcord",box,600).ShowDialog();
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
        var dialog=Modal("Hosting",box);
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
        Add(box,Btn("Stop host",()=>{
            if(hostingBusy||MessageBox.Show(dialog,"Disconnect everyone and stop the host?","Meowcord",MessageBoxButton.YesNo)!=MessageBoxResult.Yes)return;
            dialog.Close();Disconnect();host.Dispose();host=null;StartPage();
        }));
        dialog.ShowDialog();
    }
    private Window Modal(string title,FrameworkElement child,double width=464)=> new(){
        Title=title,Owner=this,Background=Paint("#25252F"),Foreground=Ink,Width=width,SizeToContent=SizeToContent.Height,
        MaxHeight=Math.Max(500,ActualHeight-60),ResizeMode=ResizeMode.NoResize,WindowStartupLocation=WindowStartupLocation.CenterOwner,
        Content=child,ShowInTaskbar=false,FontFamily=FontFamily,FontSize=14,Icon=Icon
    };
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
        username.Focus();
        Forward(first?"Create owner account":create?"Create account":recover?"Reset password":"Sign in",()=>Act(async()=>{
            if(confirm!=null&&password.Password!=confirm.Password)throw new Exception("Passwords don’t match.");
            var user=username.Text.Trim().TrimStart('@');
            var token=invitation?.Text.Trim()??"";
            if(Uri.TryCreate(token,UriKind.Absolute,out var provided)&&provided.GetLeftPart(UriPartial.Authority)!=ctx.Origin)
                throw new Exception("That invite belongs to another host. Connect using the full invitation.");
            var account=token.Contains("#account=");
            object body=mode switch {
                "register"=>new {username=user,name=name?.Text.Trim(),password=password.Password,
                    setupKey=setupBox?.Password??setup,invite=account?"":token,accountInvite=account?token:""},
                "recover"=>new {username=user,newPassword=password.Password,recoveryKey=key!.Password.Trim()},
                _=>new {username=user,password=password.Password}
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
                    Add(Access,new TextBox{IsReadOnly=true,Text=recovery,TextWrapping=TextWrapping.Wrap,FontFamily=new("Consolas")});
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
