using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Controls.Documents;
using Avalonia.Input;

namespace Meowcord.Native;

public static partial class MessageView
{
    // The same tokens as src/messaging/Markdown.tsx. User text stays in Avalonia
    // runs, never interpreted as XAML, HTML, a shell command, or a local path.
    private static readonly Regex Token = new(
        @"\\[\\\x60*_~|#>@]|https?://[^\s<>|\x60]+|\x60{3}|\x60|\|\||\*{3}|\*{2}|__|~~|\*|(?<![\p{L}\p{N}])_|:[a-zA-Z0-9_]{2,32}:|(?<![\p{L}\p{N}_])[@#][\p{L}\p{N}_-]+|^(?:#{1,3}|>|-#|[-+]) ",
        RegexOptions.Multiline | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static bool Mentions(string text, JsonObject me)
    {
        var tag = S(me,"username");
        if (tag == "") tag = Name(me).Replace(" ", "");
        var body = Regex.Replace(text,@"\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]+\x60|https?://[^\s<>|]+"," ");
        return Regex.Matches(body,@"(?<![\p{L}\p{N}_\\])@([\p{L}\p{N}_-]+)")
            .Any(m => m.Groups[1].Value.Equals(tag, StringComparison.OrdinalIgnoreCase));
    }

    private static void AddText(NativeContext ctx, StackPanel body, string text, long editedAt)
    {
        var block = new TextBlock { TextWrapping = TextWrapping.Wrap, Foreground = White, FontSize = 15 };
        var links = new HashSet<Uri>();
        Render(ctx, block.Inlines!, text.ReplaceLineEndings("\n"), 0, ctx.ShowPreviews ? links : null);
        if (editedAt > 0)
        {
            var edited = Label("  (edited)",Dim,11);
            ToolTip.SetTip(edited,Local(editedAt).ToString("F"));
            block.Inlines!.Add(new InlineUIContainer(edited));
        }
        body.Children.Add(block);
        // Check the entire source too. A multiline code block or spoiler
        // may cross the end of a heading, quote, or other nested text span.
        var visible = Regex.Replace(text,@"\|\|[\s\S]+?\|\||\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]+\x60|<https?://[^>]+>"," ",RegexOptions.IgnoreCase);
        foreach (var url in links)
            if (visible.Contains(url.OriginalString.TrimEnd('/'),StringComparison.OrdinalIgnoreCase))
                body.Children.Add(Embed(ctx,url));
    }

    private static InlineUIContainer Link(string label, string hint, Action action, bool tag = false)
    {
        var link = new TextBlock { Text=label, Foreground=tag ? Pink : LinkBlue,
            MaxWidth=480, TextTrimming=TextTrimming.CharacterEllipsis, Focusable=true,
            Background=tag ? Tint : Brushes.Transparent, TextDecorations=tag ? null : TextDecorations.Underline };
        ToolTip.SetTip(link,hint);
        Click(link,action);
        link.KeyDown += (_,e) => { if(e.Key==Key.Enter) { e.Handled=true; action(); } };
        return new InlineUIContainer(link);
    }

    private static void Open(NativeContext ctx, Uri url)
    {
        if (url.Scheme is not ("http" or "https") || url.UserInfo.Length != 0) return;
        try { Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute = true }); }
        catch (Exception ex) { ctx.Notify(ex.Message); }
    }

    private static Inline Url(NativeContext ctx, string raw, HashSet<Uri>? links)
    {
        if (!Uri.TryCreate(raw,UriKind.Absolute,out var uri) || uri.Scheme is not ("http" or "https") ||
            uri.UserInfo.Length != 0 || raw.Contains('\\')) return new Run(raw);
        var origin = uri.GetLeftPart(UriPartial.Authority);
        var local = origin.Equals(Home(ctx),StringComparison.OrdinalIgnoreCase) ||
                    origin.Equals(ctx.Origin.TrimEnd('/'),StringComparison.OrdinalIgnoreCase);
        if (local && uri.Fragment.StartsWith("#message=", StringComparison.Ordinal))
        {
            var id = Uri.UnescapeDataString(uri.Fragment[9..]);
            var destination = Rows(ctx.State,"messages").FirstOrDefault(m => Id(m) == id);
            if (destination != null) return Link("Jump to message",raw,() =>
            {
                if (S(destination,"channelId") != Id(ctx.Channel)) ctx.Select(S(destination,"channelId"));
                ctx.Jump(id);
            },true);
        }
        if (!local && links is { Count: < 3 } && uri.Scheme == "https" && uri.IsDefaultPort && raw.Length <= 2048 &&
            !Regex.IsMatch(uri.Fragment, @"^#(?:message|invite)=",RegexOptions.IgnoreCase))
            links.Add(new Uri(uri.GetLeftPart(UriPartial.Query)));
        var link = Link(raw,uri.AbsoluteUri,() => Open(ctx,uri));
        OnMenu(link.Child!,anchor =>
        {
            (string Label, Action? Action) copy = ("Copy link", () => Copy(ctx,raw));
            if (uri.AbsolutePath.EndsWith(".gif",StringComparison.OrdinalIgnoreCase) && uri.Scheme == "https")
                ctx.Shell.Menu(anchor,FavoriteAction(ctx,uri.AbsoluteUri,uri.Host + " GIF"),copy);
            else ctx.Shell.Menu(anchor,copy);
        });
        return link;
    }

    private static Inline Emoji(NativeContext ctx, string code)
    {
        var name = code[1..^1].ToLowerInvariant();
        var sticker = Regex.Match(name, @"^meow([1-9]|1[0-6])$");
        var emoji = Rows(ctx.Server,"emojis").FirstOrDefault(e => S(e,"name") == name);
        var number = sticker.Groups[1].Value;
        var path = sticker.Success ? "/art/" + (number == "2" ? "3" : number) + ".webp" : S(emoji,"url");
        if (path == "") return new Run(code);
        var size = sticker.Success || S(emoji,"kind") == "sticker" ? 86 : 24;
        var item = Picture(ctx,path,code,size,size,true);
        ToolTip.SetTip(item, code);
        return new InlineUIContainer(item) { BaselineAlignment = BaselineAlignment.Center };
    }

    private static void Render(NativeContext ctx, InlineCollection runs, string source, int depth, HashSet<Uri>? links)
    {
        if (depth > 6) { runs.Add(new Run(source)); return; }
        int at = 0;
        while (at < source.Length)
        {
            var match = Token.Match(source,at);
            if (!match.Success) { runs.Add(new Run(source[at..])); break; }
            if (match.Index > at) runs.Add(new Run(source[at..match.Index]));
            string mark = match.Value;
            at = match.Index + mark.Length;
            if (mark.StartsWith('\\')) { runs.Add(new Run(mark[1..])); continue; }
            if (mark.EndsWith(' '))
            {
                int end = source.IndexOf('\n',at);
                if (end < 0) end = source.Length;
                var line = new Span();
                if (mark == "> ") { line.Foreground = Dim; line.Inlines.Add(new Run("┃  ") { Foreground = Pink }); }
                else if (mark == "-# ") { line.FontSize = 12; line.Foreground = Dim; }
                else if (mark[0] == '#') { line.FontSize = 27 - mark.Length * 2; line.FontWeight = FontWeight.Bold; }
                else line.Inlines.Add(new Run("  •   ") { Foreground = Pink });
                Render(ctx,line.Inlines,source[at..end],depth + 1,links);
                runs.Add(line);
                at = end;
                continue;
            }
            if (mark.StartsWith("http",StringComparison.OrdinalIgnoreCase))
            {
                var raw = mark.TrimEnd('.',',','!','?',':',';');
                at = match.Index + raw.Length;
                bool suppressed = match.Index > 0 && source[match.Index - 1] == '<';
                runs.Add(Url(ctx,raw,suppressed ? null : links));
                continue;
            }
            if (mark[0] == ':') { runs.Add(Emoji(ctx,mark)); continue; }
            if (mark[0] == '@')
            {
                var name = mark[1..];
                var user = ctx.Users.Values.FirstOrDefault(u => S(u,"username").Equals(name,StringComparison.OrdinalIgnoreCase))
                    ?? ctx.Users.Values.FirstOrDefault(u => Name(u).Replace(" ","").Equals(name,StringComparison.OrdinalIgnoreCase));
                runs.Add(user == null ? new Run(mark) : Link("@" + Name(user),mark,() => ctx.Profile(Id(user)),true));
                continue;
            }
            if (mark[0] == '#')
            {
                var room = Rows(ctx.State,"channels").FirstOrDefault(c => S(c,"serverId") == S(ctx.Channel,"serverId") &&
                    S(c,"type") == "text" && Regex.Replace(S(c,"name").Trim(),@"\s+","-").Equals(mark[1..],StringComparison.OrdinalIgnoreCase));
                runs.Add(room == null ? new Run(mark) : Link("#" + S(room,"name"),mark,() => ctx.Select(Id(room)),true));
                continue;
            }
            int close = source.IndexOf(mark,at,StringComparison.Ordinal);
            if (close <= at) { runs.Add(new Run(mark)); continue; }
            string rawBody = source[at..close];
            at = close + mark.Length;
            if (mark[0] == '\x60')
            {
                bool multi = mark.Length == 3;
                var code = multi ? Regex.Replace(rawBody,@"^[a-zA-Z0-9+#.-]{0,24}\n","").TrimEnd('\n') : rawBody;
                if (multi)
                {
                    if (match.Index > 0 && source[match.Index-1] != '\n') runs.Add(new LineBreak());
                    runs.Add(Link(" Copy code ","Copy code",() => Copy(ctx,code),true));
                    runs.Add(new LineBreak());
                }
                runs.Add(new Run(code) { FontFamily = new FontFamily("Noto Sans Mono, DejaVu Sans Mono, monospace"), Background = PanelInk, FontSize = 14 });
                if (multi && at < source.Length && source[at] != '\n') runs.Add(new LineBreak());
                continue;
            }
            var span = new Span();
            runs.Add(span);
            if (mark == "||")
            {
                span.Inlines.Add(Link(" Spoiler ","Reveal spoiler",() =>
                {
                    span.Inlines.Clear();
                    Render(ctx,span.Inlines,rawBody,depth+1,null);
                }, true));
                continue;
            }
            if (mark is "**" or "***") span.FontWeight = FontWeight.Bold;
            if (mark is "_" or "*" or "***") span.FontStyle = FontStyle.Italic;
            if (mark == "__") span.TextDecorations = TextDecorations.Underline;
            if (mark == "~~") span.TextDecorations = TextDecorations.Strikethrough;
            Render(ctx,span.Inlines,rawBody,depth + 1,links);
        }
    }
}
