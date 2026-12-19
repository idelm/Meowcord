using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Automation;
using Avalonia.Threading;
using static Meowcord.Native.Shell;

namespace Meowcord.Native;

public partial class Shell
{
    internal void VoiceSettings() => calls?.Settings();
    internal void AttachVoiceMenu(Control button,string userId)
    {
        button.ContextRequested += (_,e) => { e.Handled=true; calls?.ParticipantMenu(userId,button); };
    }
}

public sealed partial class Calls
{
    private sealed class Mix
    {
        public int Volume { get; set; } = 100;
        public bool Muted { get; set; }
    }

    private sealed class Preferences
    {
        public string Input { get; set; } = "";
        public string Output { get; set; } = "";
        public string Camera { get; set; } = "";
        public int Gain { get; set; } = 200;
        public int Volume { get; set; } = 100;
        public bool Suppress { get; set; } = true;
        public bool Auto { get; set; } = true;
        public Dictionary<string,Mix> People { get; set; } = new();
    }

    private string? settingsPath;
    private Preferences settings = new();
    private volatile bool serverMuted,serverDeafened;
    private volatile CallPeer[] listeners = [];
    private HashSet<string> restricted = new();
    private VoiceAudio? micTest;
    private DispatcherTimer? meterTimer;

    private void LoadPreferences()
    {
        if (settingsPath!=null || ctx.Me.S()=="") return;
        string key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(ctx.Origin+"/"+ctx.Me.S())));
        settingsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData,
            Environment.SpecialFolderOption.DoNotVerify),
            "Meowcord","Native","Voice",key+".json");
        try {
            if (File.Exists(settingsPath))
                settings = JsonSerializer.Deserialize<Preferences>(File.ReadAllText(settingsPath)) ?? new();
        } catch { settings = new(); }
        settings.Input ??= "";
        settings.Output ??= "";
        settings.Camera ??= "";
        settings.People ??= new();
        settings.Gain = Math.Clamp(settings.Gain,0,800);
        settings.Volume = Math.Clamp(settings.Volume,0,200);
        Configure(audio);
    }

    private void SavePreferences()
    {
        if (settingsPath==null) return;
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(settingsPath)!);
            var tmp=settingsPath+".tmp";
            File.WriteAllText(tmp,JsonSerializer.Serialize(settings));
            File.Move(tmp,settingsPath,true);
        } catch { ctx.Notify("Voice changes apply now, but couldn’t be saved on this PC."); }
    }

    private void Configure(VoiceAudio target)
    {
        target.InputDevice=settings.Input;
        target.OutputDevice=settings.Output;
        target.MicGain=settings.Gain;
        target.OutputVolume=settings.Volume;
        target.NoiseSuppression=settings.Suppress;
        target.AutoGain=settings.Auto;
    }

    private void ApplyRestrictions(JsonObject me)
    {
        bool previousMute=serverMuted, previousDeafen=serverDeafened;
        serverMuted=me.Flag("serverMuted");
        serverDeafened=me.Flag("serverDeafened");
        if (previousMute==serverMuted && previousDeafen==serverDeafened) return;
        if (serverDeafened) { deafened=true; audio.StopPlayback(); }
        if (serverMuted || serverDeafened) SetMuted(true);
        ctx.Notify(serverDeafened ? "A moderator deafened you for this call." : serverMuted ?
            "A moderator muted you for this call." : "Voice restriction lifted. Your microphone stays muted until you unmute.");
    }

    private void SyncRestrictions(JsonObject[] people)
    {
        var blocked=people.Where(m=>m.Flag("serverDeafened")).Select(m=>m.S("userId")).ToHashSet();
        listeners=peers.Where(p=>!blocked.Contains(p.Key)).Select(p=>p.Value).ToArray();
        var silenced=people.Where(m=>m.Flag("serverMuted")||m.Flag("serverDeafened")).Select(m=>m.S("userId")).ToHashSet();
        if (restricted.SetEquals(silenced)) return;
        restricted=silenced;
        foreach (var id in peers.Keys) ApplyPeerVolume(id);
    }

    private void ApplyPeerVolume(string id)
    {
        var mix = settings.People.GetValueOrDefault(id);
        audio.SetPeerVolume(id,Math.Clamp(mix?.Volume??100,0,400),restricted.Contains(id)||mix?.Muted==true);
    }

    private static Button ActionRow(Panel panel,string label,Action action,bool accent=false)
    {
        var b=new Button { HorizontalAlignment=HorizontalAlignment.Stretch, Content=label, Background=accent?Pink:Paint("#383845"), Foreground=accent?Dark:Ink,
            Padding=new Thickness(12,8,12,8), Margin=new Thickness(0,4,0,3) };
        b.Click+=(_,_)=>action();
        panel.Children.Add(b);
        return b;
    }

    private static void Text(Panel panel,string value,bool title=false)
    {
        var block=Label(value,title?15:13,title?Ink:Muted,title);
        block.Margin=new Thickness(0,title?14:4,0,4);
        block.TextWrapping=TextWrapping.Wrap;
        panel.Children.Add(block);
    }

    private static Slider Level(Panel panel,string title,int value,int max,Action<int> change)
    {
        var row=new DockPanel { Margin=new Thickness(0,12,0,3) };
        var n=Label(value+"%",13,Pink,true);
        DockPanel.SetDock(n,Dock.Right);
        row.Children.Add(n);
        row.Children.Add(Label(title,14,Ink,true));
        panel.Children.Add(row);
        var slider = new Slider { Minimum=0, Maximum=max,
            SmallChange=5, LargeChange=25, TickFrequency=5, IsSnapToTickEnabled=true, Foreground=Pink,
            Margin=new Thickness(0,0,0,4) };
        slider.Value = Math.Clamp(value,0,max);
        AutomationProperties.SetName(slider,title);
        slider.ValueChanged+=(_,_)=>{int v=(int)slider.Value; n.Text=v+"%";change(v);};
        panel.Children.Add(slider);
        return slider;
    }

    internal void ParticipantMenu(string id,Control target)
    {
        if (!ctx.Users.TryGetValue(id,out var user)) return;
        var panel=new StackPanel { Margin=new Thickness(15,10,15,14) };
        var menu=ctx.Shell.OpenSheet("",panel,276,anchor:target,dim:false);
        var header=new DockPanel {Margin=new Thickness(0,3,0,8)};
        var avatar=ctx.Avatar(user,30);
        avatar.Margin=new Thickness(0,0,10,0);
        header.Children.Add(avatar);
        header.Children.Add(Label(user.S("name"),15,Ink,true));
        panel.Children.Add(header);
        void Option(string label,Action click) => ActionRow(panel,label,()=>{menu.Close();click();});
        Option("View profile",()=>ctx.Profile(id));
        if (id==ctx.Me.S())
        {
            if (ChannelId!="") {
                Option(muted?"Unmute microphone":"Mute microphone",ToggleMute);
                Option(deafened?"Undeafen":"Deafen",ToggleDeafen);
            }
            Option("Voice & video",Settings);
            return;
        }
        if (!settings.People.TryGetValue(id,out var mix) || mix==null) mix=new Mix();
        void Apply() {
            settings.People[id]=mix;
            if(peers.ContainsKey(id)) ApplyPeerVolume(id);
        }
        var slider=Level(panel,"User volume",mix.Volume,400,v=>{mix.Volume=v;Apply();});
        Button? muteUser=null;
        string MuteText()=>mix.Muted?"Unmute for me":"Mute for me";
        muteUser=ActionRow(panel,MuteText(),()=>{mix.Muted=!mix.Muted;Apply();muteUser!.Content=MuteText();});
        ActionRow(panel,"Reset volume",()=>{slider.Value=100;mix.Muted=false;Apply();muteUser.Content=MuteText();});
        menu.Closed+=(_,_)=>SavePreferences();

        var entry=ctx.State.Rows("voice").FirstOrDefault(p=>p.S("userId")==id);
        var server=ctx.Server;
        if(entry==null || server==null || !ctx.State.Flag("voiceModeration") || id==server.S("ownerId") ||
            !ctx.State.Rows("channels").Any(c=>c.S()==entry.S("channelId") && c.S("serverId")==server.S())) return;
        bool Mod(string uid)=>server.Rows("roles").Any(r=>r.Ids().Contains(uid)&&r.Ids("permissions").Contains("moderate"));
        if(ctx.Me.S()!=server.S("ownerId") && (!Mod(ctx.Me.S())||Mod(id)))return;
        Text(panel,"Moderation · this call",true);
        void Restriction(string title,string action,bool enabled) => Option(title,()=>ctx.Shell.Act(async()=>{
            await ctx.Client.SendAsync("moderateVoice",new { id, channelId=entry.S("channelId"),joinId=entry.S("joinId"),action,enabled });
        }));
        bool m=entry.Flag("serverMuted"), d=entry.Flag("serverDeafened");
        Restriction(m?"Remove server mute":"Server mute","mute",!m);
        Restriction(d?"Remove server deafen":"Server deafen","deafen",!d);
    }

    private void StopMeter()
    {
        meterTimer?.Stop();
        meterTimer=null;
        micTest?.Dispose();
        micTest=null;
    }

    internal void Settings()
    {
        var panel=new StackPanel {Margin=new Thickness(23,4,23,22)};
        var sheet=ctx.Shell.OpenSheet("Voice & video",panel,530);
        sheet.Closed+=(_,_)=>{StopMeter();SavePreferences();};
        void Apply()
        {
            Configure(audio);
            if (micTest!=null) Configure(micTest);
        }
        void Check(string label,bool value,Action<bool> change)
        {
            var check=new CheckBox { Content=label,IsChecked=value,FontSize=14,Margin=new Thickness(0,8,0,5) };
            check.Classes.Add("VoiceToggle");
            check.Click+=(_,_)=>{change(check.IsChecked==true);Apply();};
            panel.Children.Add(check);
        }
        void Devices(string title,Func<(string Id,string Name)[]> list,Func<string> get,Action<string> set)
        {
            Text(panel,title,true);
            var value=Label("",14);
            var button=ActionRow(panel,"",()=>{});
            button.HorizontalContentAlignment=HorizontalAlignment.Stretch;
            var row=new DockPanel();
            var arrow=Label("⌄",16,Pink);
            DockPanel.SetDock(arrow,Dock.Right);
            row.Children.Add(arrow);
            row.Children.Add(value);
            button.Content=row;
            void UpdateName((string Id,string Name)[] items)
            {
                value.Text=items.FirstOrDefault(d=>d.Id==get()).Name ?? (get()==""?"System default":"Device unavailable");
                AutomationProperties.SetName(button,title+" · "+value.Text);
                ToolTip.SetTip(button, value.Text);
            }
            int request=0;
            async Task Discover(bool showList)
            {
                int current=++request;
                var options=await Task.Run(list);
                if(!sheet.IsOpen||current!=request)return;
                UpdateName(options);
                if(!showList || ctx.Shell.TopSheet!=sheet)return;
                var choices=new StackPanel{Margin=new Thickness(14)};
                var select=ctx.Shell.OpenSheet(title,choices,480);
                foreach (var device in options) {
                    var b=ActionRow(choices,device.Name,()=>{select.Close();set(device.Id);UpdateName(options);},device.Id==get());
                    b.Content=new TextBlock { Text=device.Name,TextWrapping=TextWrapping.Wrap };
                }
                if (options.Length==0) Text(choices,"No devices available.");
            }
            UpdateName([]);
            ctx.Shell.Act(()=>Discover(false));
            button.Click+=(_,_)=>ctx.Shell.Act(()=>Discover(true));
        }

        void StopTest() { micTest?.Dispose(); micTest=null; }
        Devices("Microphone",()=>VoiceAudio.InputDevices().Select(d=>(d.Id,d.Name)).ToArray(),()=>settings.Input,id=>{
            if(id==settings.Input)return;
            StopTest();
            if(!muted){SetMuted(true);Announce();ctx.Notify("Microphone changed. Unmute when ready.");}
            settings.Input=id;Apply();
        });
        Level(panel,"Microphone gain",settings.Gain,800,v=>{settings.Gain=v;Apply();});
        Check("Automatically boost quiet speech",settings.Auto,v=>settings.Auto=v);
        Check("Noise suppression",settings.Suppress,v=>settings.Suppress=v);
        Text(panel,"Reduces low rumble and background sound between phrases.");
        var track=new Grid { Height=8,Margin=new Thickness(0,9,0,10),Background=Dark };
        var meter=new Border {HorizontalAlignment=HorizontalAlignment.Left,Background=Paint("#65DDAD"),Width=0,CornerRadius=new CornerRadius(4)};
        track.Children.Add(meter);
        panel.Children.Add(track);
        var test=ActionRow(panel,"Test microphone",()=>{
            if(micTest!=null){StopTest();return;}
            if(!muted)return;
            try {
                var check=new VoiceAudio();
                micTest=check;
                Configure(check);
                check.Error+=msg=>Post(()=>{if(micTest==check){StopTest();ctx.Notify(msg);}});
                check.StartCapture(meterOnly:true);
            } catch { StopTest();ctx.Notify("Couldn’t open that microphone. Check the device and app permissions."); }
        });
        Text(panel,"A microphone test stays on this PC. During a call the meter shows the outgoing level.");
        void Meter()
        {
            if(!muted&&micTest!=null) StopTest();
            test.IsEnabled=muted;
            test.Content=!muted?"In call · microphone on":micTest==null?"Test microphone":"Stop microphone test";
            double peak=micTest?.MicPeak??(muted?0:audio.MicPeak);
            meter.Width=track.Bounds.Width*Math.Sqrt(Math.Clamp(peak,0,1));
            meter.Background=peak>.92?Pink:SpeakingColor;
        }
        meterTimer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(55)};
        meterTimer.Tick+=(_,_)=>Meter();
        meterTimer.Start();
        Meter();
        Devices("Audio output",()=>VoiceAudio.OutputDevices().Select(d=>(d.Id,d.Name)).ToArray(),()=>settings.Output,id=>{
            if(id==settings.Output)return;
            audio.StopPlayback();
            settings.Output=id;Apply();
            if(!deafened && peers.Count>0)Play();
        });
        Level(panel,"Output volume",settings.Volume,200,v=>{settings.Volume=v;Apply();});
        Text(panel,"Camera",true);
        var camera=ActionRow(panel,"Checking cameras…",()=>{});
        camera.Click+=(_,_)=>ChooseCameraDevice();
        camera.IsEnabled=false;
        async void ChooseCameraDevice()
        {
            try {
                var choices=await CaptureSession.SourcesAsync(false);
                if(!sheet.IsOpen||ctx.Shell.TopSheet!=sheet)return;
                var body=new StackPanel {Margin=new Thickness(14)};
                var menu=ctx.Shell.OpenSheet("Camera",body,470);
                foreach(var source in choices)
                    ActionRow(body,source.Name,()=>{
                        menu.Close();
                        if(settings.Camera!=source.Id)StopVideo(false);
                        settings.Camera=source.Id;
                        camera.Content=source.Name;
                    },source.Id==settings.Camera);
                if(choices.Length==0)Text(body,"No cameras detected. Connect a camera and try again.");
            } catch { if(sheet.IsOpen)ctx.Notify("Couldn’t list cameras. Check camera access and GStreamer."); }
        }
        ctx.Shell.Act(async()=>{
            try {
                var devices=await CaptureSession.SourcesAsync(false);
                if(!sheet.IsOpen)return;
                camera.Content=devices.FirstOrDefault(d=>d.Id==settings.Camera)?.Name ??
                    (settings.Camera!=""?"Camera unavailable":devices.FirstOrDefault()?.Name??"No cameras detected");
            } catch {
                camera.Content="Camera unavailable · Retry";
            } finally { camera.IsEnabled=true; }
        });
        Text(panel,"Choose a camera here. Video only starts when you turn it on in a call.");
        ActionRow(panel,"Done",sheet.Close,true);
    }
}
