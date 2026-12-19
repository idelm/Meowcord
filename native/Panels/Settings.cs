using System;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Win32;

namespace Meowcord.Native;

internal sealed partial class PanelWindow
{
    private string? ChooseImage(bool emoji)
    {
        var picker = new OpenFileDialog { Title = emoji ? "Choose emoji" : "Choose avatar",
            Filter = emoji ? "Images|*.png;*.gif;*.jpg;*.jpeg;*.webp" : "Images|*.png;*.gif;*.jpg;*.jpeg;*.webp;*.avif" };
        if (picker.ShowDialog(this) != true) return null;
        long size = new FileInfo(picker.FileName).Length;
        if (size == 0 || size > (emoji ? 1 : 12) * 1024 * 1024)
            throw new InvalidOperationException(emoji ? "Choose an image up to 1 MiB." : "Choose an image up to 12 MiB.");
        return picker.FileName;
    }

    internal void SettingsPage()
    {
        PageTitle("User settings");
        var me = ctx.Me;
        var nav = Bar();
        Link(nav, "Account & security", () => Push(AccountPage));
        var avatar = Str(me, "avatar");
        string? upload = null;
        var avatarRow = Bar();
        var preview = Add(new ContentControl { Content = ctx.Avatar(me, 58), Margin = new Thickness(0, 0, 15, 0) }, avatarRow);
        Submit(avatarRow, "Choose image", async () =>
        {
            var path = ChooseImage(false);
            if (path == null) return;
            var source = NativeContext.Decode(await File.ReadAllBytesAsync(path), 120);
            if (source == null) throw new InvalidOperationException("Couldn’t open that image. Try a PNG or JPEG.");
            preview.Content = new Image { Source = source, Width = 58, Height = 58, Stretch = Stretch.UniformToFill };
            upload = path;
        }, false);
        var tiles = Bar();
        foreach (var number in Enumerable.Range(1, 16).Where(n => n != 2))
        {
            var url = $"/art/{number}.webp";
            var sample = (JsonObject)me.DeepClone();
            sample["avatar"] = url;
            var tile = Link(tiles, "", () =>
            {
                upload = null;
                avatar = url;
                preview.Content = ctx.Avatar(sample, 58);
            });
            tile.Content = ctx.Avatar(sample, 35);
            tile.Padding = new Thickness(3);
            tile.ToolTip = $"Avatar {number}";
            AutomationProperties.SetName(tile, $"Avatar {number}");
        }
        var name = Field("Display name", 32, NameOf(me));
        var color = ColorField("Name color", Str(me, "color"));
        Section("Presence");
        var presence = Choices(Str(me, "status"), Presences);
        var activity = Field("Custom status", 128, Str(me, "activity"));
        var bio = Field("About me", 300, Str(me, "bio"), multiline: true);
        var show = Tick("Show link previews and embedded media", ctx.ShowPreviews);
        Submit(Bar(), "Save changes", async () =>
        {
            if (name.Text.Trim().Length == 0) throw new InvalidOperationException("Enter a display name.");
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
        Identity(ctx.Me, ctx.Client.Origin.Authority, body);
        var bar = Bar();
        Submit(bar, "Sign out other devices", async () =>
        {
            if (!Confirm("Sign out all your other sessions on this host?", "Sign out other devices")) return;
            await ctx.Client.AuthAsync("revoke", new { });
            Status("Signed out on all other devices.", Green);
        }, false);
        Link(bar, "Sign out", () => { Close(); ctx.SignOut(); }, danger: true);
        PasswordBox Secret(string label)
        {
            Section(label);
            var field = Add(new PasswordBox { MaxLength = 128, Background = Dark, Foreground = Ink,
                CaretBrush = Ink, BorderBrush = Surface, Padding = new Thickness(9, 7, 9, 7) });
            AutomationProperties.SetName(field, label);
            return field;
        }
        var current = Secret("Current password");
        var next = Secret("New password (12–128 characters)");
        var confirm = Secret("Confirm new password");
        Note("Changing your password replaces your recovery key and signs you out on all devices. Save the new key before signing in again.");
        Submit(Bar(), "Change password", async () =>
        {
            if (next.Password.Length < 12) throw new InvalidOperationException("Choose a password with at least 12 characters.");
            if (next.Password != confirm.Password) throw new InvalidOperationException("New passwords don’t match.");
            // Do not discard the only copy of a fresh recovery key if the user
            // closes the dialog while the host is processing the change.
            void Hold(object? sender, System.ComponentModel.CancelEventArgs e) => e.Cancel = true;
            Closing += Hold;
            JsonObject result;
            try
            {
                result = await ctx.Client.AuthAsync("password", new { password = current.Password, newPassword = next.Password });
            }
            finally { Closing -= Hold; }
            current.Clear();
            next.Clear();
            confirm.Clear();
            history.Clear();
            bool saved = false;
            Render(() =>
            {
                PageTitle("Save your recovery key");
                Note("Your password has changed. Keep this key somewhere private. It will only appear once.");
                CopyField("Recovery key", Str(result, "recoveryKey"), "Copy key");
                Link(Bar(), "I’ve saved my key", () => { saved = true; Close(); });
            });
            Closing += (_, e) => e.Cancel = !saved && !Confirm("Have you saved the new recovery key? You won’t see it again.", "Recovery key");
            Closed += (_, _) => ctx.SignOut();
        });
    }
}
