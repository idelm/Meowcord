"""Inline media player. The caller supplies only a bounded byte stream, no URL."""
import os
import select
import sys
import time

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gst

# Reserve the original stdout for raw frames. Route plugin logs elsewhere.
output = os.dup(sys.stdout.fileno())
os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
Gst.init(None)
video = sys.argv[1] == "video"
length = int(sys.argv[2])
if length < 1 or length > 16777216:
    sys.exit(2)

# Keep private uploads off disk and support demuxers that require seeking.
with os.fdopen(os.memfd_create("meowcord-playback"), "wb+") as source:
    remaining = length
    while remaining:
        chunk = sys.stdin.buffer.read(min(remaining, 65536))
        if not chunk:
            sys.exit(2)
        source.write(chunk)
        remaining -= len(chunk)
    source.seek(0)

    pipeline = Gst.Pipeline.new("meowcord-playback")
    file_src = Gst.ElementFactory.make("filesrc")
    file_src.set_property("location", f"/proc/self/fd/{source.fileno()}")
    decoder = Gst.ElementFactory.make("decodebin")
    pipeline.add(file_src)
    pipeline.add(decoder)
    file_src.link(decoder)
    outputs = set()

    def pick_codec(_, pad, caps, factory):
        # Only accept self-contained media. Never allow adaptive streams,
        # external playlists, URI sources or arbitrary elements from the file.
        name = factory.get_name()
        if name in ("qtdemux", "matroskademux", "oggdemux", "avidemux", "wavparse",
                    "id3demux", "apedemux", "flacparse", "mpegtsdemux"):
            return 0
        kind = factory.get_metadata("klass").split("/")
        if "Demuxer" not in kind and ("Decoder" in kind or "Parser" in kind):
            return 0
        return 2  # GST_AUTOPLUG_SELECT_SKIP

    def stream(_, pad):
        media = pad.get_current_caps().get_structure(0).get_name()
        if media in outputs:
            return
        if media == "video/x-raw" and video:
            spec = ("queue ! videorate max-rate=30 drop-only=true ! videoconvert ! videoscale add-borders=true ! "
                    "video/x-raw,format=BGRA,width=624,height=352,pixel-aspect-ratio=1/1 ! "
                    f"fdsink fd={output} sync=true")
        elif media == "audio/x-raw":
            spec = "queue ! audioconvert ! audioresample ! pulsesink client-name=Meowcord"
        else:
            return
        branch = Gst.parse_bin_from_description(spec, True)
        pipeline.add(branch)
        if pad.link(branch.get_static_pad("sink")) != Gst.PadLinkReturn.OK:
            pipeline.remove(branch)
            return
        outputs.add(media)
        branch.sync_state_with_parent()

    decoder.connect("autoplug-select", pick_codec)
    decoder.connect("pad-added", stream)
    bus = pipeline.get_bus()
    try:
        if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
            sys.exit(1)
        deadline = time.monotonic() + 10
        while True:
            if not outputs and time.monotonic() > deadline:
                sys.exit(1)
            message = bus.timed_pop_filtered(50 * Gst.MSECOND, Gst.MessageType.ERROR | Gst.MessageType.EOS)
            if message:
                if message.type == Gst.MessageType.ERROR or not outputs:
                    sys.exit(1)
                break
            if select.select([sys.stdin], [], [], 0)[0]:
                command = sys.stdin.buffer.read(1)
                if command not in (b"P", b"R"):
                    break
                pipeline.set_state(Gst.State.PAUSED if command == b"P" else Gst.State.PLAYING)
    finally:
        pipeline.set_state(Gst.State.NULL)
        os.close(output)
