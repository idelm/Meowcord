using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Concentus;
using Concentus.Enums;
using NAudio.Wave.SampleProviders;

namespace Meowcord.Native;

// Match the Windows client's 20 ms mono Opus frames and RTP clock.
internal sealed class SpeechEncoder : IDisposable
{
    internal const int Rate = 48000;
    internal const int Samples = 960;
    private readonly IOpusEncoder codec = OpusCodecFactory.CreateEncoder(Rate, 1, OpusApplication.OPUS_APPLICATION_VOIP);
    private readonly byte[] encoded = new byte[1275];

    internal SpeechEncoder()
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
    private readonly object deviceLock = new();
    private volatile Process? mic, output;
    private volatile int micGain = 200;
    private volatile bool autoGain = true, noiseSuppression = true;
    private volatile float peak;

    public static IReadOnlyList<AudioDevice> InputDevices() => AudioDevice.Enumerate(true);
    public static IReadOnlyList<AudioDevice> OutputDevices() => AudioDevice.Enumerate(false);
    public string InputDevice { get; set; } = "";
    public string OutputDevice { get; set; } = "";
    public int MicGain { get => micGain; set => micGain = Math.Clamp(value, 0, 800); }
    public int OutputVolume { get => mixer.Volume; set => mixer.Volume = value; }
    public bool AutoGain { get => autoGain; set => autoGain = value; }
    public bool NoiseSuppression { get => noiseSuppression; set => noiseSuppression = value; }
    public float MicPeak => peak;

    internal event Action<byte[], bool>? Sent;
    internal event Action<string>? Error;
    internal event Action<string>? PlaybackError;

    public Action<byte[]> AddPeer(string id) => mixer.AddPeer(id);
    public void RemovePeer(string id) => mixer.RemovePeer(id);
    public void SetPeerVolume(string id, int percent, bool muted) => mixer.SetPeerVolume(id, percent, muted);

    public void StartCapture(bool meterOnly = false) => Start(true, meterOnly);
    public void StartPlayback() => Start(false, false);

    // pacat uses PulseAudio's native protocol, also supported by pipewire-pulse.
    // Killing the child releases the device even when a pipe read/write is blocked.
    private void Start(bool input, bool meterOnly)
    {
        lock (deviceLock)
        {
            if ((input ? mic : output) != null) return;
            string device = input ? InputDevice : OutputDevice;
            var args = new List<string> {
                input ? "--record" : "--playback", "--raw", "--format=s16le", "--rate=48000",
                "--channels=1", "--latency-msec=40", "--process-time-msec=20",
                "--client-name=Meowcord", meterOnly ? "--stream-name=Local mic test" : "--stream-name=Voice call"
            };
            if (device.Length > 0) args.Add("--device=" + device);
            var process = MediaProcess.Start("pacat", args.ToArray());
            if (input) mic = process;
            else { output = process; mixer.SetListening(true); }
            _ = Task.Factory.StartNew(() => StreamAudio(process, input, meterOnly),
                CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        }
    }

    private void StreamAudio(Process process, bool input, bool meterOnly)
    {
        try
        {
            if (input) Capture(process, meterOnly);
            else Play(process);
        }
        catch (Exception)
        {
            lock (deviceLock)
            {
                if (input && mic == process)
                {
                    StopCapture();
                    Error?.Invoke("Microphone stopped. Check your input and PulseAudio or PipeWire, then unmute.");
                }
                else if (!input && output == process)
                {
                    StopPlayback();
                    PlaybackError?.Invoke("Playback stopped. Check your output and PulseAudio or PipeWire.");
                }
            }
        }
        finally
        {
            MediaProcess.Stop(process);
            process.Dispose();
        }
    }

    private void Capture(Process process, bool meterOnly)
    {
        using var encoder = meterOnly ? null : new SpeechEncoder();
        var processor = new AudioProcessor();
        var pcm = new short[SpeechEncoder.Samples];
        Stream reader = process.StandardOutput.BaseStream;
        while (mic == process)
        {
            reader.ReadExactly(MemoryMarshal.AsBytes(pcm.AsSpan()));
            bool speaking = processor.Process(pcm, MicGain, AutoGain, NoiseSuppression);
            lock (deviceLock)
            {
                if (mic != process) break;
                peak = processor.Peak;
                if (encoder != null) Sent?.Invoke(encoder.Encode(pcm), speaking);
            }
        }
    }

    private void Play(Process process)
    {
        Stream writer = process.StandardInput.BaseStream;
        var samples = new SampleToWaveProvider16(mixer);
        var frame = new byte[2 * SpeechEncoder.Samples];
        // A Linux pipe can accept hundreds of milliseconds of audio in
        // advance. Pace our writes so a newly muted peer goes quiet quickly.
        var clock = Stopwatch.StartNew();
        long due = 0;
        while (output == process)
        {
            lock (deviceLock)
            {
                if (output != process) break;
                samples.Read(frame, 0, frame.Length);
            }
            writer.Write(frame);
            long now = clock.ElapsedMilliseconds;
            due = Math.Max(due + 20, now);
            if (due > now) Thread.Sleep((int)(due - now));
        }
    }

    public void StopCapture()
    {
        lock (deviceLock)
        {
            var old = mic;
            mic = null;
            peak = 0;
            MediaProcess.Stop(old);
        }
    }

    public void StopPlayback()
    {
        lock (deviceLock)
        {
            var old = output;
            output = null;
            mixer.SetListening(false);
            MediaProcess.Stop(old);
        }
    }

    public void Dispose()
    {
        StopCapture();
        StopPlayback();
        mixer.Clear();
    }
}
