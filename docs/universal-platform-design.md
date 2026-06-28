# 通用 AI 资产生成平台设计稿

## 目标

当前项目要从单一风格的定制生成平台，升级为通用的 AI 资产生成平台。

平台定位不再绑定某一种风格。用户选择一个风格包或业务模板，上传参考素材，生成图片、视频、3D 模型等资产，并把结果沉淀到资产库继续复用。

一句话定位：

> 一个由风格包和工作流驱动的 AI 资产生成、复用和计费平台。

## 设计原则

1. 风格是配置，不是平台身份。
2. 工作流是平台核心，而不是页面名称。
3. 资产必须保留来源关系，方便继续生成、审计和复用。
4. 供应商 API 对用户隐藏，由管理员统一配置。
5. 先兼容现有接口，再逐步迁移到通用接口。

## 核心抽象

### Style Pack

风格包定义一次生成业务的外观、输入要求、默认提示词和可用工作流。

示例：

```json
{
  "id": "designer-toy",
  "name": "潮玩手办",
  "description": "将角色、人物或 IP 转换为潮玩手办风格资产",
  "coverImage": "/uploads/style-designer-toy.png",
  "status": "active",
  "inputSlots": [
    {
      "id": "subject",
      "name": "主体参考图",
      "type": "image",
      "required": true,
      "multiple": true,
      "description": "用于提取主体外观、服饰、配色和身份特征"
    },
    {
      "id": "style_reference",
      "name": "风格参考图",
      "type": "image",
      "required": false,
      "multiple": true,
      "description": "用于指定比例、材质、姿态或产品风格"
    }
  ],
  "workflows": ["image", "video", "model"],
  "defaultWorkflow": "image",
  "pricing": {
    "image": 1,
    "video": 5,
    "model": 10
  }
}
```

### Workflow

工作流定义生成类型和参数结构。

当前第一阶段保留三类：

- `image`：参考图到图片资产
- `video`：图片资产到视频资产
- `model`：图片资产到 3D 模型资产

后续可以扩展：

- `image-edit`
- `upscale`
- `texture`
- `rigging`
- `batch-render`

### Template

模板属于某个风格包，用于隐藏 prompt 和展示样图。

```json
{
  "id": "vinyl-toy",
  "styleId": "designer-toy",
  "name": "搪胶潮玩",
  "image": "/uploads/template-vinyl-toy.png",
  "workflow": "image",
  "prompt": "将主体转换为高品质搪胶潮玩比例，保留关键身份符号、服装配色和面部特征，干净产品摄影背景。"
}
```

### Asset

资产不只是结果文件，还应该记录来源、风格和工作流。

现有 `assets` 表可以继续使用，建议逐步补充这些字段：

```text
style_id
workflow_type
template_id
parent_asset_ids
input_slots
generation_params
```

其中：

- `style_id`：生成时使用的风格包
- `workflow_type`：`image` / `video` / `model`
- `template_id`：生成时选择的模板
- `parent_asset_ids`：上游资产，用于追踪链路
- `input_slots`：本次上传或选择的输入槽
- `generation_params`：供应商、比例、时长、质量等参数快照

## 产品结构

### 用户侧导航

建议从固定步骤导航调整为：

- 创作工作台
- 资产库
- 任务队列
- 积分账单
- 管理后台

其中“创作工作台”是主要入口，不再把某个风格放在一级导航。

### 创作工作台

页面结构：

1. 选择生成类型：图片 / 视频 / 3D 模型
2. 选择风格包：潮玩手办 / Q版角色 / 写真头像 / 商品图 / 自定义
3. 选择模板：展示模板图片，隐藏模板 prompt
4. 输入素材：按风格包的 `inputSlots` 动态渲染上传区或资产选择器
5. 设置参数：按工作流动态显示比例、时长、质量、贴图等控件
6. 生成结果：写入资产库，并显示可继续生成的动作

### 资产库

资产卡片应显示：

- 缩略图或预览
- 类型：图片 / 视频 / 模型
- 风格包
- 工作流
- 状态
- 来源资产数量
- 操作：预览、下载、复制为输入、继续生成视频、继续生成模型

### 管理后台

后台建议调整为：

- 仪表盘
- 用户管理
- 积分财务
- 供应商配置
- 风格包管理
- 工作流模板
- 主题与品牌
- 审计日志

