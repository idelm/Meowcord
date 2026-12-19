using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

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

public static class Panels
{
    public static void Friends(NativeContext ctx) => _ = new PanelPage(ctx).Start(w => w.FriendsPage(), 640, 680);
    public static void NewGroup(NativeContext ctx) => _ = new PanelPage(ctx).Start(w => w.GroupPicker());
    public static void GroupSettings(NativeContext ctx) => _ = new PanelPage(ctx).Start(w => w.GroupPage(PanelPage.Id(ctx.Channel)));
    public static void Profile(NativeContext ctx, string userId) => _ = new PanelPage(ctx).Start(w => w.ProfilePage(userId));
    public static Task Settings(NativeContext ctx) => new PanelPage(ctx).Start(w => w.SettingsPage(), 640, 680);
    public static void AddServer(NativeContext ctx) => _ = new PanelPage(ctx).Start(w => w.AddServerPage());
    public static void ServerSettings(NativeContext ctx) => _ = new PanelPage(ctx).Start(w => w.ServerPage(), 900, 670);
    public static void Invite(NativeContext ctx) => _ = new PanelPage(ctx).Start(w => w.InvitePage());
    public static void AddChannel(NativeContext ctx) => _ = new PanelPage(ctx).Start(w => w.ChannelPage());
    public static void EditChannel(NativeContext ctx, string channelId) => _ = new PanelPage(ctx).Start(w => w.ChannelPage(channelId));
    public static void Poll(NativeContext ctx) => _ = Poll(ctx, null);
    public static async Task<bool> Poll(NativeContext ctx, string? replyTo)
    {
        var panel = new PanelPage(ctx);
        await panel.Start(w => w.PollPage(replyTo));
        return panel.PollSent;
    }
}

// A single sheet owns each navigation history. Pages re-read the latest snapshot
// on return. Mutations use IDs captured on entry.
internal sealed partial class PanelPage : ContentControl
{
    private readonly NativeContext ctx;
    private readonly string serverId;
    private readonly string myId;
    private readonly Stack<Action> history = new();
    private readonly DockPanel root = new();
    private ScrollViewer? navigation;
    private readonly StackPanel body = new() { Margin = new Thickness(24, 13, 24, 20) };
    private readonly StackPanel footer = new();
    private readonly ScrollViewer scroller;
    private readonly TextBlock status = LabelText("");
    private Sheet? sheet;
    private string title = "";
    private bool recovery;
    private Action page = () => { };
    private bool busy;

    private static SolidColorBrush Paint(string hex)
    {
        var brush = new SolidColorBrush(Color.Parse(hex));
        return brush;
    }

    private static readonly IBrush Ink = Paint("#f5f3fb");
    private static readonly IBrush Dark = Paint("#191921");
    private static readonly IBrush Surface = Paint("#31313e");
    private static readonly IBrush Muted = Paint("#a8a6b6");
    private static readonly IBrush Pink = Paint("#ffa4c7");
    private static readonly IBrush Red = Paint("#ff9e9f");
    private static readonly IBrush Green = Paint("#91e1c1");
    private static readonly string[] Palette = ["#ffa4c7", "#c6a6ff", "#8fbaff", "#6bdfd4", "#95e299", "#ffce80", "#ff987c"];
    private static bool ValidColor(string hex) => Regex.IsMatch(hex, @"^#[a-fA-F0-9]{6}\z");
    private static IBrush UserColor(string hex) => ValidColor(hex) ? Paint(hex) : Ink;
    private static string Str(JsonObject? data, string key) => data?[key]?.ToString() ?? "";
    internal static string Id(JsonObject? data) => Str(data, "id");
    private static string NameOf(JsonObject? data) => Str(data, "name");
    private static bool Flag(JsonObject? data, string key) => data?[key]?.GetValue<bool>() == true;
    private static IEnumerable<JsonObject> Rows(JsonObject? data, string key) =>
        (data?[key] as JsonArray)?.OfType<JsonObject>() ?? [];
    private static string[] Strings(JsonObject? data, string key = "memberIds") =>
        (data?[key] as JsonArray)?.Select(i => i?.ToString() ?? "").ToArray() ?? [];
    private JsonObject? FindById(string kind, string id) => Rows(ctx.State, kind).FirstOrDefault(x => Id(x) == id);
    private JsonObject? Server => FindById("servers", serverId);
    private bool OwnerOf(JsonObject item) => Str(item, "ownerId") == myId;

