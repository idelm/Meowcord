using System;
using System.Collections.Generic;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace Meowcord.Native;

// Keep all levels in the client's sample pipeline. WaveOutEvent.Volume can
// change Windows volume, which must be independent of these controls.
internal sealed class AudioMixer : ISampleProvider
{
    internal static readonly WaveFormat Pcm = new(SpeechEncoder.Rate, 16, 1);
    private readonly MixingSampleProvider mixer = new(WaveFormat.CreateIeeeFloatWaveFormat(SpeechEncoder.Rate, 1))
        { ReadFully = true };
    private readonly Dictionary<string, (BufferedWaveProvider Buffer, VolumeSampleProvider Source)> inputs = new();
    private readonly AudioLimiter limiter = new();
    private volatile int volume = 100;
    private bool listening;

    public WaveFormat WaveFormat => mixer.WaveFormat;
    internal int Volume { get => volume; set => volume = Math.Clamp(value, 0, 200); }

    public int Read(float[] buffer, int offset, int count)
    {
        lock (mixer)
        {
            int read = mixer.Read(buffer, offset, count);
            var samples = buffer.AsSpan(offset, read);
            float scale = volume * 0.01f;
            for (int i = 0; i < read; i++) samples[i] *= scale;
            limiter.Apply(samples);
            return read;
        }
    }

    internal Action<byte[]> AddPeer(string id)
    {
        var buffer = new BufferedWaveProvider(Pcm)
            { BufferDuration = TimeSpan.FromMilliseconds(280), DiscardOnBufferOverflow = true };
        var source = new VolumeSampleProvider(buffer.ToSampleProvider());
        lock (mixer)
        {
            inputs.Add(id, (buffer, source));
            mixer.AddMixerInput(source);
        }
        return pcm =>
        {
            lock (mixer)
            {
                if (!listening || source.Volume == 0) return;
                if (buffer.BufferedDuration.TotalMilliseconds > 200) buffer.ClearBuffer();
                buffer.AddSamples(pcm, 0, pcm.Length);
            }
        };
    }

    internal void SetPeerVolume(string id, int percent, bool muted)
    {
        lock (mixer)
        {
            if (!inputs.TryGetValue(id, out var input)) return;
            input.Source.Volume = muted ? 0 : Math.Clamp(percent, 0, 400) * 0.01f;
            if (input.Source.Volume == 0) input.Buffer.ClearBuffer();
        }
    }

    internal void SetListening(bool enabled)
    {
        lock (mixer)
        {
            listening = enabled;
            if (!enabled)
                foreach (var input in inputs.Values) input.Buffer.ClearBuffer();
        }
    }

    internal void RemovePeer(string id)
    {
        lock (mixer)
        {
            if (!inputs.Remove(id, out var input)) return;
            input.Source.Volume = 0;
            mixer.RemoveMixerInput(input.Source);
        }
    }

    internal void Clear()
    {
        lock (mixer)
        {
            mixer.RemoveAllMixerInputs();
            inputs.Clear();
        }
    }
}
