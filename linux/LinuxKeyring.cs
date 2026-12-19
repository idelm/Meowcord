using System;
using System.Diagnostics;
using System.IO;
using System.Text;

namespace Meowcord.Native;

// Only an opt-in marker is stored on disk. Session cookies travel over stdin
// and stdout to the desktop's Secret Service and never appear in process args.
internal static class LinuxKeyring
{
    private static string Run(string path, string verb, string? input = null)
    {
        try
        {
            var tool = File.Exists("/.flatpak-info") && File.Exists("/app/bin/secret-tool")
                ? "/app/bin/secret-tool" : "/usr/bin/secret-tool";
            var start = new ProcessStartInfo(tool) {
                RedirectStandardInput = true, RedirectStandardOutput = true,
                RedirectStandardError = true, UseShellExecute = false
            };
            start.ArgumentList.Add(verb);
            if (verb == "store") start.ArgumentList.Add("--label=Meowcord session");
            foreach (string argument in new[] { "application", "Meowcord", "origin", Path.GetFileNameWithoutExtension(path) })
                start.ArgumentList.Add(argument);
            using var child = Process.Start(start) ?? throw new IOException("No session keyring");
            var result = child.StandardOutput.ReadToEndAsync();
            var errors = child.StandardError.ReadToEndAsync();
            if (input != null) child.StandardInput.Write(input);
            child.StandardInput.Close();
            if (!child.WaitForExit(10000))
            {
                child.Kill();
                throw new IOException("Keyring timed out");
            }
            if (child.ExitCode != 0) throw new IOException("Keyring unavailable");
            return result.GetAwaiter().GetResult().TrimEnd();
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            throw new IOException("Desktop keyring unavailable", ex);
        }
    }

    internal static void Save(string path, string token)
    {
        Run(path, "store", token);
        File.WriteAllText(path, "keyring");
    }

    internal static byte[] Read(string path) => Encoding.UTF8.GetBytes(Run(path, "lookup"));

    internal static void Clear(string path)
    {
        if (!File.Exists(path)) return;
        File.Delete(path);
        Run(path, "clear");
    }
}
