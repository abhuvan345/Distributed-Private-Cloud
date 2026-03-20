param(
  [string]$Action = "",
  [string]$MasterHostIp = "localhost",
  [string]$NodeName = "node-lab-01",
  [int]$NodePort = 9010,
  [string]$JoinCode = "",
  [string]$ProjectName = "LabExternalProject",
  [string]$BootstrapOutputPath = ""
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path "$PSScriptRoot\..").Path
$startMaster = Join-Path $repoRoot "scripts\start-lab-master.ps1"
$stopMaster = Join-Path $repoRoot "scripts\stop-lab-master.ps1"
$bootstrap = Join-Path $repoRoot "scripts\bootstrap-lab.ps1"
$startWorker = Join-Path $repoRoot "scripts\start-worker-node.ps1"

function Invoke-StartMaster {
  powershell -ExecutionPolicy Bypass -File $startMaster
}

function Invoke-StopMaster {
  powershell -ExecutionPolicy Bypass -File $stopMaster
}

function Invoke-Bootstrap {
  if ([string]::IsNullOrWhiteSpace($BootstrapOutputPath)) {
    powershell -ExecutionPolicy Bypass -File $bootstrap -ProjectName $ProjectName
    return
  }

  powershell -ExecutionPolicy Bypass -File $bootstrap -ProjectName $ProjectName -OutputPath $BootstrapOutputPath
}

function Invoke-StartWorker {
  if ([string]::IsNullOrWhiteSpace($JoinCode)) {
    Write-Host "JoinCode is required for worker start." -ForegroundColor Yellow
    return
  }

  powershell -ExecutionPolicy Bypass -File $startWorker -NodeName $NodeName -NodePort $NodePort -MasterHostIp $MasterHostIp -JoinCode $JoinCode
}

function Invoke-HealthCheck {
  $targets = @(
    "http://$MasterHostIp`:8081/health",
    "http://$MasterHostIp`:8090/health",
    "http://$MasterHostIp`:9001/health",
    "http://$MasterHostIp`:9002/health",
    "http://$MasterHostIp`:8080"
  )

  foreach ($url in $targets) {
    try {
      $resp = Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 4
      Write-Host "OK   $url  [$($resp.StatusCode)]"
    } catch {
      Write-Host "FAIL $url" -ForegroundColor Red
    }
  }
}

function Show-Menu {
  Write-Host ""
  Write-Host "VaultMesh Lab Launcher" -ForegroundColor Cyan
  Write-Host "1. Start Master Stack"
  Write-Host "2. Bootstrap Project + Join Code"
  Write-Host "3. Start Worker Node"
  Write-Host "4. Stop Master Stack"
  Write-Host "5. Health Check"
  Write-Host "0. Exit"
  Write-Host ""
}

function Run-Action {
  param([string]$Selected)

  switch ($Selected.ToLowerInvariant()) {
    "start-master" { Invoke-StartMaster; return }
    "bootstrap" { Invoke-Bootstrap; return }
    "start-worker" { Invoke-StartWorker; return }
    "stop-master" { Invoke-StopMaster; return }
    "health" { Invoke-HealthCheck; return }
    "1" { Invoke-StartMaster; return }
    "2" { Invoke-Bootstrap; return }
    "3" {
      if ([string]::IsNullOrWhiteSpace($JoinCode)) {
        $JoinCode = Read-Host "Enter Join Code"
      }
      if ($MasterHostIp -eq "localhost") {
        $inputIp = Read-Host "Master Host IP (press enter for localhost)"
        if (-not [string]::IsNullOrWhiteSpace($inputIp)) {
          $MasterHostIp = $inputIp
        }
      }
      $inputName = Read-Host "Node Name (default: $NodeName)"
      if (-not [string]::IsNullOrWhiteSpace($inputName)) {
        $NodeName = $inputName
      }
      $inputPort = Read-Host "Node Port (default: $NodePort)"
      if (-not [string]::IsNullOrWhiteSpace($inputPort)) {
        $NodePort = [int]$inputPort
      }
      Invoke-StartWorker
      return
    }
    "4" { Invoke-StopMaster; return }
    "5" { Invoke-HealthCheck; return }
    "0" { return "exit" }
    default {
      Write-Host "Unknown action: $Selected" -ForegroundColor Yellow
      return
    }
  }
}

if (-not [string]::IsNullOrWhiteSpace($Action)) {
  Run-Action -Selected $Action | Out-Null
  exit 0
}

while ($true) {
  Show-Menu
  $choice = Read-Host "Select option"
  $result = Run-Action -Selected $choice
  if ($result -eq "exit") {
    break
  }
}
