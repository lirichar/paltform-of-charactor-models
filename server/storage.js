const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const config = require("./config");
const { encrypt, decrypt, ensureEncrypted, ensureDecrypted, isEncrypted } = require("./crypto");
const { Mutex } = require("./mutex");

const assetsFile = path.join(config.dataDir, "assets.json");
const providerConfigsFile = path.join(config.dataDir, "provider-configs.json");
const allowedUploadMimeTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const assetsMutex = new Mutex();
const configsMutex = new Mutex();

async function ensureDataDir() {
  await fs.mkdir(config.dataDir, { recursive: true });
}

async function readAssets() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(assetsFile, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeAssets(assets) {
  await ensureDataDir();
  await fs.writeFile(assetsFile, JSON.stringify(assets, null, 2), "utf8");
}

async function addAsset(asset) {
  return assetsMutex.runExclusive(async () => {
    const assets = await readAssets();
    assets.unshift(asset);
    await writeAssets(assets);
    return asset;
  });
}

/**
 * Read provider configs, decrypting any encrypted API keys.
 * @param {Object} [options]
 * @param {boolean} [options.keepEncrypted=false] - If true, don't decrypt keys
 * @returns {Promise<Object>}
 */
async function readProviderConfigs(options = {}) {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(providerConfigsFile, "utf8");
    const configs = JSON.parse(raw);

    if (options.keepEncrypted) return configs;

    // Decrypt API keys in all provider configs
    for (const id of Object.keys(configs)) {
      if (configs[id].apiKey) {
        try {
          configs[id].apiKey = ensureDecrypted(configs[id].apiKey);
        } catch (error) {
          console.warn(`Failed to decrypt API key for provider ${id}: ${error.message}`);
        }
      }
    }

    return configs;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

/**
 * Write provider configs, encrypting API keys before saving.
 * @param {Object} providerConfigs
 * @returns {Promise<void>}
 */
async function writeProviderConfigs(providerConfigs) {
  await ensureDataDir();

  // Encrypt API keys before writing
  const encrypted = {};
  for (const id of Object.keys(providerConfigs)) {
    encrypted[id] = { ...providerConfigs[id] };
    if (encrypted[id].apiKey && !isEncrypted(encrypted[id].apiKey)) {
      encrypted[id].apiKey = ensureEncrypted(encrypted[id].apiKey);
    }
  }

  await fs.writeFile(providerConfigsFile, JSON.stringify(encrypted, null, 2), "utf8");
}

/**
 * Update a single provider config with mutex safety.
 * @param {string} providerId
 * @param {Object} updates
 * @returns {Promise<Object>} The updated config (decrypted)
 */
async function updateProviderConfig(providerId, updates) {
  return configsMutex.runExclusive(async () => {
    const configs = await readProviderConfigs({ keepEncrypted: true });
    const current = configs[providerId] || {};

    configs[providerId] = {
      ...current,
      ...updates
    };

    // If apiKey is provided and not empty, encrypt it
    if (configs[providerId].apiKey && !isEncrypted(configs[providerId].apiKey)) {
      configs[providerId].apiKey = ensureEncrypted(configs[providerId].apiKey);
    }
    // If apiKey is empty but we had an existing one, keep the existing one
    if (!configs[providerId].apiKey && current.apiKey) {
      configs[providerId].apiKey = current.apiKey;
    }

    await fs.writeFile(providerConfigsFile, JSON.stringify(configs, null, 2), "utf8");

    // Return decrypted version
    const result = { ...configs[providerId] };
    if (result.apiKey) {
      try {
        result.apiKey = ensureDecrypted(result.apiKey);
      } catch (error) {
        console.warn(`Failed to decrypt API key for provider ${providerId}: ${error.message}`);
      }
    }
    return result;
  });
}

async function saveUploadedImage(input, requestOrigin) {
  await fs.mkdir(config.uploadDir, { recursive: true });

  const parsed = parseUploadData(input.data);
  const mimeType = input.mimeType || parsed.mimeType;
  if (!allowedUploadMimeTypes.has(mimeType)) {
    const error = new Error(`Unsupported upload mime type: ${mimeType}`);
    error.statusCode = 400;
    throw error;
  }

  const extension = extensionForMimeType(mimeType);
  const id = crypto.randomUUID();
  const fileName = `${id}${extension}`;
  const filePath = path.join(config.uploadDir, fileName);

  await fs.writeFile(filePath, parsed.buffer);

  const publicPath = `/uploads/${fileName}`;
  const asset = {
    id,
    type: "image",
    title: input.title || input.name || "上传图片",
    description: "用户上传的角色参考图。",
    tags: ["上传", "图片"],
    createdAt: new Date().toISOString(),
    url: publicPath,
    absoluteUrl: `${requestOrigin}${publicPath}`,
    file: {
      name: input.name || fileName,
      mimeType,
      size: parsed.buffer.length,
      path: publicPath
    },
    payload: {
      source: "upload"
    }
  };

  await addAsset(asset);
  return asset;
}

/**
 * Save a base64 data buffer as an uploaded file (e.g. from Gemini response).
 * @param {Object} input
 * @param {string} input.data - base64 encoded data (with or without data URI prefix)
 * @param {string} [input.mimeType] - MIME type override
 * @param {string} [input.title] - Asset title
 * @param {string} [input.description] - Asset description
 * @param {string[]} [input.tags] - Asset tags
 * @param {Object} [input.payload] - Additional payload
 * @param {string} requestOrigin - Origin URL for constructing absolute URLs
 * @returns {Promise<Object>} The created asset
 */
async function saveBase64Asset(input, requestOrigin) {
  await fs.mkdir(config.uploadDir, { recursive: true });

  const parsed = parseUploadData(input.data);
  const mimeType = input.mimeType || parsed.mimeType || "image/png";
  if (!allowedUploadMimeTypes.has(mimeType)) {
    const error = new Error(`Unsupported mime type for base64 asset: ${mimeType}`);
    error.statusCode = 400;
    throw error;
  }

  const extension = extensionForMimeType(mimeType);
  const id = crypto.randomUUID();
  const fileName = `${id}${extension}`;
  const filePath = path.join(config.uploadDir, fileName);

  await fs.writeFile(filePath, parsed.buffer);

  const publicPath = `/uploads/${fileName}`;
  const asset = {
    id,
    type: input.type || "image",
    title: input.title || "生成图片",
    description: input.description || "AI 生成的图片资产。",
    tags: input.tags || [],
    createdAt: new Date().toISOString(),
    url: publicPath,
    absoluteUrl: requestOrigin ? `${requestOrigin}${publicPath}` : publicPath,
    file: {
      mimeType,
      size: parsed.buffer.length,
      path: publicPath
    },
    payload: input.payload || {}
  };

  await addAsset(asset);
  return asset;
}

function parseUploadData(data) {
  if (!data || typeof data !== "string") {
    const error = new Error("Upload data is required");
    error.statusCode = 400;
    throw error;
  }

  const match = data.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return {
      mimeType: match[1],
      buffer: Buffer.from(match[2], "base64")
    };
  }

  return {
    mimeType: "",
    buffer: Buffer.from(data, "base64")
  };
}

function extensionForMimeType(mimeType) {
  const extensions = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif"
  };
  return extensions[mimeType] || ".bin";
}

module.exports = {
  readAssets,
  writeAssets,
  addAsset,
  readProviderConfigs,
  writeProviderConfigs,
  updateProviderConfig,
  saveUploadedImage,
  saveBase64Asset
};
