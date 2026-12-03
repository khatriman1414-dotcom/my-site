@echo off
cd /d "%~dp0"
echo Starting MERO SHOP local server...
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo Node.js is not installed.
  echo Download and install it from https://nodejs.org ^(choose the LTS version^), then run this file again.
  pause
  exit /b 1
)
node server.js
pause
