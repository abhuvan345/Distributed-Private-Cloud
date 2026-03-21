param(
  [string]$RepoRoot = (Resolve-Path "$PSScriptRoot\..").Path,
  [switch]$KeepBootstrapFile
)

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path $RepoRoot).Path
$stopMaster = Join-Path $repoRoot "scripts\stop-lab-master.ps1"
$bootstrapFile = Join-Path $repoRoot "scripts\cinemashield-bootstrap.json"

Write-Host "Stopping VaultMesh + CinemaShield lab listeners ..."
powershell -ExecutionPolicy Bypass -File $stopMaster -Ports @(8080, 8081, 8090, 9001, 9002, 9010, 5000)

if (-not $KeepBootstrapFile -and (Test-Path $bootstrapFile)) {
  Remove-Item -Path $bootstrapFile -Force
  Write-Host "Removed bootstrap file: $bootstrapFile"
}

Write-Host "Lab test stack stopped." -ForegroundColor Green