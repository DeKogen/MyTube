# Removes the scheduled task created by install-autopull.ps1.
Unregister-ScheduledTask -TaskName 'MyTube pull' -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "Task 'MyTube pull' removed"
