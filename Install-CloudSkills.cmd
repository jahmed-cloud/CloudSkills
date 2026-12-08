@echo off
setlocal
node.exe -e "process.exit(process.versions.node.split('.')[0] === '24' ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
    echo Install Node.js 24 with npm from https://nodejs.org, then reopen the installer.
    goto failed
)
if "%~1"=="" (
    node.exe "%~dp0scripts\start-cloud-build.js" --pick
) else (
    node.exe "%~dp0scripts\start-cloud-build.js" %*
)
if errorlevel 1 goto failed
exit /b 0

:failed
if "%~1"=="" pause
exit /b 1
