using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Concentus;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;

namespace Meowcord.Native;

// One DTLS-SRTP connection per remote participant. Keep all negotiation in
// order, including early ICE candidates from the other side of a fast join.
internal sealed class CallPeer : IDisposable
{
    private readonly RTCPeerConnection pc;
    private readonly CodecDecoder[] videos = [];
    private readonly IOpusDecoder decoder = OpusCodecFactory.CreateDecoder(SpeechEncoder.Rate, 1);
    private readonly short[] decoded = new short[5760]; // maximum 120 ms Opus frame
    private readonly Queue<RTCIceCandidateInit> pending = new();
    private readonly Action<JsonObject> send;
    private readonly Action changed;
    private readonly Action<byte[]> playback;
    private readonly SemaphoreSlim negotiation = new(1, 1);
    private volatile bool closed;
    private volatile bool failed;
    private bool described;
    private bool offered;
    internal string JoinId { get; }
    internal bool Connected => !closed && pc.connectionState == RTCPeerConnectionState.connected;
    internal bool Failed => failed || pc.connectionState is RTCPeerConnectionState.failed or RTCPeerConnectionState.disconnected;

    internal CallPeer(string joinId, JsonArray? servers, Action<JsonObject> send, Action<byte[]> playback, Action changed,
        Action<bool, byte[], int, int>? video = null)
    {
        JoinId = joinId;
        this.send = send;
        this.changed = changed;
        this.playback = playback;
        pc = new RTCPeerConnection(new RTCConfiguration
        {
            iceServers = IceServers(servers).Take(16).ToList(),
            X_UseRtpFeedbackProfile = true
        });
        var opus = new AudioFormat(AudioCodecsEnum.OPUS, 111, 48000, 2, "minptime=10;useinbandfec=1");
        pc.addTrack(new MediaStreamTrack(opus, MediaStreamStatusEnum.SendRecv));
        // Match the fixed transceiver order in voice/Peer.ts. Both can start and
        // stop independently without renegotiating or interrupting audio.
        if (video != null)
        {
            videos = new CodecDecoder[2];
            for (int i = 0; i < videos.Length; i++)
            {
                int slot = i;
                var vp8 = new VideoFormat(VideoCodecsEnum.VP8, 96, 90000, "max-fs=3600;max-fr=15");
                pc.addTrack(new MediaStreamTrack(vp8, MediaStreamStatusEnum.SendRecv));
                videos[i] = new CodecDecoder((pixels, w, h) => video(slot == 0, pixels, w, h),
                    () => RequestKeyFrame(slot));
            }
            pc.OnVideoFrameReceivedByIndex += (slot, _, _, frame, format) =>
            {
                if (!closed && (uint)slot < videos.Length && format.Codec == VideoCodecsEnum.VP8)
                    videos[slot].Receive(frame);
            };
        }
        pc.onicecandidate += candidate =>
        {
            if (closed || candidate == null) return;
            send(new JsonObject { ["candidate"] = JsonNode.Parse(candidate.toJSON()) });
        };
        pc.onconnectionstatechange += _ => { if (!closed) changed(); };
        pc.OnAudioFrameReceived += frame =>
        {
            if (closed || frame.AudioFormat.Codec != AudioCodecsEnum.OPUS) return;
            lock (decoder)
            {
                if (closed) return;
                try
                {
                    var count = decoder.Decode(frame.EncodedAudio, decoded, decoded.Length, false);
                    if (count > 0) playback(MemoryMarshal.AsBytes(decoded.AsSpan(0, count)).ToArray());
                }
                catch (Exception) { /* Ignore an invalid frame without terminating the receive loop. */ }
            }
        };
    }

    private static IEnumerable<RTCIceServer> IceServers(JsonArray? servers)
    {
        if (servers == null) yield break;
        foreach (var item in servers.OfType<JsonObject>())
        {
            IEnumerable<string> urls = item["urls"] is JsonArray many ?
                many.Select(v => v?.ToString() ?? "") : [item["urls"]?.ToString() ?? ""];
            foreach (var url in urls)
            {
                if (!url.StartsWith("stun:", StringComparison.OrdinalIgnoreCase) &&
                    !url.StartsWith("turn:", StringComparison.OrdinalIgnoreCase) &&
                    !url.StartsWith("turns:", StringComparison.OrdinalIgnoreCase)) continue;
                yield return new RTCIceServer { urls = url, username = item["username"]?.ToString(),
                    credential = item["credential"]?.ToString() };
            }
        }
    }

