using System;
using System.IO;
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
    private async System.Threading.Tasks.Task<string?> ChooseImage(bool emoji)
    {
        var selected = await ctx.Shell.StorageProvider.OpenFilePickerAsync(new FilePickerOpenOptions {
            Title = emoji ? "Choose emoji" : "Choose avatar",
            FileTypeFilter = [new FilePickerFileType("Images") {
                Patterns = emoji ? ["*.png","*.gif","*.jpg","*.jpeg","*.webp"] :
                    ["*.png","*.gif","*.jpg","*.jpeg","*.webp","*.avif"]
            }]
        });
        if (selected.FirstOrDefault()?.TryGetLocalPath() is not string path) return null;
        long size = new FileInfo(path).Length;
        if (size == 0 || size > (emoji ? 1 : 12) * 1024 * 1024)
            throw new InvalidOperationException(emoji ? "Choose an image up to 1 MiB." : "Choose an image up to 12 MiB.");
        return path;
    }

    internal void SettingsPage()
    {
        PageTitle("User settings");
        var me = ctx.Me;
        var avatar = Str(me, "avatar");
        string? upload = null;
        var profile = Add(new DockPanel { Margin = new Thickness(3, 5, 0, 5) }, Card());
        var preview = Add(new ContentControl { Content = ctx.Avatar(me, 64), Focusable = false,
            VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 15, 0) }, profile);
        var account = Link(profile, "Account & security", () => PushFromForm(AccountPage));
        DockPanel.SetDock(account, Dock.Right);
        account.VerticalAlignment = VerticalAlignment.Center;
        var identity = Add(new StackPanel { VerticalAlignment = VerticalAlignment.Center }, profile);
        var display = Add(LabelText(NameOf(me), 20, UserColor(Str(me, "color")), true), identity);
        Note("@" + Str(me, "username"), identity);
        Link(Bar(), "Voice & video", ctx.Shell.VoiceSettings);
        Section("Avatar");
        var tiles = Bar();
        Submit(tiles, "Choose image", async () =>
        {
            var path = await ChooseImage(false);
            if (path == null) return;
            var source = NativeContext.Decode(await File.ReadAllBytesAsync(path), 120);
            if (source == null) throw new InvalidOperationException("Couldn’t open that image. Try a PNG or JPEG.");
            preview.Content = new Border { Width = 64, Height = 64, CornerRadius = new CornerRadius(32),
                Background = new ImageBrush(source) { Stretch = Stretch.UniformToFill } };
            upload = path;
        }, false).Height = 41;
        foreach (var number in Enumerable.Range(1, 16).Where(n => n != 2))
        {
            var url = $"/art/{number}.webp";
            var sample = (JsonObject)me.DeepClone();
            sample["avatar"] = url;
            var tile = Link(tiles, "", () =>
            {
                upload = null;
                avatar = url;
                preview.Content = ctx.Avatar(sample, 64);
            });
            tile.Content = ctx.Avatar(sample, 35);
            tile.Padding = new Thickness(3);
            ToolTip.SetTip(tile,$"Avatar {number}");
            AutomationProperties.SetName(tile, $"Avatar {number}");
        }
        var name = Field("Display name", 32, NameOf(me));
        name.TextChanged += (_, _) => display.Text = name.Text;
        var color = ColorField("Name color", Str(me, "color"), brush => display.Foreground = brush);
        Section("Presence");
        var presence = Choices(Str(me, "status"), Presences);
        var activity = Field("Custom status", 128, Str(me, "activity"));
        var bio = Field("About me", 300, Str(me, "bio"), multiline: true);
        Section("Chat");
        var show = Tick("Show link previews and embedded media", ctx.ShowPreviews);
        Submit(Actions(), "Save changes", async () =>
        {
            if ((name.Text??"").Trim().Length == 0) throw new InvalidOperationException("Enter a display name.");
            var hex = color();
            if (upload != null)
            {
                var file = await ctx.Client.UploadAsync(upload);
                if (!Str(file, "type").StartsWith("image/", StringComparison.Ordinal)) throw new InvalidOperationException("Choose an image file.");
                avatar = Str(file, "url");
                upload = null;
            }
            await ctx.Client.SendAsync("profile", new { name = name.Text, color = hex, avatar,
                status = presence(), activity = activity.Text, bio = bio.Text });
            ctx.ShowPreviews = show.IsChecked == true;
            Done("Settings saved.");
        });
    }

    private void AccountPage()
    {
        PageTitle("Account & security");
        Identity(ctx.Me, ctx.Client.Origin.Authority, Card(), 52);
        var bar = Bar();
        Submit(bar, "Sign out other devices", async () =>
        {
            if (!await ConfirmAsync("Sign out all your other sessions on this host?", "Sign out other devices")) return;
            await ctx.Client.AuthAsync("revoke", new { });
            Status("Signed out on all other devices.", Green);
        }, false);
        Link(bar, "Sign out", () => { Close(); ctx.SignOut(); }, danger: true);
        TextBox Secret(string label)
        {
            Section(label);
            var field = Add(new TextBox { PasswordChar = '●', RevealPassword = false, MaxLength = 128, Background = Dark, Foreground = Ink,
                CaretBrush = Ink, BorderBrush = Surface, Padding = new Thickness(9, 7, 9, 7) });
            AutomationProperties.SetName(field, label);
            return field;
        }
        var current = Secret("Current password");
        var next = Secret("New password (12–128 characters)");
        var confirm = Secret("Confirm new password");
        Note("Changing your password replaces your recovery key and signs you out on all devices. Save the new key before signing in again.");
        Submit(Actions(), "Change password", async () =>
        {
            if ((next.Text ?? "").Length < 12) throw new InvalidOperationException("Choose a password with at least 12 characters.");
            if ((next.Text ?? "") != (confirm.Text ?? "")) throw new InvalidOperationException("New passwords don’t match.");
            // Run blocks dismissal during the exchange. Once the key arrives, remove
            // every other navigation path until it has been acknowledged.
            var result = await ctx.Client.AuthAsync("password", new { password = (current.Text ?? ""), newPassword = (next.Text ?? "") });
            current.Clear();
            next.Clear();
            confirm.Clear();
            history.Clear();
            recovery = true;
            if (navigation != null) { root.Children.Remove(navigation); navigation = null; }
            Render(() =>
            {
                PageTitle("Save your recovery key");
                Note("Your password has changed. Keep this key somewhere private. It will only appear once.");
                CopyField("Recovery key", Str(result, "recoveryKey"), "Copy key");
                Link(Bar(), "I’ve saved my key", Close, true);
            });
        });
    }
}
