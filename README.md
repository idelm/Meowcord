# Meowcord

A self-hosted group chat with voice and video calls, screen sharing, GIFs and a soft spot for cats. One person runs the host. Friends can join from a browser or use a native Windows or Linux app.

[Download the Windows app](https://github.com/idelm/Meowcord/releases/latest/download/Meowcord.exe) · [Download the Windows x64 host](https://github.com/idelm/Meowcord/releases/latest/download/Meowcord-Host-Windows-x64.zip) · [All releases](https://github.com/idelm/Meowcord/releases)

[Linux .deb](https://github.com/idelm/Meowcord/releases/download/v2.3.1-linux/Meowcord-amd64.deb) · [Linux Flatpak](https://github.com/idelm/Meowcord/releases/download/v2.3.1-linux/Meowcord-x86_64.flatpak) · [Linux AppImage](https://github.com/idelm/Meowcord/releases/download/v2.3.1-linux/Meowcord-x86_64.AppImage) · [Linux x64 host](https://github.com/idelm/Meowcord/releases/download/v2.3.1-linux/Meowcord-Host-Linux-x64.tar.gz) · [Linux setup](linux/README.md)

![Friends channel and GIF picker on a test host](docs/preview.png)

## What's new in 2.3

The native app now supports camera video and screen sharing together. In **Settings → Voice & video**, choose your microphone, speakers and camera. Start a local mic test and adjust gain while speaking normally. Gain starts at 200% with automatic boost and noise suppression enabled. The filter reduces low rumble and background sound between words. If it cuts off quiet words, try turning suppression off.

Right-click a participant in a voice room to change their volume or mute them just for you. Right-click yourself to mute or deafen. In server calls, authorized moderators can also mute or deafen members for the current call. Lifting a restriction leaves the microphone muted until its owner unmutes. Green avatar rings show who is talking on Windows, Linux and in the browser.

## Getting started

- **Native Linux client.** On Ubuntu or Debian x86-64, install the .deb and open Meowcord from the app menu. The AppImage and portable Linux host require [system media packages](linux/README.md). Both native clients use the same account, servers and voice rooms. The Linux interface uses Avalonia, with X11 or XWayland for the window and a desktop picker for Wayland screen sharing.

- **Native Windows client.** Meowcord.exe is a self-contained WPF app for 64-bit Windows 10 version 2004 or later and Windows 11. It uses the same accounts, chats, uploads and calls as the browser client. Press **Esc** to go back or dismiss a menu. Use the browser for the live bandwidth display, advanced searches and appearance preferences.
- **Account invitations.** The host owner can use **Invite** beside the Meowcord name to let someone register without joining a server. Send the link privately. They land on Friends and can add friends by username. A server’s own invitation still joins that server. Click the short server ID to copy the full identifier. It grants no access.
- **GIFs, emoji and stickers.** Search by anime title or reaction, try “anime”, or paste a link. Tap a heart on a GIF in chat to save it, including a directly uploaded GIF. Open **GIF → Favorites** on either client to send it again. An uploaded favorite requires continued access to the original file. Search Unicode emoji by name, browse categories and choose a skin tone. Server owners can upload up to 50 custom emoji and stickers combined.
- **Windows notices.** The [third-party notices](native/NOTICES.txt) are bundled under **About Meowcord**. See the SIPSorcery license for additional geographic restrictions on the voice library.

## Browser features

- **Friends and group chats.** Choose the speech bubble at the top left. Add friends by username on the same host, accept or decline requests, block direct contact and create group DMs with up to ten people. Blocking preserves shared groups, shared servers and chat history.
- **Discussions.** Choose Threads in a text channel, or Create thread on a message. Use a forum channel for longer discussions with titles. A thread follows its parent channel's access rules. Deleting the parent deletes all its threads.
- **Messages.** Start a poll, vote, change your vote or close the poll early. Type @ or # to find people and channels. Select text to format it or hide a spoiler. Check Inbox for mentions. Search combines filters such as `from:me has:file`, `in:general is:pinned` and `after:2026-01-01 has:poll`.
- **Server controls.** Under Roles & moderation, assign colored roles, grant management permissions, time out members and review moderation actions. Owners can create private rooms, restrict posting and upload up to 50 server emoji under Server settings. Bans apply to accounts. Rotate any leaked invitations.
- **Preferences.** Open User settings → Preferences to choose light, dark or system appearance, compact messages, a text size and notification settings. Desktop alerts require browser permission and an open client.

## Calls and bandwidth

Join a voice room or use the phone button in a DM. You control camera and screen sharing separately. Select a tile to focus it. Disconnect to release all media devices. Screen sharing sends the picture only.

In the Windows app, **Share screen** shares an entire monitor, including notifications. Choose the monitor and confirm before sharing. Outgoing camera and screen video each fit within 640 × 480 at up to 12.5 frames per second. You can stop either feed while staying in the call.

Voice and video use WebRTC. Each participant sends to every other person in the room, so a five-person call needs four outgoing copies per speaker. The host handles call setup. Direct calls do not send media through the chat host. Some networks require a separate TURN relay.

Open the bandwidth readout in the voice panel to estimate data usage per hour from the current upload and download rates. These figures come from the browser's media transport statistics. Network overhead, chat traffic and changing video content affect actual usage. **Low data video** reduces your outgoing camera and screen quality. On supported browsers, camera targets are capped at 1.5 Mbps per peer in normal mode or 300 kbps in low data mode. Screen targets are 2.5 Mbps or 650 kbps per peer. Actual rates adapt to the content and connection.

## Invite friends

1. Extract the **entire host ZIP** to a writable folder on your PC. Open **Meowcord.exe** inside it and choose **Start internet host**.
2. In the window that opens on your PC, create your owner account. Save the recovery key somewhere private. The local setup page is for you alone.
3. Use **Invite** next to Meowcord for account-only access. To register and join your server at once, use **Invite to server** on Windows or **Invite people** under the server banner in the browser. Send the HTTPS link privately.
4. Friends can open the invitation in a browser or paste it into their standalone **Meowcord.exe**. Each friend chooses a username, display name and unique password, and saves their own recovery key.

The host owner starts with a private **Friends** server, an empty **#general** channel and a **Lounge** voice room. Only people you invite can join. Choose **Invite friends** in the empty channel, or use **+** to create another server. You can rename or delete any server you own.

Use the hosting control beside your profile to copy the sign-in address, stop sharing or stop hosting. Minimize the app to stay online. Quitting stops the host. The Windows app is unsigned.

**Hosting is temporary by default.** The [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) gives your PC a new public address each time sharing starts. Share the new address with returning members and send new members an updated invitation. They can sign in with the same accounts if you keep the same host data. To keep one address, [use your own domain on Windows](launcher/README.md#use-your-own-domain) or set up [always-on hosting](#always-on-hosting).

**If chat disconnects**, Meowcord retries automatically. If the public link stops responding, use the hosting control to stop sharing and start internet sharing again. A Quick Tunnel gets a new address. A named tunnel keeps its address.

## Upgrade the Windows host

For **2.3**, hosts need the full host ZIP for the updated browser client and voice moderation. Quit Meowcord and back up the entire **data** folder privately. Extract the full host ZIP to a new folder. Copy **data** beside the new **Meowcord.exe** before launching it. This preserves accounts, chats, uploads and any named tunnel settings. Have everyone refresh the page or update their standalone Windows app. Keep the private backup for rollback. Versions before 2.2 cannot read the new account invitation and GIF favorite records.

Upgrading from 2.0.0 or 2.0.1 removes sample profiles, scripted posts and unused example communities. Servers with invited friends, custom rooms or real conversations stay in place. Your own messages to a retired sample profile stay private. If all five example communities were unused, copy a fresh invitation from Friends after the upgrade.

## Send GIFs and links

- Click **GIF** beside the sticker and emoji buttons. Search built-in cats and online anime reactions, tap a heart to save a favorite, or paste a GIF link. The eight original cat reactions work offline on a local host. The GIPHY picks need internet access.
- Drop a GIF into chat or attach it with **+**. Attachments are limited to 12 MiB each and 2 GiB per user on the host.
- Paste an HTTPS link for an inline preview. Direct GIFs, images, audio and video can play in chat. Supported GIPHY, Tenor and KLIPY pages use public metadata. YouTube and Vimeo players load when clicked. Some sites block previews or disable playback. Use a direct GIF URL or upload the file in that case.
- The host retrieves public previews, which can reveal its IP address to linked sites. Players and optional KLIPY search contact providers from your browser. Disable **Show link previews and embedded media** in settings, or put a single URL between angle brackets to skip its preview. New favorites sync through the host. Legacy browser favorites and drafts remain local. Online reaction searches send the search term through the host to [nekos.best](https://docs.nekos.best/getting-started/api-endpoints.html). GIFs from that provider load directly from the provider.
- Developers can enable optional [KLIPY search and shared GIF lookups](https://docs.klipy.com/gifs-api/gif-items-api) by setting `VITE_KLIPY_KEY` in a private `.env.local` before building. Use only a public client app key intended to appear in a browser bundle. No credentials are included in the downloads.

## Accounts and privacy

Each host has its own accounts. Usernames have 3–24 letters, digits or underscores. Passwords have 12–128 characters. Meowcord uses salted scrypt password hashes, expiring sessions and a one-use recovery key. Keep the latest key after a password change. There is no email recovery. Keep invitations private and rotate a link if it gets shared too widely. Rotation blocks new uses of the old invitation. Existing members keep access.

Only join hosts you trust. The host stores accounts, messages including DMs, and attachments. Messages are not end-to-end encrypted. HTTPS terminates at the chosen reverse proxy or tunnel provider. Peer-to-peer calls can disclose network addresses to participants. The default internet configuration uses STUN. Some networks require a [TURN relay](https://webrtc.org/getting-started/turn-server) for voice or screen sharing.

Stop the host before backing up its whole **data** folder. Keep backups and setup keys private. For upgrades, move a copy of that folder into the new host folder before first launch. Version 2 starts separately from the original guest-only prototype. It does not import old guest history. GitHub distributes the software. Your live chat runs on the host you choose.

## Run from source

Install Node.js 24 and run these commands in the repository root.

```sh
npm ci
npm run build
npm test
npm start
```

On first run, open the private setup link printed to your terminal. The default listener is [127.0.0.1:4178](http://127.0.0.1:4178/). For a custom private data directory, set `MEOWCORD_DATA`. Do not expose the HTTP listener directly to the internet.

See the [Windows build guide](launcher/README.md) for building **Meowcord.exe**. For a portable Windows x64 host, add the pinned connector and the matching upstream license files as `runtime/cloudflared.exe`, `runtime/cloudflared-LICENSE.txt` and `runtime/Node-LICENSE.txt`. After building both clients, use `node scripts/pack.mjs` on Windows x64 with Node 24 and zip the resulting `release/Meowcord` folder. Always package from a clean checkout.

## Always-on hosting

The example Docker Compose configuration runs a single Meowcord instance behind Caddy with persistent storage. Use a server with Docker Compose, a domain pointed at the server and TCP ports 80 and 443 available. Keep port 4178 private. Allow enough memory for concurrent password hashing and chat media.

1. Create a private `.env` next to `compose.yaml`. Set `MEOWCORD_DOMAIN` to the hostname alone, such as `chat.example.org`. On a separate line set `MEOWCORD_SETUP_KEY` to a long, unique random value. Generate one with `openssl rand -hex 32`.
2. Run `docker compose up -d --build`. Visit your HTTPS address, enter the setup key and register the owner. Finish setup before sharing invites.
3. Back up the **chat** volume with the app stopped. Keep it when updating. Avoid commands that delete volumes.
4. If needed, set `MEOWCORD_ICE_SERVERS` to a JSON array of WebRTC ICE server objects. Their contents are delivered to signed-in clients. Use restricted relay credentials suitable for those users.

For another HTTPS proxy, set `MEOWCORD_PUBLIC_URL` to the exact HTTPS origin, set the setup key, and forward the original Host, WebSocket upgrades and trusted X-Forwarded-Proto and X-Forwarded-For headers. Bind to a private interface with `MEOWCORD_HOST` only when needed. Keep the listener accessible only to the trusted proxy. The in-memory chat state and SQLite storage are designed for a small group using a single host.

## Credits

See [artwork notes](ARTWORK.md), [client credits](CREDITS.txt) and the [emoji attribution](public/emoji/LICENSE.txt). The portable host includes runtime licenses and server dependency notices. External GIF links remain hosted by their respective providers.
