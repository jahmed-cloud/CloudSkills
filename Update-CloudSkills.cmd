@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist .git (
    echo For ZIP installs, extract the latest release into the same folder and run Install-CloudSkills.cmd.
    goto failed
)
git branch --show-current | findstr /x main >nul || goto failed
git diff --quiet HEAD -- || goto failed
git pull --ff-only origin main || goto failed
call npm.cmd ci --omit=dev || goto failed
node src\cli\index.js doctor || goto failed
call Install-CloudSkills.cmd %*
exit /b %errorlevel%
:failed
echo Update stopped. Check Node.js 24, Git, and a clean main branch.
if "%~1"=="" pause
exit /b 1
