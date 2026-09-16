@echo off
REM Omega-NIO — Pre-Open Scan (15:00 Berlin / 9:00 ET)
cd /d "%~dp0.."
if not exist "logs" mkdir logs
call node_modules\.bin\tsx scripts\omega-scan.ts preopen >> logs\preopen_scan.log 2>&1
