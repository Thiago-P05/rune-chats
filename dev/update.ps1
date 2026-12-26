<#
.SYNOPSIS
  Installs or updates a zip copy of the Side chat plugin from its GitHub releases.

.DESCRIPTION
  For zip installs only. Rune does not update plugins; it only updates the app. This script downloads the latest
  release asset (sidechat-<version>.zip), backs up the installed folder, and replaces it. The dock's chat and its
  width live in the plugin data folder, outside the plugin folder, so they are never touched.

  It refuses to replace a junction or reparse point (the development setup); update that checkout with git instead.
  It also refuses to run while Side chat is installed as an opencode package (opencode plugin add), because a zip
  copy next to the package is a second plugin with the same ID: update the package with opencode plugin update.

.PARAMETER PluginsDir
  The Rune plugins folder. Default: %APPDATA%\rune-opencode\plugins

.PARAMETER Repo
  GitHub repository. Default: anak1n-twelf/rune-sidechat

.PARAMETER Check
  Only print the installed and latest versions. Reports a package install instead of updating.

.PARAMETER Force
  Replace even when the installed version looks current. Never replaces a junction, reparse point or package install.

.EXAMPLE
  pwsh dev/update.ps1 -Check

.EXAMPLE
  pwsh dev/update.ps1
#>
param(
  [string]$PluginsDir = "$env:APPDATA\rune-opencode\plugins",
  [string]$Repo = "anak1n-twelf/rune-sidechat",
  [switch]$Check,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$target = Join-Path $PluginsDir "sidechat"
$headers = @{ "User-Agent" = "rune-sidechat-updater"; "Accept" = "application/vnd.github+json" }

function Get-InstalledVersion {
  $manifest = Join-Path $target "plugin.toml"
  if (-not (Test-Path $manifest)) { return $null }
  $m = Select-String -Path $manifest -Pattern '^\s*version\s*=\s*"([^"]+)"' | Select-Object -First 1
  if ($m) { return $m.Matches[0].Groups[1].Value }
  return "unknown"
}

# An opencode package install lives in OpenCode's cache, not in $PluginsDir. Its global config entry is the
# reliable sign that it is active: a zip copy next to it would be a duplicate plugin ID.
function Remove-JsonComments {
  param([string]$Text)
  $sb = New-Object System.Text.StringBuilder
  $inString = $false
  $escape = $false
  $i = 0
  while ($i -lt $Text.Length) {
    $c = $Text[$i]
    if ($inString) {
      [void]$sb.Append($c)
      if ($escape) { $escape = $false }
      elseif ($c -eq '\') { $escape = $true }
      elseif ($c -eq '"') { $inString = $false }
      $i++
      continue
    }
    if ($c -eq '"') { $inString = $true; [void]$sb.Append($c); $i++; continue }
    if ($c -eq '/' -and $i + 1 -lt $Text.Length) {
      $next = $Text[$i + 1]
      if ($next -eq '/') {
        $i += 2
        while ($i -lt $Text.Length -and $Text[$i] -ne "`n" -and $Text[$i] -ne "`r") { $i++ }
        continue
      }
      if ($next -eq '*') {
        $i += 2
        while ($i + 1 -lt $Text.Length -and -not ($Text[$i] -eq '*' -and $Text[$i + 1] -eq '/')) { $i++ }
        $i += 2
        continue
      }
    }
    [void]$sb.Append($c)
    $i++
  }
  return $sb.ToString()
}

# Only an active package spec counts: github:/git+ pointing at rune-sidechat, or the package name itself.
# Local folder paths and commented-out lines do not block the zip updater.
function Test-PackageEntry {
  param([string]$Entry)
  $value = $Entry.Trim()
  if ($value -match '^github:(?:[^#?]*/)?rune-sidechat(?:[#?].*)?$') { return $true }
  if ($value -match '^git\+[^#?]*/rune-sidechat(?:\.git)?(?:[#?].*)?$') { return $true }
  if ($value -match '^rune-sidechat(?:@[^/]+)?$') { return $true }
  return $false
}

function Get-PackageConfig {
  $configDir = if ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME "opencode" } else { Join-Path $env:USERPROFILE ".config\opencode" }
  foreach ($name in @("opencode.jsonc", "opencode.json")) {
    $file = Join-Path $configDir $name
    if (Test-Path $file) {
      $text = Get-Content $file -Raw -ErrorAction SilentlyContinue
      if (-not $text) { continue }
      $clean = Remove-JsonComments $text
      $array = [regex]::Match($clean, '(?s)"plugins?"\s*:\s*\[(.*?)\]')
      if (-not $array.Success) { continue }
      $entries = [regex]::Matches($array.Groups[1].Value, '"((?:\\.|[^"\\])*)"')
      foreach ($entry in $entries) {
        $raw = $entry.Groups[1].Value
        try { $value = [regex]::Unescape($raw) } catch { $value = $raw }
        if (Test-PackageEntry $value) { return $file }
      }
    }
  }
  return $null
}

$packageConfig = Get-PackageConfig
if ($packageConfig) {
  $msg = "Side chat is installed as an opencode package (listed in $packageConfig). This script only updates zip installs under $PluginsDir; a zip copy next to the package would be a duplicate plugin ID. Use 'opencode plugin update' for the package, or remove it first with 'opencode plugin remove github:anak1n-twelf/rune-sidechat#main'."
  if ($Check) {
    Write-Host $msg
    return
  }
  throw $msg
}

if (Test-Path $target) {
  $item = Get-Item $target -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "$target is a junction or reparse point (development setup). Update that checkout with git instead; this script never replaces it."
  }
}

