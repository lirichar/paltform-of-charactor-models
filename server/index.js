const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { URL } = require("node:url");
const config = require("./config");
const { initTables, ensureAdmin, getDb } = require("./db");
const auth = require("./auth");
const credits = require("./credits");

// Initialize database on startup (sync in better-sqlite3, but keep await for safety)
initTables();
ensureAdmin();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "OPTIONS") {
      sendOptions(res);
      return;
    }

    // ─── Public routes (no auth required) ───────────────────────────
    const publicRoutes = {
      "POST /api/auth/register": handleRegister,
      "POST /api/auth/login": handleLogin,
      "POST /api/auth/refresh": handleRefresh,
      "GET /api/health": handleHealth,
      "GET /api/pricing": handlePricing,
      "GET /api/theme": handleGetTheme
    };

    const publicKey = `${req.method} ${url.pathname}`;
    if (publicRoutes[publicKey]) {
      await publicRoutes[publicKey](req, res, url);
      return;
    }

    // ─── Static files (no auth) ─────────────────────────────────────
    if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
      await serveStatic(url.pathname, res);
      return;
    }

    // ─── Authenticated routes ───────────────────────────────────────
    // Verify JWT for all API routes
    await new Promise((resolve, reject) => {
      auth.authMiddleware(req, res, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    // Route dispatch
    const routeKey = `${req.method} ${url.pathname}`;
    const authRoutes = {
      "GET /api/auth/profile": handleGetProfile,
      "PUT /api/auth/profile": handleUpdateProfile,
      "POST /api/auth/logout": handleLogout,
      "GET /api/assets": handleListAssets,
      "POST /api/upload/image": handleUploadImage,
      "POST /api/generate/pose-image": handleGeneratePoseImage,
      "POST /api/generate/video": handleGenerateVideo,
      "POST /api/generate/model": handleGenerateModel,
      "GET /api/jobs": handleListJobs,
      "GET /api/credits/balance": handleGetBalance,
      "GET /api/credits/history": handleGetCreditHistory
    };

    if (authRoutes[routeKey]) {
      await authRoutes[routeKey](req, res, url);
      return;
    }

    // Parameterized route matching
    const jobDetailMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)$/);
    if (req.method === "GET" && jobDetailMatch) {
      req.params = { id: jobDetailMatch[1] };
      await handleGetJob(req, res, url);
      return;
    }

    const jobPollMatch = url.pathname.match(/^\/api\/jobs\/([^/]+)\/poll$/);
    if (req.method === "POST" && jobPollMatch) {
      req.params = { id: jobPollMatch[1] };
      await handlePollJob(req, res, url);
      return;
    }

    // ─── Admin routes ───────────────────────────────────────────────
    if (req.user.role === "admin") {
      const adminRoutes = {
        "GET /api/admin/users": handleAdminListUsers,
        "PUT /api/admin/users/:id/status": handleAdminUpdateUserStatus,
        "POST /api/admin/users/:id/credits": handleAdminAddCredits,
        "GET /api/admin/credits/overview": handleAdminCreditsOverview,
        "GET /api/admin/providers": handleAdminListProviders,
        "PUT /api/admin/providers/:id": handleAdminUpdateProvider,
        "POST /api/admin/providers/:id/test": handleAdminTestProvider,
        "GET /api/admin/theme": handleAdminGetTheme,
        "PUT /api/admin/theme": handleAdminUpdateTheme,
        "GET /api/admin/audit-logs": handleAdminAuditLogs
      };

      if (adminRoutes[routeKey]) {
        await adminRoutes[routeKey](req, res, url);
        return;
      }

      // Admin parameterized routes
      const adminUserMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/(status|credits)$/);
      if (adminUserMatch) {
        req.params = { id: adminUserMatch[1], field: adminUserMatch[2] };
        if (adminUserMatch[2] === "status") {
          await handleAdminUpdateUserStatus(req, res, url);
        } else if (adminUserMatch[2] === "credits") {
          await handleAdminAddCredits(req, res, url);
        }
        return;
      }

      const adminProviderMatch = url.pathname.match(/^\/api\/admin\/providers\/([^/]+)$/);
      if (adminProviderMatch) {
        req.params = { id: adminProviderMatch[1] };
        if (req.method === "PUT") await handleAdminUpdateProvider(req, res, url);
        return;
      }

      const adminProviderTestMatch = url.pathname.match(/^\/api\/admin\/providers\/([^/]+)\/test$/);
      if (adminProviderTestMatch) {
        req.params = { id: adminProviderTestMatch[1] };
        await handleAdminTestProvider(req, res, url);
        return;
      }
    }

    // Admin check for unauthorized admin routes
    if (url.pathname.startsWith("/api/admin/") && req.user.role !== "admin") {
      sendJson(res, 403, { error: "需要管理员权限" });
      return;
    }

    sendJson(res, 404, { error: "Not found", path: url.pathname });
  } catch (error) {
    const status = error.statusCode || 500;
    sendJson(res, status, {
      error: error.message || "Internal server error",
      ...(error.balance !== undefined ? { balance: error.balance, cost: error.cost } : {})
    });
  }
});

server.listen(config.port, () => {
  console.log(`AI character platform running at http://localhost:${config.port}`);
});

// ═══════════════════════════════════════════════════════════════════════
// PUBLIC ROUTES
// ═══════════════════════════════════════════════════════════════════════

async function handleHealth(req, res) {
  sendJson(res, 200, {
    ok: true,
    mockMode: config.mockMode,
    encryptionEnabled: Boolean(process.env.ENCRYPTION_KEY),
    time: new Date().toISOString()
  });
}

async function handlePricing(req, res) {
  sendJson(res, 200, credits.getPricing());
}

async function handleGetTheme(req, res) {
  const theme = await readThemeConfig();
  sendJson(res, 200, { theme });
}

async function handleRegister(req, res) {
  const payload = await readJson(req);
  const result = auth.register(payload);
  auth.auditLog({ userId: result.user.id, action: "register", ip: req.headers["x-forwarded-for"] || req.socket?.remoteAddress, userAgent: req.headers["user-agent"] });
  sendJson(res, 201, result);
}

async function handleLogin(req, res) {
  const payload = await readJson(req);
  const result = auth.login(payload);
  auth.auditLog({ userId: result.user.id, action: "login", ip: req.headers["x-forwarded-for"] || req.socket?.remoteAddress, userAgent: req.headers["user-agent"] });
  sendJson(res, 200, result);
}

