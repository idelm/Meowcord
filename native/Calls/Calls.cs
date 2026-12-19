using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;

namespace Meowcord.Native;

public sealed class Calls : IDisposable
{
    private readonly NativeContext ctx;
    private readonly Dictionary<string, CallPeer> peers = new();
    private readonly List<(string Id, JsonObject Signal)> queued = new();
    private readonly VoiceAudio audio = new();
    private readonly StackPanel controls = new() { Margin = new Thickness(9, 7, 9, 7) };
    private readonly TextBlock status = new() { TextWrapping = TextWrapping.Wrap,
        Foreground = Brushes.WhiteSmoke, FontWeight = FontWeights.SemiBold, Margin = new Thickness(3, 0, 3, 6) };
    private readonly Button mute = ActionButton();
    private readonly Button deafen = ActionButton();
    private readonly Button end = ActionButton();
    private volatile CallPeer[] active = [];
    private volatile bool muted = true;
    private volatile bool deafened;
    private volatile bool speaking, disposed;
    private bool seenSelf;
    private long lastSpeech;
    private volatile int session;
    private string joining = "", joinId = "";
    private JsonArray? members;

    public FrameworkElement Controls => controls;
    public string ChannelId { get; private set; } = "";
    public event Action? Changed;

    public Calls(NativeContext ctx)
    {
        this.ctx = ctx;
        ctx.Client.ConnectionChanged += OnConnectionChanged;
        controls.Children.Add(status);
        var row = new UniformGrid { Rows = 1, Columns = 3 };
        controls.Children.Add(row);
        row.Children.Add(mute);
        row.Children.Add(deafen);
        row.Children.Add(end);
        mute.Click += (_, _) => ToggleMute();
        deafen.Click += (_, _) => ToggleDeafen();
        end.Content = "Leave";
        end.Foreground = new SolidColorBrush(Color.FromRgb(255, 157, 164));
        end.Click += (_, _) => Leave();
        audio.Sent += SendAudio;
        audio.Error += message => Post(() =>
        {
            if (ChannelId.Length == 0) return;
            SetMuted(true);
            ctx.Notify(message);
            Announce();
        });
        Update();
    }

    private static Button ActionButton() => new() { FontSize = 12, MinHeight = 31,
        Margin = new Thickness(2), Padding = new Thickness(2, 4, 2, 4) };

    private void Post(Action action)
    {
        if (!disposed && !controls.Dispatcher.HasShutdownStarted)
            controls.Dispatcher.InvokeAsync(() => { if (!disposed) action(); });
    }

    private void OnConnectionChanged(bool online)
    {
        if (online) return;
        Post(() =>
        {
            if (ChannelId.Length == 0 && joining.Length == 0) return;
            Reset(false);
            ctx.Notify("Voice disconnected. Rejoin when your connection returns.");
        });
    }

    private void Update()
    {
        bool live = ChannelId.Length > 0;
        controls.Visibility = live || joining.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        mute.IsEnabled = deafen.IsEnabled = live;
        mute.Content = muted ? "Unmute" : "Mute";
        deafen.Content = deafened ? "Listen" : "Deafen";
        var connected = peers.Values.Count(p => p.Connected);
        string state = !live ? "Joining…" : peers.Values.Any(p => p.Failed) ? "Voice connection issue" :
            peers.Count == 0 ? "Waiting for others" : connected == 0 ? "Connecting…" : $"Voice · {connected + 1} connected";
        status.Text = state + (!live ? "" : deafened ? " · Deafened" : muted ? " · Muted" : speaking ? " · Speaking" : " · Mic on");
    }

    public async Task JoinAsync(string channelId)
    {
        if (disposed || channelId.Length == 0 || channelId == ChannelId || channelId == joining) return;
        if (!ctx.Client.Connected) { ctx.Notify("Reconnect to join voice."); return; }
        Leave();
        int current = ++session;
        joining = channelId;
        Update();
        try
        {
            var ack = await ctx.Client.SendAsync("voice", new { channelId, muted = true, deafened = false, speaking = false,
                sharing = false, camera = false });
            if (disposed || current != session) return;
            joinId = ack.S("joinId");
            if (joinId.Length == 0) throw new InvalidOperationException("Voice session was not confirmed.");
            ChannelId = channelId;
            joining = "";
            Sync();
            Update();
            Changed?.Invoke();
        }
        catch (Exception e)
        {
            if (current != session) return;
            Reset(true);
            ctx.Notify(e.Message);
        }
    }

    public void Received(string name, JsonObject data)
    {
        if (disposed) return;
        if (!controls.Dispatcher.CheckAccess()) { Post(() => Received(name, data)); return; }
        if (name is "state" or "voiceUpdates")
        {
            if (data["voice"] is JsonArray entries) { members = entries; Sync(); }
            return;
        }
        if (name != "signal" || data["data"] is not JsonObject signal) return;
        string room = ChannelId.Length != 0 ? ChannelId : joining, id = data.S("from");
        if (room.Length == 0 || signal.S("channelId") != room || id == ctx.Me.S() || id.Length == 0) return;
        if (joinId.Length != 0 && signal.S("toJoin") != joinId) return;
        if (peers.TryGetValue(id, out var peer) && signal.S("fromJoin") == peer.JoinId) _ = peer.NegotiateAsync(signal);
        else if (queued.Count < 128) queued.Add((id, signal));
    }

