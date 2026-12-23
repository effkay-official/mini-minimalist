# postgres lifecycle helper

param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('start', 'stop', 'status', 'init')]
    [string]$Action
)

$ErrorActionPreference = 'Stop'

$pgBin  = Join-Path $PSScriptRoot '..\.db\pgsql\bin'
$dataDir = Join-Path $PSScriptRoot '..\.db\data'
$portFile = Join-Path $PSScriptRoot '..\.db\port.txt'
$logFile = Join-Path $PSScriptRoot '..\.db\postgres.log'

$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$initDb = Join-Path $pgBin 'initdb.exe'
$port = (Get-Content $portFile -ErrorAction SilentlyContinue).Trim()

# Fully-qualify the data dir so child processes resolve it regardless of CWD.
$dataDir = [System.IO.Path]::GetFullPath($dataDir)

if (-not (Test-Path $pgCtl) -or -not (Test-Path $dataDir)) {
    Write-Error "Postgres not installed in .db/. Run the setup steps from the README (Phase 2)."
    exit 1
}

switch ($Action) {
    'start' {
        # Start() must NOT block: earlier attempts failed because the parent shell
        # gets torn down. Launch postgres.exe detached instead of via pg_ctl.
        $pgData = Get-Process -Name postgres -ErrorAction SilentlyContinue
        $listening = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        if ($pgData -and $listening) {
            Write-Host "Postgres already running on 127.0.0.1:$port."
            exit 0
        }
        Start-Process -FilePath (Join-Path $pgBin 'postgres.exe') `
            -ArgumentList "-D `"$dataDir`" -p $port -c listen_addresses=127.0.0.1" `
            -WindowStyle Hidden `
            -RedirectStandardOutput "$logFile.out" `
            -RedirectStandardError "$logFile.err"
        for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Milliseconds 500
            if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
                Write-Host "Postgres is up on 127.0.0.1:$port."
                exit 0
            }
        }
        Write-Error "Postgres did not start. Check $logFile.err"
        exit 1
    }
    'stop' {
        & $pgCtl -D $dataDir stop -m fast | Out-Host
        exit $LASTEXITCODE
    }
    'status' {
        & (Join-Path $pgBin 'pg_isready.exe') -h 127.0.0.1 -p $port
        exit $LASTEXITCODE
    }
    'init' {
        if (Test-Path $dataDir) {
            Write-Error "Data directory already exists at $dataDir. Refusing to destroy it. Use -Force? (Not supported.)"
            exit 1
        }
        & $initDb -D $dataDir -U postgres -A trust -E UTF8 --no-locale | Out-Host
        exit $LASTEXITCODE
    }
}