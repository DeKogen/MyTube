# Sign in with ChatGPT for local applications. Every request uses the selected
# MyTube registration and its granted OAuth scopes: no API key or browser cookies.
# https://developers.openai.com/siwc/token-sharing-open-source
Add-Type -AssemblyName System.Net.Http
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Web
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$aiIssuer = 'https://auth.openai.com'
$aiResource = 'https://api.openai.com/v1'
$aiScope = 'chatgpt.tokens.use.direct'
$aiData = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'MyTube\ChatGPT'

function Stop-AI([string]$Code, [string]$Message, [long]$RetryAt = 0) {
  $errorObject = [InvalidOperationException]::new($Message)
  $errorObject.Data['code'] = $Code
  if ($RetryAt -gt 0) { $errorObject.Data['retryAt'] = $RetryAt }
  throw $errorObject
}
function Write-AtomicFile([string]$Path, [byte[]]$Bytes) {
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))
  $temp = "$Path.$([Guid]::NewGuid().ToString('N')).tmp"
  try {
    [IO.File]::WriteAllBytes($temp, $Bytes)
    if ([IO.File]::Exists($Path)) { [IO.File]::Replace($temp, $Path, [NullString]::Value) }
    else { [IO.File]::Move($temp, $Path) }
  } finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
  }
}
function Read-Registration([string]$Path) {
  if (![IO.File]::Exists($Path)) {
    return [pscustomobject]@{clientId=''; subject=''; email=''; access=''; refresh=''; identity=''; scope=''; expires=0; model=''; modelUntil=0}
  }
  $raw = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($Path), $null, 'CurrentUser')
  return ([Text.Encoding]::UTF8.GetString($raw) | ConvertFrom-Json)
}
function Save-Registration([string]$Path, $Record) {
  $raw = [Text.Encoding]::UTF8.GetBytes(($Record | ConvertTo-Json -Compress))
  $cipher = [Security.Cryptography.ProtectedData]::Protect($raw, $null, 'CurrentUser')
  Write-AtomicFile $Path $cipher
}
function Get-ConnectedProfiles {
  if (![IO.Directory]::Exists($aiData)) { return }
  foreach ($file in (Get-ChildItem -LiteralPath $aiData -File -Filter 'profile-*.bin' | Sort-Object Name)) {
    if ($file.Name -cnotmatch '\Aprofile-([a-z0-9][a-z0-9_-]{0,31})\.bin\z') { continue }
    $name = $Matches[1]
    try { $record = Read-Registration $file.FullName }
    catch { continue }
    # Listing is local. Explicit selection verifies (and, if needed, refreshes) a session.
    if ($record.clientId -and $record.subject -and $record.access -and $record.refresh -and $aiScope -cin ($record.scope -split ' ')) {
      $name
    }
  }
}
function Clear-Session($Record) {
  $Record.access = ''; $Record.refresh = ''; $Record.identity = ''; $Record.scope = ''
  $Record.expires = 0; $Record.model = ''; $Record.modelUntil = 0
  $Record.PSObject.Properties.Remove('visualModel')
  $Record.PSObject.Properties.Remove('visualModelUntil')
}
function Get-HostIdentity {
  $path = Join-Path $aiData 'host-id'
  $mutex = [Threading.Mutex]::new($false, 'Local\MyTube-ChatGPT-host-id')
  $held = $false
  try {
    try { $held = $mutex.WaitOne(5000) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { Stop-AI 'busy' 'Try signing in again in a few seconds.' }
    if (![IO.File]::Exists($path)) {
      Write-AtomicFile $path ([Text.Encoding]::ASCII.GetBytes("urn:uuid:$([Guid]::NewGuid())"))
    }
    return [IO.File]::ReadAllText($path)
  } finally { if ($held) { $mutex.ReleaseMutex() }; $mutex.Dispose() }
}
function Stop-ServiceError([int]$Status, [string]$ServiceCode, [long]$RetryAt = 0) {
  if ($ServiceCode -cin @('unsupported_image','unsupported_image_type','image_parse_error','invalid_image','invalid_image_format')) {
    Stop-AI 'image' 'ChatGPT could not read the thumbnail.'
  }
  if ($ServiceCode -ceq 'subscription_sharing_usage_limit_exceeded') {
    Stop-AI 'limit' 'MyTube has reached its ChatGPT limit. Check available usage in ChatGPT settings.' $RetryAt
  }
  if ($Status -eq 429 -or $ServiceCode -ceq 'rate_limit_exceeded') {
    Stop-AI 'rate' 'ChatGPT is receiving too many requests. MyTube will retry later.' $RetryAt
  }
  if ($ServiceCode -cin @('invalid_grant','invalid_refresh_token','token_expired','refresh_token_expired','refresh_token_invalidated','refresh_token_reused')) {
    Stop-AI 'expired' 'Session expired. Sign in to this profile again.'
  }
  if ($Status -eq 401) { Stop-AI 'auth' 'ChatGPT rejected the sign-in. Check the selected profile.' }
  if ($Status -eq 403 -or $ServiceCode -ceq 'subscription_sharing_user_not_eligible') {
    Stop-AI 'permission' 'ChatGPT denied subscription access. Check your plan and app permissions.'
  }
  Stop-AI 'unavailable' 'ChatGPT is unavailable. Try again later.' $RetryAt
}
function Invoke-ChatHttp([string]$Url, [string]$Method='GET', [string]$Bearer='', $Form, $Json, [int]$Timeout=20) {
  # Only our fixed service endpoints reach this function. Never follow redirects
  # with an authorization header or a token exchange in the body.
  $handler = [Net.Http.HttpClientHandler]::new()
  $handler.AllowAutoRedirect = $false
  $client = [Net.Http.HttpClient]::new($handler)
  $client.Timeout = [TimeSpan]::FromSeconds($Timeout)
  $client.MaxResponseContentBufferSize = 2MB
  $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method), $Url)
  $response = $null
  try {
    if ($Bearer) { $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$Bearer) }
    if ($null -ne $Form) {
      $pairs = [Collections.Generic.Dictionary[string,string]]::new()
      foreach ($key in $Form.Keys) { $pairs.Add($key, [string]$Form[$key]) }
      $request.Content = [Net.Http.FormUrlEncodedContent]::new($pairs)
    } elseif ($null -ne $Json) {
      $request.Content = [Net.Http.StringContent]::new(($Json | ConvertTo-Json -Depth 10 -Compress), [Text.Encoding]::UTF8, 'application/json')
    }
    $response = $client.SendAsync($request).GetAwaiter().GetResult()
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    if (!$response.IsSuccessStatusCode) {
      $serviceCode = ''
      try {
        $err = ($body | ConvertFrom-Json).error
        if ($err -is [string]) { $serviceCode = $err } else { $serviceCode = $err.code }
      } catch {}
      $retryAt = 0
      $retry = $response.Headers.RetryAfter
      if ($null -ne $retry -and $null -ne $retry.Delta) { $retryAt = [DateTimeOffset]::UtcNow.Add($retry.Delta).ToUnixTimeMilliseconds() }
      elseif ($null -ne $retry -and $null -ne $retry.Date) { $retryAt = $retry.Date.ToUnixTimeMilliseconds() }
      Stop-ServiceError ([int]$response.StatusCode) $serviceCode $retryAt
    }
    return $body
  } finally { if ($response) { $response.Dispose() }; $request.Dispose(); $client.Dispose() }
}
function Save-TokenResponse($Record, $Tokens, [switch]$Refresh) {
  if (!$Tokens.access_token -or !$Tokens.refresh_token -or $Tokens.expires_in -le 0 -or $Tokens.token_type -ine 'Bearer') {
    Stop-AI 'auth' 'ChatGPT returned an incomplete sign-in. Sign in again.'
  }
  $Record.access = [string]$Tokens.access_token
  $Record.refresh = [string]$Tokens.refresh_token
  $Record.expires = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + [int64]$Tokens.expires_in
  if (!$Refresh -or $null -ne $Tokens.scope) { $Record.scope = [string]$Tokens.scope }
}
function Get-PlanSession([string]$Path, $Record) {
  if (!$Record.access -or $aiScope -cnotin ($Record.scope -split ' ')) {
    Stop-AI 'auth' 'Sign in to this profile and grant MyTube access to your ChatGPT subscription.'
  }
  if ($Record.expires -lt [DateTimeOffset]::UtcNow.AddMinutes(1).ToUnixTimeSeconds()) {
    try {
      $form = @{grant_type='refresh_token'; client_id=$Record.clientId; refresh_token=$Record.refresh; resource=$aiResource}
      $tokens = (Invoke-ChatHttp "$aiIssuer/api/accounts/oauth/token" -Method POST -Form $form) | ConvertFrom-Json
      Save-TokenResponse $Record $tokens -Refresh
      Save-Registration $Path $Record
    } catch {
      if ($_.Exception.Data['code'] -ne 'expired') { throw }
      Clear-Session $Record
      Save-Registration $Path $Record
      Stop-AI 'auth' 'Session expired. Sign in to this profile again.'
    }
    if ($aiScope -cnotin ($Record.scope -split ' ')) { Stop-AI 'auth' 'Grant subscription access when signing in.' }
  }
}
function Disconnect-PlanSession([string]$Path, $Record) {
  $revoked = $true
  if ($Record.refresh) {
    try {
      $discovery = (Invoke-ChatHttp "$aiIssuer/.well-known/openid-configuration") | ConvertFrom-Json
      $endpoint = [uri]$discovery.revocation_endpoint
      if ($endpoint.Scheme -cne 'https' -or $endpoint.Host -ine 'auth.openai.com' -or !$endpoint.IsDefaultPort -or $endpoint.UserInfo) { throw 'Unexpected issuer' }
      $form = @{token=$Record.refresh; token_type_hint='refresh_token'; client_id=$Record.clientId}
      [void](Invoke-ChatHttp $endpoint.AbsoluteUri -Method POST -Form $form)
    } catch { $revoked = $false }
  }
  Clear-Session $Record
  if ([IO.File]::Exists($Path)) { Save-Registration $Path $Record }
  if (!$revoked) { Stop-AI 'revocation' 'Signed out locally. Disconnect MyTube in ChatGPT settings to confirm revocation.' }
}
. (Join-Path $PSScriptRoot 'chatgpt-login.ps1')
. (Join-Path $PSScriptRoot 'chatgpt-assessment.ps1')

