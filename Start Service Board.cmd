@echo off
setlocal
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Service Board needs Node.js 24 or newer for Windows x64.
  echo Install it from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
node.exe "%~dp0cli.mjs"
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0
