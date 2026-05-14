# 模型 API 格式规范

本文档记录当前平台对豆包/GPT/Nano Banana/Seedance/腾讯混元的统一接入规范。目标是让前端只理解统一资产与任务，不直接绑定供应商字段。

## 统一概念

### ProviderConfig

```json
{
  "id": "gpt",
  "name": "GPT Image",
  "category": "image",
  "enabled": true,
  "endpoint": "https://api.openai.com/v1/images/generations",
  "method": "POST",
  "requestMode": "openai-image",
  "authType": "bearer",
  "apiKey": "只在后端保存",
  "model": "gpt-image-1",
  "responseAssetUrlPath": "data.0.url",
  "extraHeaders": {}
}
```

### 统一资产

所有供应商响应都落成同一种资产：

```json
{
  "id": "uuid",
  "type": "image | video | model",
  "title": "资产标题",
  "description": "资产描述",
  "tags": ["供应商", "格式"],
  "createdAt": "ISO 时间",
  "providerJobId": "供应商任务 ID",
  "providerResult": {
    "assetUrl": "供应商输出地址或结果路径",
    "raw": {}
  },
  "payload": {}
}
```

## 请求模式

### `openai-image`

用途：GPT Image。

Endpoint：

```text
POST https://api.openai.com/v1/images/generations
Authorization: Bearer <OPENAI_API_KEY>
```

请求体：

```json
{
  "model": "gpt-image-1",
  "prompt": "保持角色一致，生成站立展示图",
  "size": "1024x1024"
}
```

响应解析：

```text
providerJobId = id
assetUrl = data.0.url
```

### `volcengine-seedream-image`

用途：豆包/Seedream 图片生成。

Endpoint：

```text
POST https://ark.cn-beijing.volces.com/api/v3/images/generations
Authorization: Bearer <ARK_API_KEY>
```

请求体：

```json
{
  "model": "doubao-seedream-4-0-250828",
  "prompt": "保持角色一致，生成站立展示图",
  "response_format": "url",
  "size": "2K"
}
```

响应解析：

```text
assetUrl = data.0.url
```

### `gemini-image`

用途：Nano Banana，即 Gemini 图片生成。

Endpoint：

```text
POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
x-goog-api-key: <GEMINI_API_KEY>
```

请求体：

```json
{
  "contents": [
    {
      "parts": [
        {
          "text": "保持角色一致，生成站立展示图"
        }
      ]
    }
  ],
  "generationConfig": {
    "responseModalities": ["TEXT", "IMAGE"]
  }
}
```

响应解析：

```text
assetUrl = candidates.0.content.parts.1.inlineData.data
```

注意：Gemini 图片结果通常是 base64 inline data，不一定是 URL。后续文件上传模块需要把 base64 写成资产文件。

### `volcengine-seedance-task`

用途：Seedance 图片转视频/文生视频。按异步任务处理。

Endpoint：

```text
POST https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks
Authorization: Bearer <ARK_API_KEY>
```

请求体：

```json
{
  "model": "doubao-seedance-1-0-pro-250528",
  "content": [
    {
      "type": "text",
      "text": "角色向镜头走来，保持身份一致"
    },
    {
      "type": "image_url",
      "image_url": {
        "url": "https://example.com/character.png"
      }
    }
  ],
  "duration": 5,
  "ratio": "16:9"
}
```

响应解析：

```text
providerJobId = id
```

注意：视频生成通常需要提交任务、轮询任务、再下载结果。当前已规范提交任务体，轮询接口放在下一步任务系统里实现。

### `tencent-hunyuan3d`

用途：腾讯混元 3D。

Endpoint：

```text
POST https://hunyuan.tencentcloudapi.com
```

请求体草案：

```json
{
  "Action": "SubmitHunyuanTo3DJob",
  "Version": "2023-09-01",
  "Model": "Hunyuan3D",
  "Prompt": "生成角色 3D 模型",
  "ImageUrl": "https://example.com/character.png",
  "ResultFormat": "GLB",
  "Quality": "preview",
  "Texture": "pbr"
}
```

响应解析：

```text
providerJobId = Response.JobId
assetUrl = Response.ResultUrl
```

注意：腾讯云 API 需要 TC3-HMAC-SHA256 签名，不是简单 API Key。当前后端会阻止直接调用已启用的腾讯混元配置，直到签名层完成。

## 当前代码位置

```text
server/providers.js
```

关键函数：

- `listProviderConfigs`
- `updateProviderConfig`
- `buildProviderPayload`
- `callConfiguredProvider`
- `extractProviderJobId`
- `extractAssetUrl`

## 下一步规范

1. 增加真实文件上传，生成可访问的 `assetUrls`。
2. 为异步任务增加 `jobs` 表/文件存储。
3. 增加 Seedance 和混元轮询接口。
4. 增加腾讯云 TC3 签名工具。
5. 对 Gemini base64 图片结果做落盘转换。
