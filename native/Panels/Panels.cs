using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace Meowcord.Native;

public static class Panels
{
    public static void Friends(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.FriendsPage());
    public static void NewGroup(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.GroupPicker());
    public static void GroupSettings(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.GroupPage(PanelWindow.Id(ctx.Channel)));
    public static void Profile(NativeContext ctx, string userId) => new PanelWindow(ctx).Start(w => w.ProfilePage(userId));
    public static void Settings(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.SettingsPage());
    public static void AddServer(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.AddServerPage());
    public static void ServerSettings(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.ServerPage());
    public static void Invite(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.InvitePage());
    public static void AddChannel(NativeContext ctx) => new PanelWindow(ctx).Start(w => w.ChannelPage());
    public static void EditChannel(NativeContext ctx, string channelId) => new PanelWindow(ctx).Start(w => w.ChannelPage(channelId));
    public static void Poll(NativeContext ctx) => Poll(ctx, null);
    public static bool Poll(NativeContext ctx, string? replyTo)
    {
        var window = new PanelWindow(ctx);
        window.Start(w => w.PollPage(replyTo));
        return window.PollSent;
    }
}

// One modal with an internal history so navigation never creates nested modal owners.
// Pages re-read the latest snapshot on return. Mutations use IDs captured on entry.
internal sealed partial class PanelWindow : Window
{
    private readonly NativeContext ctx;
    private readonly string serverId;
    private readonly string myId;
    private readonly Stack<Action> history = new();
    private readonly StackPanel body = new() { Margin = new Thickness(24, 4, 24, 24) };
    private readonly ScrollViewer scroller;
    private readonly TextBlock heading = LabelText("", 23, bold: true);
    private readonly TextBlock status = LabelText("");
    private readonly Button back;
    private Action page = () => { };
    private bool busy;

