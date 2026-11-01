# One-time setup on a machine where the repo is loaded as an unpacked extension.
#   powershell -ExecutionPolicy Bypass -File tools\install.ps1            # protocol handler only
#   powershell -ExecutionPolicy Bypass -File tools\install.ps1 -AutoPull  # plus pull at logon / unlock / daily
#
# Registers the mytube:// protocol (current user, no admin): the "Check for updates" button
# in the options page opens mytube://pull, which runs tools\pull.vbs.
param([switch]$AutoPull)

$repo = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $PSScriptRoot 'pull.vbs'

$key = 'HKCU:\Software\Classes\mytube'
New-Item -Path "$key\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path $key -Name '(default)' -Value 'URL:MyTube update'
Set-ItemProperty -Path $key -Name 'URL Protocol' -Value ''
Set-ItemProperty -Path "$key\shell\open\command" -Name '(default)' -Value "wscript.exe `"$vbs`" `"%1`""
Write-Host "mytube:// handler registered -> $vbs"

if ($AutoPull) {
  $user = "$env:USERDOMAIN\$env:USERNAME"
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
  $logon = New-ScheduledTaskTrigger -AtLogOn -User $user
  $logon.Delay = 'PT1M'
  $daily = New-ScheduledTaskTrigger -Daily -At 12:00
  $unlock = New-CimInstance -ClassName MSFT_TaskSessionStateChangeTrigger -Namespace Root/Microsoft/Windows/TaskScheduler -ClientOnly `
    -Property @{ Enabled = $true; StateChange = 8; UserId = $user }   # 8 = session unlock
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName 'MyTube pull' -Action $action -Trigger @($logon, $unlock, $daily) -Settings $settings -Force | Out-Null
  Write-Host "Task 'MyTube pull' registered: git pull at logon, on unlock and daily"
}
