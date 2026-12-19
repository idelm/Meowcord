# Linux call devices

On Ubuntu or Debian, install these packages for calls.

```sh
sudo apt install pulseaudio-utils python3-gi gir1.2-gstreamer-1.0 \
  gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-pipewire \
  xdg-desktop-portal x11-xserver-utils
```

Use the desktop's running PulseAudio service or PipeWire with its PulseAudio compatibility service. Wayland sharing also needs the ScreenCast portal backend for your desktop, such as `xdg-desktop-portal-gnome`, `xdg-desktop-portal-kde` or `xdg-desktop-portal-wlr`.

## Audio

Under **Settings → Voice & video**, choose the microphone and output device. **System default** follows the audio service. **Test microphone** uses the local meter without creating a network encoder. If a headset is unplugged, check the selection before unmuting.

`pactl` lists sound devices. `pacat` handles one mono 48 kHz PCM stream per active direction. Meowcord uses the same mixing, gain, noise suppression, limiter and Opus settings as the Windows app. Per-person controls only change local playback. They leave the system volume alone.

## Video

The embedded Python helper uses GStreamer and the Linux desktop APIs. Listing cameras reads V4L2 metadata. Capture starts when you turn the camera on in a call. If a camera is missing, check that your desktop session can access the device and that another app isn't using it.

Inside Flatpak the [Camera portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Camera.html) provides the system camera via PipeWire. To select a particular V4L2 camera in Meowcord, use the standalone Linux build.

**Share via system picker** asks the [ScreenCast portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html) for one display or window. Your desktop controls the choices. Each new share asks for permission again. On X11, you can also select an individual monitor directly in Meowcord. A shared monitor includes notifications. No system audio is captured.

Each video feed uses a 640 × 480 frame with aspect ratio preserved and a target rate of 12.5 fps. Stopping a feed releases its helper and closes the portal connection. A browser and Electron are unnecessary.
