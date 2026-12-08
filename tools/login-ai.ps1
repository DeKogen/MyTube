param([string]$Profile = 'default')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'chatgpt.ps1')
$result = Invoke-MyTubeAI ([pscustomobject]@{action='ai-login'; profile=$Profile})
if (!$result.ok) { Write-Error $result.error; exit 1 }
Write-Host "MyTube profile '$Profile' connected."
