@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Naiwa AI Platform - Repair Dependencies

cd /d "%~dp0"

echo ============================================================
echo  Naiwa AI Platform - Repair Dependencies
echo ============================================================
echo.

echo [1/3] Checking Node.js and npm...
where node >nul 2>nul
if errorlevel 1 (
    echo ERROR: Node.js was not found in PATH.
    echo Install Node.js 18+ from https://nodejs.org/ then reopen this window.
    pause
    exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
    echo ERROR: npm was not found in PATH.
    echo Reinstall Node.js 18+ and include npm.
    pause
    exit /b 1
)
node --version
call npm --version
echo.

echo [2/3] Removing old dependency folders...
if exist "node_modules" rmdir /s /q "node_modules"
if exist "package-lock.json" del /f /q "package-lock.json"
echo.

echo [3/3] Installing dependencies for this Windows/Node version...
call npm install
if errorlevel 1 (
    echo.
    echo ERROR: npm install failed.
    echo If the error mentions node-gyp or Visual Studio Build Tools, install:
    echo   - Visual Studio Build Tools 2022
    echo   - Desktop development with C++ workload
    echo Then run this script again.
    pause
    exit /b 1
)

echo.
echo Verifying better-sqlite3 native binding...
node -e "const Database=require('better-sqlite3'); const db=new Database(':memory:'); db.close(); console.log('better-sqlite3 OK');"
if errorlevel 1 (
    echo ERROR: better-sqlite3 still cannot load.
    echo Try upgrading Node.js to the latest Node 20 LTS and run this script again.
    pause
    exit /b 1
)

echo.
echo Dependencies repaired successfully. You can now run 启动平台.bat
pause
endlocal