第一阶段可以不拆太细，把当前“图片模板”升级成“风格包与模板 JSON”。

## 接口设计

### 兼容期

先保留现有接口：

- `POST /api/generate/pose-image`
- `POST /api/generate/video`
- `POST /api/generate/model`

新增通用字段：

```json
{
  "styleId": "designer-toy",
  "templateId": "vinyl-toy",
  "workflow": "image",
  "inputSlots": {
    "subject": ["asset-id-1"],
    "style_reference": ["asset-id-2"]
  }
}
```

现有字段如 `assetIds`、`characterAssetIds` 可以暂时继续支持。

### 通用接口

第二阶段新增：

```text
GET  /api/style-packs
GET  /api/style-packs/:id
PUT  /api/admin/style-packs
POST /api/generate/image
```

第三阶段再考虑：

```text
POST /api/workflows/:workflowType/generate
GET  /api/workflows
PUT  /api/admin/workflow-templates
```

## 数据模型建议

### style_packs

```sql
CREATE TABLE style_packs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cover_image TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  input_slots TEXT NOT NULL DEFAULT '[]',
  workflows TEXT NOT NULL DEFAULT '[]',
  pricing TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### workflow_templates

```sql
CREATE TABLE workflow_templates (
  id TEXT PRIMARY KEY,
  style_id TEXT NOT NULL,
  workflow_type TEXT NOT NULL,
  name TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  params_schema TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (style_id) REFERENCES style_packs(id)
);
```

### assets 增量字段

```sql
ALTER TABLE assets ADD COLUMN style_id TEXT;
ALTER TABLE assets ADD COLUMN workflow_type TEXT;
ALTER TABLE assets ADD COLUMN template_id TEXT;
ALTER TABLE assets ADD COLUMN parent_asset_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE assets ADD COLUMN input_slots TEXT NOT NULL DEFAULT '{}';
ALTER TABLE assets ADD COLUMN generation_params TEXT NOT NULL DEFAULT '{}';
```

## 默认风格包

建议内置 4 个默认风格包，方便验证通用性：

1. 潮玩手办
2. Q版角色
3. 写真头像
4. 商品展示图

原来的奶娃风格可以作为一个风格包存在，但不要再出现在平台品牌、导航和通用字段名里。

## 迁移路线

### 阶段 1：去单风格化

目标：不破坏功能，把产品定位改为通用平台。

任务：

- 修改前台品牌文案为“AI 资产生成平台”
- 把导航“奶娃图片”改为“图片生成”
- 把“对应奶娃图片”改为“风格参考图”
- 把“生成奶娃图片”改为“生成图片资产”
- 把后台“图片模板”文案改为“风格模板”
- 默认模板保留旧 prompt，但命名为普通风格模板

### 阶段 2：引入风格包配置

目标：让风格成为配置。

任务：

- 新增 `stylePacksFile` 或 `style_packs` 表
- 新增 `GET /api/style-packs`
- 后台支持编辑风格包 JSON
- 前台工作台显示风格包选择器
- 模板按 `styleId` 过滤

### 阶段 3：通用图片生成

目标：让第一步图片生成不再叫 `pose-image`。

任务：

- 新增 `POST /api/generate/image`
- 旧 `/api/generate/pose-image` 内部转调通用逻辑
- payload 改为 `styleId + templateId + inputSlots`
- 资产写入 `style_id`、`workflow_type`、`template_id`

### 阶段 4：工作流统一

目标：视频和模型也受风格包约束。

任务：

- 视频和模型 payload 增加 `styleId`
- 校验下游输入资产是否来自兼容风格包
- 资产库按风格、类型、状态筛选
- 任务队列页面独立出来

## 第一阶段验收标准

- 用户看不到平台被绑定到某个固定风格。
- 旧流程仍然能完成图片、视频和模型生成。
- 管理后台仍能配置供应商、主题和模板。
- 文案、导航、按钮、默认 toast 不再把旧风格当成平台身份。
- 代码里可以暂时保留旧变量名，但新文案和新增接口设计应使用 `style`、`stylePack`、`imageGeneration` 等通用概念。

## 推荐下一步

下一步先做阶段 1：前台和后台文案去单风格化，同时保持当前接口不动。这个改动风险最低，也能最快让产品方向从单风格平台转成通用平台。
