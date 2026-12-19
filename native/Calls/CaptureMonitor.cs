using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

namespace Meowcord.Native;

// All DCs and the DPI context belong to the same worker thread. Use a DC for
// exactly one display, so a negative desktop origin never selects its neighbor.
internal static class CaptureMonitor
{
    private sealed record Display(nint Handle, string Device, int Width, int Height, CaptureSource Source);

    internal static CaptureSource[] Sources() => Displays().Select(d => d.Source).ToArray();

    private static List<Display> Displays()
    {
        var displays = new List<Display>();
        var previous = SetThreadDpiAwarenessContext(-4); // Per-monitor aware v2
        try
        {
            if (!EnumDisplayMonitors(0, 0, (handle, _, _, _) =>
            {
                var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
                if (!GetMonitorInfoW(handle, ref info)) return true;
                int width = info.Right - info.Left, height = info.Bottom - info.Top;
                if (width < 2 || height < 2 || string.IsNullOrWhiteSpace(info.Device)) return true;
                var number = info.Device.Replace(@"\\.\DISPLAY", "");
                var primary = (info.Flags & 1) != 0 ? " (primary)" : "";
                var name = $"Display {number} · {width} × {height}{primary}";
                var source = new CaptureSource($"{info.Device}/{handle:x}/{width}x{height}", name, true);
                displays.Add(new Display(handle, info.Device, width, height, source));
                return true;
            }, 0)) throw new InvalidOperationException();
            return displays;
        }
        finally { if (previous != 0) SetThreadDpiAwarenessContext(previous); }
    }

    internal static void Run(string id, Action<int, int, byte[]> frame, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var display = Displays().Single(d => d.Source.Id == id);
        var previous = SetThreadDpiAwarenessContext(-4);
        nint source = 0;
        try
        {
            source = CreateDCW(display.Device, display.Device, 0, 0);
            if (source == 0) throw new InvalidOperationException();
            ReadFrames(source, display.Width, display.Height, (width, height, pixels) =>
            {
                // Stop on disconnection or topology change. Never fall back to
                // the primary display or send a frame from reassigned bounds.
                var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
                if (!GetMonitorInfoW(display.Handle, ref info) || info.Device != display.Device ||
                    info.Right - info.Left != display.Width || info.Bottom - info.Top != display.Height)
                    throw new InvalidOperationException();
                if (!token.IsCancellationRequested) frame(width, height, pixels);
            }, token);
        }
        finally
        {
            if (source != 0) DeleteDC(source);
            if (previous != 0) SetThreadDpiAwarenessContext(previous);
        }
    }

    internal static void ReadFrames(nint source, int sourceWidth, int sourceHeight,
        Action<int, int, byte[]> frame, CancellationToken token)
    {
        var (width, height) = CaptureSession.FrameSize(sourceWidth, sourceHeight);
        var pixels = new byte[width * height * 4];
        var info = new BitmapHeader { Size = Marshal.SizeOf<BitmapHeader>(), Width = width,
            Height = -height, Planes = 1, BitCount = 32 };
        var target = CreateCompatibleDC(source);
        if (target == 0) throw new InvalidOperationException();
        nint bitmap = 0, original = 0;
        try
        {
            bitmap = CreateDIBSection(target, ref info, 0, out var bits, 0, 0);
            if (bitmap == 0 || bits == 0) throw new InvalidOperationException();
            original = SelectObject(target, bitmap);
            if (original == 0 || SetStretchBltMode(target, 4) == 0 || !SetBrushOrgEx(target, 0, 0, 0))
                throw new InvalidOperationException();
            while (!token.IsCancellationRequested)
            {
                long start = Environment.TickCount64;
                const uint copy = 0x00CC0020 | 0x40000000; // SRCCOPY | CAPTUREBLT
                if (!StretchBlt(target, 0, 0, width, height, source, 0, 0, sourceWidth, sourceHeight, copy)
                    || !GdiFlush()) throw new InvalidOperationException();
                Marshal.Copy(bits, pixels, 0, pixels.Length);
                CaptureSession.Opaque(pixels);
                if (token.IsCancellationRequested) break;
                frame(width, height, pixels);
                int delay = CaptureSession.FramePeriodMs - (int)(Environment.TickCount64 - start);
                if (delay > 0 && token.WaitHandle.WaitOne(delay)) break;
            }
        }
        finally
        {
            if (original != 0) SelectObject(target, original);
            if (bitmap != 0) DeleteObject(bitmap);
            DeleteDC(target);
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MonitorInfo
    {
        public int Size, Left, Top, Right, Bottom, WorkLeft, WorkTop, WorkRight, WorkBottom, Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device;
    }

    [StructLayout(LayoutKind.Sequential, Size = 40)]
    private struct BitmapHeader
    {
        public int Size, Width, Height;
        public ushort Planes, BitCount;
    }

    private delegate bool MonitorCallback(nint handle, nint dc, nint bounds, nint data);
    [DllImport("user32.dll")] private static extern nint SetThreadDpiAwarenessContext(nint context);
    [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(nint dc, nint clip, MonitorCallback callback, nint data);
    [DllImport("user32.dll", ExactSpelling = true)] private static extern bool GetMonitorInfoW(nint handle, ref MonitorInfo info);
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern nint CreateDCW(string driver, string device, nint port, nint mode);
    [DllImport("gdi32.dll")] private static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32.dll")] private static extern nint CreateDIBSection(nint dc, ref BitmapHeader header,
        uint usage, out nint bits, nint section, uint offset);
    [DllImport("gdi32.dll")] private static extern nint SelectObject(nint dc, nint obj);
    [DllImport("gdi32.dll")] private static extern int SetStretchBltMode(nint dc, int mode);
    [DllImport("gdi32.dll")] private static extern bool SetBrushOrgEx(nint dc, int x, int y, nint point);
    [DllImport("gdi32.dll")] private static extern bool StretchBlt(nint dest, int x, int y, int width, int height,
        nint source, int left, int top, int sourceWidth, int sourceHeight, uint op);
    [DllImport("gdi32.dll")] private static extern bool GdiFlush();
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(nint obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(nint dc);
}
