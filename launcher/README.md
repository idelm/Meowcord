# Meowcord for Windows

## Join a friend

Open **Meowcord.exe** and paste a trusted host’s HTTPS invitation. Choose **Open Meowcord**. Create an account on that host, or sign in if you already have one. No server download is needed to join. A friend can also open the invite directly in a modern browser.

The standalone launcher opens Chrome or Edge as an app window, with the default browser as a fallback. **Remember the server address** stores only the HTTPS origin in `%LOCALAPPDATA%\Meowcord\server.txt`. It does not store invite codes, passwords or setup keys. The app uses your browser profile for its sign-in cookie.

## Host a session

1. Extract the complete **Windows host** ZIP to a writable folder and open **Meowcord.exe**.
2. Choose **Host your own server**. Choose **Start internet host** to create a public sign-in address through Cloudflare, or **Start on this PC only** to stay local.
3. The owner window opens at [127.0.0.1:4178](http://127.0.0.1:4178/). On first launch, create your account using the private setup page. Keep the setup link and your account recovery key private.
4. Open the server banner in Meowcord and choose **Invite people**. Send that private registration link to your friends. Existing members can also sign in with the temporary server address from the host panel.
5. Keep the PC awake, connected and running Meowcord. Close the host panel to keep serving from the Windows notification area. Right-click the cat there to show host controls or quit. **Stop sharing** disconnects internet access and keeps your local server running.

To launch directly into internet hosting from a Windows shortcut or PowerShell, run `Meowcord.exe --host` from the complete host folder. This starts the public tunnel immediately and opens the private owner window. Without that flag the launcher starts on the join screen.

The [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) feature is for temporary sessions and testing. There is no uptime guarantee. The public address changes every time sharing starts. Send a fresh address to returning users and a fresh link to new members. Reuse your original data folder to retain accounts, chats and uploads. Use a stable HTTPS deployment for a permanent address.

## Build and verify

Run `.\launcher\build.ps1` from the source folder on Windows with .NET Framework 4.8. The resulting **Meowcord.exe** works on its own for clients. For hosting, keep the executable together with **dist/**, **server/** and **launcher/run.mjs**. It uses **runtime/node.exe** if included, or Node.js 24 installed on Windows.

The optional connector at **runtime/cloudflared.exe** is the official [cloudflared 2026.12.2 Windows AMD64 release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2). The launcher checks its SHA-256 digest against the pinned value in **QuickTunnel.cs** before starting it. Refresh the pin with the verified release when updating the connector. Windows supervises the process so a launcher crash also stops the tunnel.

For a headless local startup test, set **MEOWCORD_DATA** to an isolated scratch directory and run **Meowcord.exe --check**. This test never starts a tunnel or opens a browser. Exit code 0 indicates that the launcher started its own local server, verified its health, and closed it. Exit code 1 indicates a startup or health failure. Exit code 2 means the scratch directory setting was missing.
