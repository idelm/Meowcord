using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Shapes;
using static Meowcord.Native.Shell;

namespace Meowcord.Native;

public sealed partial class Calls
{
    private static readonly Brush SpeakingColor=Paint("#65DDAD"), Danger=Paint("#FF95A9"), ControlBg=Paint("#373744");
    private readonly StackPanel controls = new() { Margin = new Thickness(2,0,2,8) };
    private readonly TextBlock status=Label("",14,SpeakingColor,true), roomName=Label("",12,Muted);
    private readonly TextBlock stageTitle=Label("",14,Ink,true);
    private readonly StackPanel stage=new();
    private readonly UniformGrid gallery=new(){Margin=new Thickness(9,0,9,8)};
    private readonly Dictionary<(string Id,bool Screen),Tile> tiles=new();
    private bool? collapsed;
    private Button cameraButton=null!, screenButton=null!, micButton=null!, soundButton=null!,
        topCamera=null!,topScreen=null!,topMic=null!,expand=null!;
    private Sheet? viewer;
    private (string Id,bool Screen)? watching;
    private Image? bigPicture;

    private const string CameraIcon="M2,6 H15 V18 H2 Z M15,10 L22,6 V18 L15,14 Z";
    private const string DisplayIcon="M8,4 H3 V18 H21 V13 M12,18 V22 M8,22 H16 M12,12 L21,3 M15,3 H21 V9";
    private const string MicIcon="M9,5 A3,3 0 1 1 15,5 V12 A3,3 0 1 1 9,12 Z M5,11 V12 A7,7 0 1 0 19,12 V11 M12,19 V22";
    private const string SoundIcon="M3,16 V11 A9,9 0 1 1 21,11 V16 M3,14 H7 V21 H5 Q3,21 3,19 Z M21,14 H17 V21 H19 Q21,21 21,19 Z";
    private const string LeaveIcon="M2,15 Q12,4 22,15 L19,19 L15,16 L15,13 Q12,12 9,13 L9,16 L5,19 Z";
    private const string SignalIcon="M3,19 V16 M8,19 V12 M13,19 V8 M18,19 V4";

    private static Path Glyph(string shape,Brush color,double size=16) => new() {
        Data=Geometry.Parse(shape),Stroke=color,StrokeThickness=1.6,Width=size,Height=size,
        StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,
        Stretch=Stretch.Uniform,VerticalAlignment=VerticalAlignment.Center
    };

