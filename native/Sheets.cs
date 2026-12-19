using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Effects;

namespace Meowcord.Native;

// A sheet shares the shell's visual tree and dispatcher. The topmost layer owns
// input, so a confirmation can suspend a form without running a nested event loop.
internal sealed class Sheet : Panel
{
    private readonly Shell shell;
    private readonly FrameworkElement? anchor;
    private readonly Point? pointer;
    private readonly double preferredWidth, preferredHeight, inset;
    private readonly Border card, shadow;
    private readonly TextBlock heading;
    private readonly Button back;
    private readonly TaskCompletionSource completion = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Rect? lastAnchor;
    private bool dismissing;
    private Action? goBack;

    internal IInputElement? PreviousFocus { get; } = Keyboard.FocusedElement;
    internal Task Completion => completion.Task;
    internal bool IsOpen => !completion.Task.IsCompleted;
    internal Func<Task<bool>>? CanDismiss { get; set; }
    internal event EventHandler? Closed;
    internal string Title
    {
        get => heading.Text;
        set { heading.Text = value; AutomationProperties.SetName(this, value); }
    }
    internal Action? GoBack
    {
        get => goBack;
        set { goBack = value; back.Visibility = value == null ? Visibility.Collapsed : Visibility.Visible; }
    }

    internal Sheet(Shell owner, string title, FrameworkElement content, double width, double height,
                   bool scroll, FrameworkElement? target, bool dim, Point? point)
    {
        shell = owner;
        anchor = target;
        pointer = point;
        preferredWidth = width;
        preferredHeight = height;
        inset = dim ? 20 : 10;
        Focusable = true;
        Background = dim ? Shell.Paint("#A7070710") : Brushes.Transparent;
        KeyboardNavigation.SetTabNavigation(this, KeyboardNavigationMode.Cycle);
        KeyboardNavigation.SetControlTabNavigation(this, KeyboardNavigationMode.Cycle);
        KeyboardNavigation.SetDirectionalNavigation(this, KeyboardNavigationMode.Contained);
        var surface = new DockPanel();
        var head = new DockPanel { Margin = new Thickness(23,14,15,12) };
        back = Icon("\uE72B","Back",()=>RequestClose(true));
        back.Margin = new Thickness(-7,0,8,0);
        GoBack = null;
        head.Children.Add(back);
        var close = Icon("\uE711","Close",()=>RequestClose(false));
        close.ToolTip = "Close (Esc)";
        DockPanel.SetDock(close,Dock.Right);
        head.Children.Add(close);
        heading = Shell.Label(title,21,Shell.Ink,true);
        Title = title;
        heading.Margin = new Thickness(0,0,10,0);
        head.Children.Add(heading);
        if(title.Length>0)
        {
            var header = new Border { BorderBrush=Shell.Paint("#3D3D49"),BorderThickness=new Thickness(0,0,0,1),Child=head };
            DockPanel.SetDock(header,Dock.Top);
            surface.Children.Add(header);
        }
        surface.Children.Add(scroll ? new ScrollViewer { VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled, Content=content, Focusable=false } : content);
        var radius=new CornerRadius(title.Length==0?11:16);
        // Render the shadow on a plain backing shape. Text and animated media stay sharp.
        shadow = new Border { CornerRadius=radius, Background=Shell.Dark, IsHitTestVisible=false,
            Effect=new DropShadowEffect { BlurRadius=25,ShadowDepth=6,Opacity=.34,Direction=270 } };
        card = new Border { Background=Shell.Paint("#292934"),BorderBrush=Shell.Paint("#484755"),
            BorderThickness=new Thickness(1),CornerRadius=radius,Child=surface,ClipToBounds=true };
        surface.SizeChanged+=(_,e)=>surface.Clip=new RectangleGeometry(new Rect(e.NewSize),radius.TopLeft-1,radius.TopLeft-1);
        Children.Add(shadow);
        Children.Add(card);
        MouseDown += (_,e) =>
        {
            if(e.OriginalSource!=this)return;
            e.Handled=true;
            RequestClose(false);
        };
        Loaded += (_,_) =>
        {
            if(shell.TopSheet!=this||IsKeyboardFocusWithin)return;
            if(!content.MoveFocus(new TraversalRequest(FocusNavigationDirection.First))) Focus();
        };
    }

