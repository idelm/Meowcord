using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class Launcher : Form
{
    private static Color Hex(string hex) { return ColorTranslator.FromHtml("#" + hex); }
    private static readonly Color Ink = Hex("F6F2FA"), Soft = Hex("BBB8CB"), Pink = Hex("FFA5C8"),
        Red = Hex("FF9B9F"), Mint = Hex("82E2BC"), Card = Hex("30303D"), Dark = Hex("1A1A24");
    private enum View { Join, Host, Running }
    private View view;
    private readonly Label title, detail, caption, notice;
    private readonly TextBox address;
    private readonly Panel field;
    private readonly CheckBox remember;
    private readonly ActionButton primary, secondary, more;
    private DesktopHost host;
    private CancellationTokenSource pending;
    private NotifyIcon tray;
    private readonly System.Windows.Forms.Timer monitor = new System.Windows.Forms.Timer { Interval = 1200 };
    private bool exitAfterWork;
    private DesktopHost.Reachability displayed;

    internal Launcher()
    {
        // Keep the 96-DPI design baseline until every child has been added.
        // Otherwise setting the form font can consume the initial scale pass.
        SuspendLayout();
        Text = "Meowcord";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        ClientSize = new Size(500, 478);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = Hex("23232E");
        ForeColor = Ink;
        Font = UiFont(10, false);
        DoubleBuffered = true;

        var top = new Panel { Bounds = new Rectangle(0, 0, 500, 84), BackColor = Dark };
        Controls.Add(top);
        top.Paint += delegate(object sender, PaintEventArgs e) {
            float s = top.Width / 500f;
            e.Graphics.ScaleTransform(s, s);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var brush = new SolidBrush(Hex("392D41")))
            {
                e.Graphics.FillEllipse(brush, 389, -73, 178, 178);
                brush.Color = Hex("50384D");
                e.Graphics.FillEllipse(brush, 429, -29, 127, 127);
                brush.Color = Pink;
                foreach (var p in new[] { new Point(378, 53), new Point(423, 29), new Point(465, 58) })
                {
                    e.Graphics.FillPolygon(brush, new Point[] {
                        new Point(p.X, p.Y - 8), new Point(p.X + 2, p.Y - 2), new Point(p.X + 7, p.Y),
                        new Point(p.X + 2, p.Y + 2), new Point(p.X, p.Y + 8), new Point(p.X - 2, p.Y + 2),
                        new Point(p.X - 7, p.Y), new Point(p.X - 2, p.Y - 2) });
                }
            }
        };
        top.Controls.Add(new PictureBox {
            Bounds = new Rectangle(30, 19, 46, 46), Image = new Icon(Icon, 48, 48).ToBitmap(),
            SizeMode = PictureBoxSizeMode.Zoom, BackColor = Dark
        });
        top.Controls.Add(new Label {
            Text = "Meowcord", Font = UiFont(21, true), ForeColor = Ink, Bounds = new Rectangle(82, 19, 270, 46),
            TextAlign = ContentAlignment.MiddleLeft
        });
        title = AddLabel(106, 39, 17, true, Ink);
        detail = AddLabel(151, 48, 10.25f, false, Soft);
        caption = AddLabel(211, 22, 9, true, Soft);
        address = new TextBox {
            Font = UiFont(10.5f, false), BackColor = Dark, ForeColor = Ink, BorderStyle = BorderStyle.None,
            Bounds = new Rectangle(13, 11, 406, 24), MaxLength = 650, AccessibleName = "Server address or invitation",
            TabIndex = 0
        };
        field = new Panel { BackColor = Dark, Bounds = new Rectangle(32, 238, 436, 43), TabIndex = 0 };
        field.Controls.Add(address);
        field.Click += delegate { if (address.Enabled) address.Focus(); };
        Controls.Add(field);
        remember = new CheckBox {
            Bounds = new Rectangle(33, 287, 435, 29), Text = "Remember the server address on this PC",
            ForeColor = Soft, Checked = true, TabIndex = 1, Cursor = Cursors.Hand
        };
        Controls.Add(remember);
        notice = AddLabel(289, 60, 9.5f, false, Soft);
        primary = ButtonAt(32, 354, 436, 45, Pink, Hex("30202C"), 2);
        secondary = ButtonAt(32, 413, 231, 38, Card, Ink, 3);
        more = ButtonAt(279, 413, 189, 38, Card, Ink, 4);
        AcceptButton = primary;
        address.Text = Meowcord.PreviousOrigin();
        address.TextChanged += delegate {
            if (view == View.Join && pending == null) { notice.Hide(); remember.Show(); }
        };
        primary.Click += delegate {
            if (view == View.Join) Connect();
            else if (view == View.Host) StartHost(true);
            else OpenOwner();
        };
        secondary.Click += delegate {
            if (view == View.Join) ShowView(View.Host);
            else if (view == View.Host) StartHost(false);
            else if (host.Public.Length == 0) ChangeSharing(true);
            else if (displayed == DesktopHost.Reachability.Unreachable)
            {
                string question = host.Public.EndsWith(".trycloudflare.com", StringComparison.OrdinalIgnoreCase)
                    ? "Restart sharing? Friends will need a new address. Accounts and chats will stay on this PC."
                    : "Restart the public connection? Friends may disconnect briefly. The sign-in address will stay the same.";
                if (MessageBox.Show(this, question,
                    "Restart internet sharing", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes)
                    ChangeSharing(true, true);
            }
            else CopyOrigin();
        };
        more.Click += delegate {
            if (view == View.Join) Close();
            else if (view == View.Host) ShowView(View.Join);
            else if (host.Public.Length != 0) ChangeSharing(false);
            else QuitHost();
        };
        monitor.Tick += delegate {
            if (host == null || pending != null) return;
            if (!host.Running) { QuitHost("The server closed. Start it again to reconnect."); return; }
            if (host.LostConnection) ChangeSharing(false);
            else if (host.Public.Length != 0 && displayed != host.Link)
            {
                ShowView(View.Running);
                UpdateTray();
                if (displayed == DesktopHost.Reachability.Unreachable && tray != null)
                    tray.ShowBalloonTip(6000, "Meowcord", "The public link stopped responding. Open host controls to restart sharing.", ToolTipIcon.Warning);
            }
        };
        ResumeLayout(true);
        ShowView(View.Join);
    }

    private static Font UiFont(float size, bool bold)
    {
        return new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Point);
    }

    private Label AddLabel(int y, int height, float size, bool bold, Color color)
    {
        var label = new Label { ForeColor = color, Font = UiFont(size, bold), Bounds = new Rectangle(29, y, 443, height) };
        Controls.Add(label);
        return label;
    }

    private ActionButton ButtonAt(int x, int y, int width, int height, Color bg, Color fg, int tab)
    {
        var button = new ActionButton { Bounds = new Rectangle(x, y, width, height), BackColor = bg,
            ForeColor = fg, Font = UiFont(tab == 2 ? 11 : 10, true), Cursor = Cursors.Hand, TabIndex = tab };
        Controls.Add(button);
        return button;
    }

    private void ShowView(View value)
    {
        string fixedOrigin;
        try { fixedOrigin = QuickTunnel.NamedOrigin; }
        catch (Exception) { fixedOrigin = ""; }
        bool permanent = fixedOrigin.Length != 0;
        view = value;
        field.Visible = value != View.Host;
        caption.Visible = value != View.Host;
        address.ReadOnly = value == View.Running;
        remember.Visible = value == View.Join;
        notice.Visible = value != View.Join;
        notice.ForeColor = Soft;
        notice.Text = "";
        secondary.Visible = true;
        primary.Enabled = secondary.Enabled = more.Enabled = address.Enabled = remember.Enabled = true;
        switch (value)
        {
            case View.Join:
                title.Text = "Join your friends";
                detail.Text = "Paste a Meowcord invite or HTTPS address from a host you trust. Sign in or create your account on their server.";
                caption.Text = "SERVER OR INVITE LINK";
                address.Text = Meowcord.PreviousOrigin();
                primary.Text = "Open Meowcord";
                secondary.Visible = DesktopHost.Installed;
                secondary.Text = "Host your own server";
                more.Text = "Cancel";
                ActiveControl = address;
                address.SelectAll();
                break;
            case View.Host:
                title.Text = "Host your own server";
                detail.Text = "Your account and chats stay on this PC. Keep it awake and connected while your friends are online.";
                caption.Visible = true;
                caption.Text = permanent ? "PERMANENT SERVER ADDRESS" : "TEMPORARY INTERNET ACCESS";
                field.Visible = true;
                address.ReadOnly = true;
                address.Text = permanent ? fixedOrigin : "Cloudflare Quick Tunnel  ·  New HTTPS link each start";
                notice.Text = QuickTunnel.Installed
                    ? (permanent ? "This address stays the same when you restart. Friends need a private invite to create an account." : "The sign-in page is public. Friends need a private invite to create an account. For short sessions only.")
                    : "To host online, extract the full Windows host ZIP including cloudflared.exe.";
                primary.Text = "Start internet host";
                primary.Enabled = QuickTunnel.Installed;
                secondary.Text = "Start on this PC only";
                more.Text = "Back";
                ActiveControl = secondary;
                break;
            case View.Running:
                bool online = host.Public.Length > 0;
                title.Text = online ? "Internet sharing is on" : "Local server running";
                detail.Text = online
                    ? "Choose Invite people in your server menu. A new address can take a minute or two to work. Retry the same link."
                    : "Only this PC can connect. Start internet sharing to invite friends.";
                caption.Text = online ? (permanent ? "PERMANENT SIGN-IN ADDRESS" : "SIGN-IN ADDRESS  ·  CHANGES EACH START") : "LOCAL ADDRESS";
                address.Text = online ? host.Public : DesktopHost.Local;
                notice.Text = "Close this panel to keep hosting. Right-click the cat in the notification area to quit.";
                primary.Text = "Open Meowcord";
                secondary.Text = online ? "Copy address" : "Start internet sharing";
                secondary.Enabled = online || QuickTunnel.Installed;
                more.Text = online ? "Stop sharing" : "Stop server";
                displayed = host.Link;
                if (online && displayed == DesktopHost.Reachability.Checking)
                {
                    title.Text = "Checking public link";
                    detail.Text = "Your local chat is ready. Checking the public address can take up to two minutes.";
                    notice.Text = "Wait for the check to finish before inviting friends.";
                }
                if (online && displayed == DesktopHost.Reachability.Unreachable)
                {
                    title.Text = "Link not responding";
                    detail.Text = "Your local chat is running. Two public checks failed. We’ll keep trying this address.";
                    notice.ForeColor = Red;
                    notice.Text = permanent ? "If friends can’t connect, restart sharing or check the domain in Cloudflare." : "If friends can’t connect, restart sharing and send them the new address.";
                    secondary.Text = "Restart sharing";
                }
                if (online && displayed == DesktopHost.Reachability.Online)
                    detail.Text = "Public link verified. Open your server menu and choose Invite people to invite new members.";
                ActiveControl = primary;
                break;
        }
    }

    private void Message(string value, bool error)
    {
        remember.Hide();
        notice.ForeColor = error ? Red : Mint;
        notice.Text = value;
        notice.Show();
    }

    private void Connect()
    {
        string origin;
        string url = Meowcord.Validate(address.Text, out origin);
        if (url == null)
        {
            Message("Enter an HTTPS server address or a complete Meowcord invite, such as https://chat.example.org/invite/code.", true);
            address.Focus();
            return;
        }
        try
        {
            Meowcord.OpenBrowser(url);
            try { Meowcord.Remember(remember.Checked ? origin : ""); }
            catch { Message("The app opened, but your preference could not be saved.", true); return; }
            Close();
        }
        catch (Exception e) { Message(e.Message, true); }
    }

    private void BeginWork(string text)
    {
        pending = new CancellationTokenSource();
        primary.Enabled = secondary.Enabled = more.Enabled = address.Enabled = remember.Enabled = false;
        Message(text, false);
    }

    private bool EndWork()
    {
        pending.Dispose();
        pending = null;
        if (exitAfterWork) { Close(); return false; }
        return true;
    }

    internal void StartInternetHost()
    {
        ShowView(View.Host);
        StartHost(true);
    }

    private async void StartHost(bool internet)
    {
        BeginWork(internet ? "Connecting through Cloudflare. Close this window to cancel." : "Starting the local server...");
        var instance = new DesktopHost();
        try
        {
            await Task.Run(() => {
                instance.Start();
                pending.Token.ThrowIfCancellationRequested();
                if (internet) instance.Share(pending.Token);
            });
        }
        catch (Exception e)
        {
            instance.Dispose();
            if (EndWork()) { ShowView(View.Host); Message(e.Message, true); }
            return;
        }
        host = instance;
        if (!EndWork()) return;
        ShowView(View.Running);
        StartTray();
        OpenOwner();
    }

    private async void ChangeSharing(bool enable, bool restart = false)
    {
        bool failed = host.LostConnection;
        BeginWork(enable ? "Connecting through Cloudflare. Close this window to cancel." : "Stopping the public address...");
        string error = null;
        try
        {
            await Task.Run(() => {
                if (restart) host.Unshare();
                pending.Token.ThrowIfCancellationRequested();
                if (enable) host.Share(pending.Token);
                else host.Unshare();
            });
        }
        catch (Exception e) { error = e.Message; }
        if (!EndWork()) return;
        ShowView(View.Running);
        UpdateTray();
        if (error != null) Message(error, true);
        else if (failed) { Restore(); Message("The public connection closed. Start sharing again to reconnect.", true); }
    }

    private void CopyOrigin()
    {
        if (host == null || host.Public == "") return;
        try { Clipboard.SetText(host.Public); Message("Sign-in address copied.", false); }
        catch (ExternalException) { Message("Select and copy the address above.", true); address.SelectAll(); }
    }

    private void OpenOwner()
    {
        if (pending != null || host == null) return;
        try { Meowcord.OpenBrowser(host.OwnerUrl()); }
        catch (Exception e) { Restore(); Message(e.Message, true); }
    }

    private void StartTray()
    {
        tray = new NotifyIcon { Icon = Icon, Visible = true, ContextMenuStrip = new ContextMenuStrip() };
        var menu = tray.ContextMenuStrip.Items;
        menu.Add("Open Meowcord", null, delegate { OpenOwner(); });
        menu.Add("Show host controls", null, delegate { Restore(); });
        menu.Add("Copy server address", null, delegate { CopyOrigin(); });
        menu.Add(new ToolStripSeparator());
        menu.Add("Quit Meowcord", null, delegate { RequestExit(); });
        tray.DoubleClick += delegate { OpenOwner(); };
        UpdateTray();
        monitor.Start();
    }

    private void UpdateTray()
    {
        tray.Text = host.Public.Length == 0 ? "Meowcord | Local server" : "Meowcord | " + title.Text;
        tray.ContextMenuStrip.Items[2].Enabled = host.Public.Length != 0;
    }

    private void Restore()
    {
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
    }

    private void QuitHost(string error = null)
    {
        monitor.Stop();
        if (tray != null)
        {
            tray.Visible = false;
            tray.ContextMenuStrip.Dispose();
            tray.Dispose();
            tray = null;
        }
        if (host != null) { host.Dispose(); host = null; }
        if (error != null) { Restore(); ShowView(View.Host); Message(error, true); }
        else Close();
    }

    private void RequestExit()
    {
        exitAfterWork = true;
        if (pending != null) pending.Cancel();
        else Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (pending != null)
        {
            pending.Cancel();
            exitAfterWork = true;
            e.Cancel = e.CloseReason == CloseReason.UserClosing;
            return;
        }
        if (host != null && !exitAfterWork && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
            return;
        }
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && host != null)
        {
            monitor.Stop();
            if (tray != null) { tray.Visible = false; tray.ContextMenuStrip.Dispose(); tray.Dispose(); tray = null; }
            host.Dispose();
            host = null;
        }
        if (disposing) monitor.Dispose();
        base.Dispose(disposing);
    }

    private sealed class ActionButton : Button
    {
        public ActionButton()
        {
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Parent.BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int r = Math.Max(14, Height / 2 - 4), w = Width - 1, h = Height - 1;
            using (var p = new GraphicsPath())
            {
                p.AddArc(0, 0, r, r, 180, 90);
                p.AddArc(w - r, 0, r, r, 270, 90);
                p.AddArc(w - r, h - r, r, r, 0, 90);
                p.AddArc(0, h - r, r, r, 90, 90);
                p.CloseFigure();
                var fill = !Enabled ? Dark : ClientRectangle.Contains(PointToClient(MousePosition)) ? ControlPaint.Light(BackColor, .15f) : BackColor;
                using (var brush = new SolidBrush(fill)) g.FillPath(brush, p);
                if (Focused && ShowFocusCues) using (var pen = new Pen(Ink)) g.DrawPath(pen, p);
            }
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, Enabled ? ForeColor : Soft,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }
}
