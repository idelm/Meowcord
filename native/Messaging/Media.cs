using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace Meowcord.Native;

public static partial class MessageView
{
    internal static readonly Regex ReactionUrl = new(@"^https://nekos\.best/api/v2/[a-z]+/[0-9a-f-]{36}\.gif$");
    private static readonly Regex Ticket = new(@"^/api/embed/media/[A-Za-z0-9_-]+$");
    private static readonly SemaphoreSlim Downloads = new(4);
    private static readonly ConditionalWeakTable<MeowClient, Dictionary<string,Task<byte[]>>> Media = new();

    // Snapshots may replace a whole conversation. Keep recent responses and
    // in-flight requests in memory for this connection and account only.
    internal static async Task<byte[]> GetBytes(NativeContext ctx, string path)
    {
        var cache = Media.GetOrCreateValue(ctx.Client);
        string key = Id(ctx.Me) + "\n" + path;
        if (cache.TryGetValue(key,out var pending)) return await pending;
        async Task<byte[]> Fetch()
        {
            await Downloads.WaitAsync();
            try
            {
                if (ReactionUrl.IsMatch(path)) return await NativeContext.ReactionGifAsync(path);
                return await ctx.Client.GetFileAsync(path,path.StartsWith("/api/embed?") ? 65536 : 16777216);
            }
            finally { Downloads.Release(); }
        }
        var request = Fetch();
        cache[key] = request;
        try
        {
            var data = await request;
            long bytes = cache.Values.Where(t => t.IsCompletedSuccessfully).Sum(t => t.Result.LongLength);
            foreach (var hit in cache.Where(p => p.Value.IsCompletedSuccessfully).ToArray())
            {
                if (cache.Count <= 120 && bytes <= 48L * 1024 * 1024) break;
                cache.Remove(hit.Key);
                bytes -= hit.Value.Result.Length;
            }
            return data;
        }
        catch { cache.Remove(key); throw; }
    }

    internal static void OnScreen(FrameworkElement element, Func<Task> load)
    {
        bool started = false;
        Observe(element,async visible =>
        {
            if (!visible || started) return;
            started = true;
            try { await load(); }
            catch (Exception) { element.ToolTip = "Preview unavailable"; }
        });
    }

    private static string FileSize(long bytes) => bytes switch
    {
        < 1024 => $"{bytes} B",
        < 1048576 => $"{Math.Ceiling(bytes/1024d)} KB",
        _ => $"{bytes/1048576d:0.0} MB"
    };

    private static async Task Save(NativeContext ctx, string path, string original)
    {
        try
        {
            var name = Regex.Replace(Path.GetFileName(original),@"[\x00-\x1f\\/:*?""<>|\u202a-\u202e\u2066-\u2069]","_").Trim();
            var dialog = new SaveFileDialog { FileName = name, Title = "Save attachment", OverwritePrompt = true };
            if (dialog.ShowDialog(ctx.Shell) != true) return;
            var data = await GetBytes(ctx,path);
            await File.WriteAllBytesAsync(dialog.FileName,data);
            // Preserve Windows' download warning on files from other people.
            try { await File.WriteAllTextAsync(dialog.FileName + ":Zone.Identifier","[ZoneTransfer]\r\nZoneId=3\r\n"); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or NotSupportedException) { }
            ctx.Notify("Saved " + Path.GetFileName(dialog.FileName));
        }
        catch (Exception error) { ctx.Notify(error.Message); }
    }

    private static FrameworkElement Attachment(NativeContext ctx, JsonObject file)
    {
        string name = S(file,"name"), type = S(file,"type"), path = S(file,"url");
        var panel = new StackPanel { Margin = new Thickness(0,6,0,0), MaxWidth = 414,
            HorizontalAlignment = HorizontalAlignment.Left };
        bool gif = type == "image/gif" || name.EndsWith(".gif",StringComparison.OrdinalIgnoreCase);
        if (type.StartsWith("image/"))
            panel.Children.Add(Picture(ctx,path,name,412,304,false,gif ? path : null));
        if (type.StartsWith("video/") || type.StartsWith("audio/"))
            panel.Children.Add(Player(ctx,path,type));
        var download = ButtonFor("↓   " + name + "     " + FileSize(N(file,"size")), () => _ = Save(ctx,path,name),Dim);
        download.HorizontalAlignment = HorizontalAlignment.Left;
        download.ToolTip = "Save " + name;
        if (gif) FavoriteMenu(ctx,download,path,name);
        panel.Children.Add(download);
        return panel;
    }

    private static bool IsFavorite(NativeContext ctx, string url) =>
        Rows(ctx.State,"gifFavorites").Any(f => S(f,"url") == url);