    private static Button Icon(string glyph,string description,Action action)
    {
        var b = new Button { Content=glyph,FontFamily=new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),
            Foreground=Shell.Muted,Background=Brushes.Transparent,FontSize=16,Padding=new Thickness(0),
            Width=34,Height=34,ToolTip=description };
        AutomationProperties.SetName(b,description);
        b.Click+=(_,_)=>action();
        return b;
    }

    internal void RequestClose(bool navigateBack)
    {
        if(dismissing||!IsOpen||shell.TopSheet!=this)return;
        shell.Act(async()=>{
            dismissing=true;
            try
            {
                if(CanDismiss!=null&&!await CanDismiss())return;
                if(!IsOpen||shell.TopSheet!=this)return;
                if(navigateBack&&GoBack!=null)GoBack();
                else Close();
            }
            finally { dismissing=false; }
        });
    }

    internal void Close() => shell.CloseSheet(this);
    internal void Finish()
    {
        if(completion.TrySetResult())Closed?.Invoke(this,EventArgs.Empty);
    }

    private double HeightLimit(double available)
    {
        double limit=Math.Max(0,available-2*inset);
        if(!double.IsNaN(preferredHeight))limit=Math.Min(limit,preferredHeight);
        if(anchor==shell.Composer)
        {
            // Constrain the scroll viewport at measure time as well as on arrange.
            // Keep a row of results usable even with a very tall multiline draft.
            var above=available-anchor.DesiredSize.Height+anchor.Margin.Top-inset-8;
            limit=Math.Min(limit,Math.Max(365,above));
        }
        return limit;
    }

    protected override Size MeasureOverride(Size available)
    {
        double width=Math.Min(preferredWidth,Math.Max(0,available.Width-2*inset));
        card.Measure(new Size(width,HeightLimit(available.Height)));
        shadow.Measure(card.DesiredSize);
        return new Size(width,card.DesiredSize.Height);
    }

    protected override Size ArrangeOverride(Size final)
    {
        double width=Math.Min(preferredWidth,Math.Max(0,final.Width-2*inset));
        double height=HeightLimit(final.Height);
        if(double.IsNaN(preferredHeight))height=Math.Min(height,card.DesiredSize.Height);
        double x=(final.Width-width)/2,y=(final.Height-height)/2;
        if(anchor!=null && anchor.Visibility!=Visibility.Collapsed && shell.IsAncestorOf(anchor))
            lastAnchor=new Rect(anchor.TranslatePoint(new Point(0,0),this),anchor.RenderSize);
        if(lastAnchor is Rect target)
        {
            bool right=target.Left+target.Width/2>final.Width/2;
            x=right?target.Right-width:target.Left;
            double above=target.Top-inset-8, below=final.Height-target.Bottom-inset-8;
            if(below>=height||below>=above)y=target.Bottom+8;
            else y=target.Top-8-height;
        }
        if(pointer is Point mouse)
        {
            x=mouse.X+width+inset<=final.Width?mouse.X:mouse.X-width;
            y=mouse.Y+height+inset<=final.Height?mouse.Y:mouse.Y-height;
        }
        x=Math.Clamp(x,inset,Math.Max(inset,final.Width-inset-width));
        y=Math.Clamp(y,inset,Math.Max(inset,final.Height-inset-height));
        var bounds=new Rect(new Point(x,y),new Size(width,height));
        shadow.Arrange(bounds);
        card.Arrange(bounds);
        return final;
    }
}

public partial class Shell
{
    internal Sheet? TopSheet => Sheets.Children.Count==0 ? null : (Sheet)Sheets.Children[Sheets.Children.Count-1];

