<#
.SYNOPSIS
    Builds the Windows installer (.exe) locally, without needing CI.
    Mirrors the "build-installer" job in .github/workflows/release.yml, minus the
    icon-generation step (assets/icon.ico is already committed) and the tag/release steps.

.NOTES
    Requires Inno Setup 6 (ISCC.exe). On this machine it's a per-user winget install at:
        C:\Users\<you>\AppData\Local\Programs\Inno Setup 6\ISCC.exe
    That's a user-scope path, not Program Files, so `where.exe ISCC` and a Program Files
    search won't find it -- that's expected, not missing.

    The Node server (#65 step 3) goes into publish\node as in .forgejo/scripts/node-folder.sh: the standalone
    win-x64\node.exe of the pinned Node release renamed to ItemLogistics.Node.exe (the same file the release ships),
    its LICENSE, the bundle server.mjs and texts\*.json. The version and the SHA256 of node.exe and of the win-x64 zip
    are read from .forgejo/scripts/fetch-node.sh; both files are kept in %LOCALAPPDATA%\node-dist and checked with
    Get-FileHash on every use. The zip only gives npm and the LICENSE: its Node builds the bundle (npm ci needs the
    npm registry). The published appsettings.json points ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER at
    node\; the Node mode is on by default, ITEMLOGISTICS_NODE_MODE=off turns it off.

    Output: installer\Output\InventoryStore-Setup-<version>.exe
#>

[CmdletBinding()]
param(
    # Defaults to yy.MMdd.HHmm, matching the release tag format (vYY.MMDD.HHMM).
    [string]$Version = (Get-Date -Format 'yy.MMdd.HHmm')
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Find-Iscc {
    $candidates = @(
        'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
        'C:\Program Files\Inno Setup 6\ISCC.exe',
        "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
    )
    foreach ($c in $candidates) { if (Test-Path $c) { return $c } }
    $onPath = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($onPath) { return $onPath.Source }
    throw "ISCC.exe not found. Install Inno Setup 6 (winget install JRSoftware.InnoSetup) and re-run."
}

# One file of the pinned Node release, from the cache or downloaded, with its SHA256 checked against the pin (as
# fetch-node.sh does). $Remote is its path below https://nodejs.org/dist/v<version>/.
function Get-PinnedNodeFile([string]$Version, [string]$Remote, [string]$Sha256) {
    $cache = Join-Path $env:LOCALAPPDATA "node-dist\v$Version"
    $file = Join-Path $cache ($Remote -replace '/', '-')
    if ((Test-Path $file) -and (Get-FileHash -Algorithm SHA256 $file).Hash -ne $Sha256) {
        Write-Host "Cached $file has a wrong SHA256, downloading it again" -ForegroundColor Yellow
        Remove-Item $file
    }
    if (-not (Test-Path $file)) {
        New-Item -ItemType Directory -Force $cache | Out-Null
        $part = "$file.part"
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$Version/$Remote" -OutFile $part
        $actual = (Get-FileHash -Algorithm SHA256 $part).Hash
        if ($actual -ne $Sha256) {
            Remove-Item $part
            throw "SHA256 mismatch for ${Remote}: expected $Sha256, got $actual"
        }
        Move-Item $part $file
    }
    return $file
}

# The pinned Node release: the zip (npm, LICENSE) and the standalone win-x64\node.exe that the installer ships.
function Get-PinnedNode {
    $pin = Get-Content -Raw '.forgejo/scripts/fetch-node.sh'
    $version = [regex]::Match($pin, '(?m)^NODE_VERSION=(\d+\.\d+\.\d+)\r?$').Groups[1].Value
    $zipSha256 = [regex]::Match($pin, '(?m)^SHA256_WIN_X64_ZIP=([0-9a-f]{64})\r?$').Groups[1].Value
    $exeSha256 = [regex]::Match($pin, '(?m)^SHA256_WIN_X64_NODE_EXE=([0-9a-f]{64})\r?$').Groups[1].Value
    if (-not $version -or -not $zipSha256 -or -not $exeSha256) {
        throw "No Node pin found in .forgejo/scripts/fetch-node.sh"
    }
    $name = "node-v$version-win-x64"
    $zip = Get-PinnedNodeFile $version "$name.zip" $zipSha256
    $exe = Get-PinnedNodeFile $version 'win-x64/node.exe' $exeSha256
    return @{ Version = $version; Name = $name; Zip = $zip; Exe = $exe; ExeSha256 = $exeSha256 }
}

# publish\node: the pinned node.exe as ItemLogistics.Node.exe, its LICENSE, the bundle built with the zip's Node, the
# translations.
function New-NodeFolder([string]$Target) {
    $node = Get-PinnedNode
    $work = Join-Path ([IO.Path]::GetTempPath()) ("node-folder-" + [Guid]::NewGuid())
    $oldPath = $env:PATH
    try {
        Expand-Archive -Path $node.Zip -DestinationPath $work
        $nodeDir = Join-Path $work $node.Name
        if ((& "$nodeDir\node.exe" --version) -ne "v$($node.Version)") { throw "The Node in $($node.Zip) is not v$($node.Version)" }

        # A copy of server\, so the working copy's node_modules and dist stay as they are. server\.npmrc turns install
        # scripts off and makes npm refuse another Node version.
        $server = Join-Path $work 'server'
        New-Item -ItemType Directory $server | Out-Null
        Copy-Item -Recurse server\package.json, server\package-lock.json, server\.npmrc, server\tsconfig.json, server\src $server
        $env:PATH = "$nodeDir;$oldPath"
        Push-Location $server
        try {
            & "$nodeDir\npm.cmd" ci --no-audit
            if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
            & "$nodeDir\npm.cmd" run build
            if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
        }
        finally { Pop-Location }

        New-Item -ItemType Directory -Force "$Target\texts" | Out-Null
        Copy-Item $node.Exe "$Target\ItemLogistics.Node.exe"
        if ((Get-FileHash -Algorithm SHA256 "$Target\ItemLogistics.Node.exe").Hash -ne $node.ExeSha256) {
            throw "$Target\ItemLogistics.Node.exe is not the pinned node.exe"
        }
        Copy-Item "$nodeDir\LICENSE", "$server\dist\server.mjs" $Target
        Copy-Item src\InventoryStore.Application\Localization\*.json "$Target\texts"
        $size = (Get-Item "$Target\server.mjs").Length
        if ($size -lt 10000 -or $size -gt 5000000) { throw "$Target\server.mjs has $size bytes" }
    }
    finally {
        $env:PATH = $oldPath
        Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
    }
}

# As .forgejo/scripts/set-node-paths.sh: two lines right after the opening brace (appsettings.json has comments, so it
# is edited as text). The paths count from the app's folder.
function Set-NodePaths([string]$File) {
    $lines = [IO.File]::ReadAllLines($File)
    if ($lines[0] -ne '{') { throw "$File does not start with a line '{'" }
    if ($lines -match '"ITEMLOGISTICS_NODE_') { throw "$File already has a Node setting" }
    $new = @($lines[0], '  "ITEMLOGISTICS_NODE_EXE": "node/ItemLogistics.Node.exe",',
        '  "ITEMLOGISTICS_NODE_SERVER": "node/server.mjs",') + $lines[1..($lines.Length - 1)]
    [IO.File]::WriteAllLines($File, $new)
}

$iscc = Find-Iscc
Write-Host "Using ISCC: $iscc" -ForegroundColor DarkGray
Write-Host "Version: $Version" -ForegroundColor Cyan

# Nothing of an earlier run: publish would keep its edited appsettings.json, which is newer than the source.
Remove-Item -Recurse -Force publish -ErrorAction SilentlyContinue

Write-Host "`n== Node server (publish\node) ==" -ForegroundColor Cyan
New-NodeFolder (Join-Path $PSScriptRoot 'publish\node')

Write-Host "`n== Restoring ==" -ForegroundColor Cyan
dotnet restore InventoryStore.sln
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "`n== Publishing InventoryStore.App (win-x64) ==" -ForegroundColor Cyan
dotnet publish src/InventoryStore.App/InventoryStore.App.csproj `
    -c Release -r win-x64 --self-contained true `
    -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:AssemblyVersion="1.0.0.0" `
    -p:FileVersion="1.0.0.0" `
    -p:InformationalVersion="$Version" `
    -o publish/app
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Set-NodePaths (Join-Path $PSScriptRoot 'publish\app\appsettings.json')

Write-Host "`n== Publishing InventoryStore.Tray (win-x64) ==" -ForegroundColor Cyan
dotnet publish src/InventoryStore.Tray/InventoryStore.Tray.csproj `
    -c Release -r win-x64 --self-contained true `
    -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:AssemblyVersion="1.0.0.0" `
    -p:FileVersion="1.0.0.0" `
    -p:InformationalVersion="$Version" `
    -o publish/tray
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "`n== Building installer ==" -ForegroundColor Cyan
& $iscc /DAppVersion="$Version" installer\setup.iss
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "`nDone: installer\Output\InventoryStore-Setup-$Version.exe" -ForegroundColor Green
