using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Platform;

namespace Meowcord.Native;

public static partial class MessageView
{
    private static readonly Lazy<string> PlaybackScript = new(() =>
    {
        using var input = typeof(MessageView).Assembly.GetManifestResourceStream("Meowcord.playback.py")
            ?? throw new IOException("Missing media player.");
        using var reader = new StreamReader(input);
        return reader.ReadToEnd();
    });

    // The authenticated URL and cookies stay in the client. GStreamer receives
    // bytes via stdin. Closing the chat tears down the decoder and audio sink.
    private static Control Player(NativeContext ctx, string path, string mime)
    {
        bool video = mime.StartsWith("video",StringComparison.Ordinal);
        var preview = new Image { Width = 390, MaxHeight = 270, Stretch = Stretch.Uniform, IsVisible = false };
        var panel = new StackPanel();
        var label = video ? "▶  Play video" : "▶  Play audio";
        var play = new Button { Content = label, HorizontalAlignment = HorizontalAlignment.Left };
        panel.Children.Add(preview);
        panel.Children.Add(play);
        Process? decoder = null;
        WriteableBitmap? picture = null;
        bool paused = false;
        int generation = 0;

        void Close()
        {
            generation++;
            var player = decoder;
            decoder = null;
            MediaProcess.Stop(player);
            preview.Source = null;
            picture?.Dispose();
            picture = null;
            preview.IsVisible = false;
            paused = false;
            play.IsEnabled = true;
            play.Content = label;
        }

        async Task Start(int key)
        {
            var bytes = await GetBytes(ctx,path);
            if (!panel.IsLoaded || generation != key) return;
            using var process = MediaProcess.Start("python3","-I","-u","-c",PlaybackScript.Value,
                video ? "video" : "audio",bytes.Length.ToString(CultureInfo.InvariantCulture));
            decoder = process;
            try
            {
                await process.StandardInput.BaseStream.WriteAsync(bytes);
                if (key != generation) return;
                play.Content = "Ⅱ  Pause";
                play.IsEnabled = true;
                if (video)
                {
                    const int width = 624, height = 352;
                    var frame = new byte[width * height * 4];
                    using var stream = process.StandardOutput.BaseStream;
                    while (key == generation)
                    {
                        try { await stream.ReadExactlyAsync(frame); }
                        catch (EndOfStreamException) { break; }
                        if (key != generation) return;
                        if (picture == null)
                        {
                            picture = new WriteableBitmap(new PixelSize(width,height),new Vector(96,96),
                                PixelFormat.Bgra8888,AlphaFormat.Opaque);
                            preview.Source = picture;
                            preview.IsVisible = true;
                        }
                        using (var buffer = picture.Lock())
                        {
                            if (buffer.RowBytes == width*4) Marshal.Copy(frame,0,buffer.Address,frame.Length);
                            else for (int y=0; y<height; y++)
                                Marshal.Copy(frame,y*width*4,buffer.Address+y*buffer.RowBytes,width*4);
                        }
                        preview.InvalidateVisual();
                    }
                }
                await process.WaitForExitAsync();
                if (generation != key) return;
                if (process.ExitCode != 0) throw new InvalidDataException();
                Close();
                play.Content = "▶  Replay";
            }
            finally
            {
                if (decoder == process) decoder = null;
                MediaProcess.Stop(process);
            }
        }

        panel.Unloaded += (_,_) => Close();
        play.Click += async (_,_) =>
        {
            int key = generation;
            try
            {
                if (decoder != null)
                {
                    decoder.StandardInput.BaseStream.WriteByte(paused ? (byte)'R' : (byte)'P');
                    paused = !paused;
                    play.Content = paused ? "▶  Resume" : "Ⅱ  Pause";
                }
                else
                {
                    play.IsEnabled = false;
                    play.Content = "Loading…";
                    await Start(key);
                }
            }
            catch (Exception)
            {
                if (generation != key) return;
                Close();
                ctx.Notify("Couldn’t play this media. Check GStreamer codecs or save the attachment.");
            }
        };
        return panel;
    }
}
