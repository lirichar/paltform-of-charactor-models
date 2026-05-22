const crypto = require("node:crypto");
const storage = require("./storage");
const jobs = require("./jobs");
const { signTc3 } = require("./tc3-signer");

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

// ─── Provider config CRUD ───────────────────────────────────────────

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
      secretId: "",
      secretKey: "",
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

  // Handle API key
  if (typeof input.apiKey === "string" && input.apiKey.trim()) {
    next.apiKey = input.apiKey.trim();
  } else if (current.apiKey) {
    next.apiKey = current.apiKey;
  }

  // Handle Tencent Cloud SecretId/SecretKey (for TC3 signing)
  if (typeof input.secretId === "string" && input.secretId.trim()) {
    next.secretId = input.secretId.trim();
  } else if (current.secretId) {
    next.secretId = current.secretId;
  }

  if (typeof input.secretKey === "string" && input.secretKey.trim()) {
    next.secretKey = input.secretKey.trim();
  } else if (current.secretKey) {
    next.secretKey = current.secretKey;
  }

  saved[providerId] = next;
  await storage.writeProviderConfigs(saved);
  return redactProviderConfig({ ...catalogItem, ...next });
}

// ─── Test provider ──────────────────────────────────────────────────

async function testProviderConfig(providerId) {
  const catalogItem = providerCatalog.find((item) => item.id === providerId);
  if (!catalogItem) {
    const error = new Error(`Unknown provider: ${providerId}`);
    error.statusCode = 404;
    throw error;
  }

  const providerConfig = await getEnabledProviderConfig(providerId);
  if (!providerConfig) {
    return {
      success: false,
      message: `供应商 ${catalogItem.name} 未启用或未配置 endpoint。请先在模型配置页面启用并填写 Endpoint。`
    };
  }

  // Build a minimal test payload
  const testPayload = buildTestPayload(providerConfig);
  if (!testPayload) {
    return {
      success: false,
      message: `供应商 ${catalogItem.name} 的请求模式 ${providerConfig.requestMode} 不支持测试。请保存配置后用生成任务验证。`
    };
  }

  try {
    const endpoint = providerConfig.endpoint.replace("{model}", encodeURIComponent(providerConfig.model || ""));
    const headers = buildHeaders(providerConfig);

    const response = await fetch(endpoint, {
      method: providerConfig.method || "POST",
      headers,
      body: providerConfig.method === "GET" ? undefined : JSON.stringify(testPayload),
      signal: AbortSignal.timeout(15000)
    });

    if (response.ok) {
      const text = await response.text();
      const parsed = parseMaybeJson(text);
      return {
        success: true,
        message: `供应商 ${catalogItem.name} 连接成功（HTTP ${response.status}）。`,
        preview: truncateForPreview(parsed || text)
      };
    }

    const text = await response.text();
    const parsed = parseMaybeJson(text);
    return {
      success: false,
      message: `供应商 ${catalogItem.name} 返回 HTTP ${response.status}。`,
      preview: truncateForPreview(parsed || text)
    };
  } catch (error) {
    if (error.name === "TimeoutError") {
      return {
        success: false,
        message: `连接供应商 ${catalogItem.name} 超时（15秒），请检查 Endpoint 和网络。`
      };
    }
    return {
      success: false,
      message: `连接供应商 ${catalogItem.name} 失败：${error.message}`
    };
  }
}

function buildTestPayload(providerConfig) {
  switch (providerConfig.requestMode) {
    case "openai-image":
      return { model: providerConfig.model || "gpt-image-1", prompt: "test", size: "256x256" };
    case "volcengine-seedream-image":
      return { model: providerConfig.model, prompt: "test", response_format: "url", size: "1K" };
    case "gemini-image":
      return {
        contents: [{ parts: [{ text: "test" }] }],
        generationConfig: { responseModalities: ["TEXT"] }
      };
    case "volcengine-seedance-task":
      return { model: providerConfig.model, content: [{ type: "text", text: "test" }], duration: 5, ratio: "16:9" };
    case "tencent-hunyuan3d":
      // Hunyuan uses TC3 signing which is tested separately
      return null;
    default:
      return { prompt: "test", model: providerConfig.model };
  }
}

