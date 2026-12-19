param([string]$HostFolder = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'
# Run the pinned comparison in the self-contained executable. No tunnel is started.
$exe = [IO.Path]::GetFullPath([IO.Path]::Combine($HostFolder, 'Meowcord.exe'))
$connector = [IO.Path]::GetFullPath([IO.Path]::Combine($HostFolder, 'runtime/cloudflared.exe'))
if (-not (Test-Path -LiteralPath $connector)) { throw 'Connector is missing.' }
$check = Start-Process -FilePath $exe -ArgumentList '--check-connector' -WindowStyle Hidden -Wait -PassThru
if ($check.ExitCode -ne 0) { throw 'Connector check failed.' }
Write-Output 'Pinned connector accepted and unrelated file rejected.'
