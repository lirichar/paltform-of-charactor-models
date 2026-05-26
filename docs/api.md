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

## 生成奶娃图片

`POST /api/generate/pose-image`

```json
{
  "characterAssetIds": ["character-image-asset-id"],
  "naiwaAssetIds": ["naiwa-reference-asset-id"],
  "assetIds": ["character-image-asset-id", "naiwa-reference-asset-id"],
  "viewMode": "multi",
  "provider": "doubao",
  "pose": "stand",
  "workflow": "naiwa-character-transfer",
  "prompt": "提取角色特征并融合到奶娃参考图风格中"
}
```

## 生成视频

`POST /api/generate/video`

```json
{
  "assetIds": ["naiwa-image-asset-id"],
  "ratio": "16:9",
  "duration": "5",
  "motion": "natural",
  "camera": "push-in",
  "prompt": "角色向镜头走来"
}
```

## 生成模型

`POST /api/generate/model`

奶娃定制分支中，模型生成必须从资产库选择当前用户已有的奶娃图片资产。接口会优先使用后台启用的 `hunyuan` 模型供应商，默认接入腾讯 TokenHub OpenAI 兼容接口与 HY-3D-Express。由于腾讯混元极速版单次任务只限制一种 `result_format`，后端会为 `outputFormats` 中的每个格式分别提交任务，并在轮询时合并结果。当前默认同时生成 GLB 和 STL：GLB 用于用户侧网页预览，STL 用于 3D 打印下载。

```json
{
  "assetIds": ["naiwa-image-asset-id"],
  "provider": "doubao",
  "format": "glb",
  "outputFormats": ["glb", "stl"],
  "quality": "preview",
  "texture": "pbr",
  "prompt": "保留服饰层次，适合游戏引擎预览"
}
```

成功提交真实混元任务时，返回的模型资产状态为 `processing`，并带有本平台的 `jobId`。如果后台未启用 `hunyuan` 或未配置 API Key，则返回演示模型资产。

```json
{
  "asset": {
    "id": "model-asset-id",
    "type": "model",
    "title": "奶娃 3D 模型（GLB 预览 + STL 打印）",
    "status": "processing",
    "providerJobId": "glb:1429890795996585984,stl:1429890795996585999",
    "jobId": "platform-job-id",
    "payload": {
      "outputFormats": ["glb", "stl"]
    }
  }
}
```

## 查询任务进度

`POST /api/jobs/:id/poll`

该接口用于查询异步供应商任务。对于腾讯混元 3D，后端会调