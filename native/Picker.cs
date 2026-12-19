using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace Meowcord.Native;

public static class Picker
{
    private static readonly Brush Ink = new SolidColorBrush(Color.FromRgb(37,37,47));
    private static readonly Brush Pink = new SolidColorBrush(Color.FromRgb(255,164,199));
    private static readonly Brush Muted = new SolidColorBrush(Color.FromRgb(183,181,198));
    private static readonly FontFamily EmojiFont = new("Segoe UI Emoji, Segoe UI Symbol");
    private static readonly string[] Groups = ["Smileys & emotion","People & body","","Animals & nature",
        "Food & drink","Travel & places","Activities","Objects","Symbols","Flags"];
    private static readonly string[] Symbols = ["☺","👋","","🐾","🍎","🚗","⚽","💡","♥","⚑"];
    private static readonly string[] Tones = ["👋 Default","👋🏻 Light","👋🏼 Medium-light","👋🏽 Medium","👋🏾 Medium-dark","👋🏿 Dark"];
    private static readonly Dictionary<string,History> Recent = new();
    private sealed class History { public int Tone; public readonly List<string> Picks = []; }
    private sealed record Entry(string Glyph,string Name,int Group,string Keywords,string[] Variants);
    private sealed record Choice(string Url,string Title,string Tags = "");

    private static readonly Choice[] Originals = [
        new("meow:hello","Hello!","hi hey wave welcome greetings happy"),
        new("meow:yay","Yay!","dance happy party cheers celebrate yes congratulations"),
        new("meow:love","Love you","heart kiss hug cute sweet romance"),
        new("meow:lol","LOL","haha laugh funny cry tears lmao"),
        new("meow:nope","Nope","no stop pass unamused annoyed"),
        new("meow:wow","What?!","wow shocked surprised omg huh"),
        new("meow:sleep","Zzz","sleep nap goodnight good night tired"),
        new("meow:gg","GG!","good game gamer gaming win clap success happy party")
    ];
    private static string S(JsonObject? row, string key) => row?[key]?.ToString() ?? "";
    private static IEnumerable<JsonObject> Rows(JsonObject? row, string key) =>
        (row?[key] as JsonArray)?.OfType<JsonObject>() ?? [];
    private static IEnumerable<Choice> Choices(JsonObject? source,string key) =>
        Rows(source,key).Select(item => new Choice(S(item,"url"),S(item,"title")));
    private static readonly Lazy<Entry[]> Catalog = new(() =>
    {
        var rows = JsonNode.Parse(NativeContext.Resource("emoji.json"))!.AsArray();
        return rows.OfType<JsonObject>().Select(row =>
        {
            var group = row["g"]!.GetValue<int>();
            var variants = row["s"]!.AsArray().Select(s => s!.ToString()).ToArray();
            var glyph = S(row,"e");
            var name = S(row,"n");
            var words = $"{glyph} {name} {S(row,"t")} {Groups[group]} {string.Join(' ',variants)}";
            return new Entry(glyph,name,group,words,variants);
        }).ToArray();
    });

    private static Button Btn(string text, Action? click = null)
    {
        var button = new Button { Content = text, Margin = new Thickness(2), Padding = new Thickness(9,5,9,5),
            MinWidth = 0, MinHeight = 0, Cursor = Cursors.Hand };
        if (click != null) button.Click += (_,_) => click();
        return button;
    }
    private static TextBlock Caption(string text, double size = 13) =>
        new() { Foreground = Muted, Text = text, FontSize = size, TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center };
    private static Button Tile(int width, int height, string hint, Action click)
    {
        var button = Btn("",click);
        button.Width = width;
        button.Height = height;
        button.Padding = new Thickness(0);
        button.ToolTip = hint;
        button.Background = Brushes.Transparent;
        button.BorderThickness = new Thickness(0);
        System.Windows.Automation.AutomationProperties.SetName(button,hint);
        return button;
    }

