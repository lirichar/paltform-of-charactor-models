# AI 角色生成平台

本项目当前是本地可运行的前后端一体原型，用于验证角色图片、Seedance 视频、腾讯混元 3D 模型和资产库的产品流程。

## 当前分支

```bash
feature/backend-foundation
```

## 启动

```bash
npm start
```

启动后访问：

```text
http://localhost:5178
```

也可以直接双击 `index.html` 预览前端。直接打开时，如果本地后端未启动，前端会自动使用 mock 数据。

## 后端接口

- `GET /api/health`：健康检查
- `GET /api/assets`：资产列表
- `GET /api/provider-configs`：读取模型 API 配置，密钥只返回掩码
- `PUT /api/provider-configs`：保存模型 API 配置
- `POST /api/generate/pose-image`：生成姿势图片
- `POST /api/generate/video`：生成 Seedance 视频
- `POST /api/generate/model`：生成腾讯混元 3D 模型

## 模型接入点

后端模型适配集中在：

```text
server/providers.js
```

配置集中在：

```text
server/config.js
```

现在可以在前端“模型配置”页面直接填写：

- Endpoint
- API Key
- 认证方式：Bearer / x-api-key / 无认证
- 请求模式：通用 JSON / OpenAI 图片
- 已规范的请求模式：
  - `openai-image`
  - `volcengine-seedream-image`
  - `gemini-image`
  - `volcengine-seedance-task`
  - `tencent-hunyuan3d`
- 模型名
- 结果 URL 路径
- 额外 Headers

配置保存到：

```text
data/provider-configs.json
```

该文件已被 `.gitignore` 忽略。启用并填写 endpoint 后，生成任务会优先调用真实模型接口；未启用时继续走 mock。

也可以通过环境变量预留配置：

```text
DOUBAO_IMAGE_ENDPOINT
DOUBAO_API_KEY
GPT_IMAGE_ENDPOINT
OPENAI_API_KEY
NANOBANANA_IMAGE_ENDPOINT
NANOBANANA_API_KEY
SEEDANCE_ENDPOINT
SEEDANCE_API_KEY
HUNYUAN_3D_ENDPOINT
HUNYUAN_API_KEY
```

## 数据

本地生成资产保存在：

```text
data/assets.json
```

该文件已被 `.gitignore` 忽略，避免把本地生成数据提交进仓库。

模型 API Key 目前只适合本地开发保存。上线前需要改成数据库加密存储或密钥管理服务。

更详细的供应商 API 格式见：

```text
docs/provider-api-normalization.md
```
