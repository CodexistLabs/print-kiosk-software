<#
.SYNOPSIS
  Installs the Instant Print Kiosk on its dedicated Windows 11 PC.

.DESCRIPTION
  Run once from an elevated PowerShell in the kiosk folder (re-running is safe):
    powershell -ExecutionPolicy Bypass -File .\scripts\windows\install.ps1

  It installs dependencies, creates the data folders, makes an HTTPS certificate for the shop network,
  writes the config, opens the port on private networks only, and registers a scheduled task that starts
  the kiosk at boot and restarts it if it stops.

  The kiosk runs as a normal Windows user (not SYSTEM) so it can reach the network share and the SAi
  hot folder with that user's permissions. Use a dedicated local or domain account with a password.

  Codexist Labs, support@codexist.co.za
#>
#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
  [string]$DataRoot = 'C:\Kiosk',
  [ValidateRange(1, 65535)][int]$Port = 8443,
  [System.Management.Automation.PSCredential]$ServiceCredential,
  [switch]$NoHttps
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$TaskName = 'Instant Print Kiosk'
$InstallDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$MinNode = [version]'22.16.0'

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }

# ---------- Node.js ----------
Step 'Checking Node.js'
$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js is not installed. Install Node.js 24 LTS from https://nodejs.org and run this again.' }
$nodeVersion = [version]((& $node.Source --version).TrimStart('v'))
if ($nodeVersion -lt $MinNode) { throw "Node.js $nodeVersion is too old. Install Node.js 24 LTS (at least $MinNode)." }
$npm = Join-Path (Split-Path $node.Source) 'npm.cmd'

Step 'Installing dependencies'
Push-Location $InstallDir
try {
  & $npm ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
} finally { Pop-Location }

# ---------- service account ----------
if (-not $ServiceCredential) {
  $ServiceCredential = Get-Credential -Message 'Windows account the kiosk runs as (needs access to the network share and SAi hot folder)'
}
$ServiceUser = $ServiceCredential.UserName

# ---------- folders ----------
Step "Creating folders in $DataRoot"
$dirs = @{
  Hot     = Join-Path $DataRoot 'HotFolder'
  Data    = Join-Path $DataRoot 'data'
  Tls     = Join-Path $DataRoot 'tls'
  Backups = Join-Path $DataRoot 'backups'
}
foreach ($d in $dirs.Values) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
# The service account may change data; nobody else but administrators needs to.
foreach ($d in @($dirs.Hot, $dirs.Data, $dirs.Backups)) {
  & icacls.exe $d /grant "${ServiceUser}:(OI)(CI)M" /T /Q | Out-Null
}
& icacls.exe $dirs.Tls /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "${ServiceUser}:(OI)(CI)R" /Q | Out-Null

# ---------- HTTPS certificate ----------
$pfxPath = Join-Path $dirs.Tls 'kiosk.pfx'
$caCerPath = Join-Path $dirs.Tls 'kiosk-root-ca.cer'
$passphrase = $null
if (-not $NoHttps) {
  if (Test-Path $pfxPath) {
    Step 'Keeping the existing HTTPS certificate'
  } else {
    Step 'Creating the HTTPS certificate for the shop network'
    $hostName = $env:COMPUTERNAME
    $ips = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress)
    $san = @("DNS=$hostName", 'DNS=localhost') + ($ips | ForEach-Object { "IPAddress=$_" })
    # A small private root CA. Install kiosk-root-ca.cer on the tablet so it trusts the kiosk.
    $root = New-SelfSignedCertificate -Subject "CN=Instant Print Kiosk Root CA ($hostName)" -CertStoreLocation 'Cert:\LocalMachine\My' `
      -KeyUsage CertSign, CRLSign, DigitalSignature -KeyExportPolicy NonExportable -KeyLength 3072 -HashAlgorithm SHA256 `
      -NotAfter (Get-Date).AddYears(10) -TextExtension @('2.5.29.19={critical}{text}ca=1&pathlength=0')
    $leaf = New-SelfSignedCertificate -Subject "CN=$hostName" -Signer $root -CertStoreLocation 'Cert:\LocalMachine\My' `
      -KeyExportPolicy Exportable -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(3) `
      -TextExtension @("2.5.29.17={text}$($san -join '&')", '2.5.29.37={text}1.3.6.1.5.5.7.3.1')
    $bytes = New-Object byte[] 24
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $passphrase = [Convert]::ToBase64String($bytes)
    $secure = ConvertTo-SecureString $passphrase -AsPlainText -Force
    Export-PfxCertificate -Cert $leaf -FilePath $pfxPath -Password $secure | Out-Null
    Export-Certificate -Cert $root -FilePath $caCerPath | Out-Null
    Import-Certificate -FilePath $caCerPath -CertStoreLocation 'Cert:\LocalMachine\Root' | Out-Null
    Remove-Item -Path "Cert:\LocalMachine\My\$($leaf.Thumbprint)" -Force
  }
}

