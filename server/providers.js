const crypto = require("node:crypto");
const storage = require("./storage");

const providerCatalog = [
  {
    id: "doubao",
    name: "豆包图像生成",
    category: "image",
    defaultEndpoint: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
    defaultMethod: "POST",
    requestMode: "volcengine-seedream-image",
    defaultModel: "doubao-seedream-4-0-250828"
  },
  {
    id: "gpt",
    name: "GPT Image",
    category: "image",
    defaultEndpoint: "https://api.openai.com/v1/images/generations",
    defaultMethod: "POST",
    requestMode: "openai-image",
    defaultModel: "gpt-image-1"
  },
  {
    id: "nanobanana",
    name: "Nano Banana",
    category: "image",
    defaultEndpoint: "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
    defaultMethod: "POST",
    requestMode: "gemini-image",
    defaultModel: "gemini-2.5-flash-image"
  },
  {
    id: "seedance",
    name: "Seedance",
    category: "video",
    defaultEndpoint: "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks",
    defaultMethod: "POST",
    requestMode: "volcengine-seedance-task",
    defaultModel: "doubao-seedance-1-0-pro-250528"
  },
  {
    id: "hunyuan",
    name: "腾讯混元 3D",
    category: "model",
    defaultEndpoint: "https://hunyuan.tencentcloudapi.com",
    defaultMethod: "POST",
    requestMode: "tencent-hunyuan3d",
    defaultModel: "Hunyuan3D"
  }
];

const providerLabels = Object.fromEntries(providerCatalog.map((item) => [item.id, item.name]));

const poseLabels = {
  stand: "站立展示",
  walk: "行走动态",
  action: "战斗姿态",
  sit: "坐姿",
  custom: "自定义姿势"
};

const viewModeLabels = {
  multi: "多视角",
  single: "单视角",
  auto: "自动识别"
};

async function listProviderConfigs({ exposeSecrets = false } = {}) {
  const saved = await storage.readProviderConfigs();
  return providerCatalog.map((item) => {
    const config = {
      enabled: false,
      endpoint: item.defaultEndpoint,
      method: item.defaultMethod,
      requestMode: item.requestMode,
      authType: item.requestMode === "gemini-image" ? "x-goog-api-key" : "bearer",
      apiKey: "",
      model: item.defaultModel,
      responseAssetUrlPath: defaultResponseAssetUrlPath(item.requestMode),
      extraHeaders: {},
      ...saved[item.id]
    };

    return exposeSecrets ? { ...item, ...config } : redactProviderConfig({ ...item, ...config });
  });
}

async function updateProviderConfig(providerId, input) {
  const catalogItem = providerCatalog.find((item) => item.id === providerId);
  if (!catalogItem) {
    const error = new Error(`Unknown provider: ${providerId}`);
    error.statusCode = 404;
    throw error;
  }

  const saved = await storage.readProviderConfigs();
  const current = saved[providerId] || {};
  const next = {
    ...current,
    enabled: Boolean(input.enabled),
    endpoint: String(input.endpoint || catalogItem.defaultEndpoint || "").trim(),
    method: String(input.method || catalogItem.defaultMethod || "POST").toUpperCase(),
    requestMode: String(input.requestMode || catalogItem.requestMode),
    authType: String(input.authType || defaultAuthType(catalogItem.requestMode)),
    model: String(input.model || catalogItem.defaultModel || "").trim(),
    responseAssetUrlPath: String(input.responseAssetUrlPath || defaultResponseAssetUrlPath(catalogItem.requestMode)).trim(),
    extraHeaders: normalizeExtraHeaders(input.extraHeaders)
  };

  if (typeof input.apiKey === "string" && input.apiKey.trim()) {
    next.apiKey = input.apiKey.trim();
  } else if (current.apiKey) {
    next.apiKey = current.apiKey;
  }

  saved[providerId] = next;
  await storage.writeProviderConfigs(saved);
  return redactProviderConfig({ ...catalogItem, ...next });
}

async function generatePoseImage(payload) {
  const providerConfig = await getEnabledProviderConfig(payload.provider);

  if (providerConfig) {
    const providerResult = await callConfiguredProvider(providerConfig, buildProviderPayload("image", payload, providerConfig));
    return createAsset({
      type: "image",
      title: `${poseLabels[payload.pose] || "自定义"}角色图`,
      description: `${providerConfig.name} 生成，输入模式：${viewModeLabels[payload.viewMode] || payload.viewMode}。`,
      tags: [
        providerConfig.name,
        viewModeLabels[payload.viewMode] || payload.viewMode,
        poseLabels[payload.pose] || payload.pose
      ],
      payload,
      providerJobId: providerResult.providerJobId,
      providerResult
    });
  }

  await delay(450);
  return createMockImageAsset(payload);
}