    private static string FavoriteLabel(bool saved) => saved ? "Remove from GIF favorites" : "Add to GIF favorites";

    private static (string Label, Action? Action) FavoriteAction(NativeContext ctx, string url, string title) =>
        (FavoriteLabel(IsFavorite(ctx,url)), () => ctx.FavoriteGif(url,title));

    private static void FavoriteMenu(NativeContext ctx, FrameworkElement target, string url, string title) =>
        OnMenu(target,anchor => ctx.Shell.Menu(anchor,FavoriteAction(ctx,url,title)));

    private static Grid WithFavorite(NativeContext ctx, FrameworkElement picture, string url, string title)
    {
        var star = new Button { Width = 30, Height = 30, FontSize = 19, Margin = new Thickness(6),
            HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top,
            Background = PanelInk, Cursor = Cursors.Hand, Padding = new Thickness(0) };
        void Refresh()
        {
            bool saved = IsFavorite(ctx,url);
            star.Foreground = saved ? Pink : White;
            star.Content = saved ? "♥" : "♡";
            star.ToolTip = FavoriteLabel(saved);
            System.Windows.Automation.AutomationProperties.SetName(star,FavoriteLabel(saved));
        }
        Refresh();
        star.MouseEnter += (_,_) => Refresh();
        star.Click += (_,_) => ctx.FavoriteGif(url,title);
        var grid = new Grid { HorizontalAlignment = HorizontalAlignment.Left, Children = { picture, star } };
        FavoriteMenu(ctx,grid,url,title);
        return grid;
    }

    private static async Task<BitmapSource> DecodeImage(byte[] bytes, int width)
    {
        await Decoders.WaitAsync();
        try
        {
            // NativeContext.Decode returns a frozen BitmapSource that the UI
            // thread can use without keeping any decoder buffers alive.
            return await Task.Run(() => NativeContext.Decode(bytes,width) ?? throw new InvalidDataException());
        }
        finally { Decoders.Release(); }
    }

    private static async Task Enlarge(NativeContext ctx, Border box, byte[] bytes, string title, bool gif)
    {
        box.IsEnabled = false;
        try
        {
            var full = gif ? Gif(bytes,1200,930) :
                new Image { Source = await DecodeImage(bytes,2400), Stretch = Stretch.Uniform };
            if (!box.IsLoaded) return;
            // Thumbnails reserve a fixed height. The enlarged view instead
            // scales uniformly with the available space as the shell resizes.
            full.Height = double.NaN;
            if (full is Image image) image.StretchDirection = StretchDirection.Both;
            full.HorizontalAlignment = HorizontalAlignment.Stretch;
            RenderOptions.SetBitmapScalingMode(full, BitmapScalingMode.HighQuality);
            var viewer = new Border { Background = PanelInk, Padding = new Thickness(12), Child = full };
            var view = ctx.Shell.OpenSheet(string.IsNullOrWhiteSpace(title) ? "Image" : title,
                viewer,1200,930,scroll:false);
            await view.Completion;
        }
        catch (Exception error) { ctx.Notify(error.Message); }
        finally { box.IsEnabled = true; }
    }

    internal static FrameworkElement Picture(NativeContext ctx, string path, string title, int width, int height,
        bool inline = false, string? favorite = null)
    {
        var box = new Border { HorizontalAlignment = HorizontalAlignment.Left, MaxWidth = width,
            MaxHeight = height, Child = Label(inline ? title : "Loading image…",Dim), ToolTip = title };
        if (inline) { box.Width = width; box.Height = height; }
        OnScreen(box, async () =>
        {
            try
            {
                var bytes = await GetBytes(ctx,path);
                if (!box.IsLoaded) return;
                bool gif = bytes.AsSpan().StartsWith("GIF8"u8);
                if (gif) box.Child = Gif(bytes,width,height);
                else
                {
                    var source = await DecodeImage(bytes,width*2);
                    if (!box.IsLoaded) return;
                    box.Child = new Image { Source = source, Stretch = Stretch.Uniform,
                        StretchDirection = inline ? StretchDirection.Both : StretchDirection.DownOnly };
                }
                if (!inline)
                {
                    if (gif && favorite == null && path.StartsWith("/uploads/")) FavoriteMenu(ctx,box,path,title);
                    Click(box, () => _ = Enlarge(ctx,box,bytes,title,gif));
                }
            }
            catch (Exception) { box.Child = Label(inline ? title : "Image unavailable",Dim); }
        });
        return favorite == null ? box : WithFavorite(ctx,box,favorite,title);
    }

