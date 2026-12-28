# Start Django Backend Dev Server
$ErrorActionPreference = "Stop"
$py = "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    throw "Virtual environment missing. Run scripts\setup-windows.ps1 first."
}
$env:DJANGO_DEBUG = "true"
& $py backend\manage.py migrate
Write-Host "Starting Django API on http://localhost:8000 ..." -ForegroundColor Cyan
& $py backend\manage.py runserver 0.0.0.0:8000
