@echo off
setlocal
set "runtime=node"
if exist "%~dp0runtime\node.exe" set "runtime=%~dp0runtime\node.exe"
"%runtime%" --disable-warning=ExperimentalWarning "%~dp0board.mjs" %*
exit /b %errorlevel%
