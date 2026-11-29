@echo off
setlocal
cd /d "%~dp0"
if exist "F:\tools\node\node.exe" set "PATH=F:\tools\node;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH.
  pause
  exit /b 1
)
echo Starting AGY Go Sync Hub on http://127.0.0.1:17480 ...
start "" "http://127.0.0.1:17480"
node bridge\dist\index.js
pause