Write-Host "Querying https://github.com/$Repo/releases/latest ..."
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers $headers
$asset = $release.assets | Where-Object { $_.name -match '^sidechat-.*\.zip$' } | Select-Object -First 1
if (-not $asset) { throw "The latest release ($($release.tag_name)) has no sidechat-*.zip asset." }

$installed = Get-InstalledVersion
Write-Host "Installed: $(if ($installed) { $installed } else { 'none' })"
Write-Host "Latest:    $($release.tag_name)  ($($asset.name), $([math]::Round($asset.size / 1KB)) KB)"

if ($Check) { return }

if ($installed -eq $release.tag_name.TrimStart("v") -and -not $Force) {
  Write-Host "Already up to date. Use -Force to reinstall."
  return
}

$tmp = Join-Path $env:TEMP ("rune-sidechat-update-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force $tmp | Out-Null
$zip = Join-Path $tmp $asset.name
Write-Host "Downloading $($release.tag_name) ..."
Invoke-WebRequest -Uri $asset.browser_download_url -Headers @{ "User-Agent" = "rune-sidechat-updater" } -OutFile $zip
if ($asset.digest -and $asset.digest -match '^sha256:([0-9a-fA-F]{64})$') {
  $expected = $Matches[1].ToLowerInvariant()
  $actual = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    throw "SHA-256 mismatch for $($asset.name): expected $expected, got $actual."
  }
  Write-Host "Verified SHA-256: $actual"
}
Expand-Archive -Path $zip -DestinationPath $tmp -Force

$staged = Join-Path $tmp "sidechat"
if (-not (Test-Path (Join-Path $staged "plugin.toml"))) { throw "The release does not contain sidechat/plugin.toml." }
if (-not (Test-Path (Join-Path $staged "init.js"))) { throw "The release does not contain sidechat/init.js." }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backups = Join-Path (Split-Path $PluginsDir -Parent) "plugin-backups"
if (Test-Path $target) {
  New-Item -ItemType Directory -Force $backups | Out-Null
  $backup = Join-Path $backups ("sidechat-" + $stamp)
  Copy-Item $target $backup -Recurse -Force
  Write-Host "Backup: $backup"
  Remove-Item $target -Recurse -Force
}

New-Item -ItemType Directory -Force $PluginsDir | Out-Null
Move-Item $staged $target
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Installed $($release.tag_name) at $target"
Write-Host "Reload it in Rune: Settings > Extensions > Plugins > Side chat > Reload, or restart Rune."
Write-Host "The dock state in the plugin data folder was not touched."