// ─── Generate functions ─────────────────────────────────────────────

async function generatePoseImage(payload, requestOrigin) {
  const providerConfig = await getEnabledProviderConfig(payload.provider);

  if (providerConfig) {
    const providerResult = await callConfiguredProvider(providerConfig, buildProviderPayload("image", payload, providerConfig));

    // If the provider returned base64 data (e.g. Gemini), save it as a file
    let assetUrl = providerResult.assetUrl;
    if (!assetUrl && providerResult.base64Data) {
      const savedAsset = await storage.saveBase64Asset({
        data: providerResult.base64Data,
        mimeType: providerResult.base64MimeType || "image/png",
        title: `${poseLabels[payload.pose] || "自定义"}角色图`,
        description: `${providerConfig.name} 生成，输入模式：${viewModeLabels[payload.viewMode] || payload.viewMode}。`,
        tags: [providerConfig.name, viewModeLabels[payload.viewMode] || payload.viewMode, poseLabels[payload.pose] || payload.pose],
        payload
      }, requestOrigin);
      assetUrl = savedAsset.url;
      providerResult.assetUrl = assetUrl;
    }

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
      providerResult,
      url: assetUrl
    });
  }

  await delay(450);
  return createMockImageAsset(payload);
}

async function generateSeedanceVideo(payload, requestOrigin) {
  const providerConfig = await getEnabledProviderConfig("seedance");

  if (providerConfig) {
    // Resolve assetUrls from referenced asset IDs
    const assetUrls = await resolveAssetUrls(payload.assetIds || []);
    const enrichedPayload = { ...payload, assetUrls };

    const providerResult = await callConfiguredProvider(providerConfig, buildProviderPayload("video", enrichedPayload, providerConfig));

    // Seedance is async: create a job for polling
    const job = await jobs.createJob({
      type: "seedance-video",
      providerJobId: providerResult.providerJobId,
      providerId: "seedance",
      payload: enrichedPayload,
      metadata: {
        endpoint: providerConfig.endpoint,
        model: providerConfig.model,
        requestOrigin: requestOrigin || ""
      }
    });

    return createAsset({
      type: "video",
      title: "Seedance 角色视频",
      description: `${payload.ratio}，${payload.duration} 秒，镜头：${payload.camera}，运动：${payload.motion}。任务已提交，正在生成中。`,
      tags: ["Seedance", payload.ratio, `${payload.duration}秒`],
      payload: enrichedPayload,
      providerJobId: providerResult.providerJobId,
      jobId: job.id,
      providerResult,
      status: "processing"
    });
  }

  await delay(520);
  return createAsset({
    type: "video",
    title: "Seedance 角色视频",
    description: `${payload.ratio}，${payload.duration} 秒，镜头：${payload.camera}，运动：${payload.motion}。`,
    tags: ["Seedance", payload.ratio, `${payload.duration}秒`],
    payload,
    providerJobId: `mock_seedance_${shortId()}`,
    status: "completed"
  });
}

async function generateHunyuanModel(payload, requestOrigin) {
  const providerConfig = await getEnabledProviderConfig("hunyuan");

  if (providerConfig) {
    // Resolve assetUrls from referenced asset IDs
    const assetUrls = await resolveAssetUrls(payload.assetIds || []);
    const enrichedPayload = { ...payload, assetUrls };

    const providerResult = await callConfiguredProvider(providerConfig, buildProviderPayload("model", enrichedPayload, providerConfig));

    // Hunyuan is async: create a job for polling
    const job = await jobs.createJob({
      type: "hunyuan-3d",
      providerJobId: providerResult.providerJobId,
      providerId: "hunyuan",
      payload: enrichedPayload,
      metadata: {
        endpoint: providerConfig.endpoint,
        model: providerConfig.model,
        requestOrigin: requestOrigin || "",
        format: payload.format || "glb"
      }
    });

    return createModelAsset(enrichedPayload, {
      providerJobId: providerResult.providerJobId,
      jobId: job.id,
      status: "processing"
    });
  }

  await delay(640);
  return createModelAsset(payload, { providerJobId: `mock_hunyuan_${shortId()}`, status: "completed" });
}

