const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");

const config = {
  port: Number(process.env.PORT || 5178),
  rootDir,
  publicDir: rootDir,
  dataDir: path.join(rootDir, "data"),
  uploadDir: path.join(rootDir, "uploads"),
  themeFile: path.join(rootDir, "data", "theme.json"),
  stylePacksFile: path.join(rootDir, "data", "style-packs.json"),
  templatesFile: path.join(rootDir, "data", "templates.json"),
  mockMode: process.env.MOCK_MODE !== "false",
  encryptionEnabled: Boolean(process.env.ENCRYPTION_KEY),
  pollInterval: Number(process.env.POLL_INTERVAL || 5000),
  pollMaxAttempts: Number(process.env.POLL_MAX_ATTEMPTS || 120),
  providers: {
    doubao: {
      name: "豆包图像生成",
      endpoint: process.env.DOUBAO_IMAGE_ENDPOINT || "",
      apiKey: process.env.DOUBAO_API_KEY || ""
    },
    gpt: {
      name: "GPT Image",
      endpoint: process.env.GPT_IMAGE_ENDPOINT || "",
      apiKey: process.env.OPENAI_API_KEY || ""
    },
    nanobanana: {
      name: "Nano Banana",
      endpoint: process.env.NANOBANANA_IMAGE_ENDPOINT || "",
      apiKey: process.env.NANOBANANA_API_KEY || ""
    },
    seedance: {
      name: "Seedance",
      endpoint: process.env.SEEDANCE_ENDPOINT || "",
      apiKey: process.env.SEEDANCE_API_KEY || ""
    },
    hunyuan: {
      name: "腾讯混元 3D",
      endpoint: process.env.HUNYUAN_3D_ENDPOINT || "",
      apiKey: process.env.HUNYUAN_API_KEY || "",
      secretId: process.env.HUNYUAN_SECRET_ID || "",
      secretKey: process.env.HUNYUAN_SECRET_KEY || ""
    }
  }
};

module.exports = config;
