param(
  [string]$RepoRoot = (Resolve-Path "$PSScriptRoot\..").Path,
  [string]$OrchestratorUrl = "http://localhost:8081",
  [string]$FrontendUrl = "http://localhost:8080"
)

$ErrorActionPreference = "Stop"

function Start-ServiceProcess {
  param(
    [string]$WorkingDir,
    [string]$Command,
    [string]$Title
  )

  Start-Process powershell -ArgumentList @(
    "-NoExit",
    "-Command",
    "$host.UI.RawUI.WindowTitle = '$Title'; $Command"
  ) -WorkingDirectory $WorkingDir | Out-Null
}

Write-Host "Starting lab services from $RepoRoot ..."

$backendDir = Join-Path $RepoRoot "backend"
$frontendDir = Join-Path $RepoRoot "frontend"

Start-ServiceProcess -WorkingDir $backendDir -Title "vault" -Command "npm run dev:vault"
Start-ServiceProcess -WorkingDir $backendDir -Title "orchestrator" -Command "`$env:ORCHESTRATOR_PORT='8081'; `$env:ORCHESTRATOR_URL='http://localhost:8081'; npm run dev:orchestrator"
Start-ServiceProcess -WorkingDir $backendDir -Title "node-a" -Command "`$env:NODE_PORT='9001'; `$env:NODE_BASE_URL='http://localhost:9001'; `$env:NODE_NAME='node-a'; `$env:NODE_DATA_DIR='./data/node-a'; `$env:NODE_ORCHESTRATOR_URL='http://localhost:8081'; npm run dev:node"
Start-ServiceProcess -WorkingDir $backendDir -Title "node-b" -Command "`$env:NODE_PORT='9002'; `$env:NODE_BASE_URL='http://localhost:9002'; `$env:NODE_NAME='node-b'; `$env:NODE_DATA_DIR='./data/node-b'; `$env:NODE_ORCHESTRATOR_URL='http://localhost:8081'; npm run dev:node"
Start-ServiceProcess -WorkingDir $frontendDir -Title "frontend" -Command "npm run dev"

Start-Sleep -Seconds 4

try {
  $orch = Invoke-WebRequest -UseBasicParsing "$OrchestratorUrl/health" -TimeoutSec 5
  Write-Host "Orchestrator: $($orch.StatusCode)"
} catch {
  Write-Warning "Orchestrator health check failed."
}

try {
  $front = Invoke-WebRequest -UseBasicParsing $FrontendUrl -TimeoutSec 5
  Write-Host "Frontend: $($front.StatusCode)"
} catch {
  Write-Warning "Frontend health check failed."
}

Write-Host "Lab master is launching. Open $FrontendUrl"
