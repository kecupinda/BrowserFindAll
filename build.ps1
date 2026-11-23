#Requires -Version 5.1
<#
  Builds installable folders and ZIPs for Brave/Chrome and Firefox.

    .\build.ps1

  Output:
    dist\brave\            -> load unpacked in Brave/Chrome (brave://extensions)
    dist\firefox\          -> load temporary add-on in Firefox (about:debugging)
    dist\find-all-*.zip    -> packages for distribution
#>
[CmdletBinding()]
param(
  [switch]$NoZip
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $root 'src'
$manifests = Join-Path $root 'manifests'
$dist = Join-Path $root 'dist'

if (-not (Test-Path $src)) {
  throw "Source folder not found: $src"
}

# Creates a standards-compliant ZIP with forward-slash entry names. Compress-Archive
# on Windows PowerShell 5.1 stores backslashes, which Firefox rejects for _locales.
function New-ForwardSlashZip {
  param(
    [Parameter(Mandatory = $true)][string]$Source,
    [Parameter(Mandatory = $true)][string]$Destination
  )
  if (Test-Path $Destination) {
    Remove-Item $Destination -Force
  }
  $zip = [System.IO.Compression.ZipFile]::Open($Destination, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    Get-ChildItem -Path $Source -Recurse -File | ForEach-Object {
      $relative = $_.FullName.Substring($Source.Length + 1).Replace('\', '/')
      [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $zip, $_.FullName, $relative, [System.IO.Compression.CompressionLevel]::Optimal
      )
    }
  } finally {
    $zip.Dispose()
  }
}

$chromeManifest = Get-Content (Join-Path $manifests 'chrome.json') -Raw | ConvertFrom-Json
$version = $chromeManifest.version

Write-Host "Building Find All $version" -ForegroundColor Cyan

if (Test-Path $dist) {
  Remove-Item $dist -Recurse -Force
}
New-Item -ItemType Directory -Path $dist | Out-Null

$targets = @(
  @{ Name = 'brave';   Manifest = 'chrome.json';  Zip = "find-all-panel-brave-v$version.zip" },
  @{ Name = 'firefox'; Manifest = 'firefox.json'; Zip = "find-all-panel-firefox-v$version.zip" }
)

foreach ($target in $targets) {
  $out = Join-Path $dist $target.Name
  New-Item -ItemType Directory -Path $out | Out-Null

  Copy-Item -Path (Join-Path $src '*') -Destination $out -Recurse -Force
  Copy-Item -Path (Join-Path $manifests $target.Manifest) -Destination (Join-Path $out 'manifest.json') -Force

  Write-Host "  $($target.Name): $out"

  if (-not $NoZip) {
    $zipPath = Join-Path $dist $target.Zip
    New-ForwardSlashZip -Source $out -Destination $zipPath
    Write-Host "  zip:      $zipPath"
    if ($target.Name -eq 'firefox') {
      $xpiPath = [System.IO.Path]::ChangeExtension($zipPath, '.xpi')
      Copy-Item -Path $zipPath -Destination $xpiPath -Force
      Write-Host "  xpi:      $xpiPath"
    }
  }
}

Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
Write-Host 'Brave/Chrome: brave://extensions -> Developer mode -> Load unpacked -> dist\brave'
Write-Host "Firefox:      about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> dist\firefox\manifest.json"
Write-Host "              or dist\find-all-panel-firefox-v$version.xpi"