// ─── Job polling ────────────────────────────────────────────────────

async function pollJob(jobId) {
  const job = await jobs.getJob(jobId);
  if (!job) {
    const error = new Error(`Job not found: ${jobId}`);
    error.statusCode = 404;
    throw error;
  }

  if (job.status === jobs.JOB_STATUSES.SUCCEEDED || job.status === jobs.JOB_STATUSES.FAILED) {
    return { job, asset: null, completed: job.status === jobs.JOB_STATUSES.SUCCEEDED };
  }

  const providerConfig = await getEnabledProviderConfig(job.providerId);
  if (!providerConfig) {
    await jobs.updateJob(jobId, { status: jobs.JOB_STATUSES.FAILED, error: "Provider not configured" });
    return { job, asset: null, completed: false };
  }

  // Update poll count
  await jobs.updateJob(jobId, { pollCount: (job.pollCount || 0) + 1 });

  try {
    const result = await pollProviderJob(providerConfig, job);

    if (result.completed) {
      await jobs.updateJob(jobId, {
        status: jobs.JOB_STATUSES.SUCCEEDED,
        result: result.providerResult
      });

      // Create the final asset
      let assetUrl = result.providerResult.assetUrl;

      if (job.type === "seedance-video" && assetUrl) {
        return {
          job: await jobs.getJob(jobId),
          assetUrl,
          completed: true
        };
      }

      if (job.type === "hunyuan-3d" && assetUrl) {
        return {
          job: await jobs.getJob(jobId),
          assetUrl,
          completed: true
        };
      }

      return { job: await jobs.getJob(jobId), assetUrl, completed: true };
    }

    return { job: await jobs.getJob(jobId), completed: false };
  } catch (error) {
    const maxPolls = 60;
    if ((job.pollCount || 0) >= maxPolls) {
      await jobs.updateJob(jobId, { status: jobs.JOB_STATUSES.FAILED, error: error.message });
      return { job: await jobs.getJob(jobId), completed: false };
    }
    return { job: await jobs.getJob(jobId), completed: false };
  }
}

async function pollProviderJob(providerConfig, job) {
  switch (providerConfig.requestMode) {
    case "volcengine-seedance-task":
      return pollSeedanceTask(providerConfig, job);
    case "tencent-hunyuan3d":
      return pollHunyuanJob(providerConfig, job);
    default:
      throw new Error(`Polling not supported for request mode: ${providerConfig.requestMode}`);
  }
}

