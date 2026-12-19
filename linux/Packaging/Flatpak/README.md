# Meowcord for Flatpak

Install the x86-64 desktop client to join an existing Meowcord host. The first launch needs a graphical session, X11 or XWayland and a private invite or host address. To host your own server, download the Linux host archive separately.

## Install

From the directory containing the downloaded bundle, run these commands.

```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user ./Meowcord-x86_64.flatpak
flatpak run io.github.idelm.Meowcord
```

Flatpak retrieves the GNOME 50 runtime if needed. The Meowcord bundle comes from the project's GitHub release. To update, quit Meowcord, download the new bundle, and run the install command again.

## Desktop integration

- This client uses X11 or XWayland and shared IPC for the native Avalonia interface. X11 permits interaction with other windows on the same X server.
- Network access connects to your host and WebRTC peers. PulseAudio or PipeWire with PulseAudio compatibility provides microphone and speaker access.
- Use the camera and screen buttons during a call. The desktop's Camera and ScreenCast portals use PipeWire. The camera choice is the system camera. The screen picker offers whichever monitors or windows your desktop supports. A desktop without the corresponding portal cannot use that feature. Use the portable client or Debian package if you need individual V4L2 camera selection.
- File open and save dialogs use desktop portals. The package requests no general home directory, device or session bus access.
- **Keep me signed in** requires a desktop Secret portal. The runtime's libsecret uses the portal to protect secrets within this application's storage. If the portal is missing or the keyring is locked, sign in again next time.

## Build a bundle

Use a Linux x86-64 build machine with .NET 8 SDK, Flatpak, Bash, GNU coreutils and Python 3. Run from the source root after installing the Flathub remote as above.

```sh
flatpak install --user flathub org.gnome.Platform//50
dotnet publish linux/Meowcord.Linux.csproj -c Release -r linux-x64 --self-contained true -o /tmp/meowcord-client
bash linux/Packaging/Flatpak/build.sh /tmp/meowcord-client ./release
```

The package includes desktop binaries, project artwork and [third-party notices](../../NOTICES.txt). GNOME supplies Python, PyGObject, GStreamer, libsecret and PulseAudio tools as runtime components. The bundle excludes the hosting service, tunnel, browser assets and account data.

[Flatpak permissions](https://docs.flatpak.org/en/latest/sandbox-permissions.html) and [single-file bundles](https://docs.flatpak.org/en/latest/single-file-bundles.html) explain the packaging options.