    private sealed class Browser
    {
        public readonly Window Window;
        public readonly TextBox Search = new() { Padding = new Thickness(9,6,9,6), MaxLength = 2048 };
        public readonly WrapPanel Tabs = new() { Margin = new Thickness(0,8,0,2) };
        public readonly WrapPanel Items = new();
        public readonly TextBlock Info = Caption("");
        public readonly DockPanel Fields = new();
        private readonly ScrollViewer scroll;
        public Browser(string title, string hint)
        {
            var root = new DockPanel { Margin = new Thickness(15) };
            var top = new StackPanel();
            var heading = Caption(hint,16);
            heading.Foreground = Pink;
            heading.FontWeight = FontWeights.SemiBold;
            heading.Margin = new Thickness(1,0,0,9);
            top.Children.Add(heading);
            top.Children.Add(Fields);
            top.Children.Add(Tabs);
            top.Children.Add(Info);
            Info.Margin = new Thickness(2,4,0,7);
            DockPanel.SetDock(top,Dock.Top);
            root.Children.Add(top);
            scroll = new ScrollViewer { Content = Items, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
            root.Children.Add(scroll);
            Window = new Window { Title = title, Content = root, Width = 590, Height = 606, MinWidth = 414,
                MinHeight = 350, WindowStartupLocation = WindowStartupLocation.CenterOwner,
                ShowInTaskbar = false, Background = Ink, Foreground = Brushes.White,
                FontFamily = new FontFamily("Segoe UI"), Owner = Application.Current?.Windows.OfType<Window>()
                    .FirstOrDefault(w => w.IsActive && w.IsVisible) };
            Window.PreviewKeyDown += (_,e) =>
            {
                if (e.Key == Key.Escape) { Window.Close(); e.Handled = true; }
            };
            Search.ToolTip = hint;
            Window.Loaded += (_,_) => Search.Focus();
        }
        public void Clear(string status)
        {
            scroll.ScrollToHome();
            Items.Children.Clear();
            Info.Text = status;
        }
        public void Show()
        {
            Fields.Children.Add(Search);
            Window.ShowDialog();
        }
    }

    private static bool Match(string text, string[] words) =>
        words.All(word => text.Contains(word,StringComparison.OrdinalIgnoreCase));

    // WPF's Segoe UI Emoji presents country flags as regional letters
    // and subdivisions as identical black flags. Keep the exact Unicode
    // sequence for insertion while making the picker labels distinct.
    private static string? FlagLabel(string value)
    {
        if (value.Length < 4 || value[0] != '\ud83c') return null;
        int[] parts = value.EnumerateRunes().Select(r => r.Value).ToArray();
        if (parts.Length == 2 && parts.All(n => n is >= 0x1f1e6 and <= 0x1f1ff))
            return new string(parts.Select(n => (char)('A' + n - 0x1f1e6)).ToArray());
        if (parts.Length == 7 && parts[0] == 0x1f3f4 && parts[^1] == 0xe007f)
            return new string(parts[3..6].Select(n => (char)('A' + n - 0xe0061)).ToArray());
        return null;
    }

    public static void Emoji(NativeContext ctx, Action<string> pick) => Choose(ctx,pick,false,false);
    internal static void Reactions(NativeContext ctx, Action<string> pick) => Choose(ctx,pick,false,true);
    public static void Stickers(NativeContext ctx, Action<string> pick) => Choose(ctx,pick,true,false);