    private static FrameworkElement Embed(NativeContext ctx, Uri uri)
    {
        string url = uri.AbsoluteUri;
        if (ReactionUrl.IsMatch(url)) return Picture(ctx,url,"Reaction GIF",412,304,false,url);
        var panel = new StackPanel { MaxWidth = 412, HorizontalAlignment = HorizontalAlignment.Left };
        OnScreen(panel,async () =>
        {
            var path = "/api/embed?url=" + Uri.EscapeDataString(url);
            var data = await GetBytes(ctx,path);
            if (!panel.IsLoaded || JsonNode.Parse(data) is not JsonObject card) return;
            var media = S(card,"media");
            var title = S(card,"title") is { Length: > 0 } t ? t : uri.Host;
            var kind = S(card,"kind");
            bool gif = Flag(card,"loop") || uri.AbsolutePath.EndsWith(".gif",StringComparison.OrdinalIgnoreCase);
            panel.Margin = new Thickness(0,6,0,0);
            if (Ticket.IsMatch(media) && kind == "image")
            {
                panel.Children.Add(Picture(ctx,media,title,412,304,false,gif ? url : null));
                return;
            }
            var copy = new StackPanel { Margin = new Thickness(12,8,gif ? 46 : 12,10) };
            copy.Children.Add(Label(S(card,"site"),Dim,11));
            var heading = Label(title,LinkBlue,15,true);
            heading.TextWrapping = TextWrapping.Wrap;
            copy.Children.Add(heading);
            if (S(card,"description") is { Length: > 0 } summary)
            {
                var description = Label(summary);
                description.TextWrapping = TextWrapping.Wrap;
                copy.Children.Add(description);
            }
            var link = new Border { Background = PanelInk, BorderBrush = Pink, BorderThickness = new Thickness(3,0,0,0), Child = copy };
            Click(link,() => Open(ctx,uri));
            panel.Children.Add(gif ? WithFavorite(ctx,link,url,title) : link);
            if (Ticket.IsMatch(media) && kind is "video" or "audio") panel.Children.Add(Player(ctx,media,kind));
            else if (S(card,"thumbnail") is { Length: > 0 } thumb && Ticket.IsMatch(thumb))
                panel.Children.Add(Picture(ctx,thumb,title,412,220));
        });
        return panel;
    }

    // MediaElement needs a seekable file and does not share the authenticated
    // HTTP session. Download only on Play and close the private copy on unload.
    private static FrameworkElement Player(NativeContext ctx, string path, string mime)
    {
        bool video = mime.StartsWith("video",StringComparison.Ordinal);
        var player = new MediaElement { LoadedBehavior = MediaState.Manual, UnloadedBehavior = MediaState.Close,
            Width = video ? 390 : 0, MaxHeight = 270, Visibility = Visibility.Collapsed };
        var panel = new StackPanel();
        var play = new Button { Content = video ? "▶  Play video" : "▶  Play audio", HorizontalAlignment = HorizontalAlignment.Left };
        panel.Children.Add(player);
        panel.Children.Add(play);
        string? temp = null;
        bool playing = false;
        void Close()
        {
            player.Close();
            player.Source = null;
            player.Visibility = Visibility.Collapsed;
            playing = false;
            play.Content = video ? "▶  Play video" : "▶  Play audio";
            if (temp != null)
            {
                try { File.Delete(temp); }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
                temp = null;
            }
        }
        panel.Unloaded += (_,_) => Close();
        player.MediaFailed += (_,_) => { Close(); ctx.Notify("Windows could not play this format. Try saving the attachment."); };
        player.MediaEnded += (_,_) => { player.Stop(); playing = false; play.Content = "▶  Replay"; };
        play.Click += async (_,_) =>
        {
            play.IsEnabled = false;
            try
            {
                if (temp == null)
                {
                    var bytes = await GetBytes(ctx,path);
                    if (!panel.IsLoaded) return;
                    string ext = mime switch
                    {
                        "video/webm" => ".webm", "audio/ogg" => ".ogg", "audio/wav" => ".wav",
                        "audio/mp4" => ".m4a", _ => video ? ".mp4" : ".mp3"
                    };
                    string file = Path.Combine(Path.GetTempPath(), "Meowcord-" + Guid.NewGuid().ToString("N") + ext);
                    temp = file;
                    await File.WriteAllBytesAsync(file,bytes);
                    if (!panel.IsLoaded || temp != file) { File.Delete(file); return; }
                    player.Source = new Uri(file);
                    if (video) player.Visibility = Visibility.Visible;
                }
                if (playing) player.Pause(); else player.Play();
                playing = !playing;
                play.Content = playing ? "Ⅱ  Pause" : "▶  Resume";
            }
            catch (Exception e) { Close(); ctx.Notify(e.Message); }
            finally { play.IsEnabled = true; }
        };
        return panel;
    }
}
