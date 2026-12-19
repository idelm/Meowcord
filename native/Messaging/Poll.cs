using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace Meowcord.Native;

public static partial class MessageView
{
    private static FrameworkElement Poll(NativeContext ctx, JsonObject message, JsonObject poll, bool canPost, bool canEnd)
    {
        var body = new StackPanel();
        var card = new Border { Child = body, Background = PanelInk, Padding = new Thickness(14),
            Margin = new Thickness(0,5,0,3), MaxWidth = 445, HorizontalAlignment = HorizontalAlignment.Left,
            CornerRadius = new CornerRadius(9) };
        var end = Local(N(poll,"endsAt"));
        var status = Label("",Pink,12,true);
        status.ToolTip = end.ToString("F");
        body.Children.Add(status);
        var question = Label(S(message,"text"),White,17,true);
        question.TextWrapping = TextWrapping.Wrap;
        question.Margin = new Thickness(0,5,0,7);
        body.Children.Add(question);
        bool multiple = Flag(poll,"multiple");
        var answers = Rows(poll,"answers").ToArray();
        var votes = answers.Select(a => Values(a["voters"]).ToArray()).ToArray();
        int total = votes.SelectMany(v => v).Distinct().Count();
        int max = votes.Select(v => v.Length).DefaultIfEmpty().Max();
        var initial = Enumerable.Range(0,votes.Length).Where(i => votes[i].Contains(Id(ctx.Me))).ToHashSet();
        var draft = new HashSet<int>(initial);
        var buttons = new List<Button>();
        var voters = new List<TextBlock>();
        var voterText = total == 1 ? "1 voter" : $"{total} voters";
        bool expanded = false, busy = false;
        var footer = new WrapPanel { Margin = new Thickness(0,7,0,0) };
        var names = ButtonFor(voterText,null,Dim);
        var send = ButtonFor("Vote",null,Pink);
        var finish = ButtonFor("End poll",null,Red);
        var timer = new DispatcherTimer();
        names.Click += (_,_) => { expanded = !expanded; Refresh(); };
        send.Click += (_,_) => _ = Submit(false);
        finish.Click += (_,_) =>
        {
            if (MessageBox.Show("End voting and show final results?", "End poll", MessageBoxButton.YesNo,
                MessageBoxImage.Question,MessageBoxResult.No) == MessageBoxResult.Yes) _ = Submit(true);
        };
        footer.Children.Add(names);
        footer.Children.Add(finish);
        footer.Children.Add(send);
        for (int i = 0; i < answers.Length; i++)
        {
            int index = i;
            var answer = new Button { Margin = new Thickness(0,3,0,0), HorizontalContentAlignment = HorizontalAlignment.Stretch,
                Padding = new Thickness(10,6,10,6) };
            answer.Click += (_,_) =>
            {
                if (!draft.Remove(index))
                {
                    if (!multiple) draft.Clear();
                    draft.Add(index);
                }
                Refresh();
            };
            var people = Label(votes[i].Length == 0 ? "No votes" :
                string.Join(", ",votes[i].Select(s => Name(User(ctx,s)))),Dim,12);
            people.Margin = new Thickness(8,3,8,4);
            people.TextWrapping = TextWrapping.Wrap;
            body.Children.Add(answer);
            body.Children.Add(people);
            buttons.Add(answer);
            voters.Add(people);
        }
        body.Children.Add(footer);

        async Task Submit(bool close)
        {
            if (busy || end <= DateTime.Now) return;
            busy = true;
            Refresh();
            await Send(ctx,close ? "endPoll" : "votePoll",new { id = Id(message), choices = draft.ToArray() });
            busy = false;
            Refresh();
        }

        void Refresh()
        {
            var left = end - DateTime.Now;
            bool ended = left <= TimeSpan.Zero;
            if (ended) { timer.Stop(); draft = new HashSet<int>(initial); }
            else timer.Interval = TimeSpan.FromMilliseconds(Math.Clamp(left.TotalMilliseconds+1,1,60000));
            status.Text = "POLL   ·   " + (ended ? "Final results" :
                (multiple ? "Multiple answers" : "One answer") + $"   ·   Ends {end:g}");
            for (int i = 0; i < buttons.Count; i++)
            {
                bool winner = ended && max > 0 && votes[i].Length == max;
                bool selected = draft.Contains(i);
                int count = votes[i].Length;
                var percent = total == 0 ? 0 : (int)Math.Round(count * 100d/total,MidpointRounding.AwayFromZero);
                var text = Label((winner ? "★   " : selected ? "✓   " : multiple ? "□   " : "○   ") +
                    S(answers[i],"label") + $"       {count}   ·   {percent}%",selected || winner ? Pink : White,14,selected || winner);
                text.TextWrapping = TextWrapping.Wrap;
                buttons[i].Content = text;
                buttons[i].ToolTip = voters[i].Text;
                buttons[i].Background = selected || winner ? Tint : Hover;
                buttons[i].IsHitTestVisible = buttons[i].Focusable = !busy && !ended && canPost;
                voters[i].Visibility = expanded ? Visibility.Visible : Visibility.Collapsed;
            }
            names.Content = Label(expanded ? "Hide voters" : voterText,Dim);
            send.Content = Label(initial.Count == 0 ? "Vote" : draft.Count == 0 ? "Remove vote" :
                draft.SetEquals(initial) ? "Voted" : "Update vote", Pink);
            send.IsEnabled = !busy && !draft.SetEquals(initial);
            send.Visibility = !ended && canPost ? Visibility.Visible : Visibility.Collapsed;
            finish.Visibility = !ended && canEnd ? Visibility.Visible : Visibility.Collapsed;
            finish.IsEnabled = !busy;
        }

        timer.Tick += (_,_) => Refresh();
        card.Loaded += (_,_) => { Refresh(); if (end > DateTime.Now) timer.Start(); };
        card.Unloaded += (_,_) => timer.Stop();
        Refresh();
        return card;
    }
}
