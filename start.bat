@echo off
cd /d "%~dp0"
start "" "http://localhost:5174"
call npm run dev
