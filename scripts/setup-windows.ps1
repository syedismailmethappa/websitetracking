# PulseWatch AI - Windows Setup Script
$ErrorActionPreference = "Stop"

Write-Host "Setting up PulseWatch AI frontend dependencies..." -ForegroundColor Cyan
npm install

Write-Host "Setting up Python virtual environment for Django backend..." -ForegroundColor Cyan
if (-not (Test-Path "backend\.venv")) {
    python -m venv backend\.venv
}

& "backend\.venv\Scripts\python.exe" -m pip install --upgrade pip
& "backend\.venv\Scripts\python.exe" -m pip install -r backend\requirements.txt

if (-not (Test-Path "backend\.env")) {
    Copy-Item "backend\.env.example" "backend\.env"
    Write-Host "Created backend\.env from example. Populate DJANGO_SECRET_KEY and DATABASE_URL before starting." -ForegroundColor Yellow
}

Write-Host "Setup complete. Run scripts\start-backend.ps1 and scripts\start-frontend.ps1." -ForegroundColor Green
