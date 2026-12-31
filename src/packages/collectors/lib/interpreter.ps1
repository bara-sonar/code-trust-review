#@@HEADER@@
#
# Reads your SonarQube through its Web API (GET only) and writes code-trust-review-data.json in the current folder.
# Then open https://bara-sonar.github.io/code-trust-review/ (or code-trust-review.html) and drop that file in.
#
#   powershell -ExecutionPolicy Bypass -File collect.ps1     (Windows PowerShell 5.1; asks for the address and token)
#   pwsh -File collect.ps1                                   (PowerShell 7)
#   ... -File collect.ps1 -Url sonarqube.example.com         SonarQube Server at this address
#   ... -File collect.ps1 -Org my-org -Region us             SonarQube Cloud; the region is eu (default) or us
# The token is never a parameter: it is asked at a hidden prompt, or read from SONAR_TOKEN.
#
# Unattended: SONAR_URL, SONAR_TOKEN; SONAR_ORG and SONAR_REGION (eu or us) for SonarQube Cloud.
# Optional: SONAR_SAMPLE (projects examined one by one). HTTPS_PROXY and NO_PROXY are honoured.
# Certificates: the ones Windows trusts. A CA file cannot be passed here: import it into the certificate store
# (certutil -user -addstore Root your-ca.pem) or use collect.sh with SONAR_CA_FILE.
# The token is only held in memory and sent in a header: it is never written to a file or to the output.
[CmdletBinding()]
param([string]$Url, [string]$Org, [string]$Region)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Out = 'code-trust-review-data.json'
$Utf8 = New-Object Text.UTF8Encoding($false)

function Say([string]$Text) { [Console]::Error.WriteLine($Text) }
function Stop-Run([string]$Text) { Say $Text; exit 1 }
function Get-Setting([string]$Name) { [string][Environment]::GetEnvironmentVariable($Name) }

# ---- one request

# The proxy from HTTPS_PROXY / HTTP_PROXY and NO_PROXY; $null leaves the system's own setting.
function Get-Proxy([Uri]$Address) {
  $name = $Address.Scheme + '_proxy'
  $proxy = Get-Setting $name.ToUpper()
  if (-not $proxy) { $proxy = Get-Setting $name }
  if (-not $proxy) { return $null }
  $excluded = Get-Setting 'NO_PROXY'
  if (-not $excluded) { $excluded = Get-Setting 'no_proxy' }
  foreach ($entry in $excluded.Split(',')) {
    $h = $entry.Trim().TrimStart('.')
    if ($h -eq '*' -or ($h -and ($Address.Host -eq $h -or $Address.Authority -eq $h -or $Address.Host.EndsWith(".$h")))) {
      return (New-Object Net.WebProxy)
    }
  }
  if ($proxy -notmatch '://') { $proxy = "http://$proxy" }
  $uri = [Uri]$proxy
  $used = New-Object Net.WebProxy($uri)
  if ($uri.UserInfo) {
    $user, $password = $uri.UserInfo.Split([char[]]':', 2)
    $used.Credentials = New-Object Net.NetworkCredential([Uri]::UnescapeDataString($user), [Uri]::UnescapeDataString([string]$password))
  }
  return $used
}

