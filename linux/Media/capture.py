"""Linux camera and display bridge, embedded in the Meowcord executable."""
import ctypes
import json
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys

FLATPAK = Path("/.flatpak-info").is_file()


def cameras():
    if FLATPAK:
        # Flatpak has no raw /dev/video* access. Do not request permission
        # just to populate the settings page.
        yield "portal-camera", "System camera (desktop portal)"
        return
    # sysfs metadata is safe to read without activating any video device.
    # The primary capture node is normally index 0. Skip metadata siblings.
    names = {}
    for directory in ("by-id", "by-path"):
        for link in sorted(Path("/dev/v4l", directory).glob("*")):
            names.setdefault(link.resolve(), link)
    for node in sorted(Path("/sys/class/video4linux").glob("video[0-9]*")):
        device = Path("/dev", node.name)
        try:
            if not device.is_char_device() or (node / "index").read_text().strip() != "0":
                continue
            title = (node / "name").read_text().strip()
            key = str(names.get(device, device))
            yield key, f"{title} ({node.name})"
        except OSError:
            continue  # unplugged during enumeration


def monitors():
    # The XWayland root window does not represent the Wayland desktop.
    if os.getenv("WAYLAND_DISPLAY") or os.getenv("XDG_SESSION_TYPE") == "wayland" or not os.getenv("DISPLAY"):
        return
    try:
        tool = "/app/bin/xrandr" if FLATPAK and Path("/app/bin/xrandr").exists() else "/usr/bin/xrandr"
        result = subprocess.run([tool, "--listactivemonitors"], check=True,
                                timeout=1, capture_output=True, text=True)
    except (OSError, subprocess.SubprocessError):
        return
    for line in result.stdout.splitlines():
        match = re.match(r"\s*\d+:\s+[+*]*(\S+)\s+(\d+)(?:/\d+)?x(\d+)(?:/\d+)?\+(\d+)\+(\d+)", line)
        if match:
            name, w, h, x, y = match.groups()
            if min(int(w), int(h)) > 1:
                yield f"x11:{name}:{w},{h},{x},{y}", f"{name} · {w} × {h}"


def sources(screen):
    if not screen:
        yield from cameras()
        return
    yield "portal", "via system picker"
    yield from monitors()


class Portal:
    name = "org.freedesktop.portal.Desktop"
    path = "/org/freedesktop/portal/desktop"

    def __init__(self, loop):
        self.loop = loop
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.closed = False

    def close(self, *_):
        self.closed = True
        self.loop.quit()

    @staticmethod
    def token():
        return GLib.Variant("s", "mc" + secrets.token_hex(12))

    def request(self, method, signature, prefix, **options):
        # Listen before making the method call. A compositor may respond
        # immediately, before the output object path has been unpacked.
        options["handle_token"] = self.token()
        response = []

        def received(bus, name, path, interface, signal, result, *_):
            if path == request_path:
                response.append(result.unpack())
                self.loop.quit()

        watch = self.bus.signal_subscribe(self.name, "org.freedesktop.portal.Request", "Response",
                                          None, None, Gio.DBusSignalFlags.NONE, received)
        try:
            args = GLib.Variant(f"({signature})", (*prefix, options))
            request_path, = self.bus.call_sync(self.name, self.path, self.interface, method, args,
                                               None, Gio.DBusCallFlags.NONE, 15000, None).unpack()
            self.loop.run()
        finally:
            self.bus.signal_unsubscribe(watch)
        if not response or self.closed or response[0][0] == 1:
            raise SystemExit(2)
        code, result = response[0]
        if code:
            raise RuntimeError("Desktop denied screen sharing.")
        return result

    def attach(self, source, args):
        result, files = self.bus.call_with_unix_fd_list_sync(
            self.name, self.path, self.interface, "OpenPipeWireRemote",
            args, None, Gio.DBusCallFlags.NONE, 15000, None, None)
        source.set_property("fd", files.get(result.unpack()[0]))


class CameraPortal(Portal):
    interface = "org.freedesktop.portal.Camera"

    def connect(self, source):
        self.request("AccessCamera", "a{sv}", ())
        self.attach(source, GLib.Variant("(a{sv})", ({},)))