async function handleRefresh(req, res) {
  const payload = await readJson(req);
  if (!payload.refreshToken) {
    return sendJson(res, 400, { error: "缺少 refreshToken" });
  }
  const result = auth.refreshAccessToken(payload.refreshToken);
  sendJson(res, 200, result);
}

// ═══════════════════════════════════════════════════════════════════════
// AUTHENTICATED ROUTES
// ═══════════════════════════════════════════════════════════════════════

async function handleGetProfile(req, res) {
  const profile = auth.getProfile(req.user.userId);
  sendJson(res, 200, { user: profile });
}

async function handleUpdateProfile(req, res) {
  const payload = await readJson(req);
  const profile = auth.updateProfile(req.user.userId, payload);
  sendJson(res, 200, { user: profile });
}

async function handleLogout(req, res) {
  const payload = await readJson(req);
  if (payload.refreshToken) {
    auth.revokeRefreshToken(payload.refreshToken);
  }
  auth.auditLog({ userId: req.user.userId, action: "logout" });
  sendJson(res, 200, { ok: true });
}

async function handleListAssets(req, res, url) {
  const db = getDb();
  const type = url.searchParams.get("type") || null;

  let rows;
  if (type) {
    rows = db.prepare("SELECT * FROM assets WHERE user_id = ? AND type = ? ORDER BY created_at DESC").all(req.user.userId, type);
  } else {
    rows = db.prepare("SELECT * FROM assets WHERE user_id = ? ORDER BY created_at DESC").all(req.user.userId);
  }

  const assets = rows.map(parseAssetRow);
  sendJson(res, 200, { assets });
}

