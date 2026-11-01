# Registers a scheduled task that pulls this repo on events, not on a timer:
# at logon, on session unlock, and once a day as a fallback.
# The extension reloads itself when the manifest version on disk changes.
# Run once on each machine: powershell -ExecutionPolicy Bypass -File tools\install-autopull.ps1
$repo = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $PSScriptRoot 'pull.vbs'
$user = "$env:USERDOMAIN\$env:USERNAME"

$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
$logon = New-ScheduledTaskTrigger -AtLogOn -User $user
$logon.Delay = 'PT1M'
$daily = New-ScheduledTaskTrigger -Daily -At 12:00
$unlock = New-CimInstance -ClassName MSFT_TaskSessionStateChangeTrigger -Namespace Root/Microsoft/Windows/TaskScheduler -ClientOnly `
  -Property @{ Enabled = $true; StateChange = 8; UserId = $user }   # 8 = session unlock
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName 'MyTube pull' -Action $action -Trigger @($logon, $unlock, $daily) -Settings $settings -Force | Out-Null
Write-Host "Task 'MyTube pull' registered: git pull at logon, on unlock and daily in $repo"
