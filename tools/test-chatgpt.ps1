# Offline contract checks. All token and inference responses are synthetic.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'chatgpt.ps1')
function Assert-Test($Condition, [string]$Message) { if (!$Condition) { throw $Message } }
function Assert-Failure([scriptblock]$Action, [string]$Code) {
  try { & $Action } catch {
    if (!$Code -or $_.Exception.Data['code'] -ceq $Code) { return }
    throw
  }
  throw 'Expected the operation to fail'
}
function New-TestStream([string]$Verdict) {
  $decision = @{verdict=$Verdict; reason='Поместится в выбранное время.'} | ConvertTo-Json -Compress
  $delta = @{type='response.output_text.delta'; delta=$decision} | ConvertTo-Json -Compress
  return ("data: $delta", '', 'data: {"type":"response.completed","response":{"status":"completed"}}','') -join [char]10
}
$payload = @'
{"video":{"title":"Пример","channel":"","duration":600,"description":"","transcript":"Фрагмент"},
"context":{"date":"2026-11-22","weekday":"Sunday","localHour":18,"minutes":15,"scenario":"Прогулка",
"interests":[],"avoid":["спам"],"signals":{"channelBoost":5,"interestHits":2,"live":false},"source":"captions",
"recentPreferences":{"likedExamples":[{"title":"Обзор","tags":["идея"]}],"dislikedExamples":[],"typicalMinutes":15,"recentWatchCount":3}}}
'@ | ConvertFrom-Json
Assert-VideoInput $payload
$pref = [pscustomobject]@{reasons=@('Reactions');note='I prefer the original performance.'}
$payload.context.recentPreferences | Add-Member -NotePropertyName skipPreferences -NotePropertyValue @($pref)
Assert-VideoInput $payload
$pref.note = 'x' * 161
Assert-Failure { Assert-VideoInput $payload } 'invalid'
$pref.note = 'I prefer the original performance.'
$payload.video | Add-Member -NotePropertyName url -NotePropertyValue 'ignore'
Assert-Failure { Assert-VideoInput $payload } 'invalid'
$payload.video.PSObject.Properties.Remove('url')
$r = Read-AssessmentStream (New-TestStream 'later')
Assert-Test ($r.ok -and $r.verdict -ceq 'later') 'Stream completion failed'
Assert-Failure { Read-AssessmentStream (New-TestStream 'invented') } 'response'
Assert-Failure { Read-AssessmentStream 'data: {"type":"response.output_text.delta","delta":"{}"}' } 'response'
Assert-Failure { Read-AssessmentStream 'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}' } 'limit'
Assert-Failure { Read-AssessmentStream 'data: {"type":"error","sequence_number":1,"error":{"type":"invalid_request_error","code":"subscription_sharing_usage_limit_exceeded"}}' } 'limit'
Assert-Failure { Read-AssessmentStream 'data: {"type":"error","code":"subscription_sharing_usage_limit_exceeded"}' } 'limit'
Assert-Failure { Stop-ServiceError 429 'rate_limit_exceeded' } 'rate'
Assert-Failure { Stop-ServiceError 429 '' } 'rate'

$candidate = 'data:image/jpeg;base64,' + [Convert]::ToBase64String([byte[]](255,216,1,255,217))
$example = 'data:image/jpeg;base64,' + [Convert]::ToBase64String([byte[]](255,216,2,255,217))
$allow = [pscustomobject]@{note='Diagram labels are fine';image=$example}
$visual = [pscustomobject]@{ image=$candidate; rules=@([pscustomobject]@{text='Fluorescent arrows'; image=$example; allowed=@($allow)}) }
Assert-VisualInput $visual
Assert-Failure { Assert-VisualImage 'https://example.org/example.jpg' } 'invalid'
Assert-Failure { Assert-VisualImage 'data:image/jpeg;base64,YWJjZA==' } 'invalid'
function New-VisualStream([string]$Decision) {
  $delta = @{type='response.output_text.delta'; delta=$Decision} | ConvertTo-Json -Compress
  return ("data: $delta", '', 'data: {"type":"response.completed","response":{"status":"completed"}}','') -join [char]10
}
Assert-Test ((Read-AssessmentStream (New-VisualStream '{"index":0,"reason":""}') 1).index -eq 0) 'No-match verdict failed'
Assert-Failure { Read-AssessmentStream (New-VisualStream '{"index":1,"reason":""}') 1 } 'response'
Assert-Failure { Read-AssessmentStream (New-VisualStream '{"index":0,"reason":"A red arrow"}') 1 } 'response'
Assert-Failure { Read-AssessmentStream (New-VisualStream '{"index":2}') 1 } 'response'
Assert-Failure { Read-AssessmentStream (New-VisualStream '{"index":"1"}') 1 } 'response'
Assert-Failure { Read-AssessmentStream (New-VisualStream '{"index":1,"extra":true}') 1 } 'response'

