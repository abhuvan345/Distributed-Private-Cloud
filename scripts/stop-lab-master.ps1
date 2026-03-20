param(
  [int[]]$Ports = @(8080, 8081, 8090, 9001, 9002)
)

$ErrorActionPreference = "SilentlyContinue"

foreach ($port in $Ports) {
  $listeners = Get-NetTCPConnection -LocalPort $port -State Listen
  if (-not $listeners) {
    continue
  }

  $pids = $listeners | Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($ownerId in $pids) {
    try {
      Stop-Process -Id $ownerId -Force -ErrorAction Stop
      Write-Host "Stopped PID $ownerId on port $port"
    } catch {
      Write-Warning "Could not stop PID $ownerId on port $port"
    }
  }
}

Write-Host "Lab services stop command completed."
