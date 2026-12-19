# Meowcord for Linux

This is a native Avalonia desktop app for **x86-64 Linux**. It connects to the same hosts as Windows and the browser. The desktop app includes .NET 8. It uses X11 or XWayland, with no embedded browser.

![Meowcord running in a Linux test session with two temporary accounts](../docs/linux.png)

## Join a host

- **Ubuntu 24.04 and Debian 12** — Download **Meowcord-amd64.deb**, run `sudo apt install ./Meowcord-amd64.deb` from its folder, then open Meowcord from the app menu. This installs the Linux media dependencies too.
- **Flatpak** — Download **Meowcord-x86_64.flatpak** and follow the [Flatpak instructions](Packaging/Flatpak/README.md). The sandbox uses the system camera and desktop permission dialogs. For individual camera selection use the .deb or AppImage.
- **AppImage** — Install the system packages below. Run `chmod +x Meowcord-x86_64.AppImage` followed by `./Meowcord-x86_64.AppImage`. If FUSE is unavailable, use `./Meowcord-x86_64.AppImage --appimage-extract-and-run`.
- Paste a private invitation for a new account or the host's HTTPS address to sign in. **Keep me signed in** needs a running desktop Secret Service. The app stores the session in your keyring and never saves your password.

## Host from Linux

Use **Meowcord-Host-Linux-x64.tar.gz**. Install the system packages, extract the archive into a writable directory with `tar -xzf Meowcord-Host-Linux-x64.tar.gz`, then run `./Meowcord/Meowcord`. The host bundle includes Node, the web app and the Linux tunnel connector.

Choose **Start internet host** to share HTTPS access, or **Start on this PC only** for loopback access. Register the owner on that computer first. The Invite button beside Meowcord creates accounts without joining a server. Use the server's invitation to bring someone into a specific server. Keep the host running to stay online. A temporary tunnel gets a different address after restarting. The optional named tunnel uses the same private `data/tunnel/hostname.txt` and `data/tunnel/credentials.json` configuration as Windows.

To move an existing server, stop the old host before copying its entire private **data** folder beside the new executable. Keep a separate private backup. Run only one host with that data. Never share this folder or include it in a download.

## Desktop and call dependencies

On a standard Ubuntu 24.04 desktop, install these packages for the portable versions.

```sh
sudo apt install libsecret-tools pulseaudio-utils python3-gi gir1.2-gstreamer-1.0 \
  gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-pulseaudio \
  gstreamer1.0-libav gstreamer1.0-pipewire xdg-desktop-portal x11-xserver-utils \
  libxkbcommon-x11-0 libfontconfig1 libgl1 fonts-noto-color-emoji
```

Use **Settings → Voice & video** for camera, microphone, speaker selection and the local level meter. Right-click someone in voice to change their volume, mute them locally or use permitted moderator controls. In a call, use the camera and screen buttons separately. Screen sharing sends video only. A shared monitor includes notifications. See [device details](Media/README.md) for PulseAudio, PipeWire and the desktop permission picker. The same network and TURN requirements as Windows apply.

## Build and test

From the root of a fresh source checkout, install .NET SDK 8, Node.js 24, npm, curl, xz-utils, squashfs-tools and dpkg. Run `bash linux/Packaging/build.sh`. Outputs go in `release/linux`. The script verifies the AppImage runtime by digest. If the continuous release has moved, provide the matching downloaded runtime via `APPIMAGE_RUNTIME`.

For an isolated integration test, publish separately with `dotnet publish linux/Meowcord.Linux.csproj -c Release -r linux-x64 --self-contained true -p:LinuxSmoke=true -o /tmp/meowcord-test` into a fresh empty path. Copy the host bundle's **runtime**, **server**, **dist** and **launcher** folders there. On a test machine with port 4178 free and a throwaway home, run `xvfb-run -a /tmp/meowcord-test/Meowcord --smoke`. The test creates an isolated local host. Production builds exclude that driver.

See [third-party notices](NOTICES.txt) including the SIPSorcery geographic restrictions. The app packages are unsigned.
