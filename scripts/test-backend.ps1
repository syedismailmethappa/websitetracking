# Run Django Backend Test Suite
$ErrorActionPreference = "Stop"
$py = "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    throw "Virtual environment missing. Run scripts\setup-windows.ps1 first."
}
$env:DJANGO_DEBUG = "true"
& $py backend\manage.py test apps.core.tests --verbosity=2