function Invoke-MyTubeAI($Message) {
  $mutex = $null
  $held = $false
  try {
    if ($Message.action -ceq 'ai-profiles') { return @{ok=$true; profiles=@(Get-ConnectedProfiles)} }
    $profile = $Message.profile
    if ($profile -isnot [string] -or $profile -cnotmatch '\A[a-z0-9][a-z0-9_-]{0,31}\z') { Stop-AI 'invalid' 'Invalid profile name.' }
    if ($Message.action -ceq 'ai-assess') { Assert-VideoInput $Message.input }
    if ($Message.action -ceq 'ai-visual') { Assert-VisualInput $Message.input }
    # Separate browser invocations can refresh the same rotating token. Serialize
    # operations on that registration. Prefix paths so CON and NUL work as slugs.
    $mutex = [Threading.Mutex]::new($false, "Local\MyTube-ChatGPT-profile-$profile")
    try { $held = $mutex.WaitOne(3000) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { Stop-AI 'busy' 'A request is already running for this profile.' }
    $path = Join-Path $aiData "profile-$profile.bin"
    $record = Read-Registration $path
    switch -CaseSensitive ($Message.action) {
      'ai-status' { Get-PlanSession $path $record }
      'ai-login' { Connect-PlanSession $path $record; Get-PlanSession $path $record }
      'ai-logout' { Disconnect-PlanSession $path $record; return @{ok=$true} }
      'ai-assess' { Get-PlanSession $path $record; return (Invoke-VideoAssessment $path $record $Message.input) }
      'ai-visual' { Get-PlanSession $path $record; return (Invoke-VisualAssessment $path $record $Message.input) }
      default { Stop-AI 'invalid' 'Unknown MyTube command.' }
    }
    return @{ok=$true; email=$record.email}
  } catch {
    $ex = $_.Exception
    if ($ex.Data['code']) {
      $reply = @{ok=$false; code=$ex.Data['code']; error=$ex.Message}
      if ($ex.Data['retryAt']) { $reply.retryAt = $ex.Data['retryAt'] }
      return $reply
    }
    return @{ok=$false; code='unavailable'; error='MyTube could not complete the request. Check your connection and try again.'}
  } finally { if ($held) { $mutex.ReleaseMutex() }; if ($mutex) { $mutex.Dispose() } }
}