    internal Sheet OpenSheet(string title, FrameworkElement content, double width=520, double height=double.NaN,
        bool scroll=true, FrameworkElement? anchor=null, bool dim=true)
        => Present(new Sheet(this,title,content,width,height,scroll,anchor,dim,null));

    private Sheet Present(Sheet sheet)
    {
        var previous=(UIElement?)TopSheet??MainSurface;
        Sheets.Children.Add(sheet);
        previous.IsHitTestVisible=false;
        previous.IsEnabled=false;
        // The layer is added synchronously, including when opened by a keyboard shortcut.
        // A field may set its own initial focus once the new content has loaded.
        return sheet;
    }

    internal void CloseSheet(Sheet sheet)
    {
        if(!sheet.IsOpen||!Sheets.Children.Contains(sheet))return;
        while(TopSheet!=null&&TopSheet!=sheet)CloseSheet(TopSheet);
        Sheets.Children.Remove(sheet);
        var next=(UIElement?)TopSheet??MainSurface;
        next.IsEnabled=true;
        next.IsHitTestVisible=true;
        if(!closing.IsCancellationRequested){
            if(sheet.PreviousFocus is UIElement el && el.IsVisible && el.IsEnabled && next.IsAncestorOf(el))
                el.Focus();
            else if(TopSheet!=null)TopSheet.Focus();
            else if(Active&&Draft.IsVisible&&Draft.IsEnabled)Draft.Focus();
        }
        sheet.Finish();
    }

    private void CloseAllSheets()
    {
        while(TopSheet!=null)TopSheet.Close();
    }

    internal async Task<bool> ConfirmAsync(string message,string title,string? accept=null)
    {
        var body=new StackPanel{Margin=new Thickness(23,18,23,22)};
        var text=Add(body,Label(message,15,Ink));
        text.TextWrapping=TextWrapping.Wrap;
        text.TextTrimming=TextTrimming.None;
        var buttons=Add(body,new WrapPanel{HorizontalAlignment=HorizontalAlignment.Right},new(0,22,0,0));
        bool accepted=false;
        var sheet=OpenSheet(title,body,440);
        var cancel=Add(buttons,Btn("Cancel",sheet.Close),new(0,0,9,0));
        var confirm=Add(buttons,Btn(accept??title,()=>{accepted=true;sheet.Close();},true));
        confirm.MaxWidth=265;
        cancel.Loaded+=(_,_)=>cancel.Focus();
        await sheet.Completion;
        return accepted;
    }

    internal void Menu(FrameworkElement? anchor, params (string Label, Action? Action)[] actions)
    {
        var items = new StackPanel { Margin=new Thickness(6) };
        var links = new List<Button>();
        var sheet=Present(new Sheet(this,"",items,226,double.NaN,true,anchor,false,
            anchor==null?Mouse.GetPosition(Sheets):null));
        foreach(var (text,action) in actions)
        {
            if(action==null||text.Length==0)
            {
                Add(items,new Border{Height=1,Background=Paint("#484755")},new(6,5,6,5));
                continue;
            }
            var b=Btn(text,()=>{sheet.Close();action();});
            b.HorizontalContentAlignment=HorizontalAlignment.Left;
            b.Background=Clear;
            b.FontWeight=FontWeights.Medium;
            b.Foreground=text.StartsWith("Delete")||text.StartsWith("Leave")?Paint("#FFA1AC"):Ink;
            b.Padding=new(11,8,11,8);
            Add(items,b);
            links.Add(b);
        }
        if(links.Count==0){sheet.Close();return;}
        sheet.PreviewKeyDown+=(_,e)=>{
            if(e.Key!=Key.Up&&e.Key!=Key.Down&&e.Key!=Key.Home&&e.Key!=Key.End)return;
            int i=links.FindIndex(b=>b.IsKeyboardFocusWithin);
            int next=e.Key switch{Key.Home=>0,Key.End=>links.Count-1,Key.Up=>(i+links.Count-1)%links.Count,_=>(i+1)%links.Count};
            links[next].Focus();e.Handled=true;
        };
    }
}
