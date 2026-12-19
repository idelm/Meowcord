using System;
using System.Collections.Generic;
using System.Linq;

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
    internal bool PollSent { get; private set; }

    internal void PollPage(string? replyTo)
    {
        PageTitle("Create a poll");
        var channel = ctx.Channel;
        if (Str(channel, "type") is not ("dm" or "text") || Flag(channel, "forum") || Flag(channel, "archived"))
        {
            Note("Open a text conversation to start a poll.");
            return;
        }
        var question = Field("Question", 300);
        var answers = new List<(DockPanel Row, TextBox Input, Button Remove)>();
        Section("Answers");
        var rows = Add(new StackPanel());
        Button? insert = null;
        void Update()
        {
            insert!.IsEnabled = answers.Count < 10;
            int i = 0;
            foreach (var (_, input, remove) in answers)
            {
                remove.IsEnabled = answers.Count > 2;
                AutomationProperties.SetName(input, "Answer " + ++i);
            }
        }
        void Append(bool focus)
        {
            var row = Add(new DockPanel(), rows);
            var remove = Link(row, "Remove", () =>
            {
                rows.Children.Remove(row);
                answers.RemoveAll(a => a.Row == row);
                Update();
            });
            DockPanel.SetDock(remove, Dock.Right);
            remove.Margin = new Thickness(8, 2, 0, 4);
            var input = Field("", 55, into: row);
            answers.Add((row, input, remove));
            Update();
            if (focus) input.Focus();
        }
        insert = Link(Bar(), "Add answer", () => Append(true));
        Append(false);
        Append(false);
        Section("Voting ends in");
        var hours = Choices("24", [("1", "1 hr"), ("4", "4 hrs"), ("8", "8 hrs"), ("24", "1 day"), ("72", "3 days"), ("168", "7 days")]);
        var multiple = Tick("Allow multiple answers");
        Note("Everyone in this conversation can see who voted.");
        Submit(Actions(), "Send poll", async () =>
        {
            var options = answers.Select(a => (a.Input.Text??"").Trim()).ToArray();
            if ((question.Text??"").Trim().Length == 0 || options.Any(a => a.Length == 0))
                throw new InvalidOperationException("Enter a question and fill in each answer.");
            if (options.Distinct(StringComparer.OrdinalIgnoreCase).Count() < options.Length)
                throw new InvalidOperationException("Give each answer a different name.");
            await ctx.Client.SendAsync("createPoll", new { channelId = Id(channel), question = question.Text, options,
                hours = int.Parse(hours()), multiple = multiple.IsChecked == true, replyTo });
            PollSent = true;
            Close();
        });
    }
}
