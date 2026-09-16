@echo off
REM Omega-NIO — Settle decision journal + label outcomes (18:00 Berlin)
cd /d "%~dp0.."
if not exist "logs" mkdir logs
call node_modules\.bin\tsx scripts\omega-journal-settle.ts >> logs\labeling.log 2>&1