    private static void Choose(NativeContext ctx, Action<string> pick, bool stickers, bool reactions)
    {
        var view = new Browser(stickers ? "Stickers" : reactions ? "Add reaction" : "Emoji",
            stickers ? "Search stickers" : "Search emoji");
        string user = ctx.Origin + "/" + S(ctx.Me,"id");
        if (!Recent.TryGetValue(user,out var history)) Recent[user] = history = new History();
        var custom = Rows(ctx.Server,"emojis").Where(e => (S(e,"kind")=="sticker") == stickers && !reactions).ToArray();
        int group = 0;
        int revision = 0;
        var tabs = new Dictionary<int,Button>();
        new Typeface("Segoe UI Emoji").TryGetGlyphTypeface(out var typeface);
        void AddTab(int id, string icon, string title)
        {
            var button = Tile(39,36,title, () =>
            {
                group = id;
                view.Search.Clear();
                Refresh();
            });
            button.Content = icon;
            button.FontFamily = EmojiFont;
            button.FontSize = 20;
            view.Tabs.Children.Add(button);
            tabs[id] = button;
        }
        if (!stickers)
        {
            var tone = Btn(Tones[history.Tone]);
            var menu = new ContextMenu();
            for (int i = 0; i < Tones.Length; i++)
            {
                int index = i;
                var choice = new MenuItem { Header = Tones[index] };
                choice.Click += (_,_) => { history.Tone = index; tone.Content = Tones[index]; Refresh(); };
                menu.Items.Add(choice);
            }
            tone.Click += (_,_) => { menu.PlacementTarget = tone; menu.IsOpen = true; };
            tone.ToolTip = "Skin tone";
            DockPanel.SetDock(tone,Dock.Right);
            view.Fields.Children.Add(tone);
            if (history.Picks.Count > 0) AddTab(-1,"◷","Recently used");
            if (custom.Length > 0) AddTab(-2,"★",S(ctx.Server,"name"));
            for (int g = 0; g < Groups.Length; g++) if (Groups[g] != "") AddTab(g,Symbols[g],Groups[g]);
        }
        void Pick(string value)
        {
            if (!value.StartsWith(':'))
            {
                history.Picks.Remove(value);
                history.Picks.Insert(0,value);
                if (history.Picks.Count > 32) history.Picks.RemoveAt(32);
            }
            view.Window.Close();
            pick(value);
        }
        // Unsupported Unicode additions still have a searchable description.
        void AddEmoji(string value, Entry? entry)
        {
            var title = entry?.Name ?? value;
            var item = Tile(42,42,title,() => Pick(value));
            var abbreviation = FlagLabel(value);
            bool missing = typeface != null && !typeface.CharacterToGlyphMap.ContainsKey(Rune.GetRuneAt(value,0).Value);
            if (abbreviation != null)
            {
                item.Content = abbreviation;
                item.FontSize = 14;
                item.Background = Ink;
            }
            else if (missing) item.Content = new TextBlock { Text = title, TextWrapping = TextWrapping.Wrap,
                TextTrimming = TextTrimming.CharacterEllipsis, MaxHeight = 38,
                TextAlignment = TextAlignment.Center, FontSize = 10 };
            else { item.Content = value; item.FontFamily = EmojiFont; item.FontSize = 24; }
            if (entry != null && entry.Variants.Length > 0)
            {
                item.ToolTip = title + "   ·   Right-click for variants";
                var menu = new ContextMenu();
                menu.Opened += (_,_) =>
                {
                    menu.Items.Clear();
                    foreach (var variant in entry.Variants.Prepend(entry.Glyph))
                    {
                        var option = new MenuItem { Header = variant, FontFamily = EmojiFont, FontSize = 21 };
                        option.Click += (_,_) => Pick(variant);
                        menu.Items.Add(option);
                    }
                };
                item.ContextMenu = menu;
            }
            view.Items.Children.Add(item);
        }
        void AddImage(string name, string path)
        {
            string code = ":" + name + ":";
            int size = stickers ? 118 : 42;
            var item = Tile(size,size,code, () => Pick(code));
            item.Content = MessageView.Picture(ctx,path,code,size-6,size-6,true);
            view.Items.Children.Add(item);
        }
        void Refresh()
        {
            ++revision;
            string query = view.Search.Text.Replace(':',' ').Replace('_',' ').Trim();
            string[] words = query.Split(' ',StringSplitOptions.RemoveEmptyEntries);
            bool searching = words.Length > 0;
            view.Clear(searching ? "Search results" : stickers ? "Meowcord stickers" :
                group == -1 ? "Recently used" : group == -2 ? S(ctx.Server,"name") : Groups[group]);
            foreach (var (key,button) in tabs)
                button.Foreground = !searching && key == group ? Pink : Muted;
            if (searching || stickers || group == -2)
                foreach (var entry in custom.Where(e => Match(S(e,"name").Replace('_',' '),words))) AddImage(S(entry,"name"),S(entry,"url"));
            if (stickers)
            {
                for (int i = 1; i <= 16; i++)
                    if (i != 2 && Match($"meow{i} cat kitten",words)) AddImage("meow" + i,"/art/" + i + ".webp");
            }
            else if (!searching && group == -1)
                foreach (var item in history.Picks) AddEmoji(item,null);
            else
                foreach (var entry in Catalog.Value.Where(e => searching ? Match(e.Keywords,words) : e.Group == group))
                    AddEmoji(history.Tone > 0 && history.Tone <= entry.Variants.Length ?
                        entry.Variants[history.Tone-1] : entry.Glyph,entry);
            if (view.Items.Children.Count == 0) view.Info.Text = stickers ? "No stickers found" : "No emoji found";
        }
        view.Search.TextChanged += async (_,_) =>
        {
            int current = ++revision;
            await Task.Delay(130);
            if (current == revision && view.Window.IsVisible) Refresh();
        };
        view.Search.PreviewKeyDown += (_,e) =>
        {
            if (e.Key != Key.Enter) return;
            e.Handled = true;
            Refresh();
            view.Items.Children.OfType<Button>().FirstOrDefault()?.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        };
        Refresh();
        view.Show();
    }