async function generateSeedanceVideo(payload) {
  const providerConfig = await getEnabledProviderConfig("seedance");

  if (providerConfig) {
    const providerResult = await callConfiguredProvider(providerConfig, buildProviderPayload("video", payload, providerConfig));
    return createAsset({
      type: "video",
      title: "Seedance 角色视频",
      description: `${payload.ratio}，${payload.duration} 秒，镜头：${payload.camera}，运动：${payload.motion}。`,
      tags: ["Seedance", payload.ratio, `${payload.duration}秒`],
      payload,
      providerJobId: providerResult.providerJobId,
      providerResult
    });
  }

  await delay(520);
  return createAsset({
    type: "video",
    title: "Seedance 角色视频",
    description: `${payload.ratio}，${payload.duration} 秒，镜头：${payload.camera}，运动：${payload.motion}。`,
    tags: ["Seedance", payload.ratio, `${payload.duration}秒`],
    payload,
    providerJobId: `mock_seedance_${shortId()}`
  });
}

async function generateHunyuanModel(payload) {
  const providerConfig = await getEnabledProviderConfig("hunyuan");

  if (providerConfig) {
    const providerResult = await callConfiguredProvider(providerConfig, buildProviderPayload("model", payload, providerConfig));
    return createModelAsset(payload, providerResult);
  }

  await delay(640);
  return createModelAsset(payload, { providerJobId: `mock_hunyuan_${shortId()}` });
}

async function getEnabledProviderConfig(providerId) {
  const configs = await listProviderConfigs({ exposeSecrets: true });
  const providerConfig = configs.find((item) => item.id === providerId);
  if (!providerConfig || !providerConfig.enabled || !providerConfig.endpoint) return null;
  return providerConfig;
}

async function callConfiguredProvider(providerConfig, body) {
  if (providerConfig.requestMode === "tencent-hunyuan3d" && providerConfig.authType !== "none") {
    const error = new Error("腾讯云接口需要 TC3-HMAC-SHA256 签名。当前已规范请求体，签名层需要在下一步单独接入 SecretId/SecretKey。");
    error.statusCode = 501;
    throw error;
  }

  const endpoint = providerConfig.endpoint.replace("{model}", encodeURIComponent(providerConfig.model || ""));
  const response = await fetch(endpoint, {
    method: providerConfig.method || "POST",
    headers: buildHeaders(providerConfig),
    body: providerConfig.method === "GET" ? undefined : JSON.stringify(body)
  });

  const text = await response.text();
  const parsed = parseMaybeJson(text);

  if (!response.ok) {
    const error = new Error(`Provider ${providerConfig.name} failed with HTTP ${response.status}`);
    error.statusCode = 502;
    error.providerResponse = parsed || text;
    throw error;
  }

  return {
    providerJobId: extractProviderJobId(parsed, providerConfig),
    assetUrl: extractAssetUrl(parsed, providerConfig),
    raw: parsed || text
  };
}

function buildProviderPayload(kind, payload, providerConfig) {
  switch (providerConfig.requestMode) {
    case "openai-image":
      return buildOpenAIImagePayload(payload, providerConfig);
    case "gemini-image":
      return buildGeminiImagePayload(payload, providerConfig);
    case "volcengine-seedream-image":
      return buildVolcengineSeedreamPayload(payload, providerConfig);
    case "volcengine-seedance-task":
      return buildVolcengineSeedancePayload(payload, providerConfig);
    case "tencent-hunyuan3d":
      return buildTencentHunyuan3DPayload(payload, providerConfig);
    default:
      return {
        kind,
        model: providerConfig.model,
        ...payload
      };
  }
}

function buildOpenAIImagePayload(payload, providerConfig) {
  return {
    model: providerConfig.model || "gpt-image-1",
    prompt: payload.prompt || `${poseLabels[payload.pose] || payload.pose}，保持角色一致`,
    size: "1024x1024"
  };
}

function buildGeminiImagePayload(payload, providerConfig) {
  return {
    contents: [
      {
        parts: [
          {
            text: payload.prompt || `${poseLabels[payload.pose] || payload.pose}，保持角色一致`
          }
        ]
      }
    ],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"]
    },
    model: providerConfig.model || "gemini-2.5-flash-image"
  };
}

function buildVolcengineSeedreamPayload(payload, providerConfig) {
  return {
    model: providerConfig.model || "doubao-seedream-4-0-250828",
    prompt: payload.prompt || `${poseLabels[payload.pose] || payload.pose}，保持角色一致`,
    response_format: "url",
    size: "2K"
  };
}

function buildVolcengineSeedancePayload(payload, providerConfig) {
  return {
    model: providerConfig.model || "doubao-seedance-1-0-pro-250528",
    content: [
      {
        type: "text",
        text: payload.prompt || "角色自然运动，保持身份一致"
      },
      ...((payload.assetUrls || []).map((imageUrl) => ({
        type: "image_url",
        image_url: { url: imageUrl }
      })))
    ],
    duration: Number(payload.duration || 5),
    ratio: payload.ratio || "16:9"
  };
}