async function handleUploadImage(req, res) {
  const payload = await readJson(req);
  if (!payload.data) {
    return sendJson(res, 400, { error: "缺少 data 字段（base64 图片数据）" });
  }

  const db = getDb();

  // Parse base64
  const match = payload.data.match(/^data:([^;]+);base64,(.+)$/);
  const mimeType = match ? match[1] : (payload.mimeType || "image/png");
  const buffer = match ? Buffer.from(match[2], "base64") : Buffer.from(payload.data, "base64");

  const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
  if (!allowedTypes.has(mimeType)) {
    return sendJson(res, 400, { error: `不支持的图片格式：${mimeType}` });
  }

  const ext = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" }[mimeType] || ".bin";
  const id = crypto.randomUUID();
  const fileName = `${id}${ext}`;

  await fs.mkdir(config.uploadDir, { recursive: true });
  await fs.writeFile(path.join(config.uploadDir, fileName), buffer);

  const publicPath = `/uploads/${fileName}`;
  const requestOrigin = getRequestOrigin(req);

  const asset = {
    id,
    type: "image",
    title: payload.title || payload.name || "上传图片",
    description: "用户上传的角色参考图。",
    tags: ["上传", "图片"],
    status: "completed",
    url: publicPath,
    payload: { source: "upload", name: payload.name || fileName, mimeType, size: buffer.length }
  };

  db.prepare(`
    INSERT INTO assets (id, user_id, type, title, description, tags, status, url, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(asset.id, req.user.userId, asset.type, asset.title, asset.description, JSON.stringify(asset.tags), asset.status, asset.url, JSON.stringify(asset.payload));

  sendJson(res, 201, { asset });
}

async function handleGeneratePoseImage(req, res) {
  const payload = await readJson(req);
  if (!payload.provider || !payload.viewMode || !payload.pose) {
    return sendJson(res, 400, { error: "缺少必填字段：provider、viewMode、pose" });
  }

  // Check & deduct credits
  const cost = credits.checkCredits(req.user.userId, "pose-image");
  const db = getDb();
  const isNaiwaWorkflow = payload.workflow === "naiwa-character-transfer";
  const imageTitle = isNaiwaWorkflow ? `${poseLabels[payload.pose] || "定制"}奶娃图` : `${poseLabels[payload.pose] || "自定义"}角色图`;
  const imageDescriptionSuffix = isNaiwaWorkflow ? "已融合角色特征与奶娃参考风格。" : "";

  // Look up platform provider config
  const providerConfig = db.prepare("SELECT * FROM platform_providers WHERE id = ? AND enabled = 1").get(payload.provider);

  let asset;
  if (providerConfig && providerConfig.api_key) {
    // Real provider call
    try {
      const providerResult = await callProvider(providerConfig, "image", payload);
      credits.deductCredits(req.user.userId, "pose-image", { description: `${providerConfig.name} 生成${isNaiwaWorkflow ? "奶娃图片" : "图片"}` });

      asset = {
        id: crypto.randomUUID(),
        type: "image",
        title: imageTitle,
        description: `${providerConfig.name} 生成，输入模式：${viewModeLabels[payload.viewMode] || payload.viewMode}。${imageDescriptionSuffix}`,
        tags: [providerConfig.name, isNaiwaWorkflow ? "奶娃" : "角色", viewModeLabels[payload.viewMode] || payload.viewMode, poseLabels[payload.pose] || payload.pose],
        status: "completed",
        providerJobId: providerResult.providerJobId,
        providerResult: providerResult,
        payload
      };
    } catch (error) {
      credits.deductCredits(req.user.userId, "pose-image", { description: `${providerConfig.name} 生成${isNaiwaWorkflow ? "奶娃图片" : "图片"}（失败）` });
      throw error;
    }
  } else {
    // Mock
    await delay(450);
    credits.deductCredits(req.user.userId, "pose-image", { description: `Mock 生成${isNaiwaWorkflow ? "奶娃图片" : "图片"}` });

    asset = {
      id: crypto.randomUUID(),
      type: "image",
      title: imageTitle,
      description: `${providerNames[payload.provider] || payload.provider} 生成，输入模式：${viewModeLabels[payload.viewMode] || payload.viewMode}。${imageDescriptionSuffix}`,
      tags: [providerNames[payload.provider] || payload.provider, isNaiwaWorkflow ? "奶娃" : "角色", viewModeLabels[payload.viewMode] || payload.viewMode, poseLabels[payload.pose] || payload.pose],
      status: "completed",
      providerJobId: `mock_image_${shortId()}`,
      payload
    };
  }

  db.prepare(`
    INSERT INTO assets (id, user_id, type, title, description, tags, status, provider_job_id, provider_result, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(asset.id, req.user.userId, asset.type, asset.title, asset.description, JSON.stringify(asset.tags), asset.status, asset.providerJobId || null, JSON.stringify(asset.providerResult || {}), JSON.stringify(asset.payload));

  sendJson(res, 201, { asset });
}

async function handleGenerateVideo(req, res) {
  const payload = await readJson(req);
  if (!payload.ratio || !payload.duration || !payload.motion || !payload.camera) {
    return sendJson(res, 400, { error: "缺少必填字段：ratio、duration、motion、camera" });
  }
  if (!Array.isArray(payload.assetIds) || payload.assetIds.length === 0) {
    return sendJson(res, 400, { error: "视频生成必须从资产库选择奶娃图片素材" });
  }

  credits.checkCredits(req.user.userId, "video");
  const db = getDb();
  if (!allAssetsBelongToUser(db, payload.assetIds, req.user.userId, "image")) {
    return sendJson(res, 400, { error: "请选择资产库中属于当前账号的奶娃图片素材" });
  }
  const providerConfig = db.prepare("SELECT * FROM platform_providers WHERE id = 'seedance' AND enabled = 1").get();

  let asset;
  if (providerConfig && providerConfig.api_key) {
    try {
      const providerResult = await callProvider(providerConfig, "video", payload);
      credits.deductCredits(req.user.userId, "video", { description: "Seedance 视频生成" });

      const jobId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO jobs (id, user_id, type, provider_id, provider_job_id, status, payload)
        VALUES (?, ?, 'seedance-video', 'seedance', ?, 'pending', ?)
      `).run(jobId, req.user.userId, providerResult.providerJobId, JSON.stringify(payload));

      asset = {
        id: crypto.randomUUID(),
        type: "video",
        title: "Seedance 角色视频",
        description: `${payload.ratio}，${payload.duration} 秒，镜头：${payload.camera}，运动：${payload.motion}。任务已提交，正在生成中。`,
        tags: ["Seedance", payload.ratio, `${payload.duration}秒`],
        status: "processing",
        providerJobId: providerResult.providerJobId,
        jobId,
        payload
      };
    } catch (error) {
      credits.deductCredits(req.user.userId, "video", { description: "Seedance 视频生成（失败）" });
      throw error;
    }
  } else {
    await delay(520);
    credits.deductCredits(req.user.userId, "video", { description: "Mock 视频生成" });

    asset = {
      id: crypto.randomUUID(),
      type: "video",
      title: "Seedance 角色视频",
      description: `${payload.ratio}，${payload.duration} 秒，镜头：${payload.camera}，运动：${payload.motion}。`,
      tags: ["Seedance", payload.ratio, `${payload.duration}秒`],
      status: "completed",
      providerJobId: `mock_seedance_${shortId()}`,
      payload
    };
  }

  db.prepare(`
    INSERT INTO assets (id, user_id, type, title, description, tags, status, provider_job_id, job_id, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(asset.id, req.user.userId, asset.type, asset.title, asset.description, JSON.stringify(asset.tags), asset.status, asset.providerJobId || null, asset.jobId || null, JSON.stringify(asset.payload));

  sendJson(res, 201, { asset });
}

async function handleGenerateModel(req, res) {
  const payload = await readJson(req);
  if (!payload.provider || !payload.format || !payload.quality || !payload.texture) {
    return sendJson(res, 400, { error: "缺少必填字段：provider、format、quality、texture" });
  }
  if (!Array.isArray(payload.assetIds) || payload.assetIds.length === 0) {
    return sendJson(res, 400, { error: "3D 模型生成必须从资产库选择奶娃图片素材" });
  }

  credits.checkCredits(req.user.userId, "model");
  const db = getDb();
  if (!allAssetsBelongToUser(db, payload.assetIds, req.user.userId, "image")) {
    return sendJson(res, 400, { error: "请选择资产库中属于当前账号的奶娃图片素材" });
  }

  const requestOrigin = getRequestOrigin(req);
  const inputAssets = await Promise.all(getAssetsByIds(db, payload.assetIds, req.user.userId, "image")
    .map(parseAssetRow)
    .map(async (asset) => ({
      ...asset,
      url: absoluteAssetUrl(asset.url, requestOrigin),
      imageBase64: await readUploadAssetBase64(asset.url)
    })));
  const providerConfig = db.prepare("SELECT * FROM platform_providers WHERE id = 'hunyuan' AND enabled = 1").get();
  const outputFormats = normalizeModelOutputFormats(payload);
  const modelPayload = { ...payload, outputFormats, inputAssets };

  let asset;
  if (providerConfig && providerConfig.api_key) {
    try {
      const providerResult = await callProvider(providerConfig, "model", modelPayload);
      credits.deductCredits(req.user.userId, "model", { description: "腾讯混元 3D 模型生成" });

      const assetId = crypto.randomUUID();
      const jobId = crypto.randomUUID();
      const metadata = {
        assetId,
        providerJobs: providerResult.providerJobs || [{ format: payload.format || "glb", id: providerResult.providerJobId }],
        outputFormats,
        previewFormat: "glb"
      };

      db.prepare(`
        INSERT INTO jobs (id, user_id, type, provider_id, provider_job_id, status, payload, metadata)
        VALUES (?, ?, 'hunyuan-3d', 'hunyuan', ?, 'pending', ?, ?)
      `).run(jobId, req.user.userId, providerResult.providerJobId, JSON.stringify(modelPayload), JSON.stringify(metadata));

      asset = {
        id: assetId,
        type: "model",
        title: "奶娃 3D 模型（GLB 预览 + STL 打印）",
        description: "腾讯混元 HY-3D-Express 正在生成 GLB 预览文件和 STL 打印文件。",
        tags: [providerNames[payload.provider] || payload.provider, "腾讯混元", "HY-3D-Express", "GLB", "STL", payload.quality],
        status: "processing",
        providerJobId: providerResult.providerJobId,
        jobId,
        providerResult: providerResult.raw,
        payload: modelPayload
      };
    } catch (error) {
      credits.deductCredits(req.user.userId, "model", { description: "腾讯混元 3D 模型生成（失败）" });
      throw error;
    }
  } else {
    await delay(640);
    credits.deductCredits(req.user.userId, "model", { description: "Mock 3D 模型生成" });

    asset = {
      id: crypto.randomUUID(),
      type: "model",
      title: "奶娃 3D 模型（演示）",
      description: "演示模式：实际接入 TokenHub 后会返回 GLB 预览文件和 STL 打印文件。",
      tags: [providerNames[payload.provider] || payload.provider, "腾讯混元", "GLB", "STL", payload.quality],
      status: "completed",
      providerJobId: `mock_hunyuan_${shortId()}`,
      url: "",
      payload: { ...modelPayload, modelFiles: [] }
    };
  }

  db.prepare(`
    INSERT INTO assets (id, user_id, type, title, description, tags, status, url, provider_job_id, job_id, provider_result, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(asset.id, req.user.userId, asset.type, asset.title, asset.description, JSON.stringify(asset.tags), asset.status, asset.url || null, asset.providerJobId || null, asset.jobId || null, JSON.stringify(asset.providerResult || {}), JSON.stringify(asset.payload));

  sendJson(res, 201, { asset });
}

async function handleListJobs(req, res, url) {
  const db = getDb();
  const status = url.searchParams.get("status") || null;

  let rows;
  if (status) {
    rows = db.prepare("SELECT * FROM jobs WHERE user_id = ? AND status = ? ORDER BY created_at DESC").all(req.user.userId, status);
  } else {
    rows = db.prepare("SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC").all(req.user.userId);
  }

  sendJson(res, 200, { jobs: rows });
}

async function handleGetJob(req, res) {
  const db = getDb();
  const job = db.prepare("SELECT * FROM jobs WHERE id = ? AND user_id = ?").get(req.params.id, req.user.userId);
  if (!job) return sendJson(res, 404, { error: "任务不存在" });
  sendJson(res, 200, { job });
}

async function handlePollJob(req, res) {
  const db = getDb();
  const job = db.prepare("SELECT * FROM jobs WHERE id = ? AND user_id = ?").get(req.params.id, req.user.userId);
  if (!job) return sendJson(res, 404, { error: "任务不存在" });

  if (job.status === "succeeded" || job.status === "failed") {
    return sendJson(res, 200, { completed: job.status === "succeeded", job: parseJobRow(job) });
  }

  db.prepare("UPDATE jobs SET poll_count = poll_count + 1, updated_at = datetime('now') WHERE id = ?").run(job.id);

  if (job.provider_id === "hunyuan") {
    await pollHunyuanJob(db, job);
  }

  const updated = db.prepare("SELECT * FROM jobs WHERE id = ?").get(job.id);
  sendJson(res, 200, { completed: updated.status === "succeeded", job: parseJobRow(updated) });
}

async function handleGetBalance(req, res) {
  const balance = credits.getBalance(req.user.userId);
  sendJson(res, 200, { balance });
}

async function handleGetCreditHistory(req, res, url) {
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);
  const offset = parseInt(url.searchParams.get("offset") || "0", 10);
  const result = credits.getTransactionHistory(req.user.userId, { limit, offset });
  sendJson(res, 200, result);
}

// ═══════════════════════════════════════════════════════════════════════
// ADMIN ROUTES
// ═══════════════════════════════════════════════════════════════════════

async function handleAdminListUsers(req, res, url) {
  const db = getDb();
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);
  const offset = parseInt(url.searchParams.get("offset") || "0", 10);

  const users = db.prepare(`
    SELECT id, email, display_name, role, status, credits, created_at, last_login_at
    FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(limit, offset);

  const total = db.prepare("SELECT COUNT(*) as cnt FROM users").get().cnt;

  sendJson(res, 200, { users, total, limit, offset });
}

async function handleAdminUpdateUserStatus(req, res) {
  const payload = await readJson(req);
  const db = getDb();

  if (!["active", "suspended"].includes(payload.status)) {
    return sendJson(res, 400, { error: "无效的状态，只支持 active 或 suspended" });
  }

  db.prepare("UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?").run(payload.status, req.params.id);
  auth.auditLog({ userId: req.user.userId, action: "admin.update_user_status", detail: { targetUserId: req.params.id, status: payload.status } });
  sendJson(res, 200, { ok: true });
}

async function handleAdminAddCredits(req, res) {
  const payload = await readJson(req);
  if (!payload.amount || payload.amount <= 0) {
    return sendJson(res, 400, { error: "充值金额必须大于 0" });
  }

  const result = credits.addCredits(req.params.id, payload.amount, {
    type: "charge",
    description: payload.description || `管理员充值 ${payload.amount} 积分`
  });

  auth.auditLog({ userId: req.user.userId, action: "admin.add_credits", detail: { targetUserId: req.params.id, amount: payload.amount } });
  sendJson(res, 200, result);
}

async function handleAdminCreditsOverview(req, res) {
  const overview = credits.getCreditsOverview();
  sendJson(res, 200, overview);
}

async function handleAdminListProviders(req, res) {
  const db = getDb();
  const providers = db.prepare("SELECT * FROM platform_providers ORDER BY category, id").all();

  // Mask API keys (handle encrypted values that start with "enc:")
  const safe = providers.map((p) => ({
    ...p,
    api_key: maskSecret(p.api_key),
    has_api_key: Boolean(p.api_key),
    secret_key: maskSecret(p.secret_key),
    has_secret_key: Boolean(p.secret_key)
  }));

  sendJson(res, 200, { providers: safe });
}

async function handleAdminUpdateProvider(req, res) {
  const payload = await readJson(req);
  const db = getDb();
  const id = req.params.id;

  const existing = db.prepare("SELECT * FROM platform_providers WHERE id = ?").get(id);
  if (!existing) return sendJson(res, 404, { error: "供应商不存在" });

  const fields = [];
  const values = [];

  for (const key of ["endpoint", "method", "request_mode", "auth_type", "model", "response_asset_url_path", "extra_headers", "enabled", "cost_per_call"]) {
    if (payload[key] !== undefined) {
      fields.push(`${key} = ?`);
      values.push(typeof payload[key] === "object" ? JSON.stringify(payload[key]) : payload[key]);
    }
  }

  // Only update api_key/secret_id/secret_key if provided and non-empty
  const { ensureEncrypted } = require("./crypto");
  if (payload.api_key && payload.api_key.trim()) {
    fields.push("api_key = ?");
    values.push(ensureEncrypted(payload.api_key.trim()));
  }
  if (payload.secret_id && payload.secret_id.trim()) {
    fields.push("secret_id = ?");
    values.push(ensureEncrypted(payload.secret_id.trim()));
  }
  if (payload.secret_key && payload.secret_key.trim()) {
    fields.push("secret_key = ?");
    values.push(ensureEncrypted(payload.secret_key.trim()));
  }

  if (fields.length === 0) return sendJson(res, 400, { error: "没有需要更新的字段" });

  fields.push("updated_at = datetime('now')");
  values.push(id);

  db.prepare(`UPDATE platform_providers SET ${fields.join(", ")} WHERE id = ?`).run(...values);

  auth.auditLog({ userId: req.user.userId, action: "admin.update_provider", detail: { providerId: id } });
  sendJson(res, 200, { ok: true });
}

async function handleAdminTestProvider(req, res) {
  const db = getDb();
  const provider = db.prepare("SELECT * FROM platform_providers WHERE id = ?").get(req.params.id);
  if (!provider) return sendJson(res, 404, { error: "供应商不存在" });
  if (!provider.enabled || !provider.api_key) {
    return sendJson(res, 200, { success: false, message: "供应商未启用或未配置 API Key" });
  }

  // Simple connectivity test
  try {
    const { ensureDecrypted } = require("./crypto");
    const apiKey = ensureDecrypted(provider.api_key);
    const endpoint = provider.endpoint.replace("{model}", encodeURIComponent(provider.model || ""));
    const headers = { "Content-Type": "application/json" };
    if (provider.auth_type === "bearer") headers.Authorization = `Bearer ${apiKey}`;
    if (provider.auth_type === "x-api-key") headers["x-api-key"] = apiKey;
    if (provider.auth_type === "x-goog-api-key") headers["x-goog-api-key"] = apiKey;
    // TC3 auth cannot be tested with a simple POST — skip for now
    if (provider.auth_type === "tc3-hmac-sha256") {
      return sendJson(res, 200, { success: true, message: "TC3-HMAC-SHA256 认证模式，无法直接测试，请确认 SecretId/SecretKey 已正确配置" });
    }

    const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ model: provider.model, prompt: "test" }), signal: AbortSignal.timeout(10000) });
    sendJson(res, 200, { success: response.ok, message: `HTTP ${response.status}`, status: response.status });
  } catch (error) {
    sendJson(res, 200, { success: false, message: error.message });
  }
}

async function handleAdminGetTheme(req, res) {
  const theme = await readThemeConfig();
  sendJson(res, 200, { theme });
}

async function handleAdminUpdateTheme(req, res) {
  const payload = await readJson(req);
  const theme = sanitizeThemeConfig(payload.theme || payload);
  theme.updatedAt = new Date().toISOString();
  theme.updatedBy = req.user.userId;
  await writeThemeConfig(theme);
  auth.auditLog({ userId: req.user.userId, action: "admin.update_theme", detail: { brandName: theme.brand.name } });
  sendJson(res, 200, { ok: true, theme });
}

async function handleAdminAuditLogs(req, res, url) {
  const db = getDb();
  const limit = parseInt(url.searchParams.get("limit") || "100", 10);
  const offset = parseInt(url.searchParams.get("offset") || "0", 10);

  const logs = db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ? OFFSET ?").all(limit, offset);
  const total = db.prepare("SELECT COUNT(*) as cnt FROM audit_logs").get().cnt;

  sendJson(res, 200, { logs, total, limit, offset });
}

// ═══════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════

const poseLabels = { stand: "标准奶娃", walk: "动态奶娃", action: "主题动作", sit: "坐姿奶娃", custom: "自定义奶娃" };
const viewModeLabels = { multi: "多图特征融合", single: "单图特征提取", auto: "自动识别" };
const providerNames = { doubao: "豆包图像生成", gpt: "GPT Image", nanobanana: "Nano Banana", seedance: "Seedance", hunyuan: "腾讯混元 3D" };

function getDefaultTheme() {
  return {
    brand: {
      name: "奶娃 AI 定制平台",
      subtitle: "奶娃图片、视频、3D 模型资产工作台",
      mark: "AI",
      homepageImage: "",
      heroTitle: "奶娃角色图片生成",
      heroDescription: "上传角色图片和对应的奶娃参考图，生成带有角色外观特征、服饰元素和身份气质的奶娃图片。"
    },
    colors: {
      background: "#f4f6f8",
      panel: "#ffffff",
      ink: "#182230",
      muted: "#667085",
      line: "#d9e0e8",
      brand: "#1769e0",
      brandDark: "#0f4eb0",
      brandSoft: "#eaf2ff",
      sidebar: "#101828",
      authGradientStart: "#101828",
      authGradientEnd: "#1d3a5c"
    },
    generation: {
      image: {
        provider: "doubao",
        viewMode: "multi",
        pose: "stand",
        prompt: "根据角色图片提取五官、发型、服饰、配色和标志性特征，并融合到对应奶娃参考图的比例、风格和材质中，生成带有角色特征的奶娃图片。"
      },
      video: {
        ratio: "16:9",
        duration: "5",
        motion: "natural",
        camera: "push-in",
        prompt: "奶娃角色向镜头走来，镜头轻微推进，动作自然，保持身份一致。"
      },
      model: {
        provider: "doubao",
        format: "glb",
        quality: "preview",
        texture: "pbr",
        prompt: "生成适合游戏引擎预览的奶娃 3D 模型，保持角色特征和材质风格。"
      }
    },
    updatedAt: null,
    updatedBy: null
  };
}

async function readThemeConfig() {
  try {
    const raw = await fs.readFile(config.themeFile, "utf8");
    return sanitizeThemeConfig(JSON.parse(raw || "{}"));
  } catch (error) {
    if (error.code === "ENOENT") return getDefaultTheme();
    throw error;
  }
}

async function writeThemeConfig(theme) {
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.writeFile(config.themeFile, JSON.stringify(theme, null, 2), "utf8");
}

function sanitizeThemeConfig(input = {}) {
  const defaults = getDefaultTheme();
  const merged = {
    ...defaults,
    ...input,
    brand: { ...defaults.brand, ...(input.brand || {}) },
    colors: { ...defaults.colors, ...(input.colors || {}) },
    generation: {
      image: { ...defaults.generation.image, ...((input.generation || {}).image || {}) },
      video: { ...defaults.generation.video, ...((input.generation || {}).video || {}) },
      model: { ...defaults.generation.model, ...((input.generation || {}).model || {}) }
    }
  };

  const colorKeys = ["background", "panel", "ink", "muted", "line", "brand", "brandDark", "brandSoft", "sidebar", "authGradientStart", "authGradientEnd"];
  colorKeys.forEach((key) => {
    merged.colors[key] = sanitizeColor(merged.colors[key], defaults.colors[key]);
  });

  merged.brand.name = limitText(merged.brand.name, defaults.brand.name, 80);
  merged.brand.subtitle = limitText(merged.brand.subtitle, defaults.brand.subtitle, 160);
  merged.brand.mark = limitText(merged.brand.mark, defaults.brand.mark, 8);
  merged.brand.homepageImage = sanitizeThemeImage(merged.brand.homepageImage);
  merged.brand.heroTitle = limitText(merged.brand.heroTitle, defaults.brand.heroTitle, 120);
  merged.brand.heroDescription = limitText(merged.brand.heroDescription, defaults.brand.heroDescription, 300);

  merged.generation.image.provider = pickAllowed(merged.generation.image.provider, ["doubao", "gpt", "nanobanana"], defaults.generation.image.provider);
  merged.generation.image.viewMode = pickAllowed(merged.generation.image.viewMode, ["multi", "single", "auto"], defaults.generation.image.viewMode);
  merged.generation.image.pose = pickAllowed(merged.generation.image.pose, ["stand", "walk", "action", "sit", "custom"], defaults.generation.image.pose);
  merged.generation.image.prompt = limitText(merged.generation.image.prompt, defaults.generation.image.prompt, 1200);

  merged.generation.video.ratio = pickAllowed(merged.generation.video.ratio, ["16:9", "9:16", "1:1"], defaults.generation.video.ratio);
  merged.generation.video.duration = pickAllowed(String(merged.generation.video.duration), ["5", "10", "15"], defaults.generation.video.duration);
  merged.generation.video.motion = pickAllowed(merged.generation.video.motion, ["natural", "medium", "strong"], defaults.generation.video.motion);
  merged.generation.video.camera = pickAllowed(merged.generation.video.camera, ["push-in", "orbit", "static", "tracking"], defaults.generation.video.camera);
  merged.generation.video.prompt = limitText(merged.generation.video.prompt, defaults.generation.video.prompt, 1200);

  merged.generation.model.provider = pickAllowed(merged.generation.model.provider, ["doubao", "gpt", "nanobanana"], defaults.generation.model.provider);
  merged.generation.model.format = pickAllowed(merged.generation.model.format, ["glb", "gltf", "fbx", "obj"], defaults.generation.model.format);
  merged.generation.model.quality = pickAllowed(merged.generation.model.quality, ["preview", "standard", "high"], defaults.generation.model.quality);
  merged.generation.model.texture = pickAllowed(merged.generation.model.texture, ["pbr", "basic", "none"], defaults.generation.model.texture);
  merged.generation.model.prompt = limitText(merged.generation.model.prompt, defaults.generation.model.prompt, 1200);

  merged.updatedAt = input.updatedAt || defaults.updatedAt;
  merged.updatedBy = input.updatedBy || defaults.updatedBy;
  return merged;
}

function sanitizeColor(value, fallback) {
  const text = String(value || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text : fallback;
}

function sanitizeThemeImage(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (text.startsWith("/uploads/")) return text.slice(0, 260);
  if (/^https?:\/\//i.test(text)) return text.slice(0, 500);
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(text) && text.length <= 700000) return text;
  return "";
}

function limitText(value, fallback, max) {
  const text = String(value || "").trim();
  return (text || fallback).slice(0, max);
}

function pickAllowed(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}


function getAssetsByIds(db, assetIds, userId, type = null) {
  const uniqueIds = [...new Set((assetIds || []).filter(Boolean))];
  if (!uniqueIds.length) return [];
  const placeholders = uniqueIds.map(() => "?").join(",");
  const params = type ? [userId, type, ...uniqueIds] : [userId, ...uniqueIds];
  const where = type ? `user_id = ? AND type = ? AND id IN (${placeholders})` : `user_id = ? AND id IN (${placeholders})`;
  return db.prepare(`SELECT * FROM assets WHERE ${where}`).all(...params);
}

function normalizeModelOutputFormats(payload = {}) {
  const requested = [];
  if (Array.isArray(payload.outputFormats)) requested.push(...payload.outputFormats);
  if (payload.format) requested.push(payload.format);
  requested.push("glb", "stl");
  const allowed = new Set(["glb", "stl", "obj", "fbx", "usdz", "mp4"]);
  return [...new Set(requested.map((item) => String(item || "").toLowerCase()).filter((item) => allowed.has(item)))];
}

function parseJobRow(row) {
  if (!row) return null;
  return {
    ...row,
    payload: JSON.parse(row.payload || "{}"),
    metadata: JSON.parse(row.metadata || "{}"),
    result: row.result ? JSON.parse(row.result) : null
  };
}

async function pollHunyuanJob(db, job) {
  const providerConfig = db.prepare("SELECT * FROM platform_providers WHERE id = ?").get(job.provider_id);
  if (!providerConfig || !providerConfig.api_key) return;

  const payload = JSON.parse(job.payload || "{}");
  const metadata = JSON.parse(job.metadata || "{}");
  const queryResults = [];
  const providerJobs = Array.isArray(metadata.providerJobs) && metadata.providerJobs.length
    ? metadata.providerJobs
    : [{ id: job.provider_job_id, format: payload.format || "glb" }];

  for (const providerJob of providerJobs) {
    const query = await queryHunyuanProvider(providerConfig, providerJob.id, { ...payload, format: providerJob.format }, metadata);
    queryResults.push({ ...query, format: providerJob.format, providerJobId: providerJob.id });
  }

  const failed = queryResults.find((item) => normalizeProviderJobStatus(String(item.status || "").toLowerCase()) === "failed");
  if (failed) {
    db.prepare("UPDATE jobs SET status = 'failed', error = ?, result = ?, updated_at = datetime('now') WHERE id = ?")
      .run(failed.error || "腾讯混元 3D 任务失败", JSON.stringify({ results: queryResults.map((item) => item.raw) }), job.id);
    if (metadata.assetId) db.prepare("UPDATE assets SET status = 'failed', provider_result = ? WHERE id = ?").run(JSON.stringify({ results: queryResults.map((item) => item.raw) }), metadata.assetId);
    return;
  }

  const allSucceeded = queryResults.every((item) => normalizeProviderJobStatus(String(item.status || "").toLowerCase()) === "succeeded");

  if (!allSucceeded) {
    db.prepare("UPDATE jobs SET status = 'running', result = ?, updated_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify({ status: "running", results: queryResults.map((item) => ({ format: item.format, status: item.status, progress: item.progress || null, raw: item.raw })) }), job.id);
    return;
  }

  const modelFiles = queryResults.flatMap((item) => extractHunyuanModelFiles(item.raw || item, [item.format]));
  const glbFile = modelFiles.find((file) => file.type === "glb") || modelFiles[0] || null;
  const stlFile = modelFiles.find((file) => file.type === "stl") || null;
  const previewImageUrl = queryResults.find((item) => item.previewImageUrl)?.previewImageUrl || modelFiles.find((file) => file.previewImageUrl)?.previewImageUrl || "";
  const result = {
    status: "completed",
    url: glbFile?.url || "",
    previewImageUrl,
    modelFiles,
    glbUrl: glbFile?.url || "",
    stlUrl: stlFile?.url || "",
    raw: { results: queryResults.map((item) => item.raw) }
  };

  db.prepare("UPDATE jobs SET status = 'succeeded', result = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(result), job.id);
  if (metadata.assetId) {
    db.prepare(`
      UPDATE assets
      SET status = 'completed', url = ?, provider_result = ?, payload = ?
      WHERE id = ?
    `).run(result.url || null, JSON.stringify(result.raw || {}), JSON.stringify({ ...payload, ...result }), metadata.assetId);
  }
}

function normalizeProviderJobStatus(status) {
  if (["completed", "succeeded", "success", "done"].includes(status)) return "succeeded";
  if (["failed", "error", "cancelled", "canceled"].includes(status)) return "failed";
  return "running";
}

async function queryHunyuanProvider(providerConfig, providerJobId, payload = {}, metadata = {}) {
  if (providerConfig.request_mode === "tokenhub-hunyuan3d") {
    const queryEndpoint = getTokenHubQueryEndpoint(providerConfig.endpoint);
    const model = payload.hunyuanModel || providerConfig.model || "hy-3d-express";
    const response = await callProviderRaw(providerConfig, queryEndpoint, { model, id: providerJobId });
    return normalizeHunyuanQueryResponse(response);
  }

  const response = await callProviderRaw(providerConfig, providerConfig.endpoint, {
    Action: "QueryHunyuanTo3DRapidJob",
    Version: "2025-05-13",
    JobId: providerJobId
  });
  return normalizeHunyuanQueryResponse(response);
}

function getTokenHubQueryEndpoint(endpoint) {
  if (endpoint.includes("/submit")) return endpoint.replace(/\/submit(?:\?.*)?$/i, "/query");
  return "https://tokenhub.tencentmaas.com/v1/api/3d/query";
}

function normalizeHunyuanQueryResponse(raw) {
  const response = raw.Response || raw;
  return {
    status: response.status || response.Status || response.JobStatus || response.state,
    progress: response.progress || response.Progress || null,
    previewImageUrl: response.preview_image_url || response.PreviewImageUrl || null,
    error: response.error || response.Error?.Message || response.Message || null,
    raw
  };
}

function extractHunyuanModelFiles(raw, preferredFormats = []) {
  const response = raw.Response || raw;
  const candidates = [];
  if (Array.isArray(response.data)) candidates.push(...response.data);
  if (Array.isArray(response.Data)) candidates.push(...response.Data);
  if (Array.isArray(response.ResultFiles)) candidates.push(...response.ResultFiles);
  if (Array.isArray(response.ModelFiles)) candidates.push(...response.ModelFiles);

  const files = candidates.map((item) => {
    const url = item.url || item.Url || item.FileUrl || item.ModelUrl || "";
    const type = String(item.type || item.Type || item.Format || inferFileType(url) || "model").toLowerCase();
    return {
      type,
      url,
      previewImageUrl: item.preview_image_url || item.PreviewImageUrl || item.PreviewUrl || ""
    };
  }).filter((item) => item.url);

  const order = [...preferredFormats.map((item) => String(item).toLowerCase()), "glb", "stl", "obj", "fbx", "usdz", "mp4"];
  return files.sort((a, b) => {
    const ai = order.includes(a.type) ? order.indexOf(a.type) : 999;
    const bi = order.includes(b.type) ? order.indexOf(b.type) : 999;
    return ai - bi;
  });
}

function inferFileType(url) {
  try {
    const clean = new URL(url).pathname.toLowerCase();
    const ext = path.extname(clean).replace(/^\./, "");
    return ext || null;
  } catch {
    const ext = path.extname(String(url).split("?")[0]).replace(/^\./, "");
    return ext || null;
  }
}

async function callProviderRaw(providerConfig, endpoint, body) {
  const { ensureDecrypted } = require("./crypto");
  const apiKey = ensureDecrypted(providerConfig.api_key);
  const secretId = ensureDecrypted(providerConfig.secret_id);
  const secretKey = ensureDecrypted(providerConfig.secret_key);
  const headers = { "Content-Type": "application/json" };
  if (providerConfig.auth_type === "bearer") headers.Authorization = `Bearer ${apiKey}`;
  if (providerConfig.auth_type === "x-api-key") headers["x-api-key"] = apiKey;
  if (providerConfig.auth_type === "x-goog-api-key") headers["x-goog-api-key"] = apiKey;

  let bodyStr = JSON.stringify(body);
  if (providerConfig.auth_type === "tc3-hmac-sha256" && secretId && secretKey) {
    const signTc3 = require("./tc3-signer").signTc3;
    const signed = signTc3({
      secretId,
      secretKey,
      endpoint: new URL(endpoint).hostname,
      action: body.Action,
      version: body.Version,
      payload: body
    });
    Object.assign(headers, signed.headers);
    bodyStr = signed.body;
  }

  const response = await fetch(endpoint, { method: providerConfig.method || "POST", headers, body: bodyStr, signal: AbortSignal.timeout(60000) });
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(`供应商 ${providerConfig.name} 返回错误（HTTP ${response.status}）`);
    error.statusCode = 502;
    throw error;
  }
  return JSON.parse(text || "{}");
}

function allAssetsBelongToUser(db, assetIds, userId, type = null) {
  if (!Array.isArray(assetIds) || assetIds.length === 0) return false;
  const uniqueIds = [...new Set(assetIds.filter(Boolean))];
  if (!uniqueIds.length) return false;
  const placeholders = uniqueIds.map(() => "?").join(",");
  const params = type ? [userId, type, ...uniqueIds] : [userId, ...uniqueIds];
  const where = type ? `user_id = ? AND type = ? AND id IN (${placeholders})` : `user_id = ? AND id IN (${placeholders})`;
  const row = db.prepare(`SELECT COUNT(*) as cnt FROM assets WHERE ${where}`).get(...params);
  return row.cnt === uniqueIds.length;
}

function parseAssetRow(row) {
  return {
    ...row,
    tags: JSON.parse(row.tags || "[]"),
    payload: JSON.parse(row.payload || "{}"),
    provider_result: JSON.parse(row.provider_result || "null")
  };
}

/**
 * Extract a nested value from an object using a dot-path like "data.0.url" or "Response.JobId".
 */
function extractNestedValue(obj, dotPath) {
  if (!dotPath || !obj) return null;
  const keys = dotPath.split(".");
  let current = obj;
  for (const key of keys) {
    if (current == null) return null;
    const numKey = Number(key);
    if (!isNaN(numKey) && Array.isArray(current)) {
      current = current[numKey];
    } else {
      current = current[key];
    }
  }
  return current ?? null;
}

async function callProvider(providerConfig, kind, payload) {
  const endpoint = providerConfig.endpoint.replace("{model}", encodeURIComponent(providerConfig.model || ""));

  if (kind === "model" && providerConfig.request_mode === "tokenhub-hunyuan3d") {
    const providerJobs = [];
    for (const format of normalizeModelOutputFormats(payload)) {
      const submitPayload = { ...payload, format };
      const parsed = await callProviderRaw(providerConfig, endpoint, buildProviderBody(providerConfig, kind, submitPayload));
      const providerJobId = parsed.id || parsed.JobId || extractNestedValue(parsed, "Response.JobId") || `provider_${shortId()}`;
      providerJobs.push({ format, id: providerJobId, raw: parsed });
    }
    return {
      providerJobId: providerJobs.map((job) => `${job.format}:${job.id}`).join(","),
      providerJobs,
      raw: { providerJobs }
    };
  }

  const body = buildProviderBody(providerConfig, kind, payload);
  const parsed = await callProviderRaw(providerConfig, endpoint, body);
  let assetUrl = null;
  if (providerConfig.response_asset_url_path) {
    assetUrl = extractNestedValue(parsed, providerConfig.response_asset_url_path);
  }

  return { providerJobId: parsed.id || extractNestedValue(parsed, "Response.JobId") || `provider_${shortId()}`, assetUrl, raw: parsed };
}

function buildProviderBody(providerConfig, kind, payload) {
  switch (providerConfig.request_mode) {
    case "openai-image": return { model: providerConfig.model, prompt: payload.prompt || "生成带有角色特征的奶娃图片", size: "1024x1024" };
    case "volcengine-seedream-image": return { model: providerConfig.model, prompt: payload.prompt || "生成带有角色特征的奶娃图片", response_format: "url", size: "2K" };
    case "gemini-image": return { contents: [{ parts: [{ text: payload.prompt || "生成带有角色特征的奶娃图片" }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } };
    case "volcengine-seedance-task": return { model: providerConfig.model, content: [{ type: "text", text: payload.prompt || "角色自然运动" }], duration: Number(payload.duration || 5), ratio: payload.ratio || "16:9" };
    case "tokenhub-hunyuan3d": return buildTokenHubHunyuan3DBody(providerConfig, payload);
    case "tencent-hunyuan3d": return { Action: "SubmitHunyuanTo3DRapidJob", Version: "2025-05-13", Prompt: payload.prompt || "生成角色 3D 模型", ImageUrl: firstInputImageUrl(payload), ResultFormat: (payload.format || "glb").toUpperCase(), EnablePBR: payload.texture === "pbr", EnableGeometry: payload.texture === "none" };
    default: return { kind, model: providerConfig.model, ...payload };
  }
}

function buildTokenHubHunyuan3DBody(providerConfig, payload) {
  const body = {
    model: payload.hunyuanModel || providerConfig.model || "hy-3d-express",
    result_format: String(payload.format || "glb").toUpperCase(),
    enable_pbr: payload.texture === "pbr",
    enable_geometry: payload.texture === "none"
  };
  const imageBase64 = firstInputImageBase64(payload);
  const imageUrl = firstInputImageUrl(payload);
  if (imageBase64) body.image_base64 = imageBase64;
  else if (imageUrl) body.image_url = imageUrl;
  else body.prompt = (payload.prompt || "生成角色 3D 模型").slice(0, 200);
  return body;
}

function firstInputImageUrl(payload = {}) {
  const asset = Array.isArray(payload.inputAssets) ? payload.inputAssets.find((item) => item && (item.imageBase64 || item.url)) : null;
  return asset?.url || "";
}

function firstInputImageBase64(payload = {}) {
  const asset = Array.isArray(payload.inputAssets) ? payload.inputAssets.find((item) => item && item.imageBase64) : null;
  return asset?.imageBase64 || "";
}

async function readUploadAssetBase64(assetUrl) {
  if (!assetUrl || !assetUrl.startsWith("/uploads/")) return "";
  const fileName = path.basename(assetUrl);
  const filePath = path.join(config.uploadDir, fileName);
  if (!filePath.startsWith(config.uploadDir)) return "";
  try {
    const buffer = await fs.readFile(filePath);
    return buffer.toString("base64");
  } catch {
    return "";
  }
}

function absoluteAssetUrl(url, origin) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  return `${origin}${url.startsWith("/") ? url : `/${url}`}`;
}

async function serveStatic(requestPath, res) {
  const safePath = requestPath === "/" ? "/index.html" : requestPath;
  const decoded = decodeURIComponent(safePath);
  const filePath = path.normalize(path.join(config.publicDir, decoded));

  if (!filePath.startsWith(config.publicDir)) return sendJson(res, 403, { error: "Forbidden" });

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return sendJson(res, 404, { error: "Not found" });
    const content = await fs.readFile(filePath);
    res.writeHead(200, { "Content-Type": contentType(filePath), "Cache-Control": "no-store" });
    res.end(content);
  } catch (error) {
    if (error.code === "ENOENT") return sendJson(res, 404, { error: "Not found" });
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
  } catch {
    const e = new Error("Invalid JSON body");
    e.statusCode = 400;
    throw e;
  }
}

function getRequestOrigin(req) {
  const host = req.headers.host || `localhost:${config.port}`;
  const protocol = req.headers["x-forwarded-proto"] || "http";
  return `${protocol}://${host}`;
}

function shortId() { return crypto.randomUUID().split("-")[0]; }

function maskSecret(value) {
  if (!value) return "";
  if (value.startsWith("enc:")) return "enc:****";
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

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
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".stl": "model/stl",
    ".fbx": "application/octet-stream",
    ".obj": "text/plain",
    ".usdz": "model/vnd.usdz+zip",
    ".mp4": "video/mp4",
    ".webm": "video/webm"
  };
  return types[ext] || "application/octet-stream";
}
