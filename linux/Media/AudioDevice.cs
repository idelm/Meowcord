using System;
using System.Collections.Generic;
using System.Text.Json;

namespace Meowcord.Native;

internal sealed record AudioDevice(string Id, string Name)
{
    public override string ToString() => Name;

    // Save the symbolic name, since Pulse and PipeWire can change the numeric
    // index on every hotplug. A sink's monitor stream is not a microphone.
    internal static IReadOnlyList<AudioDevice> Enumerate(bool input)
    {
        var devices = new List<AudioDevice> { new("", "System default") };
        string kind = input ? "sources" : "sinks";
        try
        {
            var json = MediaProcess.Query("pactl", 800, "--format=json", "list", kind);
            using var document = JsonDocument.Parse(json);
            foreach (var endpoint in document.RootElement.EnumerateArray())
            {
                string? id = endpoint.GetProperty("name").GetString();
                string? name = endpoint.TryGetProperty("description", out var value) ? value.GetString() : null;
                Add(devices, input, id, name);
            }
        }
        catch (Exception)
        {
            // Older pactl releases lack JSON output.
            try
            {
                foreach (var row in MediaProcess.Query("pactl", 800, "list", "short", kind).Split('\n'))
                {
                    var parts = row.Split('\t');
                    if (parts.Length >= 2) Add(devices, input, parts[1], null);
                }
            }
            catch (Exception) { /* A default device may still work with pacat. */ }
        }
        return devices;
    }

    internal static void Add(List<AudioDevice> devices, bool input, string? id, string? name)
    {
        if (string.IsNullOrWhiteSpace(id) || (input && id.EndsWith(".monitor", StringComparison.Ordinal))
            || devices.Exists(device => device.Id == id)) return;
        if (string.IsNullOrWhiteSpace(name)) name = id;
        if (devices.Exists(device => device.Name == name)) name += $" ({devices.Count})";
        devices.Add(new(id, name));
    }
}
