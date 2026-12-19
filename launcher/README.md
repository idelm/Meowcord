# Meowcord for Windows

## Join a friend

Open the standalone **Meowcord.exe**, paste the trusted host’s HTTPS invitation, and choose **Connect**. Sign in or create a new account. An account invite opens Friends. A server invite joins a particular community. Friends can also open the same link directly in a browser.

The Windows client uses WPF and a bundled .NET runtime. **Keep me signed in** saves a Windows-protected session for that address in your local application data. The server address is remembered separately. Browser sign-in works independently.

## Host a session

1. Extract the complete Windows host ZIP into a writable folder and open **Meowcord.exe**.
2. Choose **Start internet host** to let friends connect over HTTPS or **Start on this PC only** to keep the host local.
3. On first launch, create the owner account and save the recovery key privately.
4. Use **Invite** beside Meowcord for account-only signups. Choose **Invite to server** below a server’s name to grant membership. Check that HTTPS sharing is active before sending a link.
5. Keep your PC awake and minimize the window to keep hosting. The hosting control beside your profile lets you manage sharing. Quitting stops the host.

Running **Meowcord.exe --host** from the complete host folder starts internet hosting directly. Without a configured domain, a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) gives you a temporary sign-in address each time you start sharing.

## Use your own domain

The Windows host can reuse a [named Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/) across restarts. Your PC still needs to be awake and running Meowcord. Choose an unused hostname on a domain you manage in Cloudflare.

Quit Meowcord. For a new tunnel, open PowerShell in the extracted host folder. Replace `chat.example.org` with your hostname. Run each command separately, approving your domain in the browser after the login command. Stop if a command fails. If you set `MEOWCORD_DATA`, use that folder in place of `.\data`.

```powershell
$hostname = 'chat.example.org'
New-Item -ItemType Directory -Force -Path .\data\tunnel
.\runtime\cloudflared.exe tunnel login
.\runtime\cloudflared.exe tunnel create --credentials-file .\data\tunnel\credentials.json meowcord
.\runtime\cloudflared.exe tunnel route dns meowcord $hostname
Set-Content -LiteralPath .\data\tunnel\hostname.txt -Value $hostname -Encoding ascii
```

For an existing locally managed tunnel, point the hostname at that tunnel and place its credential file at `data\tunnel\credentials.json`. Put only the hostname in `data\tunnel\hostname.txt`, without a scheme, port or path. The launcher generates `route.yml` and runs the connector for you.

Choose **Start internet host** and wait for **Internet sharing is on**. Share fresh invitations after changing the hostname. Future restarts keep the same address. Keep the account certificate (`cert.pem`) outside the host folder. The launcher only needs the tunnel credential. Never publish the certificate, the **data** folder or its backups.

## Build and verify

Install the .NET 8 SDK for Windows x64. Run **.\launcher\build.ps1** in the source root to publish a self-contained Windows executable. The host buttons appear when the web build, Node server and launcher scripts are present. The host uses **runtime/node.exe** when bundled or Node.js 24 installed on the computer.

The optional connector at **runtime/cloudflared.exe** is the official [cloudflared 2026.12.2 Windows AMD64 release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2). The launcher checks its SHA-256 digest against the pinned value in **QuickTunnel.cs** before starting it. Refresh the pin with the verified release when updating the connector. Windows supervises the process so a launcher crash also stops the tunnel.

For a headless local startup test, set **MEOWCORD_DATA** to an isolated scratch directory and run **Meowcord.exe --check**. This test never starts a tunnel or opens a browser. Exit code 0 indicates that the launcher started its own local server, verified its health, and closed it. Exit code 1 indicates a startup or health failure. Exit code 2 means the scratch directory setting was missing.
