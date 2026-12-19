using System;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Meowcord.Native;

internal sealed record CaptureSource(string Id, string Name, bool IsScreen)
{
    public override string ToString() => Name;
}

internal sealed class CaptureSession : IDisposable
{
    private readonly object gate = new();
    private Process? child;
    private volatile bool stopped;
    internal Task Completion { get; }

    // Discovery only reads device metadata. Neither the camera nor the
    // display portal is opened until the call UI confirms the chosen source.
    internal static Task<CaptureSource[]> SourcesAsync(bool screen) => Task.Run(() =>
    {
        var json = MediaProcess.Query("python3", 4000, "-I", "-c", Script.Value,
            screen ? "list-screens" : "list-cameras");
        return JsonSerializer.Deserialize<CaptureSource[]>(json) ?? [];
    });

    private static readonly Lazy<string> Script = new(() =>
    {
        using var stream = typeof(CaptureSession).Assembly.GetManifestResourceStream("Meowcord.Capture")
            ?? throw new IOException("Missing video helper.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    });

    internal CaptureSession(CaptureSource source, Action<int, int, byte[]> frame, Action<string> error)
    {
        Completion = RunAsync(source, frame, error);
    }

    private async Task RunAsync(CaptureSource source, Action<int, int, byte[]> frame, Action<string> error)
    {
        await Task.Yield();
        try
        {
            await Task.Factory.StartNew(() => Capture(source, frame, error), CancellationToken.None,
                TaskCreationOptions.LongRunning, TaskScheduler.Default).ConfigureAwait(false);
        }
        catch (Exception)
        {
            if (!stopped)
                error(source.IsScreen
                    ? "Screen sharing stopped. Check your desktop portal and GStreamer installation."
                    : "Camera stopped. Check camera access and GStreamer, then try again.");
        }
    }

    private void Capture(CaptureSource source, Action<int, int, byte[]> frame, Action<string> error)
    {
        Process process;
        lock (gate)
        {
            if (stopped) return;
            child = process = MediaProcess.Start("python3", "-I", "-u", "-c", Script.Value,
                source.IsScreen ? "screen" : "camera", source.Id, Environment.ProcessId.ToString());
        }
        try
        {
            ReadFrames(process.StandardOutput.BaseStream, frame, () => stopped);
        }
        catch (EndOfStreamException) when (!stopped)
        {
            if (process.WaitForExit(1000) && process.ExitCode == 2)
                error(source.IsScreen ? "Screen sharing cancelled." : "Camera access cancelled.");
            else throw;
        }
        finally
        {
            lock (gate) { MediaProcess.Stop(child); child = null; }
            process.Dispose();
        }
    }

    // GStreamer scales with letterboxing and emits tightly packed BGRA8.
    // Never expose partial frames or callbacks after Completion has resolved.
    internal static void ReadFrames(Stream input, Action<int, int, byte[]> frame, Func<bool> stopped)
    {
        const int width = 640, height = 480;
        var bytes = new byte[4 * width * height];
        while (!stopped())
        {
            input.ReadExactly(bytes);
            if (!stopped()) frame(width, height, bytes);
        }
    }

    public void Dispose()
    {
        lock (gate)
        {
            stopped = true;
            MediaProcess.Stop(child);
        }
    }
}
