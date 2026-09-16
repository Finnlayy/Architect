@echo off
REM Omega-NIO — Overnight Grid/GA Optimizer (02:30 Berlin)
cd /d "%~dp0.."
if not exist "logs" mkdir logs
call node_modules\.bin\tsx scripts\omega-optimize.ts >> logs\optimizer.log 2>&1
