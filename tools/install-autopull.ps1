# Registers a scheduled task that pulls this repo every 10 minutes.
# The extension reloads itself when the manifest version on disk changes.
# Run once on each machine: powershell -ExecutionPolicy Bypass -File tools\install-autopull.ps1
$repo = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $PSScriptRoot 'pull.vbs'
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 10)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'MyTube pull' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Task 'MyTube pull' registered: git pull every 10 minutes in $repo"
