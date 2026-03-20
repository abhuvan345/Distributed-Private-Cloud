param(
  [string]$OrchestratorUrl = "http://localhost:8081",
  [string]$AdminToken = "vmesh_admin_local_super_secret",
  [string]$ProjectName = "LabExternalProject",
  [int]$JoinCodeTtlSeconds = 3600,
  [string]$OutputPath = ""
)

$ErrorActionPreference = "Stop"

$adminHeaders = @{ "x-admin-token" = $AdminToken }

$projectResp = Invoke-WebRequest -UseBasicParsing -Method POST -Uri "$OrchestratorUrl/api/projects" -Headers $adminHeaders -ContentType "application/json" -Body (@{ name = $ProjectName } | ConvertTo-Json)
$project = $projectResp.Content | ConvertFrom-Json

$joinResp = Invoke-WebRequest -UseBasicParsing -Method POST -Uri "$OrchestratorUrl/api/join-codes" -Headers $adminHeaders -ContentType "application/json" -Body (@{ expiresInSeconds = $JoinCodeTtlSeconds } | ConvertTo-Json)
$join = $joinResp.Content | ConvertFrom-Json

Write-Host "Project ID: $($project.projectId)"
Write-Host "Project API Key: $($project.apiKey)"
Write-Host "Join Code: $($join.code)"
Write-Host "Join Code Expires At: $([DateTimeOffset]::FromUnixTimeMilliseconds($join.expiresAt).ToLocalTime())"

$result = [PSCustomObject]@{
  projectId = $project.projectId
  projectApiKey = $project.apiKey
  joinCode = $join.code
  joinCodeExpiresAt = $join.expiresAt
  generatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  orchestratorUrl = $OrchestratorUrl
}

if (-not [string]::IsNullOrWhiteSpace($OutputPath)) {
  $result | ConvertTo-Json -Depth 5 | Set-Content -Path $OutputPath -Encoding UTF8
  Write-Host "Exported bootstrap credentials to: $OutputPath"
}

Write-Host ""
Write-Host "Worker quick start command template:"
Write-Host "powershell -ExecutionPolicy Bypass -File scripts/start-worker-node.ps1 -NodeName node-lab-01 -NodePort 9010 -MasterHostIp <MASTER_IP> -JoinCode $($join.code)"
