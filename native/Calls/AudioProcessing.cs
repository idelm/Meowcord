using System;
using NAudio.Dsp;

namespace Meowcord.Native;

// Work in the current block so limiting never adds a frame of delay. Start
// reducing gain up to 4 ms ahead of a peak, then recover gradually between peaks.
internal sealed class AudioLimiter
{
    private float[] limits = new float[SpeechEncoder.Samples];
    private float gain = 1;

    internal float Apply(Span<float> samples)
    {
        if (limits.Length < samples.Length) limits = new float[samples.Length];
        float target = 1;
        for (int i = samples.Length - 1; i >= 0; i--)
        {
            target = MathF.Min(1, target + 1f / 192);
            float magnitude = MathF.Abs(samples[i]);
            if (magnitude * target > 0.95f) target = 0.95f / magnitude;
            limits[i] = target;
        }
        float peak = 0;
        for (int i = 0; i < samples.Length; i++)
        {
            gain = MathF.Min(limits[i], gain * 1.00015f);
            samples[i] *= gain;
            peak = MathF.Max(peak, MathF.Abs(samples[i]));
        }
        return peak;
    }
}

// One processor per capture session. All thresholds are fractions of full
// scale, measured before gain so turning the mic up won't also open the gate.
internal sealed class AudioProcessor
{
    private readonly BiQuadFilter highPass = BiQuadFilter.HighPassFilter(SpeechEncoder.Rate, 80, 0.707f);
    private readonly float[] samples = new float[SpeechEncoder.Samples];
    private readonly AudioLimiter limiter = new();
    private float noise = 0.0008f;
    private float previous;
    private float boost = 1, gate = 1;
    private int hold;
    private volatile float peak;
    internal float Peak => peak;

    internal bool Process(Span<short> frame, int micGain, bool autoGain, bool suppressNoise)
    {
        float power = 0, differencePower = 0;
        for (int i = 0; i < frame.Length; i++)
        {
            float sample = frame[i] / 32768f;
            float filtered = highPass.Transform(sample);
            samples[i] = suppressNoise ? filtered : sample;
            power += filtered * filtered;
            float difference = filtered - previous;
            differencePower += difference * difference;
            previous = filtered;
        }

        float rms = MathF.Sqrt(power / frame.Length);
        float threshold = Math.Clamp(2.6f * noise, 0.0025f, 0.019f);
        // Broadband hiss has strong sample-to-sample variation. Keep it
        // from opening the gate or driving automatic gain on its own.
        bool voice = rms > threshold && differencePower < power;
        // Track the quiet parts quickly. Avoid learning an entire sentence
        // as room noise, even when speech starts immediately on unmute.
        noise += (rms - noise) * (rms < noise ? 0.20f : voice ? 0.0001f : 0.035f);
        if (voice) hold = 10;
        else if (hold > 0) hold--;

        // Aim for -26 dBFS before the manual adjustment. Only learn gain
        // from speech, never from silence or background hiss.
        float startBoost = boost;
        if (!autoGain) startBoost = boost = 1;
        else if (voice)
        {
            float wanted = Math.Clamp(0.05f / rms, 1, 4);
            boost += (wanted - boost) * (wanted > boost ? 0.17f : 0.70f);
        }
        float volume = Math.Clamp(micGain, 0, 800) * 0.01f;
        float targetGate = !suppressNoise || hold > 0 ? 1 : 0.08f;
        if (!suppressNoise) gate = 1;
        for (int i = 0; i < frame.Length; i++)
        {
            // A quick attack preserves consonants. Fade down during pauses.
            gate += (targetGate - gate) * (targetGate > gate ? 0.025f : 0.0004f);
            float adjustment = startBoost + (boost - startBoost) * (i + 1) / frame.Length;
            samples[i] *= volume * adjustment * gate;
        }

        float current = limiter.Apply(samples.AsSpan(0, frame.Length));
        peak = volume == 0 ? 0 : MathF.Max(current, peak * 0.82f);
        for (int i = 0; i < frame.Length; i++)
            frame[i] = (short)MathF.Round(samples[i] * 32768);
        return voice && volume > 0;
    }
}
