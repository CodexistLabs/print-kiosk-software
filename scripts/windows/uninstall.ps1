<#
.SYNOPSIS
  Removes the Instant Print Kiosk task and firewall rule.

.DESCRIPTION
  Photos, orders, backups and the certificate in the data folder are KEPT unless you pass -RemoveData.
  Removing data deletes customer details and photos permanently, so check with the shop owner first.

  Codexist Labs, support@codexist.co.za
#>
#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
param(
  [string]$DataRoot = 'C:\Kiosk',
  [switch]$RemoveData
)
$ErrorActionPreference = 'Stop'
$TaskName = 'Instant Print Kiosk'

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Removed task '$TaskName'"
}
Get-NetFirewallRule -DisplayName $TaskName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-ChildItem Cert:\LocalMachine\Root, Cert:\LocalMachine\My | Where-Object { $_.Subject -like 'CN=Instant Print Kiosk Root CA*' } | Remove-Item -Force

if ($RemoveData -and $PSCmdlet.ShouldProcess($DataRoot, 'Permanently delete all kiosk data, photos, orders and backups')) {
  Remove-Item -Recurse -Force -Path $DataRoot
  Write-Host "Deleted $DataRoot"
} else {
  Write-Host "Data kept in $DataRoot"
}
