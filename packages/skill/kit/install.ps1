#!/usr/bin/env pwsh
# Installs noshi on Windows (x86_64; Arm runs it under Windows 11's emulation), every download checked against the
# release's SHA256SUMS, and its Authenticode signature checked, before anything is installed:
#   noshi.exe, The New Internet's command line and MCP server, with ni.exe beside it (the same program under its second
#     name), in %LOCALAPPDATA%\Programs\noshi\bin, which goes on your PATH;
#   the noshi app, through its own installer, for you alone (no administrator); it updates itself.
#   irm <download>/install.ps1 | iex                    (<download>: where the release is published)
# Env: NOSHI_DOWNLOAD (where the downloads are), NOSHI_INSTALL_DIR (where noshi.exe goes), NOSHI_APP (0: the command
#      line only), NOSHI_ALLOW_UNSIGNED=1 (for testing a build without Authenticode only).
# NOSHI_DOWNLOAD may be http://127.0.0.1:<port> or http://localhost:<port> to test a local build; anything else must
# be https. The shape follows Deno's install.ps1; the PATH is changed as rustup changes it (the registry's own value,
# %VARIABLES% kept).

# Everything in a block of its own: `irm … | iex` runs in the person's session, which keeps none of this script's
# variables, functions or preferences
& {
  $ErrorActionPreference = 'Stop'
  # Invoke-WebRequest draws its progress bar for every block on Windows PowerShell 5.1, which slows it to a crawl
  $ProgressPreference = 'SilentlyContinue'

  # Where the downloads are: the one setting a release writes in (tools/release-assets.mjs, from the repository's
  # NOSHI_DOWNLOAD_URL). Empty in the repository: this copy needs NOSHI_DOWNLOAD.
  $DownloadDefault = ''

  function Fail([string]$Message) {
    # thrown, not exited: `irm … | iex` runs in the person's own session, which must stay open
    throw "install.ps1: $Message"
  }

  $Download = if ($env:NOSHI_DOWNLOAD) { $env:NOSHI_DOWNLOAD } else { $DownloadDefault }
  if (-not $Download) { Fail 'this copy has no download address: set NOSHI_DOWNLOAD, or use the install.ps1 published with a release' }
  $Download = $Download.TrimEnd('/')
  if ($Download -notmatch '^https://' -and $Download -notmatch '^http://(127\.0\.0\.1|localhost):\d+') {
    Fail "NOSHI_DOWNLOAD must be https (or http://127.0.0.1:<port> for a local test): $Download"
  }
  # PowerShell runs on macOS and Linux too, where install.sh is the installer
  if ($PSVersionTable.PSEdition -eq 'Core' -and -not $IsWindows) {
    Fail "this installer is for Windows: on macOS and Linux, curl -fsSL $Download/install.sh | sh"
  }
  $BinDir = if ($env:NOSHI_INSTALL_DIR) { $env:NOSHI_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\noshi\bin' }
  $WantApp = $env:NOSHI_APP -ne '0'
  $AllowUnsigned = $env:NOSHI_ALLOW_UNSIGNED -eq '1'

  # The machine, not this PowerShell (a 32-bit one reports x86 on 64-bit Windows)
  $Arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  switch ($Arch) {
    'AMD64' { }
    'ARM64' { Write-Output 'Note: an x86_64 build, which Windows 11 runs on Arm under emulation.' }
    default { Fail "no build for $Arch" }
  }
  $Target = 'x86_64-pc-windows-msvc'

  # TLS 1.2 at least: Windows PowerShell 5.1 may offer older versions first
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $Tmp = Join-Path ([IO.Path]::GetTempPath()) ("noshi-install-" + [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $Tmp | Out-Null
  try {
    Invoke-WebRequest -UseBasicParsing -Uri "$Download/SHA256SUMS" -OutFile (Join-Path $Tmp 'SHA256SUMS')
    $Sums = @{}
    foreach ($line in Get-Content (Join-Path $Tmp 'SHA256SUMS')) {
      if ($line -match '^([0-9a-fA-F]{64}) [ *](.+)$') { $Sums[$Matches[2]] = $Matches[1].ToLower() }
    }

    # A file of the release, refused unless it matches its line in SHA256SUMS
    function Get-Checked([string]$Name) {
      Write-Output "Downloading $Name from $Download"
      $path = Join-Path $Tmp $Name
      Invoke-WebRequest -UseBasicParsing -Uri "$Download/$Name" -OutFile $path
      if (-not $Sums.ContainsKey($Name)) { Fail "SHA256SUMS has no line for $Name" }
      $got = (Get-FileHash -Path $path -Algorithm SHA256).Hash.ToLower()
      if ($got -ne $Sums[$Name]) { Fail "$Name doesn't match SHA256SUMS (got $got): not installed" }
    }
    # Its Authenticode signature must be valid, unless testing an unsigned build
    function Test-Signed([string]$Path) {
      $signature = Get-AuthenticodeSignature -FilePath $Path
      if ($signature.Status -eq 'Valid') { return }
      if (-not $AllowUnsigned) { Fail "$(Split-Path $Path -Leaf) isn't signed ($($signature.Status)): not installed" }
      Write-Output "Note: $(Split-Path $Path -Leaf) isn't signed (NOSHI_ALLOW_UNSIGNED=1); only for testing a build."
    }
    # Whether a program is The New Internet's command line (by what its version says)
    function Test-Ours([string]$Path) {
      try { return ((& $Path --version) -join "`n") -match 'noshi|New Internet' } catch { return $false }
    }

    # The command line
    $Zip = "noshi-$Target.zip"
    Get-Checked $Zip
    Expand-Archive -Path (Join-Path $Tmp $Zip) -DestinationPath (Join-Path $Tmp 'cli')
    $New = Join-Path $Tmp 'cli\noshi.exe'
    if (-not (Test-Path $New)) { Fail "$Zip holds no noshi.exe" }
    Test-Signed $New
    if (-not (Test-Ours $New)) { Fail "the download isn't The New Internet's noshi" }

    New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
    $Exe = Join-Path $BinDir 'noshi.exe'
    $Alias = Join-Path $BinDir 'ni.exe'
    # a running program can be renamed but not overwritten: the old one steps aside, and goes when it can
    foreach ($old in $Exe, $Alias) {
      if (Test-Path $old) {
        Remove-Item "$old.old" -Force -ErrorAction SilentlyContinue
        Move-Item $old "$old.old" -Force
      }
    }
    Copy-Item $New $Exe
    # ni.exe: the same file under a second name (a hard link, or a copy where links can't be made)
    try { New-Item -ItemType HardLink -Path $Alias -Target $Exe | Out-Null } catch { Copy-Item $Exe $Alias }
    foreach ($old in $Exe, $Alias) { Remove-Item "$old.old" -Force -ErrorAction SilentlyContinue }
    Write-Output "Installed $(& $Exe --version) to $Exe (and ni.exe)"

    # On the PATH, at its end, in the registry's own value (REG_EXPAND_SZ, its %VARIABLES% kept), then announced
    $Key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    $UserPath = [string]$Key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if (-not (($UserPath -split ';') -contains $BinDir)) {
      $Key.SetValue('Path', ((@($UserPath.TrimEnd(';'), $BinDir) -ne '') -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
      try {
        Add-Type -Namespace Noshi -Name Env -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
'@
        $result = [UIntPtr]::Zero
        [void][Noshi.Env]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$result)
      } catch {
        Write-Output 'Note: open a new terminal (or sign out and in) for the PATH to include noshi.'
      }
      Write-Output "Added $BinDir to your PATH"
    }
    $Key.Close()
    if (-not (($env:Path -split ';') -contains $BinDir)) { $env:Path = "$env:Path;$BinDir" }
    $Found = (Get-Command noshi -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if ($Found -and $Found -ne $Exe) { Write-Output "Note: $Found comes first on your PATH; it isn't this noshi. Use $Exe." }

    # The app, through its own installer: silent, for this user only
    if ($WantApp) {
      $Setup = "noshi-app-$Target-setup.exe"
      Get-Checked $Setup
      Test-Signed (Join-Path $Tmp $Setup)
      Write-Output 'Installing the noshi app (it closes if it is open)'
      $run = Start-Process -FilePath (Join-Path $Tmp $Setup) -ArgumentList '/S' -Wait -PassThru
      if ($run.ExitCode -ne 0) { Fail "the app's installer stopped (exit $($run.ExitCode))" }
      Write-Output 'Installed the noshi app: it is in the Start menu'
    }
  } finally {
    Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
  }

  Write-Output @'

Next, with play money on the playground:
  noshi --network playground wallet create      a wallet (you choose its passphrase; back up its phrase)
  noshi --network playground faucet             play coins
  noshi --network playground name register yourname.ltc
  noshi                                         noshi in your terminal, full screen
Let your agent use it (Claude Code, Claude Desktop, Cursor or Codex):
  noshi agents connect claude-code --write
'@
}
