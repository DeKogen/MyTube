# Chromium native messaging uses a four-byte length followed by UTF-8 JSON.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$reader = [IO.BinaryReader]::new([Console]::OpenStandardInput())
$writer = [IO.BinaryWriter]::new([Console]::OpenStandardOutput())
try {
  $size = $reader.ReadUInt32()
  # One candidate and up to four 256 KiB JPEG examples, encoded as base64.
  if ($size -lt 2 -or $size -gt 2MB) { throw 'Invalid message length' }
  $bytes = $reader.ReadBytes([int]$size)
  if ($bytes.Length -ne $size) { throw 'Incomplete message' }
  $message = [Text.UTF8Encoding]::new($false, $true).GetString($bytes) | ConvertFrom-Json
  if ($message.action -ceq 'pull') {
    $repo = Split-Path -Parent $PSScriptRoot
    if (Test-Path -LiteralPath (Join-Path $repo '.git')) {
      # Git progress on stderr is normal; keep the existing update reply format.
      $ErrorActionPreference = 'Continue'
      $output = (& git -C $repo pull --ff-only 2>&1 | Out-String).Trim()
      $code = $LASTEXITCODE
    } else {
      $output = 'Download the latest MyTube release, extract it over this folder and reload the extension.'
      $code = 1
    }
    $version = (Get-Content -LiteralPath (Join-Path $repo 'manifest.json') -Raw | ConvertFrom-Json).version
    $reply = @{code=$code; output=$output; version=$version}
  } elseif ($message.action -cin @('ai-profiles','ai-status','ai-login','ai-logout','ai-assess','ai-visual')) {
    . (Join-Path $PSScriptRoot 'chatgpt.ps1')
    $reply = Invoke-MyTubeAI $message
  } else {
    $reply = @{ok=$false; code='invalid'; error='Unknown MyTube action.'}
  }
} catch {
  $reply = @{ok=$false; code='invalid'; error='Invalid or incomplete MyTube request.'}
}
$bytes = [Text.Encoding]::UTF8.GetBytes(($reply | ConvertTo-Json -Depth 5 -Compress))
$writer.Write([uint32]$bytes.Length)
$writer.Write($bytes)
$writer.Flush()
