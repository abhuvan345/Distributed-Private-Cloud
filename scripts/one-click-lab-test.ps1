param(
  [string]$RepoRoot = (Resolve-Path "$PSScriptRoot\..").Path,
  [string]$OrchestratorUrl = "http://127.0.0.1:8081",
  [string]$AdminToken = "vmesh_admin_local_super_secret",
  [string]$ProjectName = "CinemaShieldLabProject",
  [switch]$SkipInstall,
  [switch]$NoCleanStart,
  [switch]$NoCinemaShield,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"

function Resolve-CinemaShieldRoot {
  param([string]$Root)

  $lower = Join-Path $Root "cinemaShield"
  $upper = Join-Path $Root "CinemaShield"

  if (Test-Path $lower) { return (Resolve-Path $lower).Path }
  if (Test-Path $upper) { return (Resolve-Path $upper).Path }

  throw "CinemaShield folder not found. Expected '$lower' or '$upper'."
}

function Test-UrlHealthy {
  param(
    [string]$Url,
    [int]$Attempts = 40,
    [int]$DelayMs = 1000
  )

  for ($i = 0; $i -lt $Attempts; $i++) {
    try {
      $resp = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 4
      if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500) {
        return $true
      }
    } catch {
      Start-Sleep -Milliseconds $DelayMs
    }
  }
  return $false
}

function Ensure-NpmDeps {
  param([string]$Dir)

  $nodeModules = Join-Path $Dir "node_modules"
  if (Test-Path $nodeModules) {
    Write-Host "Dependencies already present: $Dir"
    return
  }

  Write-Host "Installing npm dependencies in $Dir ..."
  Push-Location $Dir
  try {
    npm install
  } finally {
    Pop-Location
  }
}

function Ensure-CinemaShieldPythonDeps {
  param([string]$CinemaShieldRoot)

  $venvPython = Join-Path $CinemaShieldRoot ".venv\Scripts\python.exe"
  $requirements = Join-Path $CinemaShieldRoot "requirements.txt"

  if (-not (Test-Path $venvPython)) {
    Write-Host "Creating CinemaShield virtual environment ..."
    Push-Location $CinemaShieldRoot
    try {
      python -m venv .venv
    } finally {
      Pop-Location
    }
  }

  Write-Host "Ensuring CinemaShield Python dependencies ..."
  & $venvPython -m pip install -r $requirements | Out-Host
}

$repoRoot = (Resolve-Path $RepoRoot).Path
$backendDir = Join-Path $repoRoot "backend"
$frontendDir = Join-Path $repoRoot "frontend"
$scriptsDir = Join-Path $repoRoot "scripts"
$startMaster = Join-Path $scriptsDir "start-lab-master.ps1"
$stopMaster = Join-Path $scriptsDir "stop-lab-master.ps1"
$bootstrap = Join-Path $scriptsDir "bootstrap-lab.ps1"
$credentialsPath = Join-Path $scriptsDir "cinemashield-bootstrap.json"

$cinemaRoot = Resolve-CinemaShieldRoot -Root $repoRoot
$cinemaFrontendDir = Join-Path $cinemaRoot "frontend"
$cinemaPython = Join-Path $cinemaRoot ".venv\Scripts\python.exe"

if (-not $SkipInstall) {
  Ensure-NpmDeps -Dir $backendDir
  Ensure-NpmDeps -Dir $frontendDir
  Ensure-CinemaShieldPythonDeps -CinemaShieldRoot $cinemaRoot
}

if (-not $NoCleanStart) {
  Write-Host "Stopping existing lab listeners for clean start ..."
  powershell -ExecutionPolicy Bypass -File $stopMaster -Ports @(8080, 8081, 8090, 9001, 9002, 9010, 5000)
}

Write-Host "Starting VaultMesh lab master stack ..."
powershell -ExecutionPolicy Bypass -File $startMaster -RepoRoot $repoRoot -OrchestratorUrl $OrchestratorUrl

if (-not (Test-UrlHealthy -Url "$OrchestratorUrl/health" -Attempts 50 -DelayMs 1000)) {
  throw "Orchestrator health check failed at $OrchestratorUrl/health"
}

Write-Host "Bootstrapping project + join code for CinemaShield ..."
powershell -ExecutionPolicy Bypass -File $bootstrap -OrchestratorUrl $OrchestratorUrl -AdminToken $AdminToken -ProjectName $ProjectName -OutputPath $credentialsPath

if (-not (Test-Path $credentialsPath)) {
  throw "Bootstrap output file not found: $credentialsPath"
}

$bootstrapData = Get-Content $credentialsPath -Raw | ConvertFrom-Json
$projectApiKey = [string]$bootstrapData.projectApiKey
$joinCode = [string]$bootstrapData.joinCode

if ([string]::IsNullOrWhiteSpace($projectApiKey)) {
  throw "Bootstrap did not return a projectApiKey."
}

if (-not $NoCinemaShield) {
  $cinemaCmd = @(
    "`$env:VAULTMESH_ENABLED='true'",
    "`$env:VAULTMESH_ORCHESTRATOR_URL='$OrchestratorUrl'",
    "`$env:VAULTMESH_PROJECT_API_KEY='$projectApiKey'",
    "`$env:VAULTMESH_TIMEOUT_SEC='60'",
    "`$env:VAULTMESH_MAX_PARALLEL='6'",
    "Set-Location '$cinemaFrontendDir'",
    "& '$cinemaPython' app.py"
  ) -join "; "

  Write-Host "Starting CinemaShield app with VaultMesh bridge ..."
  Start-Process powershell -ArgumentList @(
    "-NoExit",
    "-Command",
    "$host.UI.RawUI.WindowTitle = 'cinemashield'; $cinemaCmd"
  ) -WorkingDirectory $cinemaFrontendDir | Out-Null

  if (-not (Test-UrlHealthy -Url "http://localhost:5000/api/status" -Attempts 40 -DelayMs 1000)) {
    Write-Warning "CinemaShield status endpoint not ready yet. Continue and refresh browser in a few seconds."
  }
}

if (-not $NoBrowser) {
  Start-Process "http://localhost:8080" | Out-Null
  Start-Process "http://localhost:5000/producer" | Out-Null
  Start-Process "http://localhost:5000/theatre" | Out-Null
}

Write-Host ""
Write-Host "One-click lab test is ready." -ForegroundColor Green
Write-Host "Project Name  : $ProjectName"
Write-Host "Project API Key: $projectApiKey"
Write-Host "Join Code     : $joinCode"
Write-Host "Credentials   : $credentialsPath"
Write-Host ""
Write-Host "To stop services later:" -ForegroundColor Cyan
Write-Host "powershell -ExecutionPolicy Bypass -File scripts/one-click-stop-lab-test.ps1"