    private static SolidColorBrush Paint(string hex)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
        brush.Freeze();
        return brush;
    }

    private static readonly Brush Ink = Paint("#f5f3fb");
    private static readonly Brush Dark = Paint("#191921");
    private static readonly Brush Surface = Paint("#31313e");
    private static readonly Brush Muted = Paint("#a8a6b6");
    private static readonly Brush Pink = Paint("#ffa4c7");
    private static readonly Brush Red = Paint("#ff9e9f");
    private static readonly Brush Green = Paint("#91e1c1");
    private static readonly string[] Palette = ["#ffa4c7", "#c6a6ff", "#8fbaff", "#6bdfd4", "#95e299", "#ffce80", "#ff987c"];
    private static bool ValidColor(string hex) => Regex.IsMatch(hex, @"^#[a-fA-F0-9]{6}\z");
    private static Brush UserColor(string hex) => ValidColor(hex) ? Paint(hex) : Ink;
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

    internal PanelWindow(NativeContext context)
    {
        ctx = context;
        serverId = Id(ctx.Server);
        myId = Id(ctx.Me);
        Owner = Application.Current.MainWindow;
        ShowInTaskbar = false;
        WindowStartupLocation = WindowStartupLocation.CenterOwner;
        Width = Math.Min(596, SystemParameters.WorkArea.Width);
        Height = Math.Min(690, SystemParameters.WorkArea.Height - 20);
        MinWidth = Math.Min(420, Width);
        MinHeight = Math.Min(340, Height);
        UseLayoutRounding = true;
        Background = Paint("#25252f");
        Foreground = Ink;
        FontFamily = new FontFamily("Segoe UI");
        FontSize = 14;

        var root = new DockPanel();
        var top = new DockPanel { Margin = new Thickness(24, 18, 18, 8) };
        back = Btn("← Back", Back);
        back.Visibility = Visibility.Collapsed;
        Add(back, top);
        var close = Btn("Close", Close);
        DockPanel.SetDock(close, Dock.Right);
        Add(close, top);
        heading.VerticalAlignment = VerticalAlignment.Center;
        heading.Margin = new Thickness(0, 0, 8, 0);
        Add(heading, top);
        DockPanel.SetDock(top, Dock.Top);
        Add(top, root);

        status.Margin = new Thickness(24, 8, 24, 16);
        status.Visibility = Visibility.Collapsed;
        DockPanel.SetDock(status, Dock.Bottom);
        Add(status, root);
        scroller = new ScrollViewer { Content = body, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
        Add(scroller, root);
        Content = root;
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key != Key.Escape) return;
            e.Handled = true;
            if (!busy) Back();
        };
    }

    internal void Start(Action<PanelWindow> first)
    {
        Render(() => first(this));
        ShowDialog();
    }

    private void Render(Action next)
    {
        page = next;
        body.Children.Clear();
        Status("");
        back.Visibility = history.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        scroller.ScrollToTop();
        next();
    }

    private void Push(Action next)
    {
        history.Push(page);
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
        if (IsVisible) Status(message, Green);
        else ctx.Notify(message);
    }

    private void PageTitle(string title)
    {
        Title = title + " · Meowcord";
        heading.Text = title;
    }

    private void Status(string message, Brush? color = null)
    {
        status.Text = message;
        status.Foreground = color ?? Red;
        status.Visibility = message.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
    }

    private bool Confirm(string message, string caption) =>
        MessageBox.Show(this, message, caption, MessageBoxButton.YesNo, MessageBoxImage.Warning,
            MessageBoxResult.No) == MessageBoxResult.Yes;

    private T Add<T>(T element, Panel? into = null) where T : UIElement
    {
        (into ?? body).Children.Add(element);
        return element;
    }

    private static TextBlock LabelText(string text, double size = 14, Brush? brush = null, bool bold = false) =>
        new() { Text = text, Foreground = brush ?? Ink, FontSize = size,
            FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal,
            TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 3, 0, 3) };

    private TextBlock Note(string text, Panel? into = null, Brush? color = null) => Add(LabelText(text, 13, color ?? Muted), into);

    private void Section(string label, Panel? into = null)
    {
        var title = Add(LabelText(label, 14, Ink, true), into);
        title.Margin = new Thickness(0, 13, 0, 4);
    }

    private WrapPanel Bar(Panel? into = null) => Add(new WrapPanel { Margin = new Thickness(0, 5, 0, 3) }, into);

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
            Padding = new Thickness(12, 6, 12, 6), FontWeight = FontWeights.SemiBold,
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
        busy = true;
        body.IsEnabled = back.IsEnabled = false;
        Status("");
        try { await action(); }
        catch (Exception error) { Status(error.Message); }
        finally
        {
            busy = false;
            body.IsEnabled = back.IsEnabled = true;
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

    private Func<string> ColorField(string title, string current)
    {
        var input = Field(title, 7, ValidColor(current) ? current : Palette[0]);
        input.Foreground = UserColor(input.Text);
        input.TextChanged += (_, _) => input.Foreground = UserColor(input.Text);
        var bar = Bar();
        foreach (var hex in Palette)
        {
            var button = Link(bar, "●", () => input.Text = hex);
            button.Foreground = Paint(hex);
            button.ToolTip = hex;
            button.FontSize = 18;
            button.Padding = new Thickness(9, 1, 9, 2);
            AutomationProperties.SetName(button, hex);
        }
        return () => ValidColor(input.Text) ? input.Text : throw new InvalidOperationException("Enter a color such as #ffa4c7.");
    }

    private void CopyField(string label, string value, string action)
    {
        var field = Field(label, 0, value);
        field.IsReadOnly = true;
        field.GotKeyboardFocus += (_, _) => field.SelectAll();
        Link(Bar(), action, () =>
        {
            try { Clipboard.SetText(value); Status("Copied to clipboard.", Green); }
            catch { field.Focus(); field.SelectAll(); Status("Press Ctrl+C to copy the selected text."); }
        }, true);
    }
}
