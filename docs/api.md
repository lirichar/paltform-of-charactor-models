# API 协议草案

## 资产对象

```json
{
  "id": "uuid",
  "type": "image | video | model",
  "title": "资产标题",
  "description": "资产描述",
  "tags": ["标签"],
  "createdAt": "ISO 时间",
  "providerJobId": "供应商任务 ID",
  "payload": {}
}
```

## 生成姿势图片

`POST /api/generate/pose-image`

```json
{
  "files": [
    {
      "name": "role.png",
      "type": "image/png",
      "size": 12345
    }
  ],
  "viewMode": "multi",
  "provider": "doubao",
  "pose": "stand",
  "prompt": "保持角色一致"
}
```

## 生成视频

`POST /api/generate/video`

```json
{
  "files": [],
  "assetIds": ["image-asset-id"],
  "ratio": "16:9",
  "duration": "5",
  "motion": "natural",
  "camera": "push-in",
  "prompt": "角色向镜头走来"
}
```

## 生成模型

`POST /api/generate/model`

```json
{
  "files": [],
  "assetIds": ["image-asset-id"],
  "provider": "doubao",
  "format": "glb",
  "quality": "preview",
  "texture": "pbr",
  "prompt": "适合游戏引擎预览"
}
```

## 读取模型配置

`GET /api/provider-configs`

响应不会返回原始 API Key，只返回 `hasApiKey` 和 `apiKeyMasked`。

```json
{
  "providers": [
    {
      "id": "gpt",
      "name": "GPT Image",
      "category": "image",
      "enabled": true,
      "endpoint": "https://api.openai.com/v1/images/generations",
      "method": "POST",
      "requestMode": "openai-image",
      "authType": "bearer",
      "model": "gpt-image-1",
      "responseAssetUrlPath": "data.0.url",
      "extraHeaders": {},
      "hasApiKey": true,
      "apiKeyMasked": "sk-p****abcd"
    }
  ]
}
```

## 保存模型配置

`PUT /api/provider-configs`

```json
{
  "id": "gpt",
  "enabled": true,
  "endpoint": "https://api.openai.com/v1/images/generations",
  "method": "POST",
  "requestMode": "openai-image",
  "authType": "bearer",
  "apiKey": "sk-...",
  "model": "gpt-image-1",
  "responseAssetUrlPath": "data.0.url",
  "extraHeaders": {}
}
```

`apiKey` 留空时，后端会保留原有密钥。

当前支持的 `requestMode`：

- `generic-json`
- `openai-image`
- `volcengine-seedream-image`
- `gemini-image`
- `volcengine-seedance-task`
- `tencent-hunyuan3d`

供应商请求体映射详见 `docs/provider-api-normalization.md`。