    internal PanelPage(NativeContext context)
    {
        ctx = context;
        serverId = Id(ctx.Server);
        myId = Id(ctx.Me);
        HorizontalContentAlignment = HorizontalAlignment.Stretch;
        VerticalContentAlignment = VerticalAlignment.Stretch;
        Focusable = false;
        UseLayoutRounding = true;
        Foreground = Ink;
        FontSize = 14;

        var main = Add(new DockPanel(), root);
        DockPanel.SetDock(footer, Dock.Bottom);
        Add(footer, main);
        status.Margin = new Thickness(24, 8, 24, 16);
        status.IsVisible = false;
        DockPanel.SetDock(status, Dock.Bottom);
        Add(status, main);
        scroller = new ScrollViewer { Content = body, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
        Add(scroller, main);
        Content = root;
    }

    internal async Task Start(Action<PanelPage> first, double width = 560, double height = double.NaN)
    {
        Render(() => first(this));
        sheet = ctx.Shell.OpenSheet(title, this, width, height, scroll: false);
        sheet.CanDismiss = CanDismiss;
        await sheet.Completion;
        if (recovery) ctx.SignOut();
    }

    private Task<bool> CanDismiss() => busy ? Task.FromResult(false) : recovery
        ? ctx.Shell.ConfirmAsync("Have you saved the new recovery key? You won’t see it again.", "Recovery key", "I’ve saved it")
        : Task.FromResult(true);

    private void Close() => sheet?.Close();

    private void Render(Action next)
    {
        page = next;
        body.Children.Clear();
        footer.Children.Clear();
        Status("");
        if (sheet != null) sheet.GoBack = history.Count == 0 ? null : () => { if (!busy) Back(); };
        scroller.ScrollToHome();
        next();
        // Wait for layout to measure the new controls and for any submit to finish
        // re-enabling the form. Preserve focus on the active sidebar button.
        Dispatcher.UIThread.InvokeAsync(() =>
        {
            if (sheet == null || ctx.Shell.TopSheet != sheet || busy || navigation?.IsKeyboardFocusWithin == true) return;
            var field = body.Children.OfType<Control>().FirstOrDefault(control =>
                control is TextBox { IsReadOnly: false } && control.IsEnabled && control.IsVisible);
            if (field?.Focus() == true) return;
            if (body.GetVisualDescendants().OfType<Button>().FirstOrDefault()?.Focus() != true) sheet.Focus();
        }, DispatcherPriority.Input);
    }

    private void Push(Action next)
    {
        history.Push(page);
        Render(next);
    }

    // Keep local edits, including a newly picked image, when visiting account security.
    private void PushFromForm(Action next)
    {
        var fields = body.Children.Cast<Control>().ToArray();
        var actions = footer.Children.Cast<Control>().ToArray();
        var offset = scroller.Offset.Y;
        var caption = title;
        history.Push(() =>
        {
            title = caption;
            if (sheet != null) sheet.Title = caption;
            foreach (var field in fields) Add(field);
            foreach (var action in actions) Add(action, footer);
            scroller.Offset=new Vector(0,offset);
        });
        Render(next);
    }

    private void Back()
    {
        if (history.TryPop(out var previous)) Render(previous);
        else Close();
    }

    private void Done(string message)
    {
        Back();
        if (sheet?.IsOpen == true) Status(message, Green);
        else ctx.Notify(message);
    }

    private void PageTitle(string value)
    {
        title = navigation == null ? value : "Server settings";
        if (navigation != null)
        {
            var heading = Add(LabelText(value, 21, Ink, true));
            heading.Margin = new Thickness(0, 4, 0, 10);
        }
        if (sheet != null) sheet.Title = title;
    }

    private void Status(string message, IBrush? color = null)
    {
        status.Text = message;
        status.Foreground = color ?? Red;
        status.IsVisible = message.Length != 0;
    }

    private Task<bool> ConfirmAsync(string message, string caption) =>
        ctx.Shell.ConfirmAsync(message, caption, caption);

    private T Add<T>(T element, Panel? into = null) where T : Control
    {
        (into ?? body).Children.Add(element);
        return element;
    }

    private static TextBlock LabelText(string text, double size = 14, IBrush? brush = null, bool bold = false) =>
        new() { Text = text, Foreground = brush ?? Ink, FontSize = size,
            FontWeight = bold ? FontWeight.SemiBold : FontWeight.Normal,
            TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 3, 0, 3) };

    private TextBlock Note(string text, Panel? into = null, IBrush? color = null) => Add(LabelText(text, 13, color ?? Muted), into);

    private void Section(string label, Panel? into = null)
    {
        var title = Add(LabelText(label, 14, Ink, true), into);
        title.Margin = new Thickness(0, 13, 0, 4);
    }

    private WrapPanel Bar(Panel? into = null) => Add(new WrapPanel { Margin = new Thickness(0, 5, 0, 3) }, into);

    private WrapPanel Actions()
    {
        Add(new Border { Height = 1, Background = Paint("#3d3d49") }, footer);
        return Add(new WrapPanel { HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(24, 10, 17, 12) }, footer);
    }

