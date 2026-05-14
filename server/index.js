const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { URL } = require("node:url");
const config = require("./config");
const storage = require("./storage");
const providers = require("./providers");

const routes = {
  "GET /api/health": health,
  "GET /api/assets": listAssets,
  "GET /api/provider-configs": listProviderConfigs,
  "PUT /api/provider-configs": updateProviderConfig,
  "POST /api/generate/pose-image": generatePoseImage,
  "POST /api/generate/video": generateVideo,
  "POST /api/generate/model": generateModel
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const routeKey = `${req.method} ${url.pathname}`;

    if (req.method === "OPTIONS") {
      sendOptions(res);
      return;
    }

    if (routes[routeKey]) {
      await routes[routeKey](req, res);
      return;
    }

    if (req.method === "GET") {
      await serveStatic(url.pathname, res);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    const status = error.statusCode || 500;
    sendJson(res, status, {
      error: error.message || "Internal server error"
    });
  }
});

server.listen(config.port, () => {
  console.log(`AI character platform running at http://localhost:${config.port}`);
});

async function health(req, res) {
  sendJson(res, 200, {
    ok: true,
    mockMode: config.mockMode,
    time: new Date().toISOString()
  });
}

async function listAssets(req, res) {
  const assets = await storage.readAssets();
  sendJson(res, 200, { assets });
}

async function listProviderConfigs(req, res) {
  const providersConfig = await providers.listProviderConfigs();
  sendJson(res, 200, { providers: providersConfig });
}

async function updateProviderConfig(req, res) {
  const payload = await readJson(req);
  requireFields(payload, ["id"]);
  const providerConfig = await providers.updateProviderConfig(payload.id, payload);
  sendJson(res, 200, { provider: providerConfig });
}

async function generatePoseImage(req, res) {
  const payload = await readJson(req);
  requireFields(payload, ["provider", "viewMode", "pose"]);
  const asset = await providers.generatePoseImage(payload);
  await storage.addAsset(asset);
  sendJson(res, 201, { asset });
}

async function generateVideo(req, res) {
  const payload = await readJson(req);
  requireFields(payload, ["ratio", "duration", "motion", "camera"]);
  const asset = await providers.generateSeedanceVideo(payload);
  await storage.addAsset(asset);
  sendJson(res, 201, { asset });
}

async function generateModel(req, res) {
  const payload = await readJson(req);
  requireFields(payload, ["provider", "format", "quality", "texture"]);
  const asset = await providers.generateHunyuanModel(payload);
  await storage.addAsset(asset);
  sendJson(res, 201, { asset });
}

async function serveStatic(requestPath, res) {
  const safePath = requestPath === "/" ? "/index.html" : requestPath;
  const decoded = decodeURIComponent(safePath);
  const filePath = path.normalize(path.join(config.publicDir, decoded));

  if (!filePath.startsWith(config.publicDir)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    const content = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": contentType(filePath),
      "Cache-Control": "no-store"
    });
    res.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    throw error;
  }
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};

  try {
    return JSON.parse(raw);
  } catch (error) {
    error.statusCode = 400;
    error.message = "Invalid JSON body";
    throw error;
  }
}

function requireFields(payload, fields) {
  const missing = fields.filter((field) => !payload[field]);
  if (!missing.length) return;

  const error = new Error(`Missing required fields: ${missing.join(", ")}`);
  error.statusCode = 400;
  throw error;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization"
  });
  res.end(JSON.stringify(body));
}

function sendOptions(res) {
  res.writeHead(204, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization"
  });
  res.end();
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml"
  };
  return types[ext] || "application/octet-stream";
}
