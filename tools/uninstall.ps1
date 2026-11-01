# Removes everything install.ps1 created (and the old mytube:// handler).
foreach ($vendor in 'Google\Chrome', 'Chromium', 'Vivaldi') {
  Remove-Item -Path "HKCU:\Software\$vendor\NativeMessagingHosts\com.mytube.pull" -Recurse -Force -ErrorAction SilentlyContinue
}
Remove-Item -Path 'HKCU:\Software\Classes\mytube' -Recurse -Force -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName 'MyTube pull' -Confirm:$false -ErrorAction SilentlyContinue
Write-Host 'Native host, mytube:// handler and task removed'