    private StackPanel Card(Panel? into = null)
    {
        var content = new StackPanel();
        Add(new Border { Child = content, Background = Surface, CornerRadius = new CornerRadius(9),
            Margin = new Thickness(0, 5, 0, 1), Padding = new Thickness(13, 9, 10, 9) }, into);
        return content;
    }

    private TextBox Field(string label, int length, string value = "", Panel? into = null, bool multiline = false)
    {
        if (label.Length != 0) Section(label, into);
        var input = Add(new TextBox { Text = value, MaxLength = length, AcceptsReturn = multiline,
            TextWrapping = multiline ? TextWrapping.Wrap : TextWrapping.NoWrap,
            MinHeight = multiline ? 72 : 34, Padding = new Thickness(9, 6, 9, 6),
            Margin = new Thickness(0, 2, 0, 4), VerticalContentAlignment = multiline ? VerticalAlignment.Top : VerticalAlignment.Center }, into);
        AutomationProperties.SetName(input, label);
        return input;
    }

    private CheckBox Tick(string label, bool active = false, Panel? into = null)
    {
        var check = Add(new CheckBox { Content = LabelText(label), IsChecked = active,
            VerticalContentAlignment = VerticalAlignment.Center, Foreground = Ink, Margin = new Thickness(2, 4, 0, 3),
            Padding = new Thickness(7, 0, 0, 0) }, into);
        AutomationProperties.SetName(check, label);
        return check;
    }

    private static Button Btn(string label, Action click, bool primary = false, bool danger = false)
    {
        var button = new Button { Content = label, Margin = new Thickness(0, 3, 7, 3), MinHeight = 32,
            Padding = new Thickness(12, 6, 12, 6), FontWeight = FontWeight.SemiBold,
            Background = primary ? Pink : Paint("#414152"), Foreground = primary ? Dark : danger ? Red : Ink };
        button.Click += (_, _) => click();
        return button;
    }

    private Button Link(Panel row, string label, Action action, bool primary = false, bool danger = false) =>
        Add(Btn(label, action, primary, danger), row);

    private Button Submit(Panel row, string label, Func<Task> action, bool primary = true, bool danger = false) =>
        Link(row, label, () => Run(action), primary, danger);

    private async void Run(Func<Task> action)
    {
        if (busy) return;
        var previous = ctx.Shell.FocusManager?.GetFocusedElement() as Control;
        busy = true;
        root.IsEnabled = false;
        Status("");
        try { await action(); }
        catch (Exception error) { Status(error.Message); }
        finally
        {
            busy = false;
            root.IsEnabled = true;
            if (sheet != null && ctx.Shell.TopSheet == sheet && previous is { IsVisible: true, IsEnabled: true }
                && root.IsVisualAncestorOf(previous)) previous.Focus();
        }
    }

    private Func<string> Choices(string selected, (string Id, string Title)[] options, Action<string>? changed = null, Panel? into = null)
    {
        var row = Bar(into);
        var buttons = new Dictionary<string, Button>();
        if (!options.Any(o => o.Id == selected)) selected = options[0].Id;
        void Update()
        {
            foreach (var (id, button) in buttons)
            {
                button.Background = id == selected ? Pink : Surface;
                button.Foreground = id == selected ? Dark : Ink;
            }
        }
        foreach (var (id, title) in options)
            buttons[id] = Link(row, title, () => { selected = id; Update(); changed?.Invoke(id); });
        Update();
        return () => selected;
    }

    private Func<string> ColorField(string title, string current, Action<IBrush>? changed = null)
    {
        var input = Field(title, 7, ValidColor(current) ? current : Palette[0]);
        input.Foreground = UserColor(input.Text ?? "");
        input.TextChanged += (_, _) =>
        {
            input.Foreground = UserColor(input.Text ?? "");
            changed?.Invoke(input.Foreground);
        };
        var bar = Bar();
        foreach (var hex in Palette)
        {
            var button = Link(bar, "●", () => input.Text = hex);
            button.Foreground = Paint(hex);
            ToolTip.SetTip(button,hex);
            button.FontSize = 18;
            button.Padding = new Thickness(9, 1, 9, 2);
            AutomationProperties.SetName(button, hex);
        }
        return () => input.Text is string value && ValidColor(value) ? value : throw new InvalidOperationException("Enter a color such as #ffa4c7.");
    }

    private void CopyField(string label, string value, string action)
    {
        var field = Field(label, 0, value);
        field.IsReadOnly = true;
        field.TextWrapping = TextWrapping.Wrap;
        field.GotFocus += (_, _) => field.SelectAll();
        Link(Bar(), action, async () =>
        {
            try { await ctx.Shell.Clipboard!.SetTextAsync(value); Status("Copied to clipboard.", Green); }
            catch { field.Focus(); field.SelectAll(); Status("Press Ctrl+C to copy the selected text."); }
        }, true);
    }
}
