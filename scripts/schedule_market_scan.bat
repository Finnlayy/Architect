@echo off
REM Omega-NIO — Market Hours Scan (16:00 Berlin / 10:00 ET)
cd /d "%~dp0.."
if not exist "logs" mkdir logs
call node_modules\.bin\tsx scripts\omega-scan.ts market >> logs\market_scan.log 2>&1
