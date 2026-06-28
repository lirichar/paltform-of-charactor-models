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

## 生成图片资产

`POST /api/generate/pose-image`

```json
{
  "subjectAssetIds": ["subject-image-asset-id"],
  "styleReferenceAssetIds": ["style-reference-asset-id"],
  "assetIds": ["subject-image-asset-id", "style-reference-asset-id"],
  "viewMode": "multi",
  "provider": "doubao",
  "pose": "stand",
  "workflow": "naiwa-character-transfer",
  "prompt": "提取主体特征并融合到风格参考图中"
}
```

兼容期内图片生成接口仍保留旧路径，但前端会额外传入通用风格字段：

```json
{
  "styleId": "designer-toy",
  "styleName": "潮玩手办",
  "templateId": "classic-style"
}
```

## 读取风格包

`GET /api/style-packs`

```json
{
  "stylePacks": [
    {
      "id": "designer-toy",
      "name": "潮玩手办",
      "description": "将人物、角色或 IP 转换成适合视频和 3D 延展的潮玩手办资产。",
      "coverImage": "/assets/style-examples/designer-toy.svg",
      "status": "active",
      "workflows": ["image", "video", "model"],
      "pricing": { "image": 1, "video": 5, "model": 10 },
      "inputSlots": [
        { "id": "subject", "name": "主体参考图", "type": "image", "required": true, "multiple": true }
      ]
    }
  ]
}
```

## 保存风格包

`PUT /api/admin/style-packs`

请求体可以直接传数组，也可以传 `{ "stylePacks": [...] }`。后台会清洗字段并保存到 `data/style-packs.json`。

## 生成视频

## 发布资产卡

`POST /api/assets/:id/publish`

前台“发布”和“发布整组”使用该接口。`cardType` 可为 `character`、`scene`、`model`；`published` 为 `false` 时可取消发布。

```json
{
  "cardType": "character",
  "published": true
}
```

## 管理员资产卡

`GET /api/admin/assets?limit=200&type=image`

管理员后台资产卡列表使用该接口，返回资产本体和所属用户信息。

`PUT /api/admin/assets/:id`

用于后台校正资产卡类型和发布状态。

```json
{
  "cardType": "scene",
  "published": true
}
```

`POST /api/generate/video`

```json
{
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

通用平台中，模型生成必须从资产库选择当前用户已有的图片资产。接口会优先使用后台启用的 `hunyuan` 模型供应商，并通过腾讯云 AI3D 专业版接口提交单个 STL 打印模型任务。专业版接口使用 TC3-HMAC-SHA256 签名，请在管理后台配置 Tencent Cloud `SecretId` 和 `SecretKey`，不要再使用 TokenHub Bearer Key。

```json
{
  "assetIds": ["image-asset-id"],
  "provider": "doubao",
  "format": "stl",
  "outputFormats": ["stl"],
  "quality": "preview",
  "texture": "pbr",
  "prompt": "保留服饰层次，适合后续打印"
}
```

后端提交到腾讯云时，请求地址和动作如下：

```text
POST https://ai3d.tencentcloudapi.com/
Host: ai3d.tencentcloudapi.com
Content-Type: application/json; charset=utf-8
X-TC-Action: SubmitHunyuanTo3DProJob
X-TC-Version: 2025-05-13
X-TC-Region: ap-guangzhou
Authorization: TC3-HMAC-SHA256 ...
```

实际签名和发送的 JSON body 只包含腾讯专业版要求的业务字段：

```json
{
  "ImageUrl": "https://cos.ap-guangzhou.myqcloud.com/input.png"
}
```

注意：`ImageUrl` 必须是腾讯云可以访问的公网 URL，推荐使用 COS URL。Windows 本地文件路径或仅本机可访问的 `localhost` 地址不能作为专业版输入。

成功提交真实混元任务时，返回的模型资产状态为 `processing`，并带有本平台的 `jobId`。如果后台未启用 `hunyuan` 或未配置 `SecretId` / `SecretKey`，则返回演示模型资产。

```json
{
  "asset": {
    "id": "model-asset-id",
    "type": "model",
    "title": "3D 打印模型（专业版 STL）",
    "status": "processing",
    "providerJobId": "1429890795996585999",
    "jobId": "platform-job-id",
    "payload": {
      "outputFormats": ["stl"]
    }
  }
}
```

## 查询任务进度

`POST /api/jobs/:id/poll`

该接口用于查询异步供应商任务。对于腾讯混元 3D 专业版，后端会使用 TC3 签名调用 `QueryHunyuanTo3DProJob` 查询 STL 任务；成功后把平台任务标记为 `succeeded`，并把 STL 文件 URL、预览图和原始返回写回 `jobs.result` 与模型资产。

```json
{
  "completed": true,
  "job": {
    "id": "platform-job-id",
    "status": "succeeded",
    "result": {
      "status": "completed",
      "url": "https://example.com/model.stl",
      "stlUrl": "https://example.com/model.stl",
      "previewImageUrl": "https://example.com/preview.png",
      "modelFiles": [
        {
          "type": "stl",
          "url": "https://example.com/model.stl",
          "previewImageUrl": "https://example.com/preview.png"
        }
      ]
    }
  }
}
```

用户侧资产库会使用 `stlUrl` 或 `modelFiles[type=stl].url` 提供 STL 下载按钮；如供应商返回预览图，则用预览图展示模型缩略图。历史 GLB 资产仍可预览，但当前专业版默认只提交 STL。

## 读取模型配置

`GET /api/admin/providers`

响应不会返回原始 API Key 或 SecretKey，只返回脱敏字段和是否已配置密钥。

```json
{
  "providers": [
    {
      "id": "hunyuan",
      "name": "腾讯混元 3D 专业版",
      "category": "model",
      "enabled": true,
      "endpoint": "https://ai3d.tencentcloudapi.com",
      "method": "POST",
      "request_mode": "tencent-hunyuan3d",
      "auth_type": "tc3-hmac-sha256",
      "model": "Hunyuan3DPro",
      "response_asset_url_path": "Response.JobId",
      "has_secret_key": true,
      "secret_key": "enc:****"
    }
  ]
}
```

## 保存模型配置

`PUT /api/admin/providers/:id`

```json
{
  "enabled": true,
  "endpoint": "https://ai3d.tencentcloudapi.com",
  "method": "POST",
  "request_mode": "tencent-hunyuan3d",
  "auth_type": "tc3-hmac-sha256",
  "secret_id": "AKID...",
  "secret_key": "YOUR_TENCENT_SECRET_KEY",
  "model": "Hunyuan3DPro",
  "response_asset_url_path": "Response.JobId"
}
```

`secret_id` 和 `secret_key` 留空时，后端会保留原有密钥。密钥会通过后端加密模块保存，管理后台只显示脱敏值。

当前支持的 `request_mode`：`generic-json`、`openai-image`、`volcengine-seedream-image`、`gemini-image`、`volcengine-seedance-task`、`tencent-hunyuan3d`。`tokenhub-hunyuan3d` 仅保留为历史兼容，不再作为专业版推荐配置。

供应商请求体映射详见 `docs/provider-api-normalization.md`。
