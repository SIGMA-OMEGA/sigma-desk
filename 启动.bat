@echo off
setlocal
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=

if not exist "node_modules\electron\dist\electron.exe" (
  echo [Sigma Desk] Installing dependencies...
  call npm ci
  if errorlevel 1 goto :err
)

if not exist "dist\index.html" (
  echo [Sigma Desk] Building app...
  call npm run build
  if errorlevel 1 goto :err
)

if not exist "dist-electron\main.js" (
  echo [Sigma Desk] Building Electron main...
  call npm run build:electron
  if errorlevel 1 goto :err
)

start "" "node_modules\electron\dist\electron.exe" .
exit /b 0

:err
echo [Sigma Desk] Launch failed.
pause
exit /b 1
