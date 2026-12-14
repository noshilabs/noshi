# noshi's Windows release (x86_64): the noshi command line, and the app (apps/crash) as an NSIS installer that
# installs for the current user, without an administrator (tauri.conf.json, bundle.windows.nsis). It makes, in the out
# folder (names by Rust target, as the release publishes them):
#   noshi-x86_64-pc-windows-msvc.zip            noshi.exe (the C runtime built in), with its license; install.ps1 adds ni.exe
#   noshi-app-x86_64-pc-windows-msvc-setup.exe  the installer (.sig beside it: the updater's signature, with an update key)
#   SHA256SUMS                                  for these files
# Authenticode, when asked for: Tauri signs the app and its installer, and this script signs noshi.exe the same way.
# Run from the repository on Windows with Rust (rustup), Node.js and the MSVC build tools; the interface is built first.
# Usage: pwsh apps/crash/tools/release-windows.ps1 [-Out <dir>] [-NoUi]
# Env: as release-mac.sh: CRASH_MARKET_ORIGIN, NOSHI_UPDATE_FEED, NOSHI_UPDATE_PUBKEY, TAURI_SIGNING_PRIVATE_KEY (+ _PASSWORD).
#      Signing, one of:
#      NOSHI_WINDOWS_SIGN_COMMAND     a command that signs the file in %1 (a cloud or hardware key: Azure Trusted Signing,
#                                     a key vault); Tauri runs it for the app, this script for noshi.exe
#      NOSHI_WINDOWS_CERT_THUMBPRINT  a certificate already in Cert:\CurrentUser\My (the release workflow imports a .pfx)
#      NOSHI_WINDOWS_TIMESTAMP_URL    the RFC 3161 timestamp server for the thumbprint's signatures (the certificate's
#                                     authority names one; default DigiCert's)
param(
  [string]$Out = '',
  [switch]$NoUi
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$Ui = Join-Path $Root 'apps/crash/ui'
$App = Join-Path $Root 'apps/crash/src-tauri'
if (-not $Out) { $Out = Join-Path $Root 'apps/crash/release' }
$Cli = '@tauri-apps/cli@2.12.6'
$Triple = 'x86_64-pc-windows-msvc'

function Fail([string]$Message) {
  Write-Error "release-windows.ps1: $Message"
  exit 1
}
# Runs a native command; its exit code decides
function Invoke-Checked([string]$What, [scriptblock]$Block) {
  & $Block
  if ($LASTEXITCODE -ne 0) { Fail "$What failed (exit $LASTEXITCODE)" }
}

# ($IsWindows is PowerShell 7's; Windows PowerShell 5.1 runs only on Windows)
if ($PSVersionTable.PSEdition -eq 'Core' -and -not $IsWindows) { Fail 'for Windows' }
foreach ($tool in 'cargo', 'rustup', 'node', 'npm', 'npx') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Fail "$tool is missing" }
}
$Free = (Get-PSDrive -Name ((Get-Item $Root).PSDrive.Name)).Free
if ($Free -lt 8GB) { Fail ("{0:N1} GB free; a Windows release build needs 8 GB" -f ($Free / 1GB)) }

$Conf = Get-Content (Join-Path $App 'tauri.conf.json') -Raw | ConvertFrom-Json
$Name = $Conf.productName
$Version = $Conf.version
$Target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $Root 'target' }
# the command line's package and binary (ni until the rename to noshi lands; it ships as noshi either way)
$Pkg, $Bin = (node (Join-Path $Root 'tools/cli-bin.mjs')).Split(' ')
$Zip = "noshi-$Triple.zip"
$Setup = "noshi-app-$Triple-setup.exe"
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path

# Signing: a command, or a certificate by thumbprint; neither leaves everything unsigned
$TimestampUrl = if ($env:NOSHI_WINDOWS_TIMESTAMP_URL) { $env:NOSHI_WINDOWS_TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }
$Windows = @{}
if ($env:NOSHI_WINDOWS_SIGN_COMMAND) {
  $Windows.signCommand = $env:NOSHI_WINDOWS_SIGN_COMMAND
  Write-Host '== signing with NOSHI_WINDOWS_SIGN_COMMAND'
} elseif ($env:NOSHI_WINDOWS_CERT_THUMBPRINT) {
  $Windows.certificateThumbprint = $env:NOSHI_WINDOWS_CERT_THUMBPRINT
  $Windows.digestAlgorithm = 'sha256'
  $Windows.timestampUrl = $TimestampUrl
  Write-Host "== signing with the certificate $($env:NOSHI_WINDOWS_CERT_THUMBPRINT)"
} else {
  Write-Host '== no Authenticode signing (neither NOSHI_WINDOWS_SIGN_COMMAND nor NOSHI_WINDOWS_CERT_THUMBPRINT): SmartScreen will warn'
}

