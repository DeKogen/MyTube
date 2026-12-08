# One-time setup on a machine where the repo is loaded as an unpacked extension.
#   powershell -ExecutionPolicy Bypass -File tools\install.ps1
#   powershell -ExecutionPolicy Bypass -File tools\install.ps1 -ExtensionId <id>   # if the computed id is wrong
#   powershell -ExecutionPolicy Bypass -File tools\install.ps1 -AutoPull           # plus pull at logon / unlock / daily
#
# Registers the native messaging host for updates and ChatGPT (current user, no admin).
# The extension id is shown on the options page.
param([string]$ExtensionId, [switch]$AutoPull)

$repo = Split-Path -Parent $PSScriptRoot

if (-not $ExtensionId) {
  # Chromium derives an unpacked extension's id from the absolute path as a UTF-16 string:
  # sha256 -> first 32 hex chars -> 0-9a-f mapped to a-p. Case must match the loaded path.
  $bytes = [Text.Encoding]::Unicode.GetBytes($repo)
  $hash = [Security.Cryptography.SHA256]::Create().ComputeHash($bytes)
  $hex = -join ($hash[0..15] | ForEach-Object { $_.ToString('x2') })
  $ExtensionId = -join ($hex.ToCharArray() | ForEach-Object { [char]([int][char]'a' + [Convert]::ToInt32([string]$_, 16)) })
}

$manifest = Join-Path $PSScriptRoot 'com.mytube.pull.json'
$hostManifest = @{
  name = 'com.mytube.pull'
  description = 'MyTube updates and ChatGPT recommendations'
  path = (Join-Path $PSScriptRoot 'host.cmd')
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
[IO.File]::WriteAllText($manifest, ($hostManifest | ConvertTo-Json), [Text.UTF8Encoding]::new($false))

foreach ($vendor in 'Google\Chrome', 'Chromium', 'Vivaldi') {
  $key = "HKCU:\Software\$vendor\NativeMessagingHosts\com.mytube.pull"
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name '(default)' -Value $manifest
}
Write-Host "Native host registered for extension id $ExtensionId"
Write-Host "If the options page shows a different id, rerun with -ExtensionId <id>."

if ($AutoPull) {
  if (!(Test-Path -LiteralPath (Join-Path $repo '.git'))) {
    Write-Host 'Automatic Git updates require a Git checkout. Update this installation with a release ZIP.'
    return
  }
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
  Write-Host "Task 'MyTube pull' registered: git pull at logon, on unlock and daily"
}
