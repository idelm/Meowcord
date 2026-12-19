using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Concentus;
using Concentus.Enums;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace Meowcord.Native;

// Opus uses a 48 kHz RTP clock. Capture one 20 ms mono frame at a time and
// encode once, regardless of the number of participants in the room.
internal sealed class SpeechEncoder : IDisposable
{
    internal const int Rate = 48000;
    internal const int Samples = 960;
    private readonly IOpusEncoder codec = OpusCodecFactory.CreateEncoder(Rate, 1, OpusApplication.OPUS_APPLICATION_VOIP);
    private readonly byte[] encoded = new byte[1275];

    public SpeechEncoder()
    {
        codec.Bitrate = 32000;
        codec.Complexity = 5;
    }

    internal byte[] Encode(ReadOnlySpan<short> pcm)
    {
        int size = codec.Encode(pcm, Samples, encoded, encoded.Length);
        return encoded[..size];
    }

    public void Dispose() => codec.Dispose();
}

internal sealed class VoiceAudio : IDisposable
{
    private readonly AudioMixer mixer = new();
    private readonly object captureLock = new();
    private volatile AudioCapture? capture;
    private volatile WaveInEvent? mic;
    private volatile WaveOutEvent? output;
    private volatile int micGain = 200;
    private volatile bool autoGain = true, noiseSuppression = true;

    public static IReadOnlyList<AudioDevice> InputDevices() => AudioDevice.Enumerate(true);
    public static IReadOnlyList<AudioDevice> OutputDevices() => AudioDevice.Enumerate(false);
    public string InputDevice { get; set; } = "";
    public string OutputDevice { get; set; } = "";
    public int MicGain { get => micGain; set => micGain = Math.Clamp(value, 0, 800); }
    public int OutputVolume { get => mixer.Volume; set => mixer.Volume = value; }
    public bool AutoGain { get => autoGain; set => autoGain = value; }
    public bool NoiseSuppression { get => noiseSuppression; set => noiseSuppression = value; }
    public float MicPeak => capture?.Peak ?? 0;

    internal event Action<byte[], bool>? Sent;
    internal event Action<string>? Error;
    internal event Action<string>? PlaybackError;

    public void StartPlayback()
    {
        if (output != null) return;
        int index = AudioDevice.Resolve(false, OutputDevice);
        var next = new WaveOutEvent { DeviceNumber = index, DesiredLatency = 60, NumberOfBuffers = 3 };
        try
        {
            next.Init(new SampleToWaveProvider16(mixer));
            next.PlaybackStopped += (_, args) =>
            {
                if (next == output) PlaybackError?.Invoke("Audio playback stopped. Check your output device.");
            };
            output = next;
            mixer.SetListening(true);
            next.Play();
        }
        catch
        {
            output = null;
            mixer.SetListening(false);
            next.Dispose();
            throw;
        }
    }

    public Action<byte[]> AddPeer(string id) => mixer.AddPeer(id);
    public void RemovePeer(string id) => mixer.RemovePeer(id);
    public void SetPeerVolume(string id, int percent, bool muted) => mixer.SetPeerVolume(id, percent, muted);

    public void StopPlayback()
    {
        var old = output;
        output = null;
        mixer.SetListening(false);
        old?.Dispose();
    }

    public void StartCapture(bool meterOnly = false)
    {
        if (mic != null) return;
        int index = AudioDevice.Resolve(true, InputDevice);
        var source = new WaveInEvent { DeviceNumber = index, WaveFormat = AudioMixer.Pcm,
            BufferMilliseconds = 20, NumberOfBuffers = 4 };
        mic = source;
        try
        {
            capture = new AudioCapture(meterOnly);
            source.DataAvailable += Capture;
            source.RecordingStopped += (_, args) =>
            {
                if (mic == source) Error?.Invoke("Your microphone disconnected. Unmute to try again.");
            };
            source.StartRecording();
        }
        catch { StopCapture(); throw; }
    }

    private void Capture(object? sender, WaveInEventArgs args)
    {
        try
        {
            lock (captureLock)
            {
                if (sender != mic || capture == null) return;
                var pcm = MemoryMarshal.Cast<byte, short>(args.Buffer.AsSpan(0, args.BytesRecorded));
                capture.Push(pcm, this, Sent);
            }
        }
        catch (Exception)
        {
            if (sender == mic) Error?.Invoke("Microphone capture failed. Unmute to try again.");
        }
    }

    public void StopCapture()
    {
        WaveInEvent? old;
        lock (captureLock)
        {
            old = mic;
            mic = null;
            capture?.Dispose();
            capture = null;
        }
        if (old == null) return;
        old.DataAvailable -= Capture;
        old.Dispose();
    }

    public void Dispose()
    {
        StopCapture();
        StopPlayback();
        mixer.Clear();
    }
}

// Keep partial buffers across callbacks. A local meter never constructs an
// encoder or raises a send event, even if a handler is attached.
internal sealed class AudioCapture(bool meterOnly) : IDisposable
{
    private readonly SpeechEncoder? encoder = meterOnly ? null : new SpeechEncoder();
    private readonly AudioProcessor processor = new();
    private readonly short[] frame = new short[SpeechEncoder.Samples];
    private int used;
    internal float Peak => processor.Peak;

    internal void Push(ReadOnlySpan<short> pcm, VoiceAudio settings, Action<byte[], bool>? send)
    {
        while (!pcm.IsEmpty)
        {
            int count = Math.Min(frame.Length - used, pcm.Length);
            pcm[..count].CopyTo(frame.AsSpan(used));
            used += count;
            pcm = pcm[count..];
            if (used < frame.Length) continue;
            used = 0;
            bool speaking = processor.Process(frame, settings.MicGain, settings.AutoGain, settings.NoiseSuppression);
            if (encoder != null) send?.Invoke(encoder.Encode(frame), speaking);
        }
    }

    public void Dispose() => encoder?.Dispose();
}
