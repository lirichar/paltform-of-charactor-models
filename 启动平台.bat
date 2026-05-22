@echo off
chcp 65001 >nul
title AI 角色生成平台 - 快速启动

echo ╔══════════════════════════════════════════════════════════════╗
echo ║                 AI 角色生成平台 - 快速启动                    ║
echo ╚══════════════════════════════════════════════════════════════╝
echo.

cd /d "%~dp0"

echo [1/3] 检查 Node.js 环境...
node --version >nul 2>&1
if %errorlevel% neq 0 (
    echo.
    echo ❌ 错误: 未找到 Node.js，请先安装 Node.js 18+
    echo    下载地址: https://nodejs.org/
    pause
    exit /b 1
)
echo ✅ Node.js 已安装
node --version
echo.

echo [2/3] 检查依赖包...
if not exist "node_modules" (
    echo ⚠️  未找到 node_modules，正在安装依赖...
    call npm install
    if %errorlevel% neq 0 (
        echo ❌ 依赖安装失败，请检查网络连接
        pause
        exit /b 1
    )
    echo ✅ 依赖安装完成
) else (
    echo ✅ 依赖已安装
)
echo.

echo [3/3] 检查数据库初始化...
if not exist "data" (
    echo ⚠️  未找到 data 目录，正在初始化数据库...
    call npm run init-db
    if %errorlevel% neq 0 (
        echo ❌ 数据库初始化失败
        pause
        exit /b 1
    )
    echo ✅ 数据库初始化完成
    echo.
    echo ┌──────────────────────────────────────────────────────────┐
    echo │  默认管理员账号: admin@platform.local                    │
    echo │  默认管理员密码: admin123                                │
    echo │  请登录后立即修改密码！                                   │
    echo └──────────────────────────────────────────────────────────┘
) else (
    echo ✅ 数据库已存在
)
echo.

echo ══════════════════════════════════════════════════════════════
echo 🚀 正在启动服务器...
echo.
echo 访问地址: http://localhost:5178
echo 管理后台: http://localhost:5178/admin.html
echo.
echo 按 Ctrl+C 停止服务器
echo ══════════════════════════════════════════════════════════════
echo.

call npm start

pause