# @{ status (0: no answer); body; failure; detail; connect (no connection was made) }. Redirects are followed on the
# same origin only, so that the token never travels to another one.
function Invoke-Fetch([string]$Address, [switch]$Anonymous) {
  for ($hop = 0; ; $hop++) {
    $response = $null
    try {
      $request = [Net.HttpWebRequest]::Create($Address)
      $request.AllowAutoRedirect = $false
      $request.Accept = 'application/json'
      $request.Timeout = 60000
      $request.ReadWriteTimeout = 60000
      if (-not $Anonymous) { $request.Headers['Authorization'] = "Bearer $($script:Token)" }
      $proxy = Get-Proxy ([Uri]$Address)
      if ($null -ne $proxy) { $request.Proxy = $proxy }
      $response = $request.GetResponse()
    } catch {
      $failed = $_.Exception
      while ($failed -and -not ($failed -is [Net.WebException])) { $failed = $failed.InnerException }
      if ($failed) { $response = $failed.Response }
      if ($null -eq $response) {
        $detail = ''
        for ($e = $_.Exception; $e; $e = $e.InnerException) { $detail += $e.Message + ' ' }
        $kind = if ($failed) { [string]$failed.Status } else { 'UnknownError' }
        $name = switch ($kind) { 'Timeout' { 'TimeoutError' } 'ReceiveFailure' { 'OSError' } 'ConnectionClosed' { 'OSError' } default { 'URLError' } }
        $connect = $detail -notmatch 'certificate' -and
          @('ConnectFailure', 'NameResolutionFailure', 'SecureChannelFailure', 'SendFailure', 'Timeout', 'UnknownError') -contains $kind
        return @{ status = 0; body = ''; failure = $name; detail = $detail; connect = $connect }
      }
    }
    $status = [int]$response.StatusCode
    $location = [string]$response.Headers['Location']
    $reader = New-Object IO.StreamReader($response.GetResponseStream(), $Utf8)
    try { $body = $reader.ReadToEnd() } catch { $body = '' } finally { $reader.Dispose(); $response.Close() }
    if (@(301, 302, 303, 307, 308) -contains $status -and $location -and $hop -lt 10) {
      $next = New-Object Uri -ArgumentList ([Uri]$Address), $location
      if ($next.GetLeftPart('Authority') -eq ([Uri]$Address).GetLeftPart('Authority')) { $Address = $next.AbsoluteUri; continue }
    }
    return @{ status = $status; body = $body; failure = $null; detail = ''; connect = $false }
  }
}

