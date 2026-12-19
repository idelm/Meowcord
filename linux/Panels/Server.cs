using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

using Avalonia;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Layout;
using Avalonia.Input;
using Avalonia.Media;
using Avalonia.Threading;
using Avalonia.VisualTree;
using Avalonia.Platform.Storage;

namespace Meowcord.Native;

internal sealed partial class PanelPage
{
    private void SelectResult(JsonObject result)
    {
        Close();
        var next = Str(result, "channelId");
        if (next.Length != 0) ctx.Select(next);
    }

    private void ServerForm(JsonObject? server)
    {
        var serverName = Field("Server name", 64, NameOf(server));
        Section("Icon");
        var icon = Choices(Str(server, "icon"), [("", "Initials"), ("cafe", "Cat"), ("game", "Game"),
            ("studio", "Studio"), ("music", "Music"), ("leaf", "Leaf")]);
        Submit(Bar(), server == null ? "Create server" : "Save changes", async () =>
        {
            string name = (serverName.Text??"").Trim();
            if (name.Length == 0) throw new InvalidOperationException("Enter a server name.");
            if (server == null) SelectResult(await ctx.Client.SendAsync("createServer", new { name, icon = icon() }));
            else
            {
                await ctx.Client.SendAsync("editServer", new { id = serverId, name, icon = icon() });
                Render(page);
                Status("Server updated.", Green);
            }
        }).IsDefault = true;
    }

