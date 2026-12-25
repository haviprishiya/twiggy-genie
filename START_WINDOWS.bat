@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
 echo Install Node.js LTS version 22.13 or newer: https://nodejs.org/
 pause
 exit /b 1
)
call npm ci
if errorlevel 1 goto fail
call npm run build
if errorlevel 1 goto fail
echo.
echo Open http://localhost:3000 in your browser after the server starts.
echo Press Ctrl+C to stop the server.
call npm start
goto end
:fail
echo Setup failed. Read the error above and check your internet connection.
pause
exit /b 1
:end
pause
