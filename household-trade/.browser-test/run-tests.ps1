param(
  [int]$TimeoutMs = 120000,
  [switch]$SkipBrowser
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'

Write-Host '=== logic smoke test (node, stubbed DOM) ==='
node (Join-Path $PSScriptRoot 'smoke-test.cjs')
if ($LASTEXITCODE -ne 0) { throw 'smoke test failed' }

if ($SkipBrowser) { return }
if (-not (Test-Path $chrome)) { Write-Warning "chrome not found at $chrome - skipping browser test"; return }

Write-Host ''
Write-Host '=== browser test (real chrome, real UI) ==='
Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

# syntax check the app and the harness before spending a browser run on them
foreach ($pair in @(@('index.html','ht-app.js'), @('.browser-test\run.html','ht-run.js'))) {
  $src = Join-Path $root $pair[0]
  $txt = [System.IO.File]::ReadAllText($src)
  $m = [regex]::Match($txt, '(?s)<script>(.*?)</script>')
  if (-not $m.Success) { throw "no <script> block found in $src" }
  $tmp = Join-Path $env:TEMP $pair[1]
  [System.IO.File]::WriteAllText($tmp, $m.Groups[1].Value, (New-Object System.Text.UTF8Encoding($false)))
  node --check $tmp
  if ($LASTEXITCODE -ne 0) { throw "syntax error in $src" }
}

# the harness loads a copy of the app, so keep it identical
Copy-Item -LiteralPath (Join-Path $root 'index.html') -Destination (Join-Path $root '.browser-test\index.html') -Force

# a fresh profile each run: file:// localStorage otherwise carries stale test data over
$profile = Join-Path $env:TEMP 'ht-chrome-profile'
if (Test-Path $profile) { Remove-Item -LiteralPath $profile -Recurse -Force }

$url = 'file:///' + ((Join-Path $root '.browser-test\run.html') -replace '\\','/' -replace ' ','%20')
$out = Join-Path $env:TEMP 'ht-dom.html'
$err = Join-Path $env:TEMP 'ht-err.txt'
if (Test-Path $out) { Remove-Item -LiteralPath $out -Force }

$p = Start-Process -FilePath $chrome -NoNewWindow -PassThru `
  -RedirectStandardOutput $out -RedirectStandardError $err `
  -ArgumentList '--headless=old','--disable-gpu','--no-sandbox',"--user-data-dir=$profile",
                '--allow-file-access-from-files','--virtual-time-budget=30000','--dump-dom',$url

# headless chrome writes the DOM when its virtual time budget runs out but then
# often refuses to quit, so watch the dump instead of waiting on process exit
$deadline = (Get-Date).AddMilliseconds($TimeoutMs)
$done = $false
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 250
  if (-not (Test-Path $out)) { continue }
  $txt = Get-Content -LiteralPath $out -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
  if ($txt -and $txt -match '(?s)<pre id="summary">\s*([^<]*?)\s*</pre>' -and $matches[1] -ne 'running...') { $done = $true; break }
  if ($p.HasExited) { $done = $true; break }
}
if (-not $p.HasExited) { $p.Kill() }
Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

$d = Get-Content -LiteralPath $out -Raw -Encoding UTF8
$summary = if ($d -match '(?s)<pre id="summary">(.*?)</pre>') { $matches[1] } else { 'NO SUMMARY' }
$body = if ($d -match '(?s)<pre id="out">(.*?)</pre>') {
  $matches[1] -replace '&lt;','<' -replace '&gt;','>' -replace '&quot;','"' -replace '&amp;','&'
} else { '' }

$lines = $body -split "`r?`n" | Where-Object { $_ -ne '' }
$fail = $lines | Where-Object { $_ -match 'FAIL|EXCEPTION|APP THREW' }
if (-not $done) { $summary = "$summary  (TIMED OUT after $TimeoutMs ms - run was incomplete)" }
"summary : $summary"
"checks  : $($lines.Count)"
if ($fail) { ''; 'FAILURES:'; $fail } else { ''; 'no failures' }
if ($summary -notmatch 'ALL \d+ BROWSER CHECKS PASSED') { exit 1 }
