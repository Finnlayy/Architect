@echo off
REM Omega-NIO — Morning Pre-Market Scan (07:00 Berlin)
cd /d "%~dp0.."
if not exist "logs" mkdir logs
call node_modules\.bin\tsx scripts\omega-scan.ts morning >> logs\morning_scan.log 2>&1
