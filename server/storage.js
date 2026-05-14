const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("./config");

const assetsFile = path.join(config.dataDir, "assets.json");
const providerConfigsFile = path.join(config.dataDir, "provider-configs.json");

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
  const assets = await readAssets();
  assets.unshift(asset);
  await writeAssets(assets);
  return asset;
}

async function readProviderConfigs() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(providerConfigsFile, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function writeProviderConfigs(providerConfigs) {
  await ensureDataDir();
  await fs.writeFile(providerConfigsFile, JSON.stringify(providerConfigs, null, 2), "utf8");
}

module.exports = {
  readAssets,
  addAsset,
  readProviderConfigs,
  writeProviderConfigs
};