function Invoke-Signing([string]$Path) {
  if ($env:NOSHI_WINDOWS_SIGN_COMMAND) {
    $line = $env:NOSHI_WINDOWS_SIGN_COMMAND.Replace('%1', "`"$Path`"")
    Invoke-Checked "signing $Path" { cmd /c $line }
  } elseif ($env:NOSHI_WINDOWS_CERT_THUMBPRINT) {
    # signtool from the newest Windows SDK
    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
    $signtool = Get-ChildItem -Path $kits -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1
    if (-not $signtool) { Fail "no signtool.exe under $kits (the Windows SDK)" }
    Invoke-Checked "signing $Path" {
      & $signtool.FullName sign /sha1 $env:NOSHI_WINDOWS_CERT_THUMBPRINT /fd sha256 /tr $TimestampUrl /td sha256 $Path
    }
  } else {
    return
  }
  $signature = Get-AuthenticodeSignature $Path
  if ($signature.Status -ne 'Valid') { Fail "$Path's signature is $($signature.Status)" }
}

Invoke-Checked "rustup target add $Triple" { rustup target add $Triple }
# aws-lc (TLS) assembles with NASM; without it, the crate's own prebuilt objects
if (-not (Get-Command nasm -ErrorAction SilentlyContinue)) { $env:AWS_LC_SYS_PREBUILT_NASM = '1' }

Write-Host "== noshi, the command line ($Triple)"
# the C runtime linked in, so noshi.exe needs no Visual C++ redistributable; in a target folder of its own, so the app's
# build below keeps its own flags (Tauri links the app's runtime statically itself)
$env:CARGO_PROFILE_RELEASE_STRIP = 'true'
$cliTarget = Join-Path $Target 'cli-static'
$saved = $env:RUSTFLAGS
$env:RUSTFLAGS = '-C target-feature=+crt-static'
Invoke-Checked 'the command line build' { cargo build --release --locked -p $Pkg --target $Triple --target-dir $cliTarget }
$env:RUSTFLAGS = $saved
$Exe = Join-Path $cliTarget "$Triple/release/$Bin.exe"

if (-not $NoUi) {
  Write-Host '== the interface'
  Push-Location $Ui
  try { Invoke-Checked 'the interface build' { npm run build } } finally { Pop-Location }
}
if (-not (Test-Path (Join-Path $Ui 'dist/index.html'))) { Fail "build the interface first: $Ui/dist has no index.html" }

Write-Host "== $Name $Version (NSIS)"
# With the update key, Tauri makes and signs the updater's artifacts, against the public key given here. The setting
# reaches ni-desktop's build script too, which only reads it.
$overlay = @{}
if ($Windows.Count) { $overlay.bundle = @{ windows = $Windows } }
if ($env:TAURI_SIGNING_PRIVATE_KEY -and $env:NOSHI_UPDATE_PUBKEY) {
  if (-not $overlay.bundle) { $overlay.bundle = @{} }
  $overlay.bundle.createUpdaterArtifacts = $true
  $overlay.plugins = @{ updater = @{ pubkey = $env:NOSHI_UPDATE_PUBKEY } }
} else {
  Write-Host '== no update key (TAURI_SIGNING_PRIVATE_KEY and NOSHI_UPDATE_PUBKEY): the installer goes unsigned for the updater'
}
$tauriArgs = @('--yes', $Cli, 'build', '--target', $Triple, '--bundles', 'nsis')
if ($overlay.Count) {
  # through a file: JSON on a Windows command line loses its quotes
  $overlayFile = Join-Path $Out 'tauri.release.json'
  $overlay | ConvertTo-Json -Depth 8 | Set-Content -Path $overlayFile -Encoding utf8
  $tauriArgs += @('--config', $overlayFile)
}
Push-Location (Join-Path $Root 'apps/crash')
# npx.cmd, not PowerShell's npx.ps1, which would take arguments meant for the CLI; no --locked to pass through: the
# command line's --locked build above already held the whole workspace to Cargo.lock
try { Invoke-Checked 'the app build' { npx.cmd @tauriArgs } } finally { Pop-Location }
if ($overlay.Count) { Remove-Item $overlayFile }
$Bundle = Join-Path $Target "$Triple/release/bundle/nsis"
$Built = Join-Path $Bundle "${Name}_${Version}_x64-setup.exe"
if (-not (Test-Path $Built)) { Fail "Tauri made no $Built" }
Copy-Item $Built (Join-Path $Out $Setup) -Force
if (Test-Path "$Built.sig") { Copy-Item "$Built.sig" (Join-Path $Out "$Setup.sig") -Force }

Write-Host '== noshi.exe'
$stage = Join-Path $Out "noshi-$Triple"
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item $Exe (Join-Path $stage 'noshi.exe')
Copy-Item (Join-Path $Root 'LICENSE'), (Join-Path $Root 'THIRD-PARTY-NOTICES.md') $stage
Invoke-Signing (Join-Path $stage 'noshi.exe')
Invoke-Checked 'noshi --version' { & (Join-Path $stage 'noshi.exe') --version }
Remove-Item (Join-Path $Out $Zip) -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath (Join-Path $Out $Zip)
Remove-Item -Recurse -Force $stage

# SHA256SUMS in sha256sum's own format (lowercase, two spaces), with Unix line ends
$sums = foreach ($file in $Zip, $Setup) {
  '{0}  {1}' -f (Get-FileHash (Join-Path $Out $file) -Algorithm SHA256).Hash.ToLower(), $file
}
[System.IO.File]::WriteAllText((Join-Path $Out 'SHA256SUMS'), (($sums -join "`n") + "`n"))
Get-Content (Join-Path $Out 'SHA256SUMS')
Write-Host "== done: $Out"
