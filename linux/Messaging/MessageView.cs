using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Controls.Primitives;
using Avalonia.Controls.Documents;
using Avalonia.Input;

namespace Meowcord.Native;

public static partial class MessageView
{
    private static readonly IBrush Pink = Paint("#ffa4c7"), Dim = Paint("#a8a6b6"),
        White = Paint("#f1eff7"), PanelInk = Paint("#1d1d26"), Hover = Paint("#2d2d39"),
        Tint = Paint("#463343"), LinkBlue = Paint("#a2d6ff"), Red = Paint("#ff90a0");

    private static IBrush Paint(string hex)
    {
        return new SolidColorBrush(Color.Parse(hex));
    }

    private static string S(JsonObject? obj, string key) => obj?[key]?.ToString() ?? "";
    private static bool Flag(JsonObject? obj, string key) => obj?[key]?.ToString() is "true" or "True";
    private static long N(JsonObject? obj, string key) => long.TryParse(S(obj, key), out var n) ? n : 0L;
    private static IEnumerable<JsonObject> Rows(JsonObject? obj, string key) =>
        (obj?[key] as JsonArray)?.OfType<JsonObject>() ?? [];
    private static IEnumerable<string> Values(JsonNode? list) =>
        (list as JsonArray)?.Select(v => v?.ToString() ?? "") ?? [];
    private static string Id(JsonObject? obj) => S(obj, "id");
    private static JsonObject? User(NativeContext ctx, string id) =>
        ctx.Users.TryGetValue(id, out var user) ? user : null;
    private static string Name(JsonObject? user) => S(user, "name") is { Length: > 0 } name ? name : "Former member";
    private static DateTime Local(long ms) => DateTimeOffset.FromUnixTimeMilliseconds(
        Math.Clamp(ms, -62135596800000L, 253402300799999L)).LocalDateTime;
    private static string Home(NativeContext ctx) =>
        (S(ctx.State, "publicUrl") is { Length: > 0 } url ? url : ctx.Origin).TrimEnd('/');

    private static TextBlock Label(string text, IBrush? brush = null, double size = 13, bool bold = false) =>
        new() { Text = text, Foreground = brush ?? White, FontSize = size, TextTrimming = TextTrimming.CharacterEllipsis,
            FontWeight = bold ? FontWeight.SemiBold : FontWeight.Normal, VerticalAlignment = VerticalAlignment.Center };
    private static Button ButtonFor(string title, Action? action, IBrush? color = null)
    {
        var button = new Button { Content = Label(title, color), Padding = new Thickness(9,4,9,4),
            MinWidth = 0, MinHeight = 0, Margin = new Thickness(2), Cursor = new Cursor(StandardCursorType.Hand) };
        if (action != null) button.Click += (_, _) => action();
        return button;
    }

    private static void Click(Control target, Action action)
    {
        target.Cursor = new Cursor(StandardCursorType.Hand);
        target.PointerReleased += (_,e) =>
        {
            if (e.InitialPressMouseButton != MouseButton.Left) return;
            e.Handled=true;
            action();
        };
    }

    // Handle the innermost target first so a GIF or hyperlink never opens
    // the enclosing message's menu as well.
    private static void OnMenu(Control target, Action<Control?> open)
    {
        target.ContextRequested += (_,e) =>
        {
            e.Handled = true;
            open(e.TryGetPosition(target,out var pointer) ? null : target);
        };
    }

    private static async Task<JsonObject?> Send(NativeContext ctx, string command, object payload)
    {
        try { return await ctx.Client.SendAsync(command, payload); }
        catch (Exception e) { ctx.Notify(e.Message); return null; }
    }

    private static async void Copy(NativeContext ctx, string value)
    {
        try { await (ctx.Shell.Clipboard ?? throw new InvalidOperationException()).SetTextAsync(value); ctx.Notify("Copied to clipboard"); }
        catch (Exception) { ctx.Notify("Clipboard unavailable. Try again."); }
    }

    private static IEnumerable<JsonObject> Roles(JsonObject? server, string userId) =>
        Rows(server, "roles").Where(r => Values(r["memberIds"]).Contains(userId));
    private static bool TimedOut(JsonObject? server, string id) =>
        N(server?["timeouts"] as JsonObject, id) > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public static bool CanManage(NativeContext ctx)
    {
        var server = ctx.Server;
        var id = Id(ctx.Me);
        return server != null && Values(server["memberIds"]).Contains(id) &&
            (S(server, "ownerId") == id || (!TimedOut(server, id) &&
                Roles(server,id).Any(r => Values(r["permissions"]).Contains("manageMessages"))));
    }

