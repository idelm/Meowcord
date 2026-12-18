param([string]$HostFolder = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'
# Exercise the actual compiled comparison without starting any processes.
$exe = [IO.Path]::GetFullPath([IO.Path]::Combine($HostFolder, 'Meowcord.exe'))
$connector = [IO.Path]::GetFullPath([IO.Path]::Combine($HostFolder, 'runtime/cloudflared.exe'))
$assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($exe))
$method = $assembly.GetType('QuickTunnel').GetMethod('VerifyConnector', [Reflection.BindingFlags]'Static,NonPublic')
if (-not $method.Invoke($null, @($connector))) { throw 'Packaged connector did not match its pinned SHA-256.' }
if ($method.Invoke($null, @($exe))) { throw 'A different executable was accepted as the connector.' }
Write-Output 'Pinned connector accepted and unrelated file rejected.'
