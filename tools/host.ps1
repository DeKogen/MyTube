# Native messaging host: reads one message from the extension, runs git pull in the repo,
# replies with { code, output, version }. Launched by host.cmd (registered by install.ps1).
$in = [Console]::OpenStandardInput()
$out = [Console]::OpenStandardOutput()

$lenBuf = New-Object byte[] 4
[void]$in.Read($lenBuf, 0, 4)
$len = [BitConverter]::ToInt32($lenBuf, 0)
$buf = New-Object byte[] $len
$read = 0
while ($read -lt $len) {
  $n = $in.Read($buf, $read, $len - $read)
  if ($n -le 0) { break }
  $read += $n
}

$repo = Split-Path -Parent $PSScriptRoot
$output = cmd /c "git -C ""$repo"" pull --ff-only 2>&1" | Out-String
$code = $LASTEXITCODE
$version = ''
try { $version = (Get-Content (Join-Path $repo 'manifest.json') -Raw | ConvertFrom-Json).version } catch {}

$reply = @{ code = $code; output = $output.Trim(); version = $version } | ConvertTo-Json -Compress
$bytes = [Text.Encoding]::UTF8.GetBytes($reply)
$out.Write([BitConverter]::GetBytes($bytes.Length), 0, 4)
$out.Write($bytes, 0, $bytes.Length)
$out.Flush()
