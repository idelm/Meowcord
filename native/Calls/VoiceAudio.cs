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
    private static readonly WaveFormat Pcm = new(SpeechEncoder.Rate, 16, 1);
    private readonly MixingSampleProvider mixer = new(WaveFormat.CreateIeeeFloatWaveFormat(SpeechEncoder.Rate, 1)) { ReadFully = true };
    private readonly Dictionary<string, (BufferedWaveProvider Buffer, ISampleProvider Source)> inputs = new();
    private readonly object captureLock = new();
    private SpeechEncoder? encoder;
    private WaveInEvent? mic;
    private WaveOutEvent? output;
    internal event Action<byte[], bool>? Sent;
    internal event Action<string>? Error;

    public void StartPlayback()
    {
        if (output != null) return;
        var next = new WaveOutEvent { DesiredLatency = 90, NumberOfBuffers = 3 };
        try
        {
            next.Init(new SampleToWaveProvider16(mixer));
            next.PlaybackStopped += (_, args) =>
            {
                if (next == output && args.Exception != null) Error?.Invoke("Audio playback stopped. Check your output device.");
            };
            next.Play();
            output = next;
        }
        catch
        {
            next.Dispose();
            throw;
        }
    }

    public Action<byte[]> AddPeer(string id)
    {
        var buffer = new BufferedWaveProvider(Pcm) { BufferDuration = TimeSpan.FromMilliseconds(280), DiscardOnBufferOverflow = true };
        var source = buffer.ToSampleProvider();
        inputs.Add(id, (buffer, source));
        mixer.AddMixerInput(source);
        return pcm =>
        {
            if (buffer.BufferedDuration.TotalMilliseconds > 200) buffer.ClearBuffer();
            buffer.AddSamples(pcm, 0, pcm.Length);
        };
    }

    public void RemovePeer(string id)
    {
        if (inputs.Remove(id, out var input)) mixer.RemoveMixerInput(input.Source);
    }

    public void StopPlayback()
    {
        var old = output;
        output = null;
        old?.Dispose();
        foreach (var input in inputs.Values) input.Buffer.ClearBuffer();
    }

    public void StartCapture()
    {
        if (mic != null) return;
        var source = new WaveInEvent { WaveFormat = Pcm, BufferMilliseconds = 20, NumberOfBuffers = 4 };
        mic = source;
        try
        {
            encoder = new SpeechEncoder();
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
                if (sender != mic || encoder == null) return;
                var pcm = MemoryMarshal.Cast<byte, short>(args.Buffer.AsSpan(0, args.BytesRecorded));
                while (pcm.Length >= SpeechEncoder.Samples)
                {
                    var frame = pcm[..SpeechEncoder.Samples];
                    long energy = 0;
                    foreach (short sample in frame) energy += sample * sample;
                    Sent?.Invoke(encoder.Encode(frame), energy > 390000L * frame.Length);
                    pcm = pcm[SpeechEncoder.Samples..];
                }
            }
        }
        catch (Exception) { Error?.Invoke("Microphone capture failed. Unmute to try again."); }
    }

    public void StopCapture()
    {
        WaveInEvent? old;
        lock (captureLock)
        {
            old = mic;
            mic = null;
            encoder?.Dispose();
            encoder = null;
        }
        if (old == null) return;
        old.DataAvailable -= Capture;
        old.Dispose();
    }

    public void Dispose()
    {
        StopCapture();
        StopPlayback();
        mixer.RemoveAllMixerInputs();
        inputs.Clear();
    }
}
