using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;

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
    private static readonly (string Id, string Title)[] Presences =
        [("online", "Online"), ("idle", "Idle"), ("dnd", "Do not disturb"), ("offline", "Invisible")];

    private string Presence(JsonObject user)
    {
        var code = Str(user, "status");
        if (code == "offline" && Id(user) != myId) return "Offline";
        var activity = Str(user, "activity");
        return (Presences.FirstOrDefault(p => p.Id == code).Title ?? code) + (activity.Length > 0 ? "  ·  " + activity : "");
    }

    private JsonObject[] People(IEnumerable<string> ids) =>
        ids.Select(id => ctx.Users.TryGetValue(id, out var user) ? user : null).OfType<JsonObject>().OrderBy(NameOf).ToArray();

    private static bool Matches(JsonObject user, string? query)
    {
        var term = (query ?? "").Trim().TrimStart('@');
        return NameOf(user).Contains(term, StringComparison.OrdinalIgnoreCase) ||
            Str(user, "username").Contains(term, StringComparison.OrdinalIgnoreCase);
    }

    private void Identity(JsonObject user, string note, Panel row, int size = 40, IBrush? color = null)
    {
        var dock = Add(new DockPanel { Margin = new Thickness(0, 3, 0, 3) }, row);
        var avatar = Add(ctx.Avatar(user, size), dock);
        avatar.Margin = new Thickness(0, 0, 12, 0);
        var text = Add(new StackPanel { VerticalAlignment = VerticalAlignment.Center }, dock);
        var name = Add(LabelText(NameOf(user), size > 50 ? 21 : 15, color ?? UserColor(Str(user, "color")), true), text);
        name.Margin = new Thickness(0);
        if (Str(user, "username") is { Length: > 0 } handle)
            name.Inlines!.Add(new Avalonia.Controls.Documents.Run("  @" + handle) { Foreground = Muted, FontSize = 13 });
        if (note.Length > 0) Note(note, text);
    }

    private void ProfileLink(Panel row, string userId) => Link(row, "Profile", () => Push(() => ProfilePage(userId)));
    private void MessageLink(Panel row, string userId) => Link(row, "Message", () => { Close(); ctx.Direct(userId); }, true);

    internal void FriendsPage(string tab = "All")
    {
        PageTitle("Friends");
        var links = Rows(ctx.State, "relationships").ToDictionary(r => Str(r, "userId"), r => Str(r, "status"));
        int incoming = links.Values.Count(s => s == "incoming");
        var bar = Bar();
        Link(bar, "Add friend", () => Push(RequestPage), true);
        Link(bar, "New group DM", () => Push(() => GroupPicker()));
        if (Flag(ctx.Channel, "group"))
        {
            string groupId = Id(ctx.Channel);
            Link(bar, "Manage group", () => Push(() => GroupPage(groupId)));
        }

        Choices(tab, [("All", "All"), ("Online", "Online"), ("Pending", incoming > 0 ? $"Pending ({incoming})" : "Pending"),
            ("Blocked", "Blocked"), ("People", "People")], next => Render(() => FriendsPage(next)));
        if (tab == "People") Note("Find people from your servers and conversations.");
        var query = Field("Find by name or username", 64);
        var results = Add(new StackPanel());
        void Filter()
        {
            results.Children.Clear();
            foreach (var user in ctx.Users.Values.OrderBy(NameOf))
            {
                string userId = Id(user);
                if (userId == myId || !Matches(user, query.Text)) continue;
                var relation = links.GetValueOrDefault(userId, "");
                bool visible = tab switch
                {
                    "Online" => relation == "friend" && Str(user, "status") != "offline",
                    "Pending" => relation is "incoming" or "outgoing",
                    "Blocked" => relation == "blocked",
                    "People" => relation != "blocked",
                    _ => relation == "friend"
                };
                if (!visible) continue;
                var card = Card(results);
                Identity(user, relation switch
                {
                    "incoming" => "Incoming request", "outgoing" => "Request sent", "blocked" => "Blocked", _ => Presence(user)
                }, card);
                var row = Bar(card);
                if (relation == "friend") MessageLink(row, userId);
                else FriendActions(row, user, relation, false);
                ProfileLink(row, userId);
            }
            if (results.Children.Count == 0) Note((query.Text??"").Length > 0 ? "No matches." : tab switch
            {
                "Online" => "No friends online right now.", "Pending" => "No pending requests.",
                "Blocked" => "No blocked users.", "People" => "No other people yet.",
                _ => "Choose Add friend to send a friend request."
            }, results);
        }
        query.TextChanged += (_, _) => Filter();
        Filter();
    }

    private void RequestPage()
    {
        PageTitle("Add a friend");
        Note($"Use their username on this host. Yours is @{Str(ctx.Me, "username")}.");
        var name = Field("Username", 25);
        Submit(Bar(), "Send request", async () =>
        {
            var username = (name.Text??"").Trim().TrimStart('@');
            await ctx.Client.SendAsync("friend", new { action = "request", username });
            Done("Request sent to @" + username + ".");
        }).IsDefault = true;
    }

    private void FriendActions(Panel row, JsonObject user, string relation, bool full)
    {
        var userId = Id(user);
        var username = Str(user, "username");
        if (username.Length == 0) return;
        void ActionButton(string title, string action, string? warning = null) =>
            Submit(row, title, async () =>
            {
                if (warning != null && !await ConfirmAsync(warning, title)) return;
                await ctx.Client.SendAsync("friend", new { action, userId, username });
                Render(page);
            }, action is "accept" or "request", warning != null);

        switch (relation)
        {
            case "incoming": ActionButton("Accept", "accept"); ActionButton("Decline", "decline"); break;
            case "outgoing": ActionButton("Cancel request", "cancel"); break;
            case "blocked": ActionButton("Unblock", "unblock"); return;
            case "friend":
                if (full) ActionButton("Remove friend", "remove", $"Remove @{username} from your friends? Message history will stay.");
                break;
            default: ActionButton("Add friend", "request"); break;
        }
        if (full) ActionButton("Block", "block", $"Block @{username}? This ends your friendship and stops direct messages and calls. Shared servers and groups stay visible.");
    }

    internal void ProfilePage(string userId)
    {
        PageTitle("Profile");
        if (!ctx.Users.TryGetValue(userId, out var user)) { Note("This profile is unavailable."); return; }
        var roles = Rows(Server, "roles").Where(role => Strings(role).Contains(userId)).ToArray();
        Identity(user, Presence(user), Card(), 78, roles.Length > 0 ? UserColor(Str(roles[0], "color")) : null);
        if (Str(user, "bio") is { Length: > 0 } bio) { Section("About me"); Add(LabelText(bio)); }
        if (roles.Length > 0)
        {
            Section("Roles");
            var chips = Bar();
            foreach (var role in roles)
                Add(new Border { Child = LabelText("●  " + NameOf(role), 13, UserColor(Str(role, "color")), true),
                    Background = Surface, CornerRadius = new CornerRadius(10), Padding = new Thickness(9, 1, 9, 1),
                    Margin = new Thickness(0, 2, 6, 2) }, chips);
        }
        var row = Bar();
        if (userId == myId) { Link(row, "Edit profile", () => Push(SettingsPage), true); return; }
        var relation = Str(Rows(ctx.State, "relationships").FirstOrDefault(r => Str(r, "userId") == userId), "status");
        if (relation != "blocked") MessageLink(row, userId);
        FriendActions(row, user, relation, true);
    }

    internal void GroupPicker(JsonObject? group = null)
    {
        PageTitle(group == null ? "New group DM" : "Add friends");
        var current = group == null ? new[] { myId } : Strings(group);
        int min = group == null ? 2 : 1, max = 10 - current.Length;
        var name = group == null ? Field("Group name (optional)", 64) : null;
        var friends = People(Rows(ctx.State, "relationships").Where(r => Str(r, "status") == "friend")
            .Select(r => Str(r, "userId")).Except(current));
        if (friends.Length < min) { Note(group == null ? "Add at least two friends to start a group DM." : "No more friends to add."); return; }
        Note(group == null ? "Choose 2 to 9 friends." : "New members will be able to read earlier messages.");
        var search = Field("Find friends", 64);
        var selected = new HashSet<string>();
        var count = Note($"0 of {max} selected");
        var checks = new Dictionary<string, CheckBox>();
        var submit = Submit(Bar(), group == null ? "Create group DM" : "Add members", async () =>
        {
            var memberIds = selected.ToArray();
            if (group == null)
            {
                var result = await ctx.Client.SendAsync("createGroup", new { name = name!.Text, memberIds });
                Close();
                ctx.Select(Id(result));
            }
            else
            {
                await ctx.Client.SendAsync("addGroupMembers", new { id = Id(group), memberIds });
                Done("Group updated.");
            }
        });
        submit.IsEnabled = false;
        foreach (var user in friends)
        {
            string id = Id(user);
            var check = Tick($"{NameOf(user)}   @{Str(user, "username")}");
            checks[id] = check;
            check.Click += (_, _) =>
            {
                if (check.IsChecked == true) selected.Add(id); else selected.Remove(id);
                foreach (var (key, item) in checks) item.IsEnabled = selected.Count < max || selected.Contains(key);
                count.Text = $"{selected.Count} of {max} selected";
                submit.IsEnabled = selected.Count >= min;
            };
        }
        search.TextChanged += (_, _) =>
        {
            foreach (var user in friends) checks[Id(user)].IsVisible = Matches(user, search.Text);
        };
    }

    internal void GroupPage(string id)
    {
        PageTitle("Manage group");
        var group = FindById("channels", id);
        if (group == null || !Flag(group, "group")) { Note("Group unavailable."); return; }
        var members = Strings(group);
        var name = Field("Group name", 64, NameOf(group));
        var bar = Bar();
        Submit(bar, "Save name", async () =>
        {
            await ctx.Client.SendAsync("renameGroup", new { id, name = name.Text });
            Done("Group name updated.");
        });
        if (members.Length < 10) Link(bar, "Add friends", () => Push(() => GroupPicker(group)));
        Submit(bar, "Leave group", async () =>
        {
            if (!await ConfirmAsync("You’ll need to be invited back. Leave this group?", "Leave group")) return;
            await ctx.Client.SendAsync("leaveGroup", new { id });
            Close();
        }, false, true);
        Section($"Members  ·  {members.Length} / 10");
        foreach (var user in People(members))
        {
            var userId = Id(user);
            var card = Card();
            Identity(user, Str(group, "ownerId") == userId ? "Group owner" : Presence(user), card);
            var row = Bar(card);
            ProfileLink(row, userId);
            if (OwnerOf(group) && userId != myId)
                Submit(row, "Remove", async () =>
                {
                    if (!await ConfirmAsync($"Remove {NameOf(user)} from the group? They will lose access to messages and calls.", "Remove member")) return;
                    await ctx.Client.SendAsync("removeGroupMember", new { id, userId });
                    Render(page);
                }, false, true);
        }
    }
}