    private static void Decorate(Button b,string shape,string text,bool caption=false,bool highlighted=false,bool red=false)
    {
        var color=red?Danger:highlighted?SpeakingColor:Ink;
        if(b.ToolTip as string==text && b.Foreground==color)return;
        b.Foreground=color;
        b.Background=red?Paint("#512E40"):highlighted?Paint("#23493F"):ControlBg;
        var stack=new StackPanel {Orientation=Orientation.Horizontal};
        stack.Children.Add(Glyph(shape,color));
        if(caption)stack.Children.Add(new TextBlock { Text=text,FontSize=12,Foreground=color,
            VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,0,0,0) });
        b.Content=stack;
        b.ToolTip=text;
        AutomationProperties.SetName(b,text);
    }

    private static Button Control(Panel target, Action click)
    {
        var button=new Button{Margin=new Thickness(2),Height=34,MinWidth=33,Padding=new Thickness(4,2,4,2)};
        button.Click+=(_,_)=>click();
        target.Children.Add(button);
        return button;
    }

    private void BuildControls()
    {
        void Camera()=>ctx.Shell.Act(()=>ToggleVideo(false));
        void Screen()=>ctx.Shell.Act(()=>ToggleVideo(true));
        var summary=new DockPanel { Margin=new Thickness(3,3,0,6) };
        controls.Children.Add(summary);
        var leave=Control(summary,Leave);
        Decorate(leave,LeaveIcon,"Leave call",red:true);
        DockPanel.SetDock(leave,Dock.Right);
        var details=new StackPanel();
        summary.Children.Add(details);
        var line=new DockPanel();
        var signal=Glyph(SignalIcon,SpeakingColor,14);
        signal.Margin=new Thickness(0,0,6,0);
        line.Children.Add(signal);
        line.Children.Add(status);
        details.Children.Add(line);
        roomName.Margin=new Thickness(0,2,0,0);
        details.Children.Add(roomName);
        var video=new UniformGrid {Columns=2};
        controls.Children.Add(video);
        cameraButton=Control(video,Camera);
        screenButton=Control(video,Screen);
        var voice=new UniformGrid {Columns=3};
        controls.Children.Add(voice);
        micButton=Control(voice,ToggleMute);
        soundButton=Control(voice,ToggleDeafen);
        var settingsButton=Control(voice,Settings);
        settingsButton.Content=new TextBlock{Text="\uE713",FontFamily=new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),FontSize=17};
        settingsButton.ToolTip="Voice & video";
        AutomationProperties.SetName(settingsButton,"Voice & video");
        controls.Children.Add(new Border{Height=1,Background=Paint("#353540"),Margin=new Thickness(0,10,0,0)});

        var header=new DockPanel {Margin=new Thickness(13,6,11,6)};
        var buttons=new StackPanel { Orientation=Orientation.Horizontal };
        DockPanel.SetDock(buttons,Dock.Right);
        header.Children.Add(buttons);
        topMic=Control(buttons,ToggleMute);
        topCamera=Control(buttons,Camera);
        topScreen=Control(buttons,Screen);
        Decorate(Control(buttons,Leave),LeaveIcon,"Leave call",red:true);
        expand=Control(header,()=>{collapsed=gallery.Visibility==Visibility.Visible;Update();});
        expand.HorizontalContentAlignment=HorizontalAlignment.Stretch;
        expand.Background=Brushes.Transparent;
        expand.Content=stageTitle;
        stage.Children.Add(header);
        stage.Children.Add(gallery);
        stage.Children.Add(new Border {Height=1,Background=Paint("#383844")});
        ctx.Shell.CallArea.Children.Add(stage);
        stage.SizeChanged+=(_,_)=>SizeGallery();
        ctx.Shell.SizeChanged+=ShellResized;
        renderTimer.Tick+=(_,_)=>RenderVideo();
    }

    private void ShellResized(object sender,SizeChangedEventArgs e) => SizeGallery();
    private void SizeGallery()
    {
        int count=tiles.Count;
        if(count==0)return;
        gallery.Columns=Math.Min(count,Math.Clamp((int)(stage.ActualWidth/180),2,4));
        gallery.Rows=(count+gallery.Columns-1)/gallery.Columns;
        gallery.Height=Math.Min(Math.Max(115,ctx.Shell.ActualHeight*.38),gallery.Rows*230);
    }

    private void RefreshControls(bool live,string text)
    {
        bool camera=cameraSource!=null, screen=screenSource!=null;
        var channel=ctx.State.Rows("channels").FirstOrDefault(c=>c.S()==ChannelId);
        string title=channel.S("name");
        if(title.Length==0)title="Voice call";
        status.Text=text;
        status.Foreground=peers.Values.Any(p=>p.Failed)?Danger:SpeakingColor;
        roomName.Text=title+"  ·  "+(serverDeafened?"Server deafened":serverMuted?"Server muted":deafened?"Deafened":muted?"Muted":speaking?"Speaking":"Mic on");
        roomName.ToolTip=roomName.Text;
        cameraButton.IsEnabled=topCamera.IsEnabled=live&&!requestingCamera;
        screenButton.IsEnabled=topScreen.IsEnabled=live&&(!requestingScreen||screen);
        micButton.IsEnabled=topMic.IsEnabled=live&&!serverMuted&&!serverDeafened;
        soundButton.IsEnabled=live&&!serverDeafened;
        Decorate(cameraButton,CameraIcon,camera?"Stop video":"Camera",true,camera);
        Decorate(screenButton,DisplayIcon,screen?"Stop share":"Share screen",true,screen);
        Decorate(topCamera,CameraIcon,camera?"Stop camera":"Turn on camera",highlighted:camera);
        Decorate(topScreen,DisplayIcon,screen?"Stop sharing":"Share screen",highlighted:screen);
        string mic=MicIcon+(muted?" M2,2 L22,22":"");
        foreach(var button in new[]{micButton,topMic})
            Decorate(button,mic,muted?"Unmute":"Mute",highlighted:speaking,red:muted);
        Decorate(soundButton,SoundIcon+(deafened?" M2,2 L22,22":""),deafened?"Undeafen":"Deafen",red:deafened);
        stage.Visibility=live?Visibility.Visible:Visibility.Collapsed;
        if(!live)return;
        var people=members?.OfType<JsonObject>().Where(m=>m.S("channelId")==ChannelId).ToArray()??[];
        bool hasVideo=camera||screen||people.Any(p=>p.Flag("sharing")||p.Flag("camera"));
        bool mini=collapsed??(!hasVideo && channel.S("type")!="dm");
        gallery.Visibility=mini?Visibility.Collapsed:Visibility.Visible;
        stageTitle.Text=(mini?"⌄  ":"⌃  ")+title+"   ·   "+Math.Max(1,people.Length);
        expand.ToolTip=mini?"Show participants":"Collapse call";
        var keep=new HashSet<(string,bool)>();
        foreach(var member in people) {
            string id=member.S("userId");
            if(!ctx.Users.TryGetValue(id,out var user))continue;
            bool me=id==ctx.Me.S();
            void Show(bool share,bool hasPicture) {
                var key=(id,share);
                keep.Add(key);
                if(!tiles.TryGetValue(key,out var tile)) {
                    tiles[key]=tile=new Tile(ctx,user,share,()=>View(key));
                    gallery.Children.Add(tile.Button);
                }
                bool talk=!share && (me?speaking:member.Flag("speaking")&&!member.Flag("muted"));
                tile.Button.BorderBrush=talk?SpeakingColor:Clear;
                tile.Caption.Text=user.S("name")+(share?" · LIVE":(me?muted:member.Flag("muted"))?" · muted":"");
                tile.HasVideo=hasPicture;
                if(!hasPicture)ClearPicture(key);
            }
            Show(false,me?camera:member.Flag("camera"));
            if(me?screen:member.Flag("sharing")) Show(true,true);
        }
        foreach(var key in tiles.Keys.Where(k=>!keep.Contains(k)).ToArray()) {
            ClearPicture(key);
            gallery.Children.Remove(tiles[key].Button);
            tiles.Remove(key);
        }
        if(hasVideo)renderTimer.Start();
        else {renderTimer.Stop();pendingVideo.Clear();}
        SizeGallery();
    }

    private sealed class Tile
    {
        internal readonly Image Photo = new() {Stretch=Stretch.Uniform};
        internal readonly Button Button;
        internal readonly TextBlock Caption=Label("",12,Ink,true);
        internal bool HasVideo;
        internal Tile(NativeContext ctx,JsonObject user,bool share,Action view)
        {
            var grid=new Grid { ClipToBounds=true };
            var avatar=ctx.Avatar(user,48);
            avatar.VerticalAlignment=VerticalAlignment.Center;
            grid.Children.Add(avatar);
            grid.Children.Add(Photo);
            grid.Children.Add(new Border {Background=Paint("#CF13131E"),CornerRadius=new(6),
                HorizontalAlignment=HorizontalAlignment.Left,VerticalAlignment=VerticalAlignment.Bottom,
                Child=Caption,Margin=new(5),Padding=new(7,3,7,3)});
            Button=new Button {Content=grid,Padding=new(0),Margin=new(3),BorderThickness=new(2),
                Background=Paint("#191922"),HorizontalContentAlignment=HorizontalAlignment.Stretch,
                VerticalContentAlignment=VerticalAlignment.Stretch,ToolTip=share?"Expand screen":"Expand video or view profile"};
            Button.Click+=(_,_)=>{if(HasVideo)view();else ctx.Profile(user.S());};
            ctx.Shell.AttachVoiceMenu(Button,user.S());
        }
    }

    private void View((string Id,bool Screen) key)
    {
        if(!tiles.TryGetValue(key,out var tile))return;
        bigPicture=new Image{Source=tile.Photo.Source,Stretch=Stretch.Uniform};
        var sheet=ctx.Shell.OpenSheet(tile.Caption.Text,bigPicture,1500,940,scroll:false);
        viewer=sheet;
        watching=key;
        sheet.Closed+=(_,_)=>{watching=null;viewer=null;bigPicture=null;};
    }

    private void CloseViewer() => viewer?.Close();
}