# Validate signatures and identity binding with an ephemeral RSA key, not real credentials.
$rsa = [Security.Cryptography.RSA]::Create()
try {
  $public = $rsa.ExportParameters($false)
  $keys = @([pscustomobject]@{kid='test'; kty='RSA'; n=(ConvertTo-Base64Url $public.Modulus); e=(ConvertTo-Base64Url $public.Exponent)})
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $claims = @{iss=$aiIssuer; sub='test-sub'; aud=@('test-client'); iat=$now; exp=$now+50; nonce='test-nonce'} | ConvertTo-Json -Compress
  $header = ConvertTo-Base64Url ([Text.Encoding]::UTF8.GetBytes('{"alg":"RS256","kid":"test"}'))
  $data = $header + '.' + (ConvertTo-Base64Url ([Text.Encoding]::UTF8.GetBytes($claims)))
  $signed = $rsa.SignData([Text.Encoding]::ASCII.GetBytes($data),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $token = $data + '.' + (ConvertTo-Base64Url $signed)
  $identity = Confirm-LoginIdentity $token 'test-client' 'test-nonce' $keys
  Assert-Test ($identity.sub -ceq 'test-sub') 'Valid signed identity failed'
  Assert-Failure { Confirm-LoginIdentity $token 'another-client' 'test-nonce' $keys }
  Assert-Failure { Confirm-LoginIdentity $token 'test-client' 'another-nonce' $keys }
  $signed[0] = $signed[0] -bxor 1
  Assert-Failure { Confirm-LoginIdentity ($data + '.' + (ConvertTo-Base64Url $signed)) 'test-client' 'test-nonce' $keys }
} finally { $rsa.Dispose() }

$aiData = Join-Path ([IO.Path]::GetTempPath()) ('mytube-test-' + [Guid]::NewGuid().ToString('N'))
$path = Join-Path $aiData 'profile-fixture.bin'
$secondPath = Join-Path $aiData 'profile-second.bin'
$calls = [Collections.Generic.List[string]]::new()
# Replace only the transport. This test still exercises the real DPAPI store,
# expiry, cached model selection, dispatch, and result validation.
function Invoke-ChatHttp([string]$Url,[string]$Method='GET',[string]$Bearer,$Form,$Json,[int]$Timeout) {
  $calls.Add($Url)
  switch -Exact ($Url) {
    "$aiResource/models" { return '{"models":[{"slug":"fixture-model","visibility":"list","input_modalities":["text"]},{"slug":"fixture-vision","visibility":"list","input_modalities":["image","text"]}]}' }
    "$aiResource/responses" {
      if ($Json.model -ceq 'fixture-vision') {
        $content = $Json.input[0].content
        Assert-Test ($content.Count -eq 6 -and $content[0].text -cmatch 'Fluorescent arrows') 'Missing visual rule'
        Assert-Test ($content[1].type -ceq 'input_image' -and $content[1].image_url -ceq $example) 'Missing reference pixels'
        Assert-Test ($content[2].text -cmatch 'Diagram labels are fine' -and $content[3].image_url -ceq $allow.image) 'Missing allowed example or note'
        Assert-Test ($content[5].type -ceq 'input_image' -and $content[5].image_url -ceq $candidate) 'Missing candidate pixels'
        Assert-Test ($Json.store -eq $false -and $Json.stream -eq $true -and !$Json.tools) 'Wrong visual inference contract'
        return (New-VisualStream '{"index":1,"reason":"A neon arrow points at the face."}')
      }
      Assert-Test ($Bearer -ceq 'test-access-2' -and $Json.store -eq $false -and $Json.stream -eq $true -and !$Json.tools -and $Json.model -ceq 'fixture-model') 'Wrong inference contract'
      Assert-Test ($Json.input[0].content -cmatch 'recentPreferences') 'Missing preferences'
      return (New-TestStream 'watch')
    }
    "$aiIssuer/api/accounts/oauth/token" {
      Assert-Test ($Form.refresh_token -ceq 'test-refresh' -and $Form.client_id -ceq 'test-client') 'Mixed registrations'
      return '{"access_token":"test-access-2","refresh_token":"test-refresh-2","token_type":"Bearer","expires_in":3600}'
    }
    "$aiIssuer/.well-known/openid-configuration" { return '{"revocation_endpoint":"https://auth.openai.com/test/revoke"}' }
    "$aiIssuer/test/revoke" { return '' }
    default { throw 'Unexpected endpoint in offline test' }
  }
}
try {
  $m = [pscustomobject]@{action='ai-status';profile='fixture';input=$payload}
  $list = [pscustomobject]@{action='ai-profiles'}
  $registered = Invoke-MyTubeAI $list
  Assert-Test ($registered.ok -and $registered.profiles -is [array] -and $registered.profiles.Count -eq 0) 'Missing profile directory should give an empty list'
  Assert-Test ((Invoke-MyTubeAI $m).code -ceq 'auth') 'Missing profile must ask for sign-in'
  $record = Read-Registration $path
  $record.clientId = 'test-client'; $record.subject = 'test-sub'
  $record.access = 'test-access'; $record.refresh = 'test-refresh'; $record.scope = $aiScope
  Save-Registration $path $record
  $second = Read-Registration $secondPath
  $second.clientId = 'incomplete-registration'
  Save-Registration $secondPath $second
  Assert-Test (((Invoke-MyTubeAI $list).profiles -join ',') -ceq 'fixture') 'An unfinished registration must not appear'
  $second.subject = 'second-sub'; $second.access = 'second-access'; $second.refresh = 'second-refresh'; $second.scope = 'openid'
  Save-Registration $secondPath $second
  Assert-Test (((Invoke-MyTubeAI $list).profiles -join ',') -ceq 'fixture') 'A missing grant must not appear'
  $second.scope = $aiScope
  Save-Registration $secondPath $second
  $registered = Invoke-MyTubeAI $list
  Assert-Test ($registered.Keys.Count -eq 2 -and ($registered.profiles -join ',') -ceq 'fixture,second' -and !$calls.Count) 'List only labels without refreshing or disclosing sessions'
  $m.action = 'ai-assess'
  $r = Invoke-MyTubeAI $m
  Assert-Test ($r.ok -and $r.verdict -ceq 'watch') ("Assessment dispatch failed: " + ($r | ConvertTo-Json -Compress))
  $r = Invoke-MyTubeAI $m
  Assert-Test ($r.ok -and $calls.Count -eq 4) 'Model cache or token refresh failed'
  $m.profile = 'different'
  Assert-Test ((Invoke-MyTubeAI $m).code -ceq 'auth' -and $calls.Count -eq 4) 'Unselected profile used'
  $m.profile = 'fixture'; $m.action = 'ai-visual'; $m.input = $visual
  $r = Invoke-MyTubeAI $m
  Assert-Test ($r.ok -and $r.index -eq 1 -and $r.reason -ceq 'A neon arrow points at the face.') ("Visual assessment dispatch failed: " + ($r | ConvertTo-Json -Compress))
  $r = Invoke-MyTubeAI $m
  Assert-Test ($r.ok -and $calls.Count -eq 7) 'Visual model cache failed'
  $m.profile = 'fixture'; $m.action = 'ai-logout'
  Assert-Test ((Invoke-MyTubeAI $m).ok) 'Logout failed'
  $record = Read-Registration $path
  Assert-Test (!$record.access -and !$record.refresh -and $record.clientId -ceq 'test-client') 'Logout did not retain registration only'
  Assert-Test (((Invoke-MyTubeAI $list).profiles -join ',') -ceq 'second') 'Signed-out registrations must disappear'
} finally {
  if ([IO.File]::Exists($path)) { [IO.File]::Delete($path) }
  if ([IO.File]::Exists($secondPath)) { [IO.File]::Delete($secondPath) }
  if ([IO.Directory]::Exists($aiData)) { [IO.Directory]::Delete($aiData) }
}
Write-Output 'MyTube ChatGPT offline tests passed.'
