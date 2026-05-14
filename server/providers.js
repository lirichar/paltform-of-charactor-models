const crypto = require("node:crypto");
const config = require("./config");

const providerLabels = {
  doubao: "豆包图像生成",
  gpt: "GPT Image",
  nanobanana: "Nano Banana"
};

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

async function generatePoseImage(payload) {
  if (!config.mockMode) {
    return callImageProvider(payload);
  }

  await delay(450);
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

async function generateSeedanceVideo(payload) {
  if (!config.mockMode) {
    return callSeedance(payload);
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
  if (!config.mockMode) {
    return callHunyuan(payload);
  }

  await delay(640);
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
    providerJobId: `mock_hunyuan_${shortId()}`
  });
}

async function callImageProvider(payload) {
  throw missingProvider("图片生成", payload.provider);
}

async function callSeedance() {
  throw missingProvider("Seedance", "seedance");
}

async function callHunyuan() {
  throw missingProvider("腾讯混元 3D", "hunyuan");
}

function missingProvider(label, provider) {
  const error = new Error(`${label} provider "${provider}" is not configured. Set MOCK_MODE=true or add provider integration.`);
  error.statusCode = 501;
  return error;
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
  generatePoseImage,
  generateSeedanceVideo,
  generateHunyuanModel
};
