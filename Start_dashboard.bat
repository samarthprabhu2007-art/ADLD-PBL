@echo off
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  python Phase2_UI\run_dashboard.py %*
) else (
  py -3 Phase2_UI\run_dashboard.py %*
)
if errorlevel 1 pause
