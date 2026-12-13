<#
.SYNOPSIS
  Starts Microsoft Edge full screen on the client screen when this Windows user signs in.

.DESCRIPTION
  For a touch monitor on the kiosk PC. Run as the Windows user that is signed in on the client screen
  (not as administrator). For a fully locked-down screen use Windows Assigned Access instead
  (Settings > Accounts > Other users > Kiosk), see docs/DEPLOYMENT.md.

  Codexist Labs, support@codexist.co.za
#>
#Requires -Version 5.1
[CmdletBinding()]
param(
  [string]$Url = 'https://localhost:8443/',
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
if ($Url -notmatch '^https?://[A-Za-z0-9.\-]+(:\d{1,5})?/') { throw 'Url must look like https://localhost:8443/' }

$startup = [Environment]::GetFolderPath('Startup')
$link = Join-Path $startup 'Instant Print Kiosk.lnk'
if ($Remove) {
  Remove-Item $link -ErrorAction SilentlyContinue
  Write-Host 'Removed the start-up shortcut'
  return
}

$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge was not found' }

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $edge
$shortcut.Arguments = "--kiosk $Url --edge-kiosk-type=fullscreen --no-first-run"
$shortcut.Save()
Write-Host "Edge will open $Url full screen at sign-in. Close it with Alt+F4."
