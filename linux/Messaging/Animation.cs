using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Platform;
using Avalonia.Threading;
using Avalonia.VisualTree;
using SkiaSharp;

namespace Meowcord.Native;

public static partial class MessageView
{
    private sealed record Frame(Bitmap Bitmap, TimeSpan Delay);
    private static readonly SemaphoreSlim Decoders = new(2);

    // Skia composites GIF frame patches and applies the previous disposal.
    // A seek back to a dependency is needed only after restore-to-previous.
    private static List<Frame> Frames(byte[] data, int maxWidth, int maxHeight, CancellationToken stop)
    {
        using var encoded = SKData.CreateCopy(data);
        using var decoder = SKCodec.Create(encoded) ?? throw new InvalidDataException();
        int count = decoder.FrameCount, w = decoder.Info.Width, h = decoder.Info.Height;
        if (w < 1 || h < 1 || count < 1 || (long)w*h > 12000000) throw new InvalidDataException();
        if (count > 600 || (long)w*h*count > 180000000L) count = 1;
        // Keep decoded frame storage below 24 MiB per visible animation.
        double scale = Math.Min(1,Math.Min(Math.Min((double)maxWidth/w,(double)maxHeight/h),
            Math.Sqrt(6*1024*1024d / (w*h*count))));
        int width = Math.Max(1,(int)(w*scale)), height = Math.Max(1,(int)(h*scale));
        using var canvas = new SKBitmap(new SKImageInfo(w,h,SKColorType.Bgra8888,SKAlphaType.Premul));
        var result = new List<Frame>(count);
        try
        {
            for(int i = 0; i < count; i++)
            {
                stop.ThrowIfCancellationRequested();
                decoder.GetFrameInfo(i,out var frame);
                int prior = frame.RequiredFrame == i - 1 ? i - 1 : -1;
                var status = decoder.GetPixels(canvas.Info,canvas.GetPixels(),new SKCodecOptions(i,prior));
                if (status != SKCodecResult.Success) throw new InvalidDataException();
                using var resized = width == w && height == h ? null :
                    canvas.Resize(new SKImageInfo(width,height,SKColorType.Bgra8888,SKAlphaType.Premul),SKFilterQuality.Low)
                        ?? throw new InvalidDataException();
                var pixels = resized ?? canvas;
                var bitmap = new Bitmap(PixelFormat.Bgra8888,AlphaFormat.Premul,pixels.GetPixels(),
                    new PixelSize(width,height),new Vector(96,96),pixels.RowBytes);
                result.Add(new Frame(bitmap,TimeSpan.FromMilliseconds(frame.Duration < 20 ? 100 : frame.Duration)));
            }
            return result;
        }
        catch
        {
            foreach (var frame in result) frame.Bitmap.Dispose();
            throw;
        }
    }

    // Start image work when a row approaches the viewport. ScrollViewer
    // retains event subscribers, so detach as soon as the row is recycled.
    private static void Observe(Control element, Action<bool> change)
    {
        ScrollViewer? scroll = null;
        bool visible = false;
        void Set(bool on)
        {
            if (visible == on) return;
            visible = on;
            change(on);
        }
        void Test()
        {
            if (!element.IsLoaded || !element.IsEffectivelyVisible) { Set(false); return; }
            if (scroll == null) { Set(true); return; }
            var pos = element.TranslatePoint(default,scroll);
            Set(pos.HasValue && pos.Value.Y < scroll.Bounds.Height + 260 && pos.Value.Y + element.Bounds.Height > -260);
        }
        void Scrolled(object? sender, ScrollChangedEventArgs e) => Test();
        element.Loaded += (_,_) =>
        {
            scroll = element.FindAncestorOfType<ScrollViewer>();
            if (scroll != null) scroll.ScrollChanged += Scrolled;
            Test();
        };
        element.EffectiveViewportChanged += (_,_) => Test();
        element.Unloaded += (_,_) =>
        {
            if (scroll != null) scroll.ScrollChanged -= Scrolled;
            scroll = null;
            Set(false);
        };
    }

    public static Control Gif(byte[] bytes, int maxWidth, int maxHeight)
    {
        var image = new Image { MaxWidth = maxWidth, MaxHeight = maxHeight, Stretch = Stretch.Uniform,
            StretchDirection = StretchDirection.DownOnly, HorizontalAlignment = HorizontalAlignment.Left };
        if (bytes.Length >= 10)
        {
            int w = BitConverter.ToUInt16(bytes,6), h = BitConverter.ToUInt16(bytes,8);
            if (w > 0 && h > 0) image.Height = Math.Min(h,Math.Min(maxHeight,(double)maxWidth*h/w));
        }
        var timer = new DispatcherTimer(DispatcherPriority.Background);
        CancellationTokenSource? loading = null;
        List<Frame>? frames = null;
        int index = 0;
        timer.Tick += (_,_) =>
        {
            if (frames == null || !image.IsLoaded) { timer.Stop(); return; }
            index = (index+1)%frames.Count;
            image.Source = frames[index].Bitmap;
            timer.Interval = frames[index].Delay;
        };
        Observe(image,async visible =>
        {
            if (!visible)
            {
                loading?.Cancel();
                timer.Stop();
                image.Source = null;
                if (frames != null) foreach (var frame in frames) frame.Bitmap.Dispose();
                frames = null;
                return;
            }
            using var cancel = new CancellationTokenSource();
            loading = cancel;
            try
            {
                await Decoders.WaitAsync(cancel.Token);
                try
                {
                    var decoded = await Task.Run(() => Frames(bytes,maxWidth,maxHeight,cancel.Token),cancel.Token);
                    if (cancel.IsCancellationRequested)
                    {
                        foreach (var frame in decoded) frame.Bitmap.Dispose();
                        return;
                    }
                    index = 0;
                    frames = decoded;
                    image.Source = frames[0].Bitmap;
                    timer.Interval = frames[0].Delay;
                    if (frames.Count > 1) timer.Start();
                }
                finally { Decoders.Release(); }
            }
            catch (OperationCanceledException) { }
            catch (Exception) { ToolTip.SetTip(image, "GIF preview unavailable"); }
            finally { if (loading == cancel) loading = null; }
        });
        return image;
    }
}
