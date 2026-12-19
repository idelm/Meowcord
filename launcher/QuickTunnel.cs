using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
#nullable disable
#pragma warning disable SYSLIB0014
using HostApp = Meowcord.Native.HostPaths;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

internal sealed class QuickTunnel : IDisposable
{
#if LINUX_CLIENT
    private static readonly string Executable = Path.Combine(HostApp.Folder, "runtime", "cloudflared");
    private const string ConnectorHash = "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2";
#else
    private static readonly string Executable = Path.Combine(HostApp.Folder, "runtime", "cloudflared.exe");
    private const string ConnectorHash = "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264";
#endif
    internal static bool Installed { get { return File.Exists(Executable); } }
    // Settings are deliberately scoped to this data folder. A named tunnel
    // uses only its own connector credential, never an account certificate.
    private static string NamedFolder
    {
        get
        {
            string data = Environment.GetEnvironmentVariable("MEOWCORD_DATA");
            if (String.IsNullOrWhiteSpace(data)) data = "data";
            return Path.GetFullPath(Path.Combine(HostApp.Folder, data, "tunnel"));
        }
    }
    internal static string NamedOrigin
    {
        get
        {
            string file = Path.Combine(NamedFolder, "hostname.txt");
            if (!File.Exists(file)) return "";
            string name = File.ReadAllText(file).Trim().ToLowerInvariant(), origin;
            if (HostApp.Validate("https://" + name, out origin) == null || origin != "https://" + name || name.Contains(":"))
                throw new Exception("Check hostname.txt in the tunnel folder. Use only the domain name.");
            return origin;
        }
    }

    private string ConfigureNamed(string address)
    {
        string folder = NamedFolder;
        string cred = Path.Combine(folder, "credentials.json");
        Guid id;
        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(cred));
            if (!Guid.TryParse(document.RootElement.GetProperty("TunnelID").GetString(), out id)) throw new InvalidDataException();
        }
        catch { throw new Exception("Check credentials.json for the named tunnel in your data folder."); }
        // Generate the only permitted route. Reject all other hostnames.
        string config = "tunnel: " + id.ToString("D") + "\n" +
            "credentials-file: credentials.json\n" +
            "ingress:\n  - hostname: " + new Uri(address).Host + "\n    service: " + DesktopHost.Local.TrimEnd('/') +
            "\n  - service: http_status:404\n";
        File.WriteAllText(Path.Combine(folder, "route.yml"), config);
        lock (sync) { origin = address; }
        return "tunnel --no-autoupdate --config route.yml --protocol http2 run " + id.ToString("D");
    }
    private readonly object sync = new object();
    private Process process;
#if !LINUX_CLIENT
    private SafeFileHandle job;
#endif
    private volatile bool connected;
    private string origin = "";
    internal bool Stopped { get { return process == null || process.HasExited; } }
    internal string Origin { get { lock (sync) return origin; } }

    internal static bool VerifyConnector(string path)
    {
        using (var digest = SHA256.Create())
        using (var file = File.OpenRead(path))
        {
            string actual = BitConverter.ToString(digest.ComputeHash(file)).Replace("-", "");
            return String.Equals(actual, ConnectorHash, StringComparison.OrdinalIgnoreCase);
        }
    }

    internal static string ParseAddress(string line)
    {
        var match = Regex.Match(line, @"(?<!\S)https://[a-z0-9][a-z0-9\-]{0,61}[a-z0-9]\.trycloudflare\.com/?(?=\s|$)");
        return match.Success ? match.Value.TrimEnd('/') : "";
    }

    private void ReadLine(object sender, DataReceivedEventArgs e)
    {
        if (e.Data == null) return;
        string found = ParseAddress(e.Data);
        if (found.Length != 0) lock (sync) { if (origin.Length == 0) origin = found; }
        if (e.Data.IndexOf("Registered tunnel connection", StringComparison.OrdinalIgnoreCase) >= 0)
            connected = true;
    }

    internal void Start(Process ownServer, CancellationToken cancellation)
    {
        if (!Installed) throw new Exception("This copy does not include cloudflared. Extract the full host ZIP.");
        if (ownServer.HasExited) throw new Exception("The local host stopped.");
        if (!VerifyConnector(Executable))
            throw new Exception("This cloudflared build does not match the host package. Extract the original ZIP again.");
        string named = NamedOrigin;
        string args = named.Length == 0 ? "tunnel --no-autoupdate --protocol http2 --url " + DesktopHost.Local : ConfigureNamed(named);
        var info = new ProcessStartInfo(Executable, args) {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = named.Length == 0 ? Path.GetDirectoryName(Executable) : NamedFolder,
            RedirectStandardError = true, RedirectStandardOutput = true
        };
        // Keep cloudflared isolated from account tokens and any named tunnel
        // configuration on the host. Do not send it Meowcord setup keys.
        info.EnvironmentVariables.Clear();
        foreach (var key in new[] { "SystemRoot", "WINDIR", "SystemDrive", "TEMP", "TMP", "PATH", "PATHEXT" })
        {
            var value = Environment.GetEnvironmentVariable(key);
            if (!String.IsNullOrEmpty(value)) info.EnvironmentVariables[key] = value;
        }
        string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData,
            Environment.SpecialFolderOption.DoNotVerify),
            "Meowcord", "QuickTunnel");
        foreach (var key in new[] { "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA" })
            info.EnvironmentVariables[key] = profile;
