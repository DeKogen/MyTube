# Removes the mytube:// handler and the scheduled task created by install.ps1.
Remove-Item -Path 'HKCU:\Software\Classes\mytube' -Recurse -Force -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName 'MyTube pull' -Confirm:$false -ErrorAction SilentlyContinue
Write-Host 'mytube:// handler and task removed'
