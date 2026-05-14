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
