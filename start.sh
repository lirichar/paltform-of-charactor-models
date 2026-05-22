#!/bin/bash

echo "╔══════════════════════════════════════════════════════════════╗"
echo "║                 AI 角色生成平台 - 快速启动                    ║"
echo "╚══════════════════════════════════════════════════════════════╝"
echo ""

cd "$(dirname "$0")"

echo "[1/3] 检查 Node.js 环境..."
if ! command -v node &> /dev/null; then
    echo ""
    echo "❌ 错误: 未找到 Node.js，请先安装 Node.js 18+"
    echo "   下载地址: https://nodejs.org/"
    read -p "按回车键退出..."
    exit 1
fi
echo "✅ Node.js 已安装"
node --version
echo ""

echo "[2/3] 检查依赖包..."
if [ ! -d "node_modules" ]; then
    echo "⚠️  未找到 node_modules，正在安装依赖..."
    npm install
    if [ $? -ne 0 ]; then
        echo "❌ 依赖安装失败，请检查网络连接"
        read -p "按回车键退出..."
        exit 1
    fi
    echo "✅ 依赖安装完成"
else
    echo "✅ 依赖已安装"
fi
echo ""

echo "[3/3] 检查数据库初始化..."
if [ ! -d "data" ]; then
    echo "⚠️  未找到 data 目录，正在初始化数据库..."
    npm run init-db
    if [ $? -ne 0 ]; then
        echo "❌ 数据库初始化失败"
        read -p "按回车键退出..."
        exit 1
    fi
    echo "✅ 数据库初始化完成"
    echo ""
    echo "┌──────────────────────────────────────────────────────────┐"
    echo "│  默认管理员账号: admin@platform.local                    │"
    echo "│  默认管理员密码: admin123                                │"
    echo "│  请登录后立即修改密码！                                   │"
    echo "└──────────────────────────────────────────────────────────┘"
else
    echo "✅ 数据库已存在"
fi
echo ""

echo "══════════════════════════════════════════════════════════════"
echo "🚀 正在启动服务器..."
echo ""
echo "访问地址: http://localhost:5178"
echo "管理后台: http://localhost:5178/admin.html"
echo ""
echo "按 Ctrl+C 停止服务器"
echo "══════════════════════════════════════════════════════════════"
echo ""

npm start