    private void Sync()
    {
        if (ChannelId.Length == 0 || members == null) return;
        var present = members.OfType<JsonObject>().Where(m => m.S("channelId") == ChannelId).ToArray();
        string me = ctx.Me.S();
        if (!present.Any(m => m.S("userId") == me && m.S("joinId") == joinId))
        {
            if (seenSelf) Reset(false);
            return;
        }
        seenSelf = true;
        foreach (var (id, peer) in peers.ToArray())
        {
            if (present.Any(m => m.S("userId") == id && m.S("joinId") == peer.JoinId)) continue;
            peers.Remove(id);
            audio.RemovePeer(id);
            peer.Dispose();
        }
        foreach (var person in present)
        {
            string id = person.S("userId"), remoteJoin = person.S("joinId");
            if (id == me || id.Length == 0 || remoteJoin.Length == 0 || peers.ContainsKey(id)) continue;
            int current = session;
            try
            {
                var play = audio.AddPeer(id);
                var peer = new CallPeer(remoteJoin, ctx.State["iceServers"] as JsonArray,
                    signal => Post(() =>
                    {
                        if (current == session && peers.TryGetValue(id, out var p) && p.JoinId == remoteJoin)
                            SendSignal(id, remoteJoin, signal);
                    }), pcm => { if (!deafened) play(pcm); }, () => Post(Update));
                peers[id] = peer;
                // Match the browser's deterministic offer election to avoid glare.
                if (string.CompareOrdinal(me, id) < 0) _ = peer.NegotiateAsync();
                foreach (var (sender, signal) in queued)
                    if (sender == id && signal.S("fromJoin") == remoteJoin && signal.S("toJoin") == joinId)
                        _ = peer.NegotiateAsync(signal);
                queued.RemoveAll(item => item.Id == id);
            }
            catch (Exception)
            {
                audio.RemovePeer(id);
                ctx.Notify("Couldn’t set up a voice connection. Leave and try joining again.");
            }
        }
        bool start = active.Length == 0 && peers.Count > 0;
        active = peers.Values.ToArray();
        if (start && !deafened) Play();
        if (peers.Count == 0) audio.StopPlayback();
        Update();
    }

    private async void SendSignal(string to, string remoteJoin, JsonObject data)
    {
        int current = session;
        data["channelId"] = ChannelId;
        data["fromJoin"] = joinId;
        data["toJoin"] = remoteJoin;
        try { await ctx.Client.SendAsync("signal", new { to, data }); }
        catch (Exception)
        {
            if (session == current && peers.TryGetValue(to, out var p) && p.JoinId == remoteJoin)
                ctx.Notify("Couldn’t reach a voice participant.");
        }
    }

    private void SendAudio(byte[] frame, bool loud)
    {
        if (muted || deafened) return;
        foreach (var peer in active) peer.Send(frame);
        var now = Environment.TickCount64;
        if (loud) lastSpeech = now;
        bool talking = now - lastSpeech < 350;
        if (speaking == talking) return;
        int current = session;
        Post(() =>
        {
            if (session != current || muted || speaking == talking) return;
            speaking = talking;
            Announce();
        });
    }

    private void Play()
    {
        try { audio.StartPlayback(); }
        catch (Exception)
        {
            deafened = true;
            SetMuted(true);
            ctx.Notify("Couldn’t open your audio output. Choose Listen to retry.");
            Announce();
        }
    }

    private void SetMuted(bool value)
    {
        speaking = false;
        if (value)
        {
            muted = true;
            audio.StopCapture();
            return;
        }
        try { audio.StartCapture(); muted = false; }
        catch (Exception) { muted = true; ctx.Notify("Couldn’t open your microphone. Check the device and try again."); }
    }

    private void ToggleMute()
    {
        if (deafened)
        {
            deafened = false;
            if (peers.Count != 0) Play();
            if (deafened) return;
        }
        SetMuted(!muted);
        Announce();
    }

    private void ToggleDeafen()
    {
        deafened = !deafened;
        if (deafened) { SetMuted(true); audio.StopPlayback(); }
        else if (peers.Count != 0) Play();
        Announce();
    }

    private async void Announce()
    {
        Update();
        int current = session;
        if (ChannelId.Length == 0) return;
        try
        {
            // A changed join ID means the host has replaced the original voice session.
            var ack = await ctx.Client.SendAsync("voice", new { channelId = ChannelId, muted, deafened, speaking,
                sharing = false, camera = false });
            if (current == session && ack.S("joinId") != joinId) Leave();
        }
        catch (Exception e)
        {
            if (current != session) return;
            Leave();
            ctx.Notify(e.Message);
        }
    }

    public void Leave() => Reset(true);

    private void Reset(bool notify)
    {
        if (ChannelId.Length == 0 && joining.Length == 0) return;
        session++;
        muted = true;
        speaking = deafened = seenSelf = false;
        joining = ChannelId = joinId = "";
        queued.Clear();
        active = [];
        if (notify && ctx.Client.Connected) _ = SendLeave();
        audio.StopCapture();
        audio.StopPlayback();
        foreach (var (id, peer) in peers)
        {
            audio.RemovePeer(id);
            peer.Dispose();
        }
        peers.Clear();
        Update();
        Changed?.Invoke();
    }

    private async Task SendLeave()
    {
        try { await ctx.Client.SendAsync("voice", new { channelId = (string?)null }); }
        catch (Exception) { /* Local capture and playback have already stopped. */ }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        ctx.Client.ConnectionChanged -= OnConnectionChanged;
        Leave();
        audio.Dispose();
    }
}
