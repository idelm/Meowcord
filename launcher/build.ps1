param([ValidateSet('Meowcord.exe', 'Meowcord-2.exe')][string]$Name = 'Meowcord.exe')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $root 'native\Meowcord.csproj'
$publish = Join-Path $root 'native\bin\publish'
dotnet publish $project -c Release -o $publish
if ($LASTEXITCODE -ne 0) { throw "Windows build failed with exit code $LASTEXITCODE." }
Copy-Item -LiteralPath (Join-Path $publish 'Meowcord.exe') -Destination (Join-Path $root $Name) -Force
