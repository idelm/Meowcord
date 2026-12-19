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
    private static bool GrantedRole(JsonObject server, string userId, string grant) =>
        Rows(server, "roles").Any(role => Strings(role).Contains(userId) && Strings(role, "permissions").Contains(grant));

    private static long TimeoutUntil(JsonObject server, string userId) =>
        long.TryParse(server["timeouts"]?[userId]?.ToString(), out long until) &&
        until > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() ? until : 0;

    private bool HasGrant(JsonObject server, string grant) => Strings(server).Contains(myId) &&
        (OwnerOf(server) || TimeoutUntil(server, myId) == 0 && GrantedRole(server, myId, grant));

    private static string LocalDate(long timestamp) => timestamp is >= 0 and <= 253402300799999
        ? DateTimeOffset.FromUnixTimeMilliseconds(timestamp).ToLocalTime().ToString("g") : "";
    private static string When(JsonObject entry) => long.TryParse(Str(entry, "at"), out long value) ? LocalDate(value) : "";

    private void RoleList()
    {
        PageTitle("Roles");
        var server = Server;
        if (server == null || !OwnerOf(server)) { Note("Only the owner can manage roles."); return; }
        var roles = Rows(server, "roles").ToArray();
        Note("The first role assigned to a member in this list sets their name color.");
        if (roles.Length < 50) Link(Bar(), "Create role", () => Push(() => RoleEditor(null)), true);
        Section($"Roles  ·  {roles.Length} / 50");
        foreach (var role in roles)
        {
            var id = Id(role);
            var card = Card();
            Add(LabelText("●  " + NameOf(role), 16, UserColor(Str(role, "color")), true), card);
            var actions = Bar(card);
            Link(actions, "Edit role", () => Push(() => RoleEditor(id)));
            Link(actions, $"Members ({Strings(role).Length})", () => Push(() => RoleMembers(id)));
        }
    }

    private void RoleEditor(string? id)
    {
        PageTitle(id == null ? "Create role" : "Edit role");
        var role = Rows(Server, "roles").FirstOrDefault(r => Id(r) == id);
        if (id != null && role == null) { Note("This role no longer exists."); return; }
        var label = Field("Role name", 32, NameOf(role));
        var color = ColorField("Role color", role == null ? "#c6a6ff" : Str(role, "color"));
        var granted = Strings(role, "permissions");
        Section("Permissions");
        var boxes = new Dictionary<string, CheckBox>();
        void Permission(string key, string text, string description)
        {
            var card = Card();
            boxes[key] = Tick(text, granted.Contains(key), card);
            Note(description, card);
        }
        Permission("manageMessages", "Manage messages", "Delete other people’s messages and post in read-only channels.");
        Permission("manageChannels", "Manage channels", "Create, edit and delete channels. Only the owner can change channel access.");
        Permission("moderate", "Moderate members", "Time out, kick and ban members. Review bans and moderation history.");
        var actions = Bar();
        Submit(actions, id == null ? "Create and assign" : "Save changes", async () =>
        {
            var data = new Dictionary<string, object>
            {
                ["serverId"] = serverId, ["name"] = (label.Text??"").Trim(), ["color"] = color(),
                ["permissions"] = boxes.Where(b => b.Value.IsChecked == true).Select(b => b.Key).ToArray()
            };
            // The server distinguishes an omitted role id (create) from an unknown id.
            if (id != null) data["id"] = id;
            var result = await ctx.Client.SendAsync("saveRole", data);
            if (id == null) Render(() => RoleMembers(Id(result)));
            else Done("Role saved.");
        });
        if (role != null)
            Submit(actions, "Delete role", async () =>
            {
                if (!await ConfirmAsync($"Delete {NameOf(role)}? Everyone assigned to it loses the associated permissions and channel access.", "Delete role")) return;
                await ctx.Client.SendAsync("deleteRole", new { serverId, id });
                Done("Role deleted.");
            }, false, true);
    }

    private CheckBox RoleToggle(JsonObject role, JsonObject member, bool showUser)
    {
        var memberId = Id(member);
        var active = Strings(role).Contains(memberId);
        string title = showUser ? $"{NameOf(member)}   @{Str(member, "username")}" : NameOf(role);
        var box = Tick(title, active);
        box.Click += (_, _) => Run(async () =>
        {
            bool enabled = box.IsChecked == true;
            try
            {
                await ctx.Client.SendAsync("assignRole", new { serverId, id = Id(role), memberId, enabled });
                active = enabled;
                Status((enabled ? "Assigned " : "Removed ") + NameOf(role) + " · " + NameOf(member), Green);
            }
            finally { box.IsChecked = active; }
        });
        return box;
    }

    private void RoleMembers(string roleId)
    {
        PageTitle("Assign members");
        var server = Server;
        var role = Rows(server, "roles").FirstOrDefault(r => Id(r) == roleId);
        if (server == null || !OwnerOf(server) || role == null) { Note("This role is unavailable."); return; }
        Add(LabelText("●  " + NameOf(role), 16, UserColor(Str(role, "color")), true));
        Note("Changes take effect immediately.");
        var query = Field("Find a member", 64);
        foreach (var user in People(Strings(server)))
        {
            var item = RoleToggle(role, user, true);
            query.TextChanged += (_, _) => item.IsVisible = Matches(user, query.Text);
        }
    }

    private void MemberList()
    {
        PageTitle("Members");
        var server = Server;
        if (server == null) { Note("Server unavailable."); return; }
        bool moderator = HasGrant(server, "moderate");
        var query = Field("Find a member", 64);
        var list = Add(new StackPanel());
        var members = People(Strings(server));
        void Filter()
        {
            list.Children.Clear();
            foreach (var person in members.Where(p => Matches(p, query.Text)))
            {
                var id = Id(person);
                var card = Card(list);
                Identity(person, id == Str(server, "ownerId") ? "Server owner" :
                    TimeoutUntil(server, id) > 0 ? "Timed out" : Presence(person), card);
                var row = Bar(card);
                ProfileLink(row, id);
                if (moderator) Link(row, "Manage", () => Push(() => MemberPage(id)));
            }
            if (list.Children.Count == 0) Note("No matching members.", list);
        }
        query.TextChanged += (_, _) => Filter();
        Filter();
    }

    private void MemberPage(string memberId)
    {
        PageTitle("Manage member");
        var server = Server;
        if (server == null || !HasGrant(server, "moderate") || !Strings(server).Contains(memberId) ||
            !ctx.Users.TryGetValue(memberId, out var member)) { Note("Member unavailable."); return; }
        Identity(member, Presence(member), body, 56);
        long timeout = TimeoutUntil(server, memberId);
        if (timeout > 0) Note("Timed out until " + LocalDate(timeout), color: Pink);
        if (OwnerOf(server))
        {
            Section("Roles");
            Note(Rows(server, "roles").Any() ? "Changes take effect immediately." : "Create a role in Server settings to assign it here.");
            foreach (var role in Rows(server, "roles")) RoleToggle(role, member, false);
        }
        if (memberId == myId || memberId == Str(server, "ownerId")) return;
        if (!OwnerOf(server) && GrantedRole(server, memberId, "moderate"))
        {
            Note("Only the owner can moderate other moderators.");
            return;
        }

        Section("Moderation");
        Func<string>? duration = null;
        if (timeout == 0)
        {
            Note("Timeout duration");
            duration = Choices("600", [("60", "1 min"), ("300", "5 min"), ("600", "10 min"), ("3600", "1 hr"), ("86400", "1 day"), ("604800", "1 week")]);
        }
        var reason = Field("Reason for the log (optional)", 240);
        var row = Bar();
        void ActionButton(string title, string action, string prompt) => Submit(row, title, async () =>
        {
            int seconds = action == "timeout" && duration != null ? int.Parse(duration()) : 0;
            if (!await ConfirmAsync($"{title} · {NameOf(member)}\n\n{prompt}", title)) return;
            await ctx.Client.SendAsync("moderateMember", new { serverId, memberId, action, seconds, reason = reason.Text });
            Done("Moderation action recorded.");
        }, false, true);
        if (timeout > 0) ActionButton("Remove timeout", "timeout", "This member will regain their usual access immediately.");
        else ActionButton("Time out", "timeout", "This will pause sending, reactions and voice while preserving read access.");
        ActionButton("Kick", "kick", "They’ll lose access to the server and may rejoin with a valid invitation.");
        ActionButton("Ban", "ban", "They’ll lose access to the server. This account can’t rejoin until you lift the ban.");
    }

    private void BansPage()
    {
        PageTitle("Bans");
        var bans = Rows(Server, "bans").ToArray();
        if (bans.Length == 0) Note("No banned members.");
        foreach (var ban in bans)
        {
            var card = Card();
            Add(LabelText(NameOf(ban) + "   @" + Str(ban, "username"), 15, Ink, true), card);
            Note(When(ban), card);
            if (Str(ban, "reason") is { Length: > 0 } reason) Add(LabelText(reason), card);
            Submit(Bar(card), "Unban", async () =>
            {
                if (!await ConfirmAsync($"Allow {NameOf(ban)} to join again with a valid invitation?", "Unban member")) return;
                await ctx.Client.SendAsync("moderateMember", new { serverId, memberId = Id(ban), action = "unban" });
                Render(page);
                Status("Ban lifted.", Green);
            }, false);
        }
    }

    private void AuditPage()
    {
        PageTitle("Moderation activity");
        var entries = Rows(Server, "audit").ToArray();
        if (entries.Length == 0) Note("Role and moderation changes will appear here.");
        foreach (var entry in entries)
        {
            var card = Card();
            Add(LabelText(Str(entry, "action") + "  ·  " + Str(entry, "target"), 15, Ink, true), card);
            Note(When(entry) + "  ·  " + Str(entry, "actor"), card);
            if (Str(entry, "reason") is { Length: > 0 } reason) Add(LabelText(reason), card);
        }
    }
}
