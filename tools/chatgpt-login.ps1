# OAuth Authorization Code flow with PKCE and a loopback callback.
function ConvertTo-Base64Url([byte[]]$Bytes) {
  return [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
}
function ConvertFrom-Base64Url([string]$Value) {
  if ($Value -cnotmatch '\A[A-Za-z0-9_-]+\z') { throw 'Invalid base64url' }
  $data = $Value.Replace('-','+').Replace('_','/')
  return ,([Convert]::FromBase64String($data.PadRight($data.Length + (4 - $data.Length % 4) % 4, '=')))
}
function New-LoginSecret {
  $bytes = [byte[]]::new(32)
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes); return (ConvertTo-Base64Url $bytes) } finally { $rng.Dispose() }
}
function Confirm-LoginIdentity([string]$Token, [string]$ClientId, [string]$Nonce, $Keys) {
  $parts = $Token.Split('.')
  if ($parts.Count -ne 3) { throw 'Invalid ID token' }
  $header = [Text.Encoding]::UTF8.GetString((ConvertFrom-Base64Url $parts[0])) | ConvertFrom-Json
  if ($header.alg -cne 'RS256' -or !$header.kid -or $header.crit) { throw 'Unsupported ID token signature' }
  $match = @($Keys | Where-Object { $_.kid -ceq $header.kid -and $_.kty -ceq 'RSA' -and (!$_.alg -or $_.alg -ceq 'RS256') -and (!$_.use -or $_.use -ceq 'sig') })
  if ($match.Count -ne 1) { throw 'Unknown signing key' }
  $key = [Security.Cryptography.RSAParameters]::new()
  $key.Modulus = ConvertFrom-Base64Url $match[0].n
  $key.Exponent = ConvertFrom-Base64Url $match[0].e
  $rsa = [Security.Cryptography.RSA]::Create()
  try {
    $rsa.ImportParameters($key)
    $signed = [Text.Encoding]::ASCII.GetBytes(($parts[0] + '.' + $parts[1]))
    if (!$rsa.VerifyData($signed, (ConvertFrom-Base64Url $parts[2]), [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)) { throw 'Invalid ID token signature' }
  } finally { $rsa.Dispose() }
  $claims = [Text.Encoding]::UTF8.GetString((ConvertFrom-Base64Url $parts[1])) | ConvertFrom-Json
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if ($claims.iss -cne $aiIssuer -or $ClientId -cnotin @($claims.aud) -or
      (($claims.azp -or @($claims.aud).Count -gt 1) -and $claims.azp -cne $ClientId) -or
      $claims.nonce -cne $Nonce -or $claims.sub -isnot [string] -or !$claims.sub -or
      [long]$claims.exp -le ($now - 5) -or !$claims.iat -or [long]$claims.iat -gt ($now + 5) -or [long]$claims.nbf -gt ($now + 5)) {
    throw 'Invalid identity claims'
  }
  return $claims
}
function Wait-LoginCallback($Listener, [string]$State) {
  $deadline = [DateTime]::UtcNow.AddMinutes(4)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (!$Listener.Pending()) { Start-Sleep -Milliseconds 125; continue }
    $client = $Listener.AcceptTcpClient()
    $query = $null
    try {
      $client.ReceiveTimeout = 1500
      $client.SendTimeout = 1500
      $stream = $client.GetStream()
      $buffer = [byte[]]::new(8192)
      $count = 0
      $line = ''
      $readUntil = [DateTime]::UtcNow.AddSeconds(3)
      while ($count -lt $buffer.Length -and [DateTime]::UtcNow -lt $readUntil) {
        $n = $stream.Read($buffer, $count, $buffer.Length - $count)
        if (!$n) { break }
        $count += $n
        $request = [Text.Encoding]::ASCII.GetString($buffer, 0, $count)
        $end = $request.IndexOf([char]10)
        if ($end -ge 0) { $line = $request.Substring(0,$end).TrimEnd([char]13); break }
      }
      if ($line -cmatch '\AGET /auth/callback\?([^ ]+) HTTP/1\.[01]\z') {
        $candidate = [Web.HttpUtility]::ParseQueryString($Matches[1])
        if ($candidate['state'] -ceq $State) { $query = $candidate }
      }
      $status = '400 Bad Request'
      $body = 'Unrecognized MyTube sign-in request.'
      if ($null -ne $query) { $status = '200 OK'; $body = 'Return to MyTube to see the sign-in result. You can close this tab.' }
      $crlf = [string][char]13 + [char]10
      $reply = @("HTTP/1.1 $status",'Connection: close','Cache-Control: no-store','Referrer-Policy: no-referrer','Content-Type: text/plain; charset=utf-8',"Content-Length: $($body.Length)",'',$body) -join $crlf
      $bytes = [Text.Encoding]::UTF8.GetBytes($reply)
      $stream.Write($bytes,0,$bytes.Length)
    } catch [IO.IOException] {} finally { $client.Close() }
    if ($null -ne $query) { return ,$query }
  }
  Stop-AI 'auth' 'ChatGPT sign-in timed out. Sign in again.'
}
function Connect-PlanSession([string]$Path, $Record) {
  $hostIdentity = Get-HostIdentity
  $state = New-LoginSecret
  $nonce = New-LoginSecret
  $verifier = New-LoginSecret
  $hash = [Security.Cryptography.SHA256]::Create()
  try { $challenge = ConvertTo-Base64Url ($hash.ComputeHash([Text.Encoding]::ASCII.GetBytes($verifier))) }
  finally { $hash.Dispose() }
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $listener.ExclusiveAddressUse = $true
  $listener.Start()
  try {
    $redirectUri = "http://127.0.0.1:$($listener.LocalEndpoint.Port)/auth/callback"
    $argsMap = [Web.HttpUtility]::ParseQueryString('')
    $argsMap['ext_agent_host_id'] = $hostIdentity
    if ($Record.clientId) {
      $argsMap['client_id'] = $Record.clientId
      if ($Record.identity) { $argsMap['id_token_hint'] = $Record.identity }
      if ($aiScope -cnotin ($Record.scope -split ' ')) { $argsMap['prompt'] = 'consent' }
    } else {
      $argsMap['client_id'] = 'dynamic_agent_client'
      $argsMap['agent_name_hint'] = 'MyTube'
    }
    $argsMap['response_type'] = 'code'
    $argsMap['redirect_uri'] = $redirectUri
    $argsMap['scope'] = "openid profile email offline_access resource.invoke $aiScope"
    $argsMap['resource'] = $aiResource
    $argsMap['state'] = $state
    $argsMap['nonce'] = $nonce
    $argsMap['code_challenge_method'] = 'S256'
    $argsMap['code_challenge'] = $challenge
    Start-Process -FilePath ("$aiIssuer/api/accounts/authorize?" + $argsMap.ToString())
    $callback = Wait-LoginCallback $listener $state
  } finally { $listener.Stop() }
  if ($callback['error'] -or !$callback['code']) { Stop-AI 'auth' 'Sign-in or subscription access was cancelled.' }
  $clientId = $callback['client_id']
  if ($Record.clientId) {
    if ($clientId -and $clientId -cne $Record.clientId) { Stop-AI 'auth' 'The sign-in response does not match this profile.' }
    $clientId = $Record.clientId
  } elseif ($clientId -cnotmatch '\A[A-Za-z0-9_-]{1,200}\z' -or $clientId -ceq 'dynamic_agent_client') {
    Stop-AI 'auth' 'ChatGPT did not register MyTube. Sign in again.'
  } else {
    $Record.clientId = $clientId
    Save-Registration $Path $Record
  }
  $form = @{grant_type='authorization_code'; client_id=$clientId; code=$callback['code']; code_verifier=$verifier; redirect_uri=$redirectUri; resource=$aiResource}
  $tokens = (Invoke-ChatHttp "$aiIssuer/api/accounts/oauth/token" -Method POST -Form $form) | ConvertFrom-Json
  $jwks = (Invoke-ChatHttp "$aiIssuer/.well-known/jwks.json") | ConvertFrom-Json
  try { $claims = Confirm-LoginIdentity $tokens.id_token $clientId $nonce $jwks.keys }
  catch { Stop-AI 'auth' 'Could not verify the reply from ChatGPT. Sign in again.' }
  if ($Record.subject -and $Record.subject -cne $claims.sub) { Stop-AI 'auth' 'Choose the account linked to this profile.' }
  Clear-Session $Record
  $Record.subject = $claims.sub
  $Record.email = if ($claims.email_verified -eq $true) { [string]$claims.email } else { '' }
  $Record.identity = $tokens.id_token
  if ($tokens.access_token -and $tokens.refresh_token) { Save-TokenResponse $Record $tokens }
  Save-Registration $Path $Record
}
