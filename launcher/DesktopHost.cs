using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Threading;
#nullable disable
#pragma warning disable SYSLIB0014
using HostApp = Meowcord.Native.HostPaths;
using System.Text.Json;

internal sealed class DesktopHost : IDisposable
{
    internal const string Local = "http://127.0.0.1:4178/";
    private readonly AutoResetEvent ready = new AutoResetEvent(false);
    private readonly AutoResetEvent originChanged = new AutoResetEvent(false);
    private Process server;
    private QuickTunnel tunnel;
    private string setupKey;
    private volatile bool busyPort;
    internal enum Reachability { Checking, Online, Unreachable }
    internal volatile Reachability Link;

    internal static bool Installed
    {
        get
        {
            foreach (string file in new[] { "dist/index.html", "server/index.mjs", "launcher/run.mjs" })
                if (!File.Exists(Path.Combine(HostApp.Folder, file))) return false;
            return true;
        }
    }

    internal bool Running { get { return server != null && !server.HasExited; } }
    internal bool LostConnection { get { return tunnel != null && tunnel.Stopped; } }
    internal string Public { get { return tunnel == null ? "" : tunnel.Origin; } }

    internal void Start()
    {
        if (!Installed) throw new Exception("Extract the complete host ZIP before starting a server.");
        var key = new byte[32];
        using (var random = RandomNumberGenerator.Create()) random.GetBytes(key);
        setupKey = Convert.ToBase64String(key).TrimEnd('=').Replace('+', '-').Replace('/', '_');
#if LINUX_CLIENT
        var dataFolder = Environment.GetEnvironmentVariable("MEOWCORD_DATA");
        if (String.IsNullOrWhiteSpace(dataFolder)) dataFolder = "data";
        if (OperatingSystem.IsLinux()) Directory.CreateDirectory(Path.Combine(HostApp.Folder, dataFolder), UnixFileMode.UserRead |
            UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        string node = Path.Combine(HostApp.Folder, "runtime", "node");
        if (!File.Exists(node)) node = "node";
#else
        string node = Path.Combine(HostApp.Folder, "runtime", "node.exe");
        if (!File.Exists(node))
        {
            node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            if (!File.Exists(node)) node = "node.exe";
        }
#endif
        var info = new ProcessStartInfo(node, "launcher/run.mjs") {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = HostApp.Folder,
            RedirectStandardInput = true, RedirectStandardError = true, RedirectStandardOutput = true
        };
        info.EnvironmentVariables["PORT"] = "4178";
        info.EnvironmentVariables["MEOWCORD_HOST"] = "127.0.0.1";
        info.EnvironmentVariables["MEOWCORD_DESKTOP"] = "1";
        info.EnvironmentVariables["MEOWCORD_SETUP_KEY"] = setupKey;
        info.EnvironmentVariables.Remove("MEOWCORD_PUBLIC_URL");
        info.EnvironmentVariables.Remove("MEOWCORD_NAMED_ORIGIN");
        try { info.EnvironmentVariables["MEOWCORD_NAMED_ORIGIN"] = QuickTunnel.NamedOrigin; }
        catch (Exception) { /* Allow local startup even if named hosting is misconfigured. */ }
        try { server = Process.Start(info); }
        catch (Win32Exception)
        {
            throw new Exception("Node.js 24 was not found. Extract the complete host ZIP and try again.");
        }
        server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
            if (e.Data == "MEOWCORD_READY") ready.Set();
            if (e.Data == "MEOWCORD_LINK_CHECKING") Link = Reachability.Checking;
            if (e.Data == "MEOWCORD_LINK_OK") Link = Reachability.Online;
            if (e.Data == "MEOWCORD_LINK_FAILED") Link = Reachability.Unreachable;
            if (e.Data == "MEOWCORD_ORIGIN_SET" || e.Data == "MEOWCORD_ORIGIN_REJECTED") originChanged.Set();
        };
        // Discard diagnostics by default. Never persist startup tokens or addresses.
        server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) {
            if (e.Data != null && (e.Data.Contains("EADDRINUSE") || e.Data.Contains("port is already in use")))
                busyPort = true;
        };
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
        if (!WaitFor(ready, 20000))
        {
            if (!Running) server.WaitForExit();
            if (busyPort) throw new Exception("Port 4178 is busy. If Meowcord is running, open it using the cat icon in the notification area.");
            throw new Exception("Could not start Meowcord. Check that the host folder is writable and port 4178 is free.");
        }
        CheckHealth("");
    }

    private bool WaitFor(AutoResetEvent flag, int msec)
    {
        var elapsed = Stopwatch.StartNew();
        while (Running && elapsed.ElapsedMilliseconds < msec)
            if (flag.WaitOne(100)) return Running;
        return false;
    }

    private bool CheckHealth(string expectedOrigin)
    {
        // Never use a public request or a process on a busy local port as the
        // authority for setup. The launcher must own the child listening here.
        if (!Running) throw new Exception("Meowcord is no longer running.");
        var request = (HttpWebRequest)WebRequest.Create(Local + "api/health");
        request.Proxy = null;
        request.AllowAutoRedirect = false;
        request.Timeout = request.ReadWriteTimeout = 2500;
        try
        {
            using (var response = request.GetResponse())
            using (var stream = new StreamReader(response.GetResponseStream()))
            {
                var buffer = new char[4096];
                int count = stream.ReadBlock(buffer, 0, buffer.Length);
                using var document = JsonDocument.Parse(new string(buffer, 0, count));
                var data = document.RootElement;
                if (!Running || data.GetProperty("app").GetString() != "Meowcord" || !data.GetProperty("ok").GetBoolean() ||
                    (data.GetProperty("publicUrl").GetString() ?? "") != expectedOrigin) throw new InvalidDataException();
                return data.GetProperty("needsSetup").GetBoolean();
            }
        }
        catch (Exception)
        {
            throw new Exception("The local server did not confirm its address. Check the host files and retry.");
        }
    }

    internal string OwnerUrl()
    {
        if (!CheckHealth(Public)) setupKey = null;
        return String.IsNullOrEmpty(setupKey) ? Local : Local + "#setup=" + setupKey;
    }

    private void SetOrigin(string url)
    {
        if (!Running) throw new Exception("The local host has stopped.");
        originChanged.Reset();
        server.StandardInput.WriteLine("PUBLIC=" + url);
        server.StandardInput.Flush();
        if (!WaitFor(originChanged, 5000)) throw new Exception("The server did not confirm the sharing change.");
        CheckHealth(url);
    }

    internal void Share(CancellationToken cancellation)
    {
        if (!Running || tunnel != null) throw new Exception("Please restart the host.");
        var next = new QuickTunnel();
        try
        {
            next.Start(server, cancellation);
            SetOrigin(next.Origin);
            tunnel = next;
        }
        catch
        {
            next.Dispose();
            if (Running) SetOrigin("");
            throw;
        }
    }

    internal void Unshare()
    {
        if (tunnel == null) return;
        tunnel.Dispose();
        tunnel = null;
        if (Running) SetOrigin("");
    }

    public void Dispose()
    {
        if (tunnel != null) tunnel.Dispose();
        tunnel = null;
        setupKey = null;
        if (server != null)
        {
            try
            {
                try { server.StandardInput.Close(); }
                catch (IOException) { }
                if (!server.WaitForExit(5500)) server.Kill();
                server.WaitForExit();
            }
            catch (InvalidOperationException) { }
            finally { server.Dispose(); server = null; }
        }
        ready.Dispose();
        originChanged.Dispose();
    }
}
