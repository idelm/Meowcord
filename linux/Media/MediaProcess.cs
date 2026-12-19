using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;

namespace Meowcord.Native;

// Only launch tools from the Linux runtime. No shell, and no input from
// another participant (including their display name) is passed to a tool.
internal static class MediaProcess
{
    private static ProcessStartInfo Command(string tool, string[] args)
    {
        string file = File.Exists("/.flatpak-info") && File.Exists("/app/bin/" + tool)
            ? "/app/bin/" + tool : "/usr/bin/" + tool;
        var command = new ProcessStartInfo(file)
        {
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true
        };
        foreach (var argument in args) command.ArgumentList.Add(argument);
        return command;
    }

    internal static Process Start(string tool, params string[] args) =>
        Process.Start(Command(tool, args)) ?? throw new IOException($"Cannot start {tool}.");

    internal static void Stop(Process? process)
    {
        try { if (process != null && !process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { } // Exited during shutdown.
        catch (System.ComponentModel.Win32Exception) { }
    }

    // Device pickers are also opened on machines without a running sound
    // server. Bound discovery and drain stdout while the child is running.
    internal static string Query(string tool, int timeoutMs, params string[] args)
    {
        using var process = Start(tool, args);
        try
        {
            Task<string> read = process.StandardOutput.ReadToEndAsync();
            if (process.WaitForExit(timeoutMs) && process.ExitCode == 0 && read.Wait(500))
                return read.Result;
            throw new IOException($"Cannot list devices with {tool}.");
        }
        finally { Stop(process); }
    }
}