function ConvertTo-Line([string]$Text) { $Text -replace '[\x00-\x1f]', ' ' }
function ConvertTo-JsonText([string]$Text) { '"' + (ConvertTo-Line $Text).Replace('\', '\\').Replace('"', '\"') + '"' }

# One GET: recorded, and kept for the steps that follow. True when it worked.
function Invoke-Get([string]$Address, $S) {
  $answer = Invoke-Fetch $Address
  $script:Requests++
  $ok = $answer.status -ge 200 -and $answer.status -lt 300
  $body = $answer.body
  if ($ok) {
    # a server or proxy that echoes the token must not get it into the file
    if ($body.Contains($script:Token)) { $body = '{}' }
    if ($S.match) { $body = if ($body -match $S.match) { $S.yes } else { $S.no } }
  } else {
    $script:Failed++
    $body = ''
  }
  $entry = '{"url":' + (ConvertTo-JsonText $Address) + ','
  if ($answer.failure) { $entry += '"error":"' + $answer.failure + '"}' }
  else { $entry += '"status":' + $answer.status + ',"body":' + (ConvertTo-JsonText $body) + '}' }
  $script:Bundle.Add($entry)
  $script:Latest = ConvertTo-Line $body
  if ($ok) { $script:Answers[$S.id].Add($script:Latest) }
  return $ok
}

# ---- reading answers: no JSON parser, only the string values of one key

# The strings under the first key found, in the first step that has any, percent-encoded.
function Get-Values([string]$From, [string]$Pick) {
  foreach ($source in $From.Split(' ')) {
    if (-not $script:Answers.ContainsKey($source)) { continue }
    foreach ($key in $Pick.Split(' ')) {
      $found = @(foreach ($body in $script:Answers[$source]) {
        foreach ($m in [regex]::Matches($body, '"' + $key + '"\s*:\s*"((?:[^"\\]|\\.)*)"')) {
          [Uri]::EscapeDataString([regex]::Unescape($m.Groups[1].Value))
        }
      })
      if ($found.Count) { return $found }
    }
  }
}

# A value used in later addresses.
function PlanVar([string]$Name, [string]$From, [string]$Pick) {
  $found = @(Get-Values $From $Pick)
  $script:Vars[$Name] = if ($found.Count) { $found[0] } else { '' }
}

# The values named like the "key" of an object matching the pattern (the same name, or with four letters or more one
# starting with the other), sorted and comma-joined.
function NamedLike([string]$Name, [string]$Objects, [string]$Pattern, [string]$From, [string]$Pick) {
  $seen = @(foreach ($body in $script:Answers[$Objects]) {
    foreach ($part in [regex]::Split($body, '(?=\{")')) {
      if ($part -cmatch $Pattern -and $part -cmatch '"key" *: *"([^"]*)"') { $Matches[1].ToLowerInvariant() }
    }
  })
  $found = [string[]]@(foreach ($value in @(Get-Values $From $Pick)) {
    $b = $value.ToLowerInvariant()
    foreach ($a in $seen) {
      if ($a -ceq $b -or ($a.Length -ge 4 -and ($b.StartsWith($a, 'Ordinal') -or $a.StartsWith($b, 'Ordinal')))) { $value; break }
    }
  })
  [Array]::Sort($found, [StringComparer]::Ordinal)
  $script:Vars[$Name] = @($found | Get-Unique) -join '%2C'
}

# The largest, or smallest, number above zero under a key in the latest answer.
function Get-Numbers([string]$Key) {
  foreach ($m in [regex]::Matches($script:Latest, '"' + $Key + '"\s*:\s*([1-9][0-9]*)')) { [long]$m.Groups[1].Value }
}

# ---- one step of the plan

# Make the step's request with $Item as {item}, all pages of it when the step is paged.
function Invoke-Request($S, [string]$Item) {
  $q = ([string]$S.query).Replace('{item}', $Item)
  foreach ($name in @($script:Vars.Keys)) { $q = $q.Replace("{$name}", [string]$script:Vars[$name]) }
  if ("&$q&".Contains('=&')) { return } # a value that could not be read: no call
  $address = if ($S.path.StartsWith('@')) { "$($script:Api)/$($S.path.Substring(1))" } else { "$($script:Url)/$($S.path)" }
  $org = $script:Vars['org']
  if ($S.scoped -and $org) { $q = (@($q, "organization=$org") | Where-Object { $_ }) -join '&' }
  if (-not $S.page) {
    if ($q) { $address += "?$q" }
    [void](Invoke-Get $address $S)
    return
  }
  $style, $key, $ps, $cap = $S.page.Split(':')
  $size = [long]$ps
  $max = [long]$cap.Replace('{take}', $script:Vars['take'])
  for ($n = 1; ; $n++) {
    $paging = if ($style -eq 'v2') { "pageIndex=$n&pageSize=$ps" } else { "p=$n&ps=$ps" }
    $url = "$($address)?$paging"
    if ($q) { $url += "&$q" }
    if (-not (Invoke-Get $url $S)) { return }
    if ($script:Latest -cnotmatch ('"' + $key + '"\s*:\s*\[') -or $script:Latest -cmatch ('"' + $key + '"\s*:\s*\[\s*\]')) { return }
    $total = [long](@(Get-Numbers 'total') | Measure-Object -Maximum).Maximum
    # the server may give less than asked
    $size = [long](@(@([long]$ps) + @(Get-Numbers 'pageSize')) | Measure-Object -Minimum).Minimum
    if ($n * $size -ge $total -or $n * $size -ge $max) { return }
  }
}

function Step($S) {
  if (($S.only -eq 'server' -and $script:Vars['org']) -or ($S.only -eq 'cloud' -and -not $script:Vars['org'])) { return }
  $script:Answers[$S.id] = New-Object 'Collections.Generic.List[string]'
  if (-not $script:Vars['project']) { Say "  $($S.id)" }
  if ($S.unless -and ($script:Answers[$S.unless] -join ' ') -match '\[\s*\{') { return }
  if (-not $S.from) { Invoke-Request $S ''; return }
  $items = @(Get-Values $S.from $S.pick)
  if ($S.limit) { $items = @($items | Select-Object -First $S.limit) }
  if ($S.ContainsKey('atMost') -and $items.Count -gt $S.atMost) { return }
  if ($S.ContainsKey('over') -and $items.Count -le $S.over) { return }
  if ($S.ContainsKey('join') -and $items.Count) {
    $size = if ($S.join -gt 0) { $S.join } else { $items.Count }
    $items = @(for ($i = 0; $i -lt $items.Count; $i += $size) { $items[$i..([Math]::Min($i + $size, $items.Count) - 1)] -join '%2C' })
  }
  foreach ($item in $items) { Invoke-Request $S $item }
}

# Invoke-ProjectSteps for each project to look at closely: all listed ones when few, else the newest.
function DeepDive([string]$All, [string]$Newest) {
  $take = [int]$script:Vars['take']
  $chosen = @(Get-Values $All 'key')
  if ($chosen.Count -gt $take) {
    $byDate = @(Get-Values $Newest 'key' | Select-Object -First $take)
    if ($byDate.Count) { $chosen = $byDate }
    else {
      Say "Warning: the newest projects could not be listed; the first $take are examined instead."
      $chosen = @($chosen | Select-Object -First $take)
    }
  }
  $n = 0
  foreach ($project in $chosen) {
    $n++
    Say "  project $n of $($chosen.Count)"
    $script:Vars['project'] = $project
    Invoke-ProjectSteps
  }
  $script:Vars['project'] = ''
}

# ---- the collection plan (generated)

#@@PLAN@@

# ---- ask, connect, collect, write

$script:Token = Get-Setting 'SONAR_TOKEN'
if ($script:Token) { Remove-Item Env:SONAR_TOKEN }
# The parameters win over the environment. PowerShell names ignore case: $url is -Url, $org is -Org.
if ($url -and $org) { Stop-Run 'Give -Url or -Org, not both.' }
if (-not $url -and -not $org) {
  $url = Get-Setting 'SONAR_URL'
  $org = Get-Setting 'SONAR_ORG'
} elseif ($org -and (Get-Setting 'SONAR_API_URL')) {
  $url = Get-Setting 'SONAR_URL' # -Org is SonarQube Cloud; with SONAR_API_URL, another Cloud host (the tests)
}
if (-not $region) { $region = Get-Setting 'SONAR_REGION' }
if ($PSBoundParameters.ContainsKey('Region') -and @('eu', 'us') -notcontains $region) { Stop-Run 'The region is eu or us.' }

# One question, answered in the console. Where nobody can answer, say what to set instead.
function Read-Answer([string]$Prompt, [string]$Instead, [switch]$Hidden) {
  try {
    if ($Hidden) { return (New-Object Net.NetworkCredential('', (Read-Host $Prompt -AsSecureString))).Password.Trim() }
    return ([string](Read-Host $Prompt)).Trim()
  } catch { Stop-Run "There is no console to ask on. $Instead" }
}

if (-not $url -and -not $org) {
  $instead = 'Give -Url (or -Org) and set SONAR_TOKEN.'
  $url = Read-Answer 'SonarQube Server address (leave empty for SonarQube Cloud)' $instead
  if (-not $url) {
    $region = Read-Answer 'SonarQube Cloud region, eu or us [eu]' $instead
    $org = Read-Answer 'SonarQube Cloud organization key' $instead
    if (-not $org) { Stop-Run 'An address or an organization key is needed.' }
  }
}
if ($org -and $org -notmatch '^[A-Za-z0-9_.-]+$') { Stop-Run 'That is not an organization key.' }
if (-not $url) { $url = if ($region -eq 'us') { 'https://sonarqube.us' } else { 'https://sonarcloud.io' } }
$url = $url.TrimEnd('/')
if (-not $url -or $url -match '[\s@?#"\\]') { Stop-Run 'Enter only the address of the SonarQube home page, for example sonarqube.example.com' }
$schemeGiven = $url -cmatch '^https?://'
if (-not $schemeGiven) {
  if ($url.Contains('://')) { Stop-Run 'The address must start with http:// or https://' }
  $url = "https://$url"
}
if (-not $script:Token) {
  $script:Token = Read-Answer 'Token (hidden)' 'Set SONAR_TOKEN from your secret store, or run this in a console.' -Hidden
}
if ($script:Token -notmatch '^[A-Za-z0-9_.=+/-]+$') { Stop-Run 'That does not look like a token.' }
if (Get-Setting 'SONAR_CA_FILE') { Say 'Note: SONAR_CA_FILE is not used by collect.ps1; import the certificate into the Windows store.' }

$sample = Get-Setting 'SONAR_SAMPLE'
if (-not $sample) { $sample = $DefaultSample }
if ([string]$sample -notmatch '^[0-9]+$') { Stop-Run 'SONAR_SAMPLE must be a number.' }
$sample = [int]$sample
$collected = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss', [Globalization.CultureInfo]::InvariantCulture) + '+0000'
$script:Vars = @{ org = [string]$org; project = ''; take = [string]($sample + $Margin); orgId = ''; repositories = '' }
$script:Answers = @{}
$script:Bundle = New-Object 'Collections.Generic.List[string]'
$script:Requests = 0
$script:Failed = 0
$script:Latest = ''

# https first. http only when no connection can be made, never because of a certificate that is not trusted.
$check = 'api/authentication/validate'
$httpsFailed = 'false'
if (-not $schemeGiven -and -not $org -and (Invoke-Fetch "$url/$check").connect) {
  $where = $url.Substring('https://'.Length)
  $url = "http://$where"
  $httpsFailed = 'true'
  $probe = Invoke-Fetch "$url/$check" -Anonymous # without the token first: a port that only redirects must not receive it
  if ($probe.status -eq 0 -or ($probe.status -ge 300 -and $probe.status -lt 400)) {
    Stop-Run "Could not reach $where over https or http. Check the address (VPN, proxy)."
  }
  Say 'WARNING: https did not answer, so plain http is used: your token and data travel unencrypted.'
}
$script:Url = $url
$api = Get-Setting 'SONAR_API_URL'
if (-not $api) { $api = $url.Replace('://', '://api.') }
$script:Api = $api.TrimEnd('/')

$script:Answers['validate'] = New-Object 'Collections.Generic.List[string]'
[void](Invoke-Get "$url/$check" @{ id = 'validate' })
if ($script:Latest -cnotmatch '^\s*\{\s*"valid"\s*:\s*true\s*\}\s*$') {
  Stop-Run "Could not authenticate against ${url}: check the address and the token."
}

Say 'Collecting...'
Invoke-Collect

$orgJson = if ($org) { ConvertTo-JsonText $org } else { 'null' }
$head = '{"format":"code-trust-review-responses","version":1,"url":' + (ConvertTo-JsonText $url) + ',"apiUrl":' +
  (ConvertTo-JsonText $script:Api) + ',"org":' + $orgJson + ',"triedHttps":' + $httpsFailed + ',"collectedAt":"' + $collected +
  '","sample":' + $sample + ',"responses":['
$path = Join-Path (Get-Location).ProviderPath $Out
[IO.File]::WriteAllText($path, $head + "`n" + ($script:Bundle -join ",`n") + "`n]}`n", $Utf8)
Say ''
Say "Done: $path ($($script:Requests) requests, $($script:Failed) not answered: optional ones are expected)."
Say 'It holds configuration, project names and user names from your SonarQube. It does not hold the token.'
Say "Now open https://bara-sonar.github.io/code-trust-review/ (or code-trust-review.html) and drop $Out into it."
