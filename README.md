# 奶娃 AI 定制平台

本地可运行的前后端一体平台，提供“角色图片 + 奶娃参考图 → 带角色特征的奶娃图片 → Seedance 视频 → 腾讯混元 3D 模型”的完整资产流程。用户注册即获积分，按生成类型扣费，无需自行配置 API Key。

本分支是奶娃定制化平台：视频和模型素材必须来自资产库，不能在视频/模型步骤直接上传。

## 当前分支

```bash
feature/naiwa-platform
```

## 启动

```bash
# 安装依赖
npm install

# 初始化数据库（首次运行，创建表和默认管理员）
npm run init-db

# 启动服务器
npm start
```

启动后访问 `http://localhost:5178`

默认管理员：`admin@platform.local` / `admin123`（请立即修改密码）

## 用户系统

- 注册/登录（邮箱 + 密码）
- JWT 认证（access token 2 小时 + refresh token 30 天）
- 每个用户数据完全隔离（资产、任务、积分）
- 新用户注册赠送 10 积分

## 积分定价

| 生成类型 | 消耗积分 |
|----------|----------|
| 奶娃图片 | 1 |
| Seedance 视频 | 5 |
| 3D 模型 | 10 |

充值套餐（即将上线）：

| 套餐 | 价格 | 积分 | 有效期 |
|------|------|------|--------|
| 免费体验 | ¥0 | 10 | 永久 |
| 月卡 | ¥29 | 500 | 30天 |
| 季卡 | ¥79 | 1500 | 90天 |
| 年卡 | ¥299 | 7000 | 365天 |

## 奶娃定制流程

1. 在「奶娃图片」页面上传角色图片和对应的奶娃参考图，生成带有角色特征的奶娃图片资产。
2. 在「资产库」中选择已生成的奶娃图片，点击「用于视频」或「用于模型」。
3. 视频和 3D 模型步骤只接受资产库中的图片素材，不允许直接上传本地图片，确保所有后续产物都有可追溯的奶娃图片资产来源。

## API 接口

### 公开接口（无需认证）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/register` | 注册 |
| POST | `/api/auth/login` | 登录 |
| POST | `/api/auth/refresh` | 刷新令牌 |
| GET | `/api/health` | 健康检查 |
| GET | `/api/pricing` | 定价信息 |

### 用户接口（需 JWT）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/auth/profile` | 获取个人信息 |
| PUT | `/api/auth/profile` | 修改个人信息/密码 |
| POST | `/api/auth/logout` | 退出登录 |
| GET | `/api/assets` | 我的资产列表 |
| POST | `/api/upload/image` | 上传图片 |
| POST | `/api/generate/pose-image` | 生成奶娃图片（1 积分，角色图 + 奶娃参考图） |
| POST | `/api/generate/video` | 生成视频（5 积分） |
| POST | `/api/generate/model` | 生成 3D 模型（10 积分） |
| GET | `/api/jobs` | 我的任务列表 |
| GET | `/api/jobs/:id` | 查看任务 |
| POST | `/api/jobs/:id/poll` | 轮询任务 |
| GET | `/api/credits/balance` | 积分余额 |
| GET | `/api/credits/history` | 积分消费记录 |

### 管理员接口（需 admin 角色）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/admin/users` | 用户列表 |
| PUT | `/api/admin/users/:id/status` | 停用/启用用户 |
| POST | `/api/admin/users/:id/credits` | 为用户充值积分 |
| GET | `/api/admin/credits/overview` | 积分总览 |
| GET | `/api/admin/providers` | 平台供应商配置 |
| PUT | `/api/admin/providers/:id` | 更新供应商配置 |
| POST | `/api/admin/providers/:id/test` | 测试供应商连接 |
| GET | `/api/admin/audit-logs` | 审计日志 |

## 数据库

使用 SQLite（better-sqlite3），数据文件位于 `data/platform.db`。

主要表：users、assets、jobs、transactions、platform_providers、audit_logs、refresh_tokens

## 技术栈

- 后端：Node.js 原生 HTTP + SQLite
- 前端：纯 HTML/CSS/JS
- 认证：bcryptjs + jsonwebtoken
- 加密：AES-256-GCM（可选）

## 环境变量

```text
PORT                        服务端口（默认 5178）
MOCK_MODE                   设 false 关闭 mock
JWT_SECRET                  JWT 签名密钥（生产环境务必修改）
ENCRYPTION_KEY              API Key 加密密钥（可选）
POLL_INTERVAL               轮询间隔毫秒（默认 5000）
POLL_MAX_ATTEMPTS           最大轮询次数（默认 120）
```

## 项目结构

```
├── index.html              # 前端主页面（含登录/注册/积分）
├── app.js                  # 前端逻辑
├── styles.css              # 全局样式
├── package.json            # 项目元信息
├── server/
│   ├── index.js            # HTTP 服务器 + 路由
│   ├── db.js               # 数据库初始化与连接
│   ├── auth.js             # 认证模块（注册/登录/JWT）
│   ├── credits.js          # 积分与计费模块
│   ├── config.js           # 配置
│   ├── providers.js        # 供应商适配（保留）
│   ├── storage.js          # JSON 文件存储（保留兼容）
│   ├── crypto.js           # 加密工具
│   ├── mutex.js            # 互斥锁
│   ├── tc3-signer.js       # 腾讯云签名
│   └── jobs.js             # 任务管理（保留兼容）
├── docs/
│   ├── api.md
│   └── provider-api-normalization.md
└── data/                   # 运行时数据
    └── platform.db         # SQLite 数据库
```
