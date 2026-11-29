@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 AGY Go Sync Hub...
start "" "http://127.0.0.1:17480"
node bridge\dist\index.js
pause
