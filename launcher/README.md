# Meowcord for Windows

## Join a friend

Open **Meowcord.exe** and paste a trusted host’s HTTPS invitation. Choose **Open Meowcord**. Create an account on that host, or sign in if you already have one. No server download is needed to join. A friend can also open the invite directly in a modern browser.

The standalone launcher opens Chrome or Edge as an app window, with the default browser as a fallback. **Remember the server address** stores only the HTTPS origin in `%LOCALAPPDATA%\Meowcord\server.txt`. It does not store invite codes, passwords or setup keys. The app uses your browser profile for its sign-in cookie.

## Host a session

1. Extract the complete **Windows host** ZIP to a writable folder and open **Meowcord.exe**.
2. Choose **Host your own server**. Choose **Start internet host** to create a public sign-in address through Cloudflare, or **Start on this PC only** to stay local.
3. The owner window opens at [127.0.0.1:4178](http://127.0.0.1:4178/). On first launch, create your account using the private setup page. Keep the setup link and your account recovery key private.
4. Wait for **Public link verified** in the host panel. Open the server banner in Meowcord and choose **Invite people**. Send that private registration link to your friends. Existing members can sign in with the server address from the host panel.
5. Keep the PC awake, connected and running Meowcord. Close the host panel to keep serving from the Windows notification area. Right-click the cat there to show host controls or quit. **Stop sharing** disconnects internet access and keeps your local server running.

To launch directly into internet hosting from a Windows shortcut or PowerShell, run `Meowcord.exe --host` from the complete host folder. This starts the public tunnel immediately and opens the private owner window. Without that flag the launcher starts on the join screen.

By default, [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) gives you a different public address every time sharing starts. If the host panel shows **Link not responding** and friends cannot connect, choose **Restart sharing** and confirm. Send the new address to returning users and a fresh invitation to new members.

## Use your own domain

The Windows host can reuse a [named Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/) across restarts. Your PC still needs to be awake and running Meowcord. Choose an unused hostname on a domain you manage in Cloudflare.

Quit Meowcord from the notification area. For a new tunnel, open PowerShell in the extracted host folder. Replace `chat.example.org` with your hostname. Run each command separately, approving your domain in the browser after the login command. Stop if a command fails. If you set `MEOWCORD_DATA`, use that folder in place of `.\data`.

```powershell
$hostname = 'chat.example.org'
New-Item -ItemType Directory -Force -Path .\data\tunnel
.\runtime\cloudflared.exe tunnel login
.\runtime\cloudflared.exe tunnel create --credentials-file .\data\tunnel\credentials.json meowcord
.\runtime\cloudflared.exe tunnel route dns meowcord $hostname
Set-Content -LiteralPath .\data\tunnel\hostname.txt -Value $hostname -Encoding ascii
```

For an existing locally managed tunnel, point the hostname at that tunnel and place its credential file at `data\tunnel\credentials.json`. Put only the hostname in `data\tunnel\hostname.txt`, without a scheme, port or path. The launcher generates `route.yml` and runs the connector for you.

Choose **Start internet host** and wait for **Public link verified**. Share fresh invitations after changing the hostname. Future restarts keep the same address. Keep the account certificate (`cert.pem`) outside the host folder. The launcher only needs the tunnel credential. Never publish the certificate, the **data** folder or its backups.

## Build and verify

Run `.\launcher\build.ps1` from the source folder on Windows with .NET Framework 4.8. The resulting **Meowcord.exe** works on its own for clients. For hosting, keep the executable together with **dist/**, **server/**, **launcher/run.mjs** and **launcher/link-check.mjs**. It uses **runtime/node.exe** if included, or Node.js 24 installed on Windows.

The optional connector at **runtime/cloudflared.exe** is the official [cloudflared 2026.12.2 Windows AMD64 release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2). The launcher checks its SHA-256 digest against the pinned value in **QuickTunnel.cs** before starting it. Refresh the pin with the verified release when updating the connector. Windows supervises the process so a launcher crash also stops the tunnel.

For a headless local startup test, set **MEOWCORD_DATA** to an isolated scratch directory and run **Meowcord.exe --check**. This test never starts a tunnel or opens a browser. Exit code 0 indicates that the launcher started its own local server, verified its health, and closed it. Exit code 1 indicates a startup or health failure. Exit code 2 means the scratch directory setting was missing.