    public static void Gifs(NativeContext ctx, Action<string> pickedUrl)
    {
        var view = new Browser("GIFs","Search GIFs or paste an HTTPS link");
        int revision = 0;
        bool favorites = false;
        var browse = Btn("Browse");
        var saved = Btn("♥  Favorites");
        view.Tabs.Children.Add(browse);
        view.Tabs.Children.Add(saved);
        var savedItems = Choices(ctx.State,"gifFavorites").DistinctBy(c => c.Url).ToList();

        void Add(Choice entry)
        {
            string url = entry.Url;
            var preview = Tile(162,115,"Send " + entry.Title,() =>
            {
                view.Window.Close();
                pickedUrl(url);
            });
            preview.Content = Caption("Loading…");
            var tile = new StackPanel { Width = 169, Margin = new Thickness(3,2,3,9) };
            tile.Children.Add(preview);
            var actions = new DockPanel();
            var save = Tile(29,28,"Save GIF",() => { });
            save.FontSize = 18;
            save.Foreground = Pink;
            void PaintSaved()
            {
                bool active = savedItems.Any(c => c.Url == url);
                save.Content = active ? "♥" : "♡";
                save.ToolTip = active ? "Remove from favorites" : "Add to favorites";
            }
            save.Click += (_,_) =>
            {
                ctx.FavoriteGif(url,entry.Title);
                if (savedItems.RemoveAll(c => c.Url == url) == 0) savedItems.Insert(0,entry);
                PaintSaved();
                if (favorites) Refresh();
            };
            PaintSaved();
            DockPanel.SetDock(save,Dock.Right);
            actions.Children.Add(save);
            var title = Caption(entry.Title);
            title.ToolTip = entry.Title;
            title.Margin = new Thickness(5,0,0,0);
            actions.Children.Add(title);
            tile.Children.Add(actions);
            view.Items.Children.Add(tile);
            MessageView.OnScreen(preview,async () =>
            {
                try
                {
                    byte[] bytes;
                    if (Originals.Any(c => c.Url == url))
                        bytes = NativeContext.Resource("loops/" + url[5..] + ".gif");
                    else if (MessageView.ReactionUrl.IsMatch(url) || Regex.IsMatch(url,@"^/uploads/[a-f0-9]{48}$"))
                        bytes = await MessageView.GetBytes(ctx,url);
                    else
                    {
                        if (!Uri.TryCreate(url,UriKind.Absolute,out var uri) || uri.Scheme != "https" ||
                            !uri.IsDefaultPort || uri.UserInfo.Length != 0) throw new InvalidOperationException();
                        string path = "/api/embed?url=" + Uri.EscapeDataString(uri.GetLeftPart(UriPartial.Query));
                        var info = JsonNode.Parse(await MessageView.GetBytes(ctx,path)) as JsonObject;
                        var media = S(info,"media");
                        if (!Regex.IsMatch(media,@"^/api/embed/media/[A-Za-z0-9_-]+$") || info?["loop"]?.GetValue<bool>() != true)
                            throw new InvalidOperationException();
                        if (S(info,"kind") == "video")
                        {
                            preview.Content = Caption("▶   Send looping video");
                            return;
                        }
                        bytes = await MessageView.GetBytes(ctx,media);
                    }
                    if (!preview.IsLoaded) return;
                    if (!bytes.AsSpan().StartsWith("GIF8"u8)) throw new InvalidOperationException();
                    var image = MessageView.Gif(bytes,161,114);
                    image.HorizontalAlignment = HorizontalAlignment.Center;
                    preview.Content = image;
                }
                catch (Exception)
                {
                    preview.Content = Caption("Preview unavailable");
                    preview.IsEnabled = false;
                }
            });
        }
        async void Refresh()
        {
            int version = ++revision;
            var query = view.Search.Text.Trim();
            browse.Foreground = !favorites ? Pink : Muted;
            saved.Foreground = favorites ? Pink : Muted;
            view.Clear(favorites ? "Saved GIFs" : query == "" ? "Meowcord cats" : "Search results");
            if (query.Contains("://"))
            {
                if (Uri.TryCreate(query,UriKind.Absolute,out var uri) && uri.Scheme == "https" &&
                    uri.IsDefaultPort && uri.UserInfo.Length == 0 && !query.Any(char.IsWhiteSpace))
                    Add(new Choice(uri.AbsoluteUri,uri.Host));
                else view.Info.Text = "Paste an HTTPS GIF link";
                return;
            }
            string[] words = query.Split(' ',StringSplitOptions.RemoveEmptyEntries);
            IEnumerable<Choice> catalog = favorites ? savedItems : Originals;
            foreach (var item in catalog.Where(item => Match(item.Title + " " + item.Tags +
                (item.Url.StartsWith("meow:") ? " cat cats kitten kitty meow" : ""),words))) Add(item);
            if (!favorites && query.Length is > 0 and <= 80 && !Regex.IsMatch(query,@"[:/\\#@?=]"))
            {
                view.Info.Text = "Searching nekos.best…";
                await Task.Delay(450);
                if (version != revision || !view.Window.IsVisible) return;
                try
                {
                    var bytes = await ctx.Client.GetFileAsync("/api/gifs?q=" + Uri.EscapeDataString(query),65536);
                    if (version != revision || !view.Window.IsVisible) return;
                    var data = JsonNode.Parse(bytes) as JsonObject;
                    foreach (var item in Choices(data,"items").Where(c => MessageView.ReactionUrl.IsMatch(c.Url)).Take(10)) Add(item);
                    view.Info.Text = "Search results   ·   Online GIFs from nekos.best";
                }
                catch (Exception)
                {
                    if (version == revision) view.Info.Text = "Online GIF search unavailable. Try again in a moment.";
                    return;
                }
            }
            if (view.Items.Children.Count == 0)
                view.Info.Text = favorites && savedItems.Count == 0 ? "Use the heart to save GIFs here." : "No GIFs found";
        }
        browse.Click += (_,_) => { favorites = false; Refresh(); };
        saved.Click += (_,_) => { favorites = true; Refresh(); };
        view.Search.TextChanged += (_,_) => Refresh();
        Refresh();
        view.Show();
    }
}
