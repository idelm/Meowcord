using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Meowcord.Native;

public static partial class MessageView
{
    private sealed record Frame(BitmapSource Bitmap, TimeSpan Delay);
    private static readonly SemaphoreSlim Decoders = new(2);

    // WPF exposes individual GIF patches. Compose them onto a transparent
    // logical screen, honoring each frame's offset, duration and disposal.
    private static List<Frame> Frames(byte[] data, int maxWidth, int maxHeight, CancellationToken stop)
    {
        using var stream = new MemoryStream(data,false);
        var decoder = new GifBitmapDecoder(stream,BitmapCreateOptions.PreservePixelFormat,BitmapCacheOption.None);
        int w = BitConverter.ToUInt16(data,6), h = BitConverter.ToUInt16(data,8);
        var count = decoder.Frames.Count;
        if (w < 1 || h < 1 || count < 1 || (long)w*h > 12000000) throw new InvalidDataException();
        if (count > 600 || (long)w*h*count > 180000000L) count = 1;
        // Keep decoded frame storage below 24 MiB per visible animation.
        double scale = Math.Min(1,Math.Min(Math.Min((double)maxWidth/w,(double)maxHeight/h),
            Math.Sqrt(6*1024*1024d / (w*h*count))));
        int width = Math.Max(1,(int)(w*scale)), height = Math.Max(1,(int)(h*scale));
        var canvas = new int[width*height];
        var result = new List<Frame>(count);
        int[] patch = [];
        for (int i = 0; i < count; i++)
        {
            stop.ThrowIfCancellationRequested();
            var frame = decoder.Frames[i];
            var metadata = frame.Metadata as BitmapMetadata;
            int Get(string key) => Convert.ToInt32(metadata?.GetQuery(key));
            int left = Get("/imgdesc/Left"), top = Get("/imgdesc/Top");
            int dispose = Get("/grctlext/Disposal"), delay = Get("/grctlext/Delay");
            int pw = frame.PixelWidth, ph = frame.PixelHeight;
            if (left+pw > w || top+ph > h) throw new InvalidDataException();
            var previous = dispose == 3 ? (int[])canvas.Clone() : null;
            if (patch.Length < pw*ph) patch = new int[pw*ph];
            var source = new FormatConvertedBitmap(frame,PixelFormats.Pbgra32,null,0);
            source.CopyPixels(patch,pw*4,0);
            int x0 = (left*width+w-1)/w, x1 = ((left+pw)*width+w-1)/w;
            int y0 = (top*height+h-1)/h, y1 = ((top+ph)*height+h-1)/h;
            for (int y = y0; y < y1; y++)
            {
                int offset = (y*h/height-top)*pw;
                for (int x = x0; x < x1; x++)
                {
                    int pixel = patch[offset+x*w/width-left];
                    if ((pixel & 0xff000000) != 0) canvas[y*width+x] = pixel;
                }
            }
            var bitmap = BitmapSource.Create(width,height,96,96,PixelFormats.Pbgra32,null,canvas,width*4);
            bitmap.Freeze();
            result.Add(new Frame(bitmap,TimeSpan.FromMilliseconds(delay < 2 ? 100 : delay*10)));
            if (dispose == 2)
                for (int y = y0; y < y1; y++) Array.Clear(canvas,y*width+x0,x1-x0);
            else if (previous != null) canvas = previous;
        }
        return result;
    }

    // Start image work when a row approaches the viewport. ScrollViewer
    // retains event subscribers, so detach as soon as the row is recycled.
    private static void Observe(FrameworkElement element, Action<bool> change)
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
            if (!element.IsLoaded || !element.IsVisible) { Set(false); return; }
            if (scroll == null) { Set(true); return; }
            if (!scroll.IsAncestorOf(element)) { Set(false); return; }
            var pos = element.TranslatePoint(new Point(),scroll);
            Set(pos.Y < scroll.ActualHeight + 260 && pos.Y + element.ActualHeight > -260);
        }
        void Scrolled(object sender, ScrollChangedEventArgs e) => Test();
        element.Loaded += (_,_) =>
        {
            for (DependencyObject? p = element; p != null; p = VisualTreeHelper.GetParent(p))
                if (p is ScrollViewer owner) { scroll = owner; owner.ScrollChanged += Scrolled; break; }
            Test();
        };
        element.IsVisibleChanged += (_,_) => Test();
        element.Unloaded += (_,_) =>
        {
            if (scroll != null) scroll.ScrollChanged -= Scrolled;
            scroll = null;
            Set(false);
        };
    }

    public static FrameworkElement Gif(byte[] bytes, int maxWidth, int maxHeight)
    {
        var image = new Image { MaxWidth = maxWidth, MaxHeight = maxHeight, Stretch = Stretch.Uniform,
            StretchDirection = StretchDirection.DownOnly, HorizontalAlignment = HorizontalAlignment.Left };
        if (bytes.Length >= 10)
        {
            int w = BitConverter.ToUInt16(bytes,6), h = BitConverter.ToUInt16(bytes,8);
            if (w > 0 && h > 0) image.Height = Math.Min(h,Math.Min(maxHeight,(double)maxWidth*h/w));
        }
        var timer = new DispatcherTimer(DispatcherPriority.Background,image.Dispatcher);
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
                frames = null;
                image.Source = null;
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
                    if (cancel.IsCancellationRequested) return;
                    index = 0;
                    frames = decoded;
                    image.Source = frames[0].Bitmap;
                    timer.Interval = frames[0].Delay;
                    if (frames.Count > 1) timer.Start();
                }
                finally { Decoders.Release(); }
            }
            catch (OperationCanceledException) { }
            catch (Exception) { image.ToolTip = "GIF preview unavailable"; }
            finally { if (loading == cancel) loading = null; }
        });
        return image;
    }
}