#if LINUX_CLIENT
        // Ask the kernel to stop the connector even if the GUI crashes.
        info.FileName = "/usr/bin/setpriv";
        info.Arguments = "";
        info.ArgumentList.Add("--pdeathsig");
        info.ArgumentList.Add("KILL");
        info.ArgumentList.Add("--");
        info.ArgumentList.Add(Executable);
        foreach (var argument in args.Split(' ', StringSplitOptions.RemoveEmptyEntries))
            info.ArgumentList.Add(argument);
        process = Process.Start(info);
#else
        job = KillOnCloseJob();
        process = Process.Start(info);
        if (!AssignProcessToJobObject(job, process.Handle))
        {
            process.Kill();
            throw new Exception("Windows could not supervise the sharing process. No tunnel was kept open.");
        }
#endif
        process.OutputDataReceived += ReadLine;
        process.ErrorDataReceived += ReadLine;
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        var elapsed = Stopwatch.StartNew();
        while (elapsed.ElapsedMilliseconds < 60000)
        {
            cancellation.ThrowIfCancellationRequested();
            if (ownServer.HasExited || process.HasExited) break;
            if (connected && Origin.Length != 0) return;
            Thread.Sleep(125);
        }
        throw new Exception("Cloudflare could not connect. Check your internet connection and allow outbound tunnel traffic, or use local mode.");
    }

    public void Dispose()
    {
#if !LINUX_CLIENT
        // Closing the last job handle also kills the connector if this
        // launcher crashes or Windows ends the app without a normal quit.
        if (job != null) { job.Dispose(); job = null; }
#endif
        if (process == null) return;
        try
        {
            if (!process.WaitForExit(2000)) process.Kill();
            process.WaitForExit();
        }
        catch (InvalidOperationException) { }
        finally { process.Dispose(); process = null; }
    }

#if !LINUX_CLIENT
    [StructLayout(LayoutKind.Sequential)]
    private struct JobLimits
    {
        internal long PerProcessTime, PerJobTime;
        internal uint Flags;
        internal UIntPtr MinWorkingSet, MaxWorkingSet;
        internal uint ProcessLimit;
        internal UIntPtr Affinity;
        internal uint Priority, Scheduler;
        internal ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        internal UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern SafeFileHandle CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(SafeFileHandle job, int type, ref JobLimits data, int length);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);

    private static SafeFileHandle KillOnCloseJob()
    {
        const int ExtendedLimitInformation = 9;
        const uint KillOnJobClose = 0x2000;
        var handle = CreateJobObject(IntPtr.Zero, null);
        var data = new JobLimits { Flags = KillOnJobClose };
        if (!handle.IsInvalid && SetInformationJobObject(handle, ExtendedLimitInformation, ref data, Marshal.SizeOf(data)))
            return handle;
        handle.Dispose();
        throw new Exception("Could not set up process supervision. No sharing process was started.");
    }
#endif
}
