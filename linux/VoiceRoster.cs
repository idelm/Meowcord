using Avalonia.Controls.Shapes;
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

public partial class Shell
{
    private readonly Dictionary<string,StackPanel> voiceLists = new();

    // A voice snapshot can arrive for every pause in speech. Keep the buttons
    // and loaded portraits in place so those updates don't reset keyboard focus.
    private void UpdateVoiceLists()
    {
        if (voiceLists.Count == 0) return;
        var attendees = ctx.State.Rows("voice").ToLookup(v => v.S("channelId"));
        foreach (var (channel, list) in voiceLists)
        {
            var remaining = list.Children.Cast<VoiceMember>().ToDictionary(row => row.UserId);
            foreach (var state in attendees[channel].DistinctBy(v => v.S("userId")))
            {
                var id = state.S("userId");
                if (!ctx.Users.TryGetValue(id, out var user)) continue;
                if (!remaining.Remove(id, out var row))
                    row = Add(list, new VoiceMember(ctx, user));
                row.Update(state);
            }
            foreach (var row in remaining.Values) list.Children.Remove(row);
        }
    }

    private sealed class VoiceMember : Button
    {
        protected override System.Type StyleKeyOverride => typeof(Button);
        private static readonly IBrush Speaking = Paint("#65DDAD");
        private readonly Border ring;
        private readonly Border live;
        private readonly Path camera, muted, deafened;
        private readonly string name;
        internal readonly string UserId;

        internal VoiceMember(NativeContext context, JsonObject user)
        {
            UserId = user.S();
            name = user.S("name");

            Background = Clear;
            Padding = new Thickness(29,3,7,3);
            HorizontalContentAlignment = HorizontalAlignment.Stretch;
            Click += (_,_) => context.Profile(UserId);
            context.Shell.AttachVoiceMenu(this,UserId);

            var row = new DockPanel();
            Content = row;
            ring = Add(row, new Border {
                BorderThickness = new Thickness(2), CornerRadius = new CornerRadius(14),
                Child = context.Avatar(user,23)
            }, new(0,0,7,0));

            var flags = Add(row, new StackPanel { Orientation = Orientation.Horizontal,
                VerticalAlignment = VerticalAlignment.Center });
            DockPanel.SetDock(flags,Dock.Right);
            live = Add(flags, new Border { CornerRadius = new CornerRadius(8), Background = Pink,
                Padding = new Thickness(5,1,5,1), Child = Label("Live",10,Dark,true), Tag = "Sharing screen" }, new(4,0,0,0));
            camera = Icon("Camera on", "M2,6 H15 V18 H2 Z M15,10 L22,6 V18 L15,14 Z");
            muted = Icon("Muted", "M2,2 L22,22 M9,4 Q12,-1 15,4 V11 M9,9 V12 Q9,16 13,15 M5,10 V12 A7,7 0 0 0 17,17 M19,13 V10 M12,19 V22");
            deafened = Icon("Deafened", "M2,2 L22,22 M3,14 V12 Q3,9 5,7 M8,4 A9,9 0 0 1 21,12 V17 M3,14 H7 V21 H5 Q3,21 3,19 Z M17,17 V21 H19 Q21,21 21,19");
            Add(row, Label(name,13,Muted));

            Path Icon(string title, string geometry) => Add(flags, new Path {
                Data = Geometry.Parse(geometry), Tag = title, Stroke = Muted, StrokeThickness = 1.45,
                StrokeLineCap = PenLineCap.Round, StrokeJoin = PenLineJoin.Round,
                Stretch = Stretch.Uniform, Width = 15, Height = 15
            }, new(5,0,0,0));
        }

        internal void Update(JsonObject state)
        {
            bool talking = state.Flag("speaking") && !state.Flag("muted");
            ring.BorderBrush = talking ? Speaking : Clear;
            var description = talking ? name + " · Speaking" : name;
            void Set(Control icon, string flag)
            {
                bool on = state.Flag(flag);
                Visible(icon, on);
                if (on) description += " · " + icon.Tag;
            }
            Set(live,"sharing");
            Set(camera,"camera");
            Set(muted,"muted");
            Set(deafened,"deafened");
            ToolTip.SetTip(this, description);
            AutomationProperties.SetName(this,description);
        }
    }
}
