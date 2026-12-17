@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0.." || exit /b 1
if not exist "package.json" (
  echo Extract the complete GitDock ZIP before running this installer.
  set "result=1"
  goto done
)
call npm.cmd run install:codex
set "result=%errorlevel%"
if "%result%"=="0" (
  echo Installed. Open a new local Codex session and select Side panel ^> + ^> GitDock.
  echo If GitDock is missing or still shows the old version, restart Codex.
) else (
  echo Installation failed. Check Node.js, npm, Git and the Codex CLI on PATH.
)
:done
popd
if not defined CI (
  echo Press any key to continue . . .
  pause >nul
)
exit /b %result%
