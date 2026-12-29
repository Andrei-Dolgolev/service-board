@echo off
setlocal
node --disable-warning=ExperimentalWarning "%~dp0board.mjs" %*
exit /b %errorlevel%
