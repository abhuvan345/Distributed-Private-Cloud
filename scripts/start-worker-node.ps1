param(
  [Parameter(Mandatory = $true)][string]$NodeName,
  [Parameter(Mandatory = $true)][int]$NodePort,
  [Parameter(Mandatory = $true)][string]$MasterHostIp,
  [Parameter(Mandatory = $true)][string]$JoinCode,
  [string]$RepoRoot = (Resolve-Path "$PSScriptRoot\..").Path
)

$ErrorActionPreference = "Stop"

$backendDir = Join-Path $RepoRoot "backend"
$baseUrl = "http://$MasterHostIp`:$NodePort"
$orchestratorUrl = "http://$MasterHostIp`:8081"
$dataDir = "./data/$NodeName"

Write-Host "Starting worker node $NodeName on port $NodePort"
Write-Host "Orchestrator: $orchestratorUrl"

$command = "`$env:NODE_PORT='$NodePort'; `$env:NODE_BASE_URL='$baseUrl'; `$env:NODE_NAME='$NodeName'; `$env:NODE_DATA_DIR='$dataDir'; `$env:NODE_ORCHESTRATOR_URL='$orchestratorUrl'; `$env:NODE_JOIN_CODE='$JoinCode'; npm run dev:node"

Start-Process powershell -ArgumentList @(
  "-NoExit",
  "-Command",
  "$host.UI.RawUI.WindowTitle = 'worker-$NodeName'; $command"
) -WorkingDirectory $backendDir | Out-Null

Write-Host "Worker node process launched."