# ---------- config and .env ----------
$configPath = Join-Path $InstallDir 'config\kiosk.config.json'
if (-not (Test-Path $configPath)) {
  Step 'Writing config\kiosk.config.json'
  $cfg = Get-Content (Join-Path $InstallDir 'config\kiosk.config.example.json') -Raw | ConvertFrom-Json
  $cfg.server.host = '0.0.0.0'
  $cfg.server.port = $Port
  $cfg.server.tls.pfxFile = if ($NoHttps) { '' } else { $pfxPath }
  $cfg.paths.hotFolder = $dirs.Hot
  $cfg.paths.dataDir = $dirs.Data
  $cfg.backup.dir = $dirs.Backups
  $cfg | ConvertTo-Json -Depth 10 | Set-Content -Path $configPath -Encoding UTF8
} else {
  Step 'Keeping the existing config\kiosk.config.json'
}

$envPath = Join-Path $InstallDir '.env'
if ($passphrase) {
  Step 'Saving the certificate passphrase to .env'
  $lines = @()
  if (Test-Path $envPath) { $lines = @(Get-Content $envPath | Where-Object { $_ -notmatch '^KIOSK_TLS_PASSPHRASE=' }) }
  $lines += "KIOSK_TLS_PASSPHRASE=$passphrase"
  Set-Content -Path $envPath -Value $lines -Encoding ASCII
}
if (Test-Path $envPath) {
  & icacls.exe $envPath /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' "${ServiceUser}:R" /Q | Out-Null
}

# ---------- firewall ----------
Step "Allowing port $Port on private networks only"
Get-NetFirewallRule -DisplayName $TaskName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $TaskName -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -Action Allow | Out-Null
$public = Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' }
if ($public) { Write-Warning "Network '$($public.Name)' is set to Public. Set the shop network to Private or the tablet cannot connect." }

# ---------- scheduled task ----------
Step "Registering the '$TaskName' task"
$action = New-ScheduledTaskAction -Execute $node.Source -Argument '--disable-warning=ExperimentalWarning src\index.js' -WorkingDirectory $InstallDir
$atBoot = New-ScheduledTaskTrigger -AtStartup
# Watchdog: every 5 minutes start the kiosk if it is not running (IgnoreNew stops duplicates).
$watchdog = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($atBoot, $watchdog) -Settings $settings `
  -User $ServiceUser -Password $ServiceCredential.GetNetworkCredential().Password -RunLevel Limited `
  -Description 'Instant Print Kiosk server (Codexist Labs)' | Out-Null
Start-ScheduledTask -TaskName $TaskName

$scheme = if ($NoHttps) { 'http' } else { 'https' }
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
Write-Host "  Admin (this PC only for first setup): ${scheme}://localhost:$Port/admin"
Write-Host "  Client screen:                        ${scheme}://$($env:COMPUTERNAME):$Port/"
if (-not $NoHttps) { Write-Host "  Install $caCerPath on the tablet as a CA certificate so it trusts the kiosk." }
Write-Host "  Logs: $(Join-Path $dirs.Data 'logs')"
