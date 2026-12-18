using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Meowcord")]
[assembly: AssemblyProduct("Meowcord")]
[assembly: AssemblyDescription("Meowcord desktop launcher")]
[assembly: AssemblyVersion("2.0.3.0")]

internal static class Meowcord
{
    internal static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Remembered = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Meowcord", "server.txt");

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [STAThread]
    private static int Main(string[] args)
    {
        // Test only the launcher and local server. This path never starts a
        // public tunnel, changes remembered servers, or opens a browser.
        if (Array.IndexOf(args, "--check") >= 0)
        {
            if (String.IsNullOrEmpty(Environment.GetEnvironmentVariable("MEOWCORD_DATA"))) return 2;
            try
            {
                using (var host = new DesktopHost())
                {
                    host.Start();
                    host.OwnerUrl();
                    return 0;
                }
            }
            catch { return 1; }
        }
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var form = new Launcher())
        {
            if (args.Length == 1 && args[0] == "--host")
                form.Shown += delegate { form.StartInternetHost(); };
            Application.Run(form);
        }
        return 0;
    }

    // Keep command lines free of quotes, spaces, escapes, flags and custom
    // protocols. Only supported Meowcord paths can follow a plain HTTPS origin.
    private static readonly Regex Location = new Regex(
        @"\Ahttps://(?<host>(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)(?::(?<port>[1-9][0-9]{0,4}))?" +
        @"(?:/?|/invite/(?<code>[a-z0-9_-]{1,256})/?|/?[?#]invite=(?<code>[a-z0-9_-]{1,256}))\z",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    internal static string Validate(string input, out string origin)
    {
        origin = "";
        string text = (input ?? "").Trim();
        if (text.Length > 650 || Regex.IsMatch(text, @"[^\x21-\x7e]")) return null;
        var match = Location.Match(text);
        if (!match.Success) return null;
        string host = match.Groups["host"].Value.ToLowerInvariant();
        if (host.Length > 253) return null;
        string port = match.Groups["port"].Value;
        if (port.Length != 0 && Int32.Parse(port) > 65535) return null;
        origin = "https://" + host + (port.Length == 0 || port == "443" ? "" : ":" + port);
        return origin + "/" + (match.Groups["code"].Success ? "#invite=" + match.Groups["code"].Value : "");
    }

    internal static string PreviousOrigin()
    {
        try
        {
            string origin;
            if (new FileInfo(Remembered).Length > 650) return "";
            return Validate(File.ReadAllText(Remembered), out origin) == null ? "" : origin;
        }
        catch (IOException) { return ""; }
        catch (UnauthorizedAccessException) { return ""; }
    }

    internal static void Remember(string value)
    {
        if (String.IsNullOrEmpty(value)) { File.Delete(Remembered); return; }
        string origin;
        if (Validate(value, out origin) == null) return;
        Directory.CreateDirectory(Path.GetDirectoryName(Remembered));
        File.WriteAllText(Remembered, origin);
    }

    internal static void OpenBrowser(string url)
    {
        string chrome = @"Google\Chrome\Application\chrome.exe";
        string edge = @"Microsoft\Edge\Application\msedge.exe";
        string choice = Registry.GetValue(
            @"HKEY_CURRENT_USER\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice",
            "ProgId", "") as string ?? "";
        string[] browsers = choice.StartsWith("Chrome", StringComparison.OrdinalIgnoreCase)
            ? new[] { chrome, edge } : new[] { edge, chrome };
        foreach (var browser in browsers)
        foreach (var root in new[] { Environment.SpecialFolder.ProgramFiles,
            Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.LocalApplicationData })
        {
            var path = Path.Combine(Environment.GetFolderPath(root), browser);
            if (!File.Exists(path)) continue;
            try
            {
                Process.Start(new ProcessStartInfo(path, "\"--app=" + url + "\"") { UseShellExecute = false });
                return;
            }
            catch (Win32Exception) { }
        }
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Win32Exception) { throw new Exception("Could not open the app. Please check your default browser."); }
    }
}