function buildTencentHunyuan3DPayload(payload, providerConfig) {
  return {
    Action: "SubmitHunyuanTo3DJob",
    Version: "2023-09-01",
    Model: providerConfig.model || "Hunyuan3D",
    Prompt: payload.prompt || "生成角色 3D 模型",
    ImageUrl: (payload.assetUrls || [])[0],
    ResultFormat: String(payload.format || "glb").toUpperCase(),
    Quality: payload.quality || "preview",
    Texture: payload.texture || "pbr"
  };
}

function buildHeaders(providerConfig) {
  const headers = {
    "Content-Type": "application/json",
    ...providerConfig.extraHeaders
  };

  if (!providerConfig.apiKey || providerConfig.authType === "none") return headers;

  if (providerConfig.authType === "bearer") {
    headers.Authorization = `Bearer ${providerConfig.apiKey}`;
  }

  if (providerConfig.authType === "x-api-key") {
    headers["x-api-key"] = providerConfig.apiKey;
  }

  if (providerConfig.authType === "x-goog-api-key") {
    headers["x-goog-api-key"] = providerConfig.apiKey;
  }

  return headers;
}

function createMockImageAsset(payload) {
  return createAsset({
    type: "image",
    title: `${poseLabels[payload.pose] || "自定义"}角色图`,
    description: `${providerLabels[payload.provider] || payload.provider} 生成，输入模式：${viewModeLabels[payload.viewMode] || payload.viewMode}。`,
    tags: [
      providerLabels[payload.provider] || payload.provider,
      viewModeLabels[payload.viewMode] || payload.viewMode,
      poseLabels[payload.pose] || payload.pose
    ],
    payload,
    providerJobId: `mock_image_${shortId()}`
  });
}

function createModelAsset(payload, providerResult) {
  return createAsset({
    type: "model",
    title: `角色模型.${payload.format || "glb"}`,
    description: `先由 ${providerLabels[payload.provider] || payload.provider} 补齐多视角，再调用腾讯混元生成 ${(payload.format || "glb").toUpperCase()}。`,
    tags: [
      providerLabels[payload.provider] || payload.provider,
      "腾讯混元",
      String(payload.format || "glb").toUpperCase(),
      payload.quality || "standard"
    ],
    payload,
    providerJobId: providerResult.providerJobId,
    providerResult
  });
}

function defaultAuthType(requestMode) {
  if (requestMode === "gemini-image") return "x-goog-api-key";
  return "bearer";
}

function defaultResponseAssetUrlPath(requestMode) {
  const paths = {
    "openai-image": "data.0.url",
    "gemini-image": "candidates.0.content.parts.1.inlineData.data",
    "volcengine-seedream-image": "data.0.url",
    "volcengine-seedance-task": "id",
    "tencent-hunyuan3d": "Response.JobId"
  };
  return paths[requestMode] || "";
}

function extractProviderJobId(parsed, providerConfig) {
  return (
    getPath(parsed, "id") ||
    getPath(parsed, "task_id") ||
    getPath(parsed, "data.id") ||
    getPath(parsed, "Response.JobId") ||
    getPath(parsed, providerConfig.responseAssetUrlPath) ||
    `provider_${shortId()}`
  );
}

function extractAssetUrl(parsed, providerConfig) {
  return (
    getPath(parsed, providerConfig.responseAssetUrlPath) ||
    getPath(parsed, "data.0.url") ||
    getPath(parsed, "output.url") ||
    getPath(parsed, "Response.ResultUrl")
  );
}

function normalizeExtraHeaders(extraHeaders) {
  if (!extraHeaders) return {};
  if (typeof extraHeaders === "object" && !Array.isArray(extraHeaders)) return extraHeaders;

  try {
    const parsed = JSON.parse(extraHeaders);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch (error) {
    return {};
  }

  return {};
}

function redactProviderConfig(config) {
  const hasApiKey = Boolean(config.apiKey);
  const { apiKey, ...safeConfig } = config;
  return {
    ...safeConfig,
    hasApiKey,
    apiKeyMasked: hasApiKey ? maskSecret(apiKey) : ""
  };
}

function maskSecret(value) {
  if (!value) return "";
  if (value.length <= 8) return "********";
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

function parseMaybeJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

function getPath(input, path) {
  if (!input || !path) return undefined;
  return path.split(".").reduce((value, key) => {
    if (value == null) return undefined;
    if (/^\d+$/.test(key) && Array.isArray(value)) return value[Number(key)];
    return value[key];
  }, input);
}

function createAsset(input) {
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...input
  };
}

function shortId() {
  return crypto.randomBytes(5).toString("hex");
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  listProviderConfigs,
  updateProviderConfig,
  generatePoseImage,
  generateSeedanceVideo,
  generateHunyuanModel
};
