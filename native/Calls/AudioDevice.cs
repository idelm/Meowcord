using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using NAudio.Wave;

namespace Meowcord.Native;

internal sealed record AudioDevice(string Id, string Name)
{
    public override string ToString() => Name;

    // WinMM renumbers devices on hotplug. Save the endpoint ID instead so a
    // disconnected microphone can never quietly select a different input.
    private const uint QueryFunctionInstanceId = 0x0800 + 17;

    [DllImport("winmm.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int waveInMessage(nint device, uint message, StringBuilder value, nuint bytes);
    [DllImport("winmm.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int waveOutMessage(nint device, uint message, StringBuilder value, nuint bytes);

    private static string? Endpoint(bool input, int index)
    {
        var id = new StringBuilder(512);
        nuint bytes = (nuint)(id.Capacity * sizeof(char));
        int result = input ? waveInMessage(index, QueryFunctionInstanceId, id, bytes)
            : waveOutMessage(index, QueryFunctionInstanceId, id, bytes);
        return result == 0 && id.Length > 0 ? id.ToString() : null;
    }

    // WinMM caps truncate long headset names to 31 characters. Prefer the
    // Windows device's full friendly name, falling back to caps on older drivers.
    [StructLayout(LayoutKind.Sequential)]
    private readonly struct PropertyKey(Guid format, uint id)
    {
        public readonly Guid Format = format;
        public readonly uint Id = id;
    }
    private static readonly PropertyKey FriendlyName = new(new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), 14);

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    private static extern int CM_Locate_DevNode(out uint node, string id, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    private static extern int CM_Get_DevNode_Property(uint node, in PropertyKey key, out uint type,
        StringBuilder value, ref uint bytes, uint flags);

    private static string DeviceName(bool input, int index, string id)
    {
        var value = new StringBuilder(512);
        uint bytes = (uint)value.Capacity * sizeof(char);
        if (CM_Locate_DevNode(out var node, @"SWD\MMDEVAPI\" + id, 0) == 0 &&
            CM_Get_DevNode_Property(node, FriendlyName, out _, value, ref bytes, 0) == 0 && value.Length > 0)
            return value.ToString();

        if (input && WaveInterop.waveInGetDevCaps(index, out var mic, Marshal.SizeOf<WaveInCapabilities>()) == 0)
            return mic.ProductName;
        if (!input && WaveInterop.waveOutGetDevCaps(index, out var speaker, Marshal.SizeOf<WaveOutCapabilities>()) == 0)
            return speaker.ProductName;
        return (input ? "Microphone " : "Output ") + (index + 1);
    }

    private static int Count(bool input) => input ? WaveInEvent.DeviceCount : WaveInterop.waveOutGetNumDevs();

    internal static IReadOnlyList<AudioDevice> Enumerate(bool input)
    {
        var devices = new List<AudioDevice> { new("", "Windows default") };
        int count = Count(input);
        for (int i = 0; i < count; i++)
        {
            if (Endpoint(input, i) is not string id) continue;
            var name = DeviceName(input, i, id);
            if (devices.Exists(item => item.Name == name)) name += $" ({i + 1})";
            devices.Add(new AudioDevice(id, name));
        }
        return devices;
    }

    internal static int Resolve(bool input, string id)
    {
        if (id.Length == 0) return -1; // WAVE_MAPPER
        int count = Count(input);
        for (int i = 0; i < count; i++)
            if (id.Equals(Endpoint(input, i), StringComparison.OrdinalIgnoreCase)) return i;
        throw new InvalidOperationException("The selected audio device is unavailable.");
    }
}