    internal void AddServerPage(bool join = false)
    {
        PageTitle("Add a server");
        Choices(join ? "join" : "create", [("create", "Create"), ("join", "Join")], selected => Render(() => AddServerPage(selected == "join")));
        if (!join) { ServerForm(null); return; }
        Note($"Join another server hosted on {ctx.Client.Origin.Authority}.");
        var input = Field("Invitation link or code", 1024);
        Submit(Bar(), "Join server", async () =>
        {
            var invite = (input.Text??"").Trim();
            if (Uri.TryCreate(invite, UriKind.Absolute, out var url))
            {
                string authority = url.GetLeftPart(UriPartial.Authority);
                if (!authority.Equals(ctx.Client.Origin.GetLeftPart(UriPartial.Authority), StringComparison.OrdinalIgnoreCase) &&
                    !authority.Equals(Str(ctx.State, "publicUrl"), StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("That link belongs to another host. Sign in there to use the invitation.");
                if (url.Query.Contains("setup=", StringComparison.OrdinalIgnoreCase) || url.Fragment.Contains("setup=", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Enter a server invitation. Keep your setup key private.");
            }
            else if (!Regex.IsMatch(invite, @"^[\w-]+$"))
                throw new InvalidOperationException("Paste a complete invitation link or code.");
            SelectResult(await ctx.Client.SendAsync("join", new { invite }));
        }).IsDefault = true;
    }

    internal void InvitePage()
    {
        PageTitle("Invite people");
        var server = Server;
        var code = Str(server, "invite");
        if (code.Length == 0) { Note("Only the server owner can create an invitation."); return; }
        Note($"Anyone with this private link can register and join {NameOf(server)}.");
        string origin = Str(ctx.State, "publicUrl");
        if (origin.Length == 0)
        {
            origin = ctx.Client.Origin.GetLeftPart(UriPartial.Authority);
            Note("Local only. Start internet sharing from the host to get a public invite.", color: Pink);
        }
        if (origin.EndsWith(".trycloudflare.com", StringComparison.OrdinalIgnoreCase))
            Note("This address lasts until the host stops sharing.", color: Pink);
        CopyField("Invitation link", $"{origin}/#invite={code}", "Copy invite link");
        Submit(Bar(), "Replace link", async () =>
        {
            if (!await ConfirmAsync("The old link will stop working. Existing members will keep access. Replace this invitation?", "Replace link")) return;
            await ctx.Client.SendAsync("rotateInvite", new { id = serverId });
            Render(page);
            Status("Invitation replaced.", Green);
        }, false, true);
    }

    internal void ServerPage()
    {
        var server = Server;
        if (server == null) { PageTitle("Server settings"); Note("Open a server first."); return; }
        bool owner = OwnerOf(server);
        var rail = new StackPanel { Margin = new Thickness(11, 14, 11, 16) };
        navigation = new ScrollViewer
        {
            Width = 212, Background = Paint("#1f1f29"), Content = rail,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled
        };
        DockPanel.SetDock(navigation, Dock.Left);
        root.Children.Insert(0, navigation);
        var name = Add(LabelText(NameOf(server), 16, Ink, true), rail);
        name.Margin = new Thickness(10, 4, 10, 4);
        name.TextWrapping = TextWrapping.NoWrap;
        name.TextTrimming = TextTrimming.CharacterEllipsis;
        ToolTip.SetTip(name,name.Text);
        // Keep all common destinations in view even when the shell is short.
        // The sidebar still scrolls independently for larger system text sizes.
        navigation.SizeChanged += (_, e) =>
        {
            bool compact = e.NewSize.Height < 490;
            rail.Margin = compact ? new Thickness(11, 6, 11, 6) : new Thickness(11, 14, 11, 16);
            foreach (var child in rail.Children)
            {
                if (child is Button button)
                    button.Padding = compact ? new Thickness(11, 4, 6, 4) : new Thickness(11, 8, 6, 8);
                else if (child is TextBlock group && group != name)
                    group.Margin = compact ? new Thickness(11, 8, 0, 3) : new Thickness(11, 15, 0, 5);
            }
        };
        Button? selected = null;
        void Group(string label)
        {
            var group = Add(LabelText(label.ToUpperInvariant(), 11, Muted, true), rail);
            group.Margin = new Thickness(11, 15, 0, 5);
        }
        void Destination(string label, string glyph, Action destination)
        {
            var button = Add(new Button { Background = Brushes.Transparent, Foreground = Muted,
                HorizontalContentAlignment = HorizontalAlignment.Left, Padding = new Thickness(11, 8, 6, 8),
                Margin = new Thickness(0, 1, 0, 1) }, rail);
            AutomationProperties.SetName(button, label);
            var content = new StackPanel { Orientation = Orientation.Horizontal };
            var icon = Add(Shell.Symbol(glyph, Muted, 15), content);
            icon.Margin = new Thickness(0, 0, 12, 0);
            if (icon is Avalonia.Controls.Shapes.Path line)
                line.Bind(Avalonia.Controls.Shapes.Shape.StrokeProperty, button.GetObservable(Button.ForegroundProperty));
            Add(new TextBlock { Text = label }, content);
            button.Content = content;
            void Navigate()
            {
                if (selected == button && history.Count == 0) return;
                if (selected != null) { selected.Background = Brushes.Transparent; selected.Foreground = Muted; }
                selected = button;
                button.Background = Shell.Soft;
                button.Foreground = Pink;
                history.Clear();
                Render(destination);
            }
            button.Click += (_, _) => Navigate();
            if (selected == null) Navigate();
        }

        Group("Server");
        Destination("Overview", "\uE80F", () => ServerOverview(name));
        if (HasGrant(server, "manageChannels")) Destination("Channels", "\uE8FD", ChannelList);
        if (owner) Destination("Emoji & stickers", "\uE76E", EmojiPage);
        Group("Community");
        Destination("Members", "\uE716", MemberList);
        if (owner) Destination("Roles", "\uE72E", RoleList);
        if (owner) Destination("Invite people", "\uE8FA", InvitePage);
        if (HasGrant(server, "moderate"))
        {
            Group("Moderation");
            Destination("Bans", "\uE711", BansPage);
            Destination("Activity", "\uE81C", AuditPage);
        }
    }

    private void ServerOverview(TextBlock serverLabel)
    {
        PageTitle("Overview");
        var server = Server;
        if (server == null) { Note("Server unavailable."); return; }
        ToolTip.SetTip(serverLabel,serverLabel.Text = NameOf(server));
        bool owner = OwnerOf(server);
        var summary = Card();
        Add(LabelText(NameOf(server), 18, Pink, true), summary);
        int count = Strings(server).Length;
        Note($"{count} {(count == 1 ? "member" : "members")}  ·  " + (owner ? "You own this server." : "You’re a member."), summary);
        if (owner) ServerForm(server);
        var warning = owner ? $"Delete {NameOf(server)}? This permanently removes all channels, threads and messages for everyone."
            : $"Leave {NameOf(server)}? You’ll need an invitation to return.";
        string action = owner ? "Delete server" : "Leave server";
        Add(new Border { Height = 1, Background = Surface, Margin = new Thickness(0, 18, 0, 12) });
        Note(owner ? "Deleting this server permanently removes its channels and messages for everyone."
                   : "You’ll need a new invitation to return after leaving.");
        Submit(Bar(), action, async () =>
        {
            if (!await ConfirmAsync(warning, action)) return;
            SelectResult(await ctx.Client.SendAsync(owner ? "deleteServer" : "leaveServer", new { id = serverId }));
        }, false, true);
    }

    private IEnumerable<JsonObject> Channels => Rows(ctx.State, "channels").Where(c =>
        Str(c, "serverId") == serverId && Str(c, "parentId").Length == 0);

    private static string ChannelKind(JsonObject? c) => Flag(c, "forum") ? "forum" : Str(c, "type") == "voice" ? "voice" : "text";

    private void ChannelList()
    {
        PageTitle("Channels");
        Link(Bar(), "Create channel", () => Push(() => ChannelPage()), true);
        foreach (var category in Channels.GroupBy(c => Str(c, "category")))
        {
            Section(category.Key);
            foreach (var channel in category)
            {
                var row = Add(new DockPanel(), Card());
                var edit = Link(row, "Edit", () => Push(() => ChannelPage(Id(channel))));
                DockPanel.SetDock(edit, Dock.Right);
                var label = Add(new StackPanel(), row);
                Add(LabelText(NameOf(channel), 15, Ink, true), label);
                Note(ChannelKind(channel) + (channel["privateRoleIds"] != null ? "  ·  private" : "") +
                    (Flag(channel, "readOnly") ? "  ·  read-only" : ""), label);
            }
        }
    }

    internal void ChannelPage(string? id = null)
    {
        PageTitle(id == null ? "Create a channel" : "Edit channel");
        var server = Server;
        if (server == null || !HasGrant(server, "manageChannels")) { Note("You need permission to manage channels."); return; }
        var channel = id == null ? null : Channels.FirstOrDefault(c => Id(c) == id);
        if (id != null && channel == null) { Note("This channel is no longer available."); return; }
        var kind = ChannelKind(channel);
        CheckBox? readOnly = null;
        var topicSection = new StackPanel();
        void UpdateKind(string next)
        {
            kind = next;
            topicSection.IsVisible = kind != "voice";
            if (readOnly != null) readOnly.IsVisible = topicSection.IsVisible;
        }
        if (channel == null) Choices("text", [("text", "Text"), ("voice", "Voice"), ("forum", "Forum")], UpdateKind);
        else Note(kind switch { "voice" => "Voice channel", "forum" => "Forum channel", _ => "Text channel" });
        var name = Field("Channel name", 64, NameOf(channel));
        var category = Field("Category", 64, Str(channel, "category"));
        Add(topicSection);
        var topic = Field("Topic", 300, Str(channel, "topic"), topicSection, true);
        CheckBox? restricted = null;
        var roleChoices = new Dictionary<string, CheckBox>();
        if (OwnerOf(server))
        {
            Section("Channel access");
            readOnly = Tick("Read-only", Flag(channel, "readOnly"));
            ToolTip.SetTip(readOnly,"Only the owner and members with Manage messages can post.");
            restricted = Tick("Private channel", channel?["privateRoleIds"] != null);
            var roles = Add(new StackPanel { Margin = new Thickness(22, 0, 0, 6) });
            Note("Only you and the roles selected below can see this channel.", roles);
            var allowed = Strings(channel, "privateRoleIds");
            foreach (var role in Rows(server, "roles"))
                roleChoices[Id(role)] = Tick(NameOf(role), allowed.Contains(Id(role)), roles);
            void Access() => roles.IsVisible = restricted.IsChecked == true;
            restricted.Click += (_, _) => Access();
            Access();
        }
        UpdateKind(kind);
        var buttons = Bar();
        Submit(buttons, id == null ? "Create channel" : "Save changes", async () =>
        {
            bool voice = kind == "voice";
            string clean = (name.Text??"").Trim();
            if (!voice) clean = Regex.Replace(clean.ToLowerInvariant(), @"\s+", "-").TrimStart('#');
            if (clean.Length == 0) throw new InvalidOperationException("Enter a channel name.");
            var payload = new Dictionary<string, object?>
            {
                ["serverId"] = serverId, ["type"] = voice ? "voice" : "text", ["forum"] = kind == "forum",
                ["name"] = clean, ["category"] = category.Text, ["topic"] = voice ? Str(channel, "topic") : topic.Text
            };
            if (id != null) payload["id"] = id;
            // Nonowners must omit access fields. Null is public, [] is owner-only.
            if (restricted != null)
            {
                payload["readOnly"] = !voice && readOnly?.IsChecked == true;
                payload["privateRoleIds"] = restricted.IsChecked == true
                    ? roleChoices.Where(pair => pair.Value.IsChecked == true).Select(pair => pair.Key).ToArray() : null;
            }
            var result = await ctx.Client.SendAsync(id == null ? "createChannel" : "editChannel", payload);
            if (id == null && !voice) { Close(); ctx.Select(Id(result)); }
            else Done(id == null ? "Voice channel created." : "Channel updated.");
        });
        if (id == null) return;
        if (Channels.Any(c => Id(c) != id && ChannelKind(c) == "text" && c["privateRoleIds"] == null))
        {
            Submit(buttons, "Delete channel", async () =>
            {
                if (!await ConfirmAsync($"Delete {NameOf(channel)}? This permanently removes the channel, its messages and all its threads.", "Delete channel")) return;
                bool selected = Id(ctx.Channel) == id || Str(ctx.Channel, "parentId") == id;
                var result = await ctx.Client.SendAsync("deleteChannel", new { id });
                if (selected) SelectResult(result); else Done("Channel deleted.");
            }, false, true);
        }
        else Note("Keep at least one public text channel.");
    }

    private void EmojiPage()
    {
        PageTitle("Emoji & stickers");
        var server = Server;
        if (server == null || !OwnerOf(server)) { Note("Only the owner can manage emoji."); return; }
        var emoji = Rows(server, "emojis").ToArray();
        Note($"{emoji.Length} of 50 used. Choose a PNG, JPEG, WebP or GIF up to 1 MiB.");
        if (emoji.Length < 50)
        {
            var kind = Choices("emoji", [("emoji", "Emoji"), ("sticker", "Sticker")]);
            string? path = null;
            var row = Bar();
            var preview = Add(new Image { Width = 62, Height = 62, Margin = new Thickness(0, 0, 12, 0), IsVisible = false }, row);
            var field = Field("Short name", 32);
            Submit(row, "Choose image", async () =>
            {
                var file = await ChooseImage(true);
                if (file == null) return;
                var source = NativeContext.Decode(await File.ReadAllBytesAsync(file), 128);
                if (source == null) throw new InvalidOperationException("This image could not be opened.");
                path = file;
                preview.Source = source;
                preview.IsVisible = true;
                if ((field.Text??"").Length == 0)
                {
                    var stem = Regex.Replace(Path.GetFileNameWithoutExtension(file).ToLowerInvariant(), "[^a-z0-9_]+", "_");
                    field.Text = stem[..Math.Min(32, stem.Length)];
                }
            }, false);
            Note("Use 2–32 letters, numbers or underscores.");
            Submit(Bar(), "Upload", async () =>
            {
                var name = (field.Text??"").Trim().ToLowerInvariant();
                if (path == null) throw new InvalidOperationException("Choose an image first.");
                if (!Regex.IsMatch(name, "^[a-z0-9_]{2,32}$")) throw new InvalidOperationException("Enter a valid short name.");
                if (emoji.Any(e => NameOf(e) == name) || Regex.IsMatch(name, "^meow([1-9]|1[0-6])$"))
                    throw new InvalidOperationException("That name is already in use.");
                var upload = await ctx.Client.UploadAsync(path);
                var url = Str(upload, "url");
                await ctx.Client.SendAsync("addEmoji", kind() == "sticker" ?
                    new { serverId, name, url, kind = "sticker" } : new { serverId, name, url });
                Render(page);
                Status($"Added :{name}: to the server.", Green);
            });
        }
        foreach (var item in emoji)
        {
            var code = ":" + NameOf(item) + ":";
            bool sticker = Str(item, "kind") == "sticker";
            var row = Add(new DockPanel(), Card());
            var image = Add(ctx.Avatar(new JsonObject { ["name"] = code, ["avatar"] = Str(item, "url") }, sticker ? 52 : 32), row);
            image.Margin = new Thickness(0, 0, 10, 0);
            var remove = Submit(row, "Remove", async () =>
            {
                if (!await ConfirmAsync($"Remove {code} from the server?", "Remove " + (sticker ? "sticker" : "emoji"))) return;
                await ctx.Client.SendAsync("removeEmoji", new { serverId, id = Id(item) });
                Render(page);
            }, false, true);
            DockPanel.SetDock(remove, Dock.Right);
            var text = Add(new StackPanel(), row);
            Add(LabelText(code, 14, Ink, true), text);
            Note(sticker ? "Sticker" : "Emoji", text);
        }
    }
}