    internal void Send(byte[] encoded)
    {
        if (!Connected) return;
        try { pc.SendAudio(SpeechEncoder.Samples, encoded); }
        catch (Exception) { if (!closed) Fail(); }
    }

    internal void SendVideo(bool screen, byte[] encoded)
    {
        int slot = screen ? 0 : 1;
        if (!Connected || slot >= videos.Length || slot >= pc.VideoStreamList.Count) return;
        try
        {
            var stream = pc.VideoStreamList[slot];
            if (stream.HasVideo && stream.LocalTrack.StreamStatus is MediaStreamStatusEnum.SendRecv or MediaStreamStatusEnum.SendOnly)
                stream.SendVideoAt(unchecked((uint)(Environment.TickCount64 * 90)), encoded);
        }
        catch (Exception) { /* The peer may have left while encoding. */ }
    }

    private void RequestKeyFrame(int slot)
    {
        if (!Connected || slot >= pc.VideoStreamList.Count) return;
        try
        {
            var stream = pc.VideoStreamList[slot];
            stream.SendRtcpFeedback(new RTCPFeedback(stream.LocalTrack.Ssrc, stream.RemoteTrack.Ssrc, PSFBFeedbackTypesEnum.PLI));
        }
        catch (Exception) { /* The transport may be closing. */ }
    }

    private void Fail()
    {
        if (failed || closed) return;
        failed = true;
        changed();
    }

    private async Task Describe(RTCSessionDescriptionInit description)
    {
        await pc.setLocalDescription(description).ConfigureAwait(false);
        if (!closed) send(new JsonObject { ["description"] = new JsonObject {
            ["type"] = description.type.ToString(), ["sdp"] = description.sdp } });
    }

    internal async Task NegotiateAsync(JsonObject? signal = null)
    {
        await negotiation.WaitAsync().ConfigureAwait(false);
        try
        {
            if (closed) return;
            if (signal == null)
            {
                if (offered || described) return;
                offered = true;
                await Describe(pc.createOffer(null)).ConfigureAwait(false);
                return;
            }
            if (signal["description"] is JsonObject desc && !described)
            {
                var type = desc["type"]?.ToString();
                var sdp = desc["sdp"]?.ToString();
                if (type != (offered ? "answer" : "offer") || string.IsNullOrEmpty(sdp) || sdp.Length > 131072) return;
                var result = pc.setRemoteDescription(new RTCSessionDescriptionInit {
                    type = offered ? RTCSdpType.answer : RTCSdpType.offer, sdp = sdp });
                if (result != SetDescriptionResultEnum.OK) { Fail(); return; }
                described = true;
                while (pending.TryDequeue(out var waiting)) pc.addIceCandidate(waiting);
                if (!offered) await Describe(pc.createAnswer(null)).ConfigureAwait(false);
            }
            if (signal["candidate"] is JsonObject ice && ice["candidate"]?.ToString() is { Length: > 0 and < 4096 } text)
            {
                ushort.TryParse(ice["sdpMLineIndex"]?.ToString(), out var index);
                var candidate = new RTCIceCandidateInit { candidate = text, sdpMid = ice["sdpMid"]?.ToString() ?? "0",
                    sdpMLineIndex = index, usernameFragment = ice["usernameFragment"]?.ToString() };
                if (described) pc.addIceCandidate(candidate);
                else if (pending.Count < 64) pending.Enqueue(candidate);
            }
        }
        catch (Exception) { Fail(); }
        finally { negotiation.Release(); }
    }

    public void Dispose()
    {
        if (closed) return;
        closed = true;
        foreach (var video in videos) video.Dispose();
        pc.Dispose();
        lock (decoder) decoder.Dispose();
    }
}
