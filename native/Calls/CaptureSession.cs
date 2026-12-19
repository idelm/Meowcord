using System;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using System.Threading.Tasks;
using Windows.Graphics.Imaging;
using Windows.Media.Capture;
using Windows.Media.Capture.Frames;
using Windows.Media.MediaProperties;

namespace Meowcord.Native;

internal sealed record CaptureSource(string Id, string Name, bool IsScreen)
{
    public override string ToString() => Name;
}

internal sealed class CaptureSession : IDisposable
{
    internal const int FramePeriodMs = 80;
    private readonly CancellationTokenSource cancel = new();
    private bool finished;
    internal Task Completion { get; }

    // Enumerating devices does not open a camera or acquire screen pixels.
    internal static async Task<CaptureSource[]> SourcesAsync(bool screen)
    {
        if (screen) return await Task.Run(CaptureMonitor.Sources).ConfigureAwait(false);
        var groups = await MediaFrameSourceGroup.FindAllAsync();
        return groups.Where(g => g.SourceInfos.Any(IsVideo))
            .Select(g => new CaptureSource(g.Id, g.DisplayName, false)).ToArray();
    }

    private static bool IsVideo(MediaFrameSourceInfo info) =>
        info.SourceKind == MediaFrameSourceKind.Color &&
        info.MediaStreamType is MediaStreamType.VideoPreview or MediaStreamType.VideoRecord;

    // Construct on the WPF thread for Windows camera authorization. Each frame
    // callback borrows one tightly packed, top-down BGRA buffer until it returns.
    internal CaptureSession(CaptureSource source, Action<int, int, byte[]> frame, Action<string> error)
    {
        Completion = RunAsync(source, frame, error);
    }

    private async Task RunAsync(CaptureSource source, Action<int, int, byte[]> frame, Action<string> error)
    {
        var token = cancel.Token;
        await Task.Yield();
        try
        {
            token.ThrowIfCancellationRequested();
            if (source.IsScreen)
                await Task.Factory.StartNew(() => CaptureMonitor.Run(source.Id, frame, token),
                    token, TaskCreationOptions.LongRunning, TaskScheduler.Default).ConfigureAwait(false);
            else
                await CameraAsync(source.Id, frame, token).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            if (!token.IsCancellationRequested)
                error(source.IsScreen ? "Screen sharing stopped. Choose an available display." :
                    ex is UnauthorizedAccessException ? "Allow camera access for desktop apps in Windows Settings." :
                    "Camera stopped. Check the selected camera and try again.");
        }
        finally
        {
            lock (cancel)
            {
                finished = true;
                cancel.Dispose();
            }
        }
    }

    internal static (int Width, int Height) FrameSize(int width, int height)
    {
        if (width < 2 || height < 2) throw new InvalidOperationException("Invalid video dimensions.");
        double scale = Math.Min(1, Math.Min(640d / width, 480d / height));
        // Even dimensions for chroma subsampling, including portrait displays.
        int Even(int value) => Math.Clamp((int)Math.Round(value * scale / 2) * 2, 2, value & ~1);
        return (Even(width), Even(height));
    }

    internal static void Opaque(byte[] pixels)
    {
        // The high byte is reserved in a GDI BGR32 DIB and can be zero.
        foreach (ref uint pixel in MemoryMarshal.Cast<byte, uint>(pixels)) pixel |= 0xff000000;
    }

    private static async Task CameraAsync(string id, Action<int, int, byte[]> frame, CancellationToken token)
    {
        var group = await MediaFrameSourceGroup.FromIdAsync(id).AsTask(token);
        if (group == null || group.Id != id) throw new InvalidOperationException();
        token.ThrowIfCancellationRequested();
        using var camera = new MediaCapture();
        var failed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        camera.Failed += (_, _) => failed.TrySetResult();
        await camera.InitializeAsync(new MediaCaptureInitializationSettings
        {
            SourceGroup = group,
            StreamingCaptureMode = StreamingCaptureMode.Video,
            SharingMode = MediaCaptureSharingMode.SharedReadOnly,
            MemoryPreference = MediaCaptureMemoryPreference.Cpu
        }).AsTask(token).ConfigureAwait(false);

        token.ThrowIfCancellationRequested();
        var source = camera.FrameSources.Values.Where(s => IsVideo(s.Info))
            .OrderByDescending(s => s.Info.MediaStreamType == MediaStreamType.VideoPreview).First();
        var format = source.CurrentFormat.VideoFormat;
        var (width, height) = FrameSize((int)format.Width, (int)format.Height);
        var size = new BitmapSize { Width = (uint)width, Height = (uint)height };
        using var reader = await camera.CreateFrameReaderAsync(source, MediaEncodingSubtypes.Bgra8, size)
            .AsTask(token).ConfigureAwait(false);
        reader.AcquisitionMode = MediaFrameReaderAcquisitionMode.Realtime;
        var pixels = new byte[width * height * 4];
        var buffer = pixels.AsBuffer();
        long next = 0;
        using var available = new SemaphoreSlim(1, 1);
        using var watchdog = new Timer(_ => failed.TrySetResult());
        void Arrived(MediaFrameReader sender, MediaFrameArrivedEventArgs args)
        {
            bool acquired = false;
            try
            {
                if (token.IsCancellationRequested || failed.Task.IsCompleted) return;
                acquired = available.Wait(0);
                if (!acquired) return;
                using var sample = sender.TryAcquireLatestFrame();
                long now = Environment.TickCount64;
                if (sample == null || now < next) return;
                using var bitmap = sample.VideoMediaFrame?.SoftwareBitmap;
                if (bitmap == null || bitmap.PixelWidth != width || bitmap.PixelHeight != height ||
                    bitmap.BitmapPixelFormat != BitmapPixelFormat.Bgra8) throw new InvalidOperationException();
                bitmap.CopyToBuffer(buffer);
                Opaque(pixels);
                // Retain the target cadence on a 15 or 30 Hz camera even if
                // frames arrive just after a deadline.
                next = Math.Max(next + FramePeriodMs, now + FramePeriodMs / 2);
                watchdog.Change(8000, Timeout.Infinite);
                if (!token.IsCancellationRequested && !failed.Task.IsCompleted) frame(width, height, pixels);
            }
            catch (Exception) { failed.TrySetResult(); }
            finally { if (acquired) available.Release(); }
        }

        token.ThrowIfCancellationRequested();
        reader.FrameArrived += Arrived;
        bool started = false;
        try
        {
            started = await reader.StartAsync().AsTask(token).ConfigureAwait(false) == MediaFrameReaderStartStatus.Success;
            if (!started) throw new InvalidOperationException();
            watchdog.Change(8000, Timeout.Infinite);
            await failed.Task.WaitAsync(token).ConfigureAwait(false);
            throw new InvalidOperationException();
        }
        finally
        {
            reader.FrameArrived -= Arrived;
            // Completion allows the caller to dispose its encoder, so wait for
            // an in-flight callback to return the borrowed pixels first.
            await available.WaitAsync().ConfigureAwait(false);
            if (started) await reader.StopAsync().AsTask().ConfigureAwait(false);
        }
    }

    public void Dispose()
    {
        lock (cancel)
        {
            if (!finished) cancel.Cancel();
        }
    }
}