    // The server remains authoritative. A thread inherits its parent's access rules.
    public static bool CanPost(NativeContext ctx)
    {
        var channel = ctx.Channel;
        var me = Id(ctx.Me);
        if (Flag(channel, "archived")) return false;
        if (S(channel, "type") == "dm")
        {
            var members = Values(channel["memberIds"]).ToHashSet();
            return members.Contains(me) && (Flag(channel,"group") || !Rows(ctx.State,"relationships")
                .Any(r => S(r,"status") == "blocked" && members.Contains(S(r,"userId"))));
        }
        var server = ctx.Server;
        var policy = S(channel, "parentId") is { Length: > 0 } parentId
            ? Rows(ctx.State, "channels").FirstOrDefault(c => Id(c) == parentId) : channel;
        if (server == null || policy == null || Id(server) != S(policy,"serverId") ||
            !Values(server["memberIds"]).Contains(me) || TimedOut(server,me)) return false;
        if (policy["privateRoleIds"] is JsonArray ids && S(server,"ownerId") != me &&
            !Roles(server,me).Any(r => Values(ids).Contains(Id(r)))) return false;
        return !Flag(policy,"readOnly") || CanManage(ctx);
    }

    private static IBrush AuthorColor(NativeContext ctx, JsonObject? user)
    {
        var role = Roles(ctx.Server,Id(user)).FirstOrDefault();
        var color = S(role ?? user,"color");
        return Regex.IsMatch(color, @"^#[0-9a-fA-F]{6}$") ? Paint(color) : Pink;
    }

    public static Control Create(NativeContext ctx, JsonObject message) => Create(ctx, message, false);

