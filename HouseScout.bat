@echo off
rem Starts HouseScout on this computer and opens it in the browser.
title HouseScout
cd /d "%~dp0"
node -e "process.exit(+process.versions.node.split('.')[0] >= 24 ? 0 : 1)" >nul 2>nul
if errorlevel 1 (
  echo HouseScout needs Node.js 24 or newer. Install it from https://nodejs.org, then open this again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Setting up. This happens once and takes about a minute.
  call npm ci --no-audit --no-fund
  if errorlevel 1 ( pause & exit /b 1 )
)
call npm run --silent build >nul
if errorlevel 1 (
  echo The site could not be built. Run "npm run build" to see why.
  pause
  exit /b 1
)
start "" /b cmd /c "ping -n 4 127.0.0.1 >nul & start http://localhost:4310"
call npm start --silent
pause