class ScreenPortal(Portal):
    """Use a fresh, single-source XDG session with no saved permission."""
    interface = "org.freedesktop.portal.ScreenCast"

    def __init__(self, loop):
        super().__init__(loop)
        self.session = self.request("CreateSession", "a{sv}", (),
                                    session_handle_token=self.token())["session_handle"]
        self.bus.signal_subscribe(self.name, "org.freedesktop.portal.Session", "Closed",
                                  self.session, None, Gio.DBusSignalFlags.NONE, self.close)

    def property_mask(self, key, fallback):
        try:
            mask, = self.bus.call_sync(self.name, self.path, "org.freedesktop.DBus.Properties", "Get",
                                       GLib.Variant("(ss)", (self.interface, key)),
                                       None, Gio.DBusCallFlags.NONE, 3000, None).unpack()
            return mask
        except GLib.Error:
            return fallback

    def connect(self, source):
        # Offer one display (1) or one window (2) where available.
        types = self.property_mask("AvailableSourceTypes", 1) & 3
        options = {"types": GLib.Variant("u", types), "multiple": GLib.Variant("b", False)}
        if self.property_mask("AvailableCursorModes", 0) & 2:
            options["cursor_mode"] = GLib.Variant("u", 2)
        self.request("SelectSources", "oa{sv}", (self.session,), **options)
        streams = self.request("Start", "osa{sv}", (self.session, ""))["streams"]
        (node, props), = streams
        if props.get("source_type", 1) not in (1, 2):
            raise RuntimeError("Unexpected screen source.")
        self.attach(source, GLib.Variant("(oa{sv})", (self.session, {})))
        if "pipewire-serial" in props and source.find_property("target-object"):
            source.set_property("target-object", str(props["pipewire-serial"]))
        else:
            source.set_property("path", str(node))
        if source.find_property("keepalive-time"):
            source.set_property("keepalive-time", 1000)


def capture(screen, key):
    if key not in dict(sources(screen)):
        raise RuntimeError("Device no longer available.")
    loop = GLib.MainLoop()
    if key in ("portal", "portal-camera"):
        origin = "pipewiresrc name=source do-timestamp=true"
    elif screen:
        w, h, x, y = map(int, key.rsplit(":", 1)[1].split(","))
        # Constrain the source as well as the crop. ximagesrc can otherwise
        # silently fall back to the root window after a display change.
        origin = (f"ximagesrc show-pointer=true use-damage=false startx={x} starty={y} "
                  f"endx={x+w-1} endy={y+h-1} ! video/x-raw,width={w},height={h},framerate=25/2")

        def unchanged():
            if key in dict(monitors()):
                return True
            loop.quit()
            return False

        GLib.timeout_add(1000, unchanged)
    else:
        origin = "v4l2src name=source ! decodebin"

    # Keep the binary pipe separate from any GStreamer/plugin diagnostics.
    fd = os.dup(sys.stdout.fileno())
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    pipeline = Gst.parse_launch(
        f"{origin} ! queue leaky=downstream max-size-buffers=2 max-size-time=0 max-size-bytes=0 "
        "! videorate drop-only=true ! video/x-raw,framerate=25/2 ! videoscale add-borders=true "
        "! videoconvert ! video/x-raw,format=BGRA,width=640,height=480,pixel-aspect-ratio=1/1 "
        f"! fdsink fd={fd} sync=false")
    source = pipeline.get_by_name("source")
    if key in ("portal", "portal-camera"):
        portal = ScreenPortal(loop) if screen else CameraPortal(loop)
        portal.connect(source)
    elif not screen:
        source.set_property("device", key)

    def bus_message(bus, message):
        if message.type in (Gst.MessageType.ERROR, Gst.MessageType.EOS):
            loop.quit()

    bus = pipeline.get_bus()
    bus.add_signal_watch()
    bus.connect("message", bus_message)
    try:
        if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
            raise RuntimeError("Unable to start capture.")
        loop.run()
    finally:
        pipeline.set_state(Gst.State.NULL)
        os.close(fd)


if __name__ == "__main__":
    if sys.argv[1] in ("list-screens", "list-cameras"):
        screen = sys.argv[1] == "list-screens"
        print(json.dumps([dict(Id=key, Name=label, IsScreen=screen) for key, label in sources(screen)]))
        sys.exit(0)

    # A crash while waiting in a portal dialog must not orphan capture.
    ctypes.CDLL(None).prctl(1, signal.SIGTERM, 0, 0, 0)
    if os.getppid() != int(sys.argv[3]):
        sys.exit(1)
    import gi
    gi.require_version("Gst", "1.0")
    from gi.repository import Gio, GLib, Gst
    Gst.init(None)
    capture(sys.argv[1] == "screen", sys.argv[2])