    public static Control Create(NativeContext ctx, JsonObject message, bool compact)
    {
        var id = Id(message);
        var authorId = S(message,"authorId");
        var user = User(ctx,authorId);
        var own = authorId == Id(ctx.Me);
        var canPost = CanPost(ctx);
        var canDelete = own || CanManage(ctx);
        var text = S(message,"text");
        var date = Local(N(message,"createdAt"));
        var pinned = Flag(message,"pinned");
        var reply = S(message,"replyTo");
        var thread = Rows(ctx.State,"channels").FirstOrDefault(t => S(t,"sourceId") == id);
        var canThread = canPost && thread == null && S(ctx.Channel,"type") == "text" &&
                        S(ctx.Channel,"parentId") == "" && !Flag(ctx.Channel,"forum");
        compact &= reply == "" && !pinned;
        var tagged = !own && Mentions(text,ctx.Me);
        var resting = tagged ? Paint("#362d39") : Brushes.Transparent;
        var row = new Border
        {
            BorderThickness = new Thickness(3,0,0,0), BorderBrush = tagged ? Pink : Brushes.Transparent,
            Background = resting, Padding = new Thickness(11,compact ? 1 : 9,14,compact ? 1 : 4), Tag = id
        };
        var grid = new Grid();
        row.Child = grid;
        var stack = new StackPanel();
        grid.Children.Add(stack);
        if (reply.Length > 0) stack.Children.Add(Quote(ctx,reply));
        var layout = new DockPanel();
        stack.Children.Add(layout);
        var gutter = new Grid { Width = 52, VerticalAlignment = VerticalAlignment.Top };
        layout.Children.Add(gutter);
        var stamp = Label(date.ToShortTimeString(),Dim,10);
        stamp.IsVisible = false;
        if (compact) gutter.Children.Add(stamp);
        else if (user != null)
        {
            var avatar = ctx.Avatar(user, 41);
            avatar.HorizontalAlignment = HorizontalAlignment.Left;
            Click(avatar, () => ctx.Profile(authorId));
            gutter.Children.Add(avatar);
        }

        var body = new StackPanel();
        layout.Children.Add(body);
        if (!compact)
        {
            var byline = new WrapPanel { Margin = new Thickness(0,0,0,2) };
            var name = Label(Name(user),AuthorColor(ctx,user),15,true);
            name.MaxWidth = 270;
            if (user != null) Click(name, () => ctx.Profile(authorId));
            byline.Children.Add(name);
            var day = date.Date == DateTime.Today ? "" : date.Date == DateTime.Today.AddDays(-1) ?
                "Yesterday  " : date.ToShortDateString() + "  ";
            var time = Label(day + date.ToShortTimeString(),Dim,11);
            ToolTip.SetTip(time, date.ToString("F"));
            time.Margin = new Thickness(9,3,0,0);
            byline.Children.Add(time);
            if (pinned) byline.Children.Add(Label("    •  Pinned", Pink, 11, true));
            body.Children.Add(byline);
        }
        if (message["poll"] is JsonObject poll) body.Children.Add(Poll(ctx,message,poll,canPost,canDelete));
        else if (text.Length > 0) AddText(ctx,body,text,N(message,"editedAt"));
        foreach (var file in Rows(message,"attachments")) body.Children.Add(Attachment(ctx,file));
        if (message["reactions"] is JsonObject reactions && reactions.Count > 0)
            body.Children.Add(Reactions(ctx,id,reactions,canPost));
        if (thread != null)
        {
            var open = ButtonFor("↳   " + S(thread,"name") + (Flag(thread,"archived") ? "   ·   Archived" : "   ›"),
                () => ctx.Select(Id(thread)), Pink);
            open.HorizontalAlignment = HorizontalAlignment.Left;
            body.Children.Add(open);
        }

        var tools = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top, Background = Hover, IsVisible = false,
            Margin = new Thickness(0,compact ? -4 : -6,0,0) };
        grid.Children.Add(tools);
        void Tool(string symbol, string hint, Action<Button> action)
        {
            var button = new Button { Content = symbol, Width = 31, Height = 26,
                FontSize = 15, Padding = new Thickness(0), Margin = new Thickness(1,0,1,0),
                MinWidth = 0, MinHeight = 0, Cursor = new Cursor(StandardCursorType.Hand) };
            ToolTip.SetTip(button,hint);
            button.Click += (_,_) => action(button);
            tools.Children.Add(button);
        }
        void More(Control? anchor)
        {
            var items = new List<(string Label, Action? Action)>();
            if (canPost)
            {
                items.Add(("Add reaction", () => ShowReactions(ctx,id,anchor ?? row)));
                items.Add(("Reply", () => ctx.Reply(id)));
                if (canThread) items.Add(("Create thread", () => NewThread(ctx,S(message,"channelId"),id)));
                items.Add((pinned ? "Unpin message" : "Pin message", () => _ = Send(ctx,"pin",new { id })));
                if (own && message["poll"] == null) items.Add(("Edit message", () => ctx.Edit(id)));
                items.Add(("",null));
            }
            if (text.Length > 0) items.Add(("Copy text", () => Copy(ctx,text)));
            items.Add(("Copy message link", () => Copy(ctx,Home(ctx) + "/#message=" + Uri.EscapeDataString(id))));
            if (canDelete) items.Add(("Delete message…", async () =>
            {
                if (await ctx.Shell.ConfirmAsync("Delete this message permanently?", "Delete message", "Delete"))
                    await Send(ctx,"delete",new { id });
            }));
            ctx.Shell.Menu(anchor,items.ToArray());
        }
        OnMenu(row, More);
        if (canPost)
        {
            Tool("☺","Add reaction", button => ShowReactions(ctx,id,button));
            Tool("↩","Reply", _ => ctx.Reply(id));
            if (own && message["poll"] == null) Tool("✎","Edit", _ => ctx.Edit(id));
        }
        Tool("⋯","More actions",More);
        row.PointerEntered += (_,_) => { row.Background = Hover; tools.IsVisible = stamp.IsVisible = true; };
        row.PointerExited += (_,_) => { row.Background = resting; tools.IsVisible = stamp.IsVisible = false; };
        return row;
    }

    private static TextBlock Quote(NativeContext ctx, string reply)
    {
        var source = Rows(ctx.State,"messages").FirstOrDefault(m => Id(m) == reply);
        var quote = Label("", Dim);
        quote.Inlines!.Add(new Run("╭──   "));
        quote.Margin = new Thickness(20,0,0,5);
        if (source == null) quote.Inlines!.Add(new Run("Original message deleted"));
        else
        {
            var author = User(ctx,S(source,"authorId"));
            quote.Inlines!.Add(new Run(Name(author)) { Foreground = AuthorColor(ctx,author), FontWeight = FontWeight.SemiBold });
            string preview = Regex.Replace(S(source,"text"),@"\|\|[\s\S]+?\|\|","[spoiler]").ReplaceLineEndings(" ");
            if (preview.Length == 0) preview = string.Join(", ",Rows(source,"attachments").Select(a => S(a,"name")));
            quote.Inlines!.Add(new Run("    " + preview));
            Click(quote, () => ctx.Jump(reply));
        }
        return quote;
    }

    private static WrapPanel Reactions(NativeContext ctx, string id, JsonObject reactions, bool canPost)
    {
        var strip = new WrapPanel { Margin = new Thickness(0,4,0,0) };
        foreach (var (emoji,people) in reactions)
        {
            var ids = Values(people).ToArray();
            var mine = ids.Contains(Id(ctx.Me));
            var button = ButtonFor($"{emoji}  {ids.Length}", () => _ = Send(ctx,"react",new { id, emoji }), mine ? Pink : White);
            button.IsEnabled = canPost;
            ToolTip.SetTip(button, string.Join(", ",ids.Select(s => Name(User(ctx,s)))));
            if (mine) { button.Background = Tint; button.BorderBrush = Pink; }
            strip.Children.Add(button);
        }
        if (canPost)
        {
            var add = new Button { Content = "+", Padding = new Thickness(7,2,7,2) };
            ToolTip.SetTip(add,"Add reaction");
            add.Click += (_,_) => ShowReactions(ctx,id,add);
            strip.Children.Add(add);
        }
        return strip;
    }

    private static void ShowReactions(NativeContext ctx, string id, Control anchor)
    {
        var panel = new UniformGrid { Columns = 10 };
        var content = new StackPanel { Margin = new Thickness(9), Children = { panel } };
        var palette = ctx.Shell.OpenSheet("",content,420,anchor:anchor,dim:false);
        void Pick(string emoji) => _ = Send(ctx,"react",new { id, emoji });
        const string choices = "😺 😻 😸 😹 😼 😽 🙀 😿 😾 🐾 ❤️ 💕 💜 💙 💚 💔 🌸 ✨ 🔥 ⭐ 😂 😭 🤣 🥰 🤔 🤩 😳 🥺 😴 🥳 👍 👎 🫶 👀 💀 🙏 👋 👏 🙌 🤝 ✅ ❌ 🎮 🎉 💯 🚀 🍕 ☕ 🍿 🎨";
        foreach (var emoji in choices.Split(' '))
        {
            var button = new Button { Content = emoji, HorizontalAlignment=HorizontalAlignment.Stretch, FontFamily = new FontFamily("Noto Color Emoji, Noto Emoji, DejaVu Sans"),
                Foreground = White, Background = Brushes.Transparent, FontSize = 21, Height = 36,
                Padding = new Thickness(0), Margin = new Thickness(2) };
            button.Click += (_,_) => { palette.Close(); Pick(emoji); };
            panel.Children.Add(button);
        }
        var more = ButtonFor("All emoji…",() =>
        {
            palette.Close();
            Picker.Reactions(ctx,Pick);
        },Pink);
        more.Margin = new Thickness(2,8,2,2);
        more.Padding = new Thickness(8);
        content.Children.Add(more);
    }

    internal static void NewThread(NativeContext ctx, string parentId, string? sourceId = null)
    {
        bool forum = Flag(ctx.Channel,"forum");
        string title = forum ? "Create post" : "Create thread";
        var content = new StackPanel { Margin = new Thickness(22,16,22,22) };
        var name = new TextBox { MaxLength = 64, Margin = new Thickness(0,6,0,15) };
        var first = new TextBox { MaxLength = 4000, AcceptsReturn = true, TextWrapping = TextWrapping.Wrap,
            Height = 112, VerticalContentAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0,6,0,0) };
        ScrollViewer.SetVerticalScrollBarVisibility(first,ScrollBarVisibility.Auto);
        var error = Label("",Red);
        error.TextWrapping = TextWrapping.Wrap;
        error.Margin = new Thickness(0,10,0,0);
        error.IsVisible = false;
        var cancel = new Button { Content = "Cancel", Margin = new Thickness(0,0,8,0) };
        var create = new Button { Content = title, Background = Pink, Foreground = PanelInk };
        content.Children.Add(Label(forum ? "Post title" : "Thread name",White,14,true));
        content.Children.Add(name);
        content.Children.Add(Label(forum ? "First message" : "First message (optional)",White,14,true));
        content.Children.Add(first);
        content.Children.Add(error);
        content.Children.Add(new StackPanel { Orientation = Orientation.Horizontal,
            Margin = new Thickness(0,18,0,0), HorizontalAlignment = HorizontalAlignment.Right,
            Children = { cancel, create } });
        name.Loaded += (_,_) => name.Focus();
        var dialog = ctx.Shell.OpenSheet(title,content,480);
        cancel.Click += (_,_) => dialog.Close();
        create.Click += async (_,_) => await Submit();
        name.KeyDown += async (_,e) =>
        {
            if (e.Key != Key.Enter) return;
            e.Handled = true;
            await Submit();
        };

        async Task Submit()
        {
            if (!create.IsEnabled || !dialog.IsOpen) return;
            if (string.IsNullOrWhiteSpace(name.Text)) { name.Focus(); return; }
            if (forum && string.IsNullOrWhiteSpace(first.Text)) { first.Focus(); return; }
            error.IsVisible = false;
            content.IsEnabled = false;
            create.Content = "Creating…";
            try
            {
                // The server distinguishes an absent sourceId from an explicit null.
                object payload = sourceId == null
                    ? new { parentId, name = name.Text, text = first.Text ?? "" }
                    : new { parentId, sourceId, name = name.Text, text = first.Text ?? "" };
                var ack = await ctx.Client.SendAsync("createThread",payload);
                if (!dialog.IsOpen) return;
                dialog.Close();
                ctx.Select(Id(ack));
            }
            catch (Exception ex)
            {
                error.Text = ex.Message;
                error.IsVisible = true;
            }
            finally
            {
                content.IsEnabled = true;
                create.Content = title;
            }
        }
    }
}
