param([ValidateSet('Meowcord.exe', 'Meowcord-2.exe')][string]$Name = 'Meowcord.exe')
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
$output = Join-Path (Split-Path -Parent $PSScriptRoot) $Name
$icon = Join-Path $PSScriptRoot 'Meowcord.ico'
$sources = @('Meowcord.cs', 'Launcher.cs', 'DesktopHost.cs', 'QuickTunnel.cs') | ForEach-Object { Join-Path $PSScriptRoot $_ }
& $compiler /nologo /target:winexe /optimize+ /platform:anycpu "/out:$output" "/win32icon:$icon" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll $sources
if ($LASTEXITCODE -ne 0) { throw "Launcher build failed with exit code $LASTEXITCODE." }