async function pollSeedanceTask(providerConfig, job) {
  const pollEndpoint = providerConfig.endpoint.replace("/tasks", `/tasks/${job.providerJobId}`);
  const headers = buildHeaders(providerConfig);

  const response = await fetch(pollEndpoint, { method: "GET", headers, signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  const parsed = parseMaybeJson(text);

  if (!response.ok) {
    const error = new Error(`Seedance poll failed: HTTP ${response.status}`);
    error.providerResponse = parsed || text;
    throw error;
  }

  const status = getPath(parsed, "status");
  if (status === "succeeded") {
    const assetUrl = getPath(parsed, "content.0.type") === "video_url"
      ? getPath(parsed, "content.0.video_url.url")
      : getPath(parsed, "output.url") || getPath(parsed, "data.0.url");

    return {
      completed: true,
      providerResult: {
        providerJobId: job.providerJobId,
        assetUrl,
        raw: parsed
      }
    };
  }

  if (status === "failed") {
    const errorMsg = getPath(parsed, "error.message") || "Seedance task failed";
    const error = new Error(errorMsg);
    error.providerResponse = parsed;
    throw error;
  }

  // Still processing
  return { completed: false };
}

async function pollHunyuanJob(providerConfig, job) {
  const payload = {
    Action: "QueryHunyuanTo3DJob",
    Version: "2023-09-01",
    JobId: job.providerJobId
  };

  const { headers: signedHeaders, body } = signTc3({
    secretId: providerConfig.secretId || "",
    secretKey: providerConfig.secretKey || "",
    service: "hunyuan",
    action: "QueryHunyuanTo3DJob",
    payload
  });

  const response = await fetch(providerConfig.endpoint, {
    method: "POST",
    headers: signedHeaders,
    body,
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();
  const parsed = parseMaybeJson(text);

  if (!response.ok) {
    const error = new Error(`Hunyuan poll failed: HTTP ${response.status}`);
    error.providerResponse = parsed || text;
    throw error;
  }

  const jobStatus = getPath(parsed, "Response.Status");
  if (jobStatus === "Succeeded") {
    const assetUrl = getPath(parsed, "Response.ResultUrl");
    return {
      completed: true,
      providerResult: {
        providerJobId: job.providerJobId,
        assetUrl,
        raw: parsed
      }
    };
  }

  if (jobStatus === "Failed") {
    const errorMsg = getPath(parsed, "Response.ErrorMessage") || "Hunyuan task failed";
    const error = new Error(errorMsg);
    error.providerResponse = parsed;
    throw error;
  }

  return { completed: false };
}

// ─── Provider call ──────────────────────────────────────────────────

async function getEnabledProviderConfig(providerId) {
  const configs = await listProviderConfigs({ exposeSecrets: true });
  const providerConfig = configs.find((item) => item.id === providerId);
  if (!providerConfig || !providerConfig.enabled || !providerConfig.endpoint) return null;
  return providerConfig;
}

async function callConfiguredProvider(providerConfig, body) {
  // Handle Tencent Hunyuan with TC3 signing
  if (providerConfig.requestMode === "tencent-hunyuan3d") {
    return callHunyuanProvider(providerConfig, body);
  }

  const endpoint = providerConfig.endpoint.replace("{model}", encodeURIComponent(providerConfig.model || ""));
  const response = await fetch(endpoint, {
    method: providerConfig.method || "POST",
    headers: buildHeaders(providerConfig),
    body: providerConfig.method === "GET" ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60000)
  });

  const text = await response.text();
  const parsed = parseMaybeJson(text);

  if (!response.ok) {
    const error = new Error(
      `供应商 ${providerConfig.name} 返回错误（HTTP ${response.status}）` +
      (parsed ? `：${getPath(parsed, "error.message") || getPath(parsed, "message") || JSON.stringify(parsed).slice(0, 200)}` : "")
    );
    error.statusCode = 502;
    error.providerResponse = parsed || text;
    throw error;
  }

  // Handle Gemini base64 response
  const base64Data = extractGeminiBase64(parsed, providerConfig);
  if (base64Data) {
    return {
      providerJobId: extractProviderJobId(parsed, providerConfig),
      assetUrl: null,
      base64Data,
      base64MimeType: extractGeminiMimeType(parsed) || "image/png",
      raw: parsed
    };
  }

  return {
    providerJobId: extractProviderJobId(parsed, providerConfig),
    assetUrl: extractAssetUrl(parsed, providerConfig),
    raw: parsed
  };
}

async function callHunyuanProvider(providerConfig, body) {
  if (!providerConfig.secretId || !providerConfig.secretKey) {
    const error = new Error(
      "腾讯混元 3D 需要 SecretId 和 SecretKey 进行 TC3-HMAC-SHA256 签名。" +
      "请在模型配置页面填写 SecretId 和 SecretKey。"
    );
    error.statusCode = 400;
    throw error;
  }

  const action = body.Action || "SubmitHunyuanTo3DJob";
  const { headers: signedHeaders, body: signedBody } = signTc3({
    secretId: providerConfig.secretId,
    secretKey: providerConfig.secretKey,
    service: "hunyuan",
    action,
    payload: body
  });

  const response = await fetch(providerConfig.endpoint, {
    method: "POST",
    headers: signedHeaders,
    body: signedBody,
    signal: AbortSignal.timeout(60000)
  });

  const text = await response.text();
  const parsed = parseMaybeJson(text);

  if (!response.ok) {
    const errMsg = getPath(parsed, "Response.Error.Message") || getPath(parsed, "message") || "";
    const error = new Error(
      `腾讯混元返回错误（HTTP ${response.status}）${errMsg ? `：${errMsg}` : ""}`
    );
    error.statusCode = 502;
    error.providerResponse = parsed || text;
    throw error;
  }

  return {
    providerJobId: getPath(parsed, "Response.JobId") || extractProviderJobId(parsed, providerConfig),
    assetUrl: getPath(parsed, "Response.ResultUrl") || extractAssetUrl(parsed, providerConfig),
    raw: parsed
  };
}

// ─── Payload builders ───────────────────────────────────────────────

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
  const parts = [{ text: payload.prompt || `${poseLabels[payload.pose] || payload.pose}，保持角色一致` }];

  // Add reference images if provided
  if (payload.assetUrls && payload.assetUrls.length > 0) {
    for (const url of payload.assetUrls) {
      parts.push({
        file_data: {
          mime_type: "image/png",
          file_uri: url
        }
      });
    }
  }

  return {
    contents: [{ parts }],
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

// ─── Asset URL resolution ───────────────────────────────────────────

async function resolveAssetUrls(assetIds) {
  if (!Array.isArray(assetIds) || !assetIds.length) return [];

  const assets = await storage.readAssets();
  const urls = [];
  for (const id of assetIds) {
    const asset = assets.find((a) => a.id === id);
    if (asset) {
      if (asset.url) urls.push(asset.url);
      else if (asset.absoluteUrl) urls.push(asset.absoluteUrl);
      else if (asset.providerResult && asset.providerResult.assetUrl) urls.push(asset.providerResult.assetUrl);
    }
  }
  return urls;
}

// ─── Helpers ────────────────────────────────────────────────────────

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
    providerJobId: `mock_image_${shortId()}`,
    status: "completed"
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
    jobId: providerResult.jobId,
    providerResult,
    status: providerResult.status || "completed"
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

/**
 * Extract base64 image data from Gemini-style response.
 * Returns the raw base64 string (without data URI prefix) or null.
 */
function extractGeminiBase64(parsed, providerConfig) {
  if (providerConfig.requestMode !== "gemini-image") return null;

  // Navigate to inline data in Gemini response
  const parts = getPath(parsed, "candidates.0.content.parts");
  if (!Array.isArray(parts)) return null;

  for (const part of parts) {
    if (part.inlineData && part.inlineData.data) {
      return part.inlineData.data;
    }
  }

  return null;
}

/**
 * Extract MIME type from Gemini inline data.
 */
function extractGeminiMimeType(parsed) {
  const parts = getPath(parsed, "candidates.0.content.parts");
  if (!Array.isArray(parts)) return null;

  for (const part of parts) {
    if (part.inlineData && part.inlineData.mimeType) {
      return part.inlineData.mimeType;
    }
  }

  return null;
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
  const hasSecretKey = Boolean(config.secretKey);
  const { apiKey, secretKey, ...safeConfig } = config;
  return {
    ...safeConfig,
    hasApiKey,
    apiKeyMasked: hasApiKey ? maskSecret(apiKey) : "",
    hasSecretKey,
    secretKeyMasked: hasSecretKey ? maskSecret(secretKey) : ""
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

function truncateForPreview(value, maxLength = 500) {
  const str = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  if (str.length <= maxLength) return str;
  return str.slice(0, maxLength) + "...(truncated)";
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
  testProviderConfig,
  generatePoseImage,
  generateSeedanceVideo,
  generateHunyuanModel,
  pollJob,
  resolveAssetUrls
};
