param(
  [switch]$InstallDeps,
  [switch]$SkipPortCleanup
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

Write-Host "[code-visualizer] Root: $root" -ForegroundColor Cyan

if ($InstallDeps -or -not (Test-Path "$root\backend\node_modules") -or -not (Test-Path "$root\frontend\node_modules")) {
  Write-Host "[code-visualizer] Installing dependencies..." -ForegroundColor Yellow
  npm run install:all
}

if (-not $SkipPortCleanup) {
  Write-Host "[code-visualizer] Cleaning ports 3000 and 3001..." -ForegroundColor Yellow
  $ports = 3000, 3001
  $pids = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $ports -contains $_.LocalPort } |
    Select-Object -ExpandProperty OwningProcess -Unique

  if ($pids) {
    Stop-Process -Id $pids -Force -ErrorAction SilentlyContinue
  }
}

$backendCmd = "Set-Location '$root'; npm --prefix backend run dev"
$frontendCmd = "Set-Location '$root'; npm --prefix frontend run dev"

$shellExe = if (Get-Command pwsh -ErrorAction SilentlyContinue) {
  'pwsh'
} else {
  'powershell.exe'
}

Write-Host "[code-visualizer] Using shell: $shellExe" -ForegroundColor Cyan

Write-Host "[code-visualizer] Starting backend in a new terminal..." -ForegroundColor Green
Start-Process $shellExe -ArgumentList @('-NoExit', '-Command', $backendCmd)

Start-Sleep -Seconds 1

Write-Host "[code-visualizer] Starting frontend in a new terminal..." -ForegroundColor Green
Start-Process $shellExe -ArgumentList @('-NoExit', '-Command', $frontendCmd)

Start-Sleep -Seconds 2

try {
  $health = Invoke-WebRequest -UseBasicParsing http://localhost:3001/health -TimeoutSec 3
  Write-Host "[code-visualizer] Backend health: $($health.Content)" -ForegroundColor Green
} catch {
  Write-Host "[code-visualizer] Backend health check pending. Wait a few seconds." -ForegroundColor Yellow
}

Write-Host "[code-visualizer] Frontend URL: http://localhost:3000" -ForegroundColor Cyan
Write-Host "[code-visualizer] Done." -ForegroundColor Cyan
