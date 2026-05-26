const Database = require("better-sqlite3");
const path = require("node:path");
const fs = require("node:fs");
const config = require("./config");

const dbPath = path.join(config.dataDir, "platform.db");

let db = null;

/**
 * Get or create the database connection.
 * Uses WAL mode for better concurrent read performance.
 */
function getDb() {
  if (db) return db;

  fs.mkdirSync(config.dataDir, { recursive: true });
  db = new Database(dbPath);

  // Performance optimizations
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  return db;
}

/**
 * Initialize all tables. Safe to call multiple times (uses IF NOT EXISTS).
 */
function initTables() {
  const db = getDb();

  db.exec(`
    -- ─── Users ──────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name  TEXT NOT NULL DEFAULT '',
      role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
      credits       INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

    -- ─── Assets ─────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS assets (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL,
      type            TEXT NOT NULL CHECK (type IN ('image', 'video', 'model')),
      title           TEXT NOT NULL DEFAULT '',
      description     TEXT NOT NULL DEFAULT '',
      tags            TEXT NOT NULL DEFAULT '[]',
      status          TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'processing', 'failed')),
      url             TEXT,
      provider_job_id TEXT,
      job_id          TEXT,
      provider_result TEXT,
      payload         TEXT NOT NULL DEFAULT '{}',
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_assets_user_id ON assets(user_id);
    CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(user_id, type);

    -- ─── Jobs ───────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS jobs (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL,
      type            TEXT NOT NULL,
      provider_id     TEXT NOT NULL,
      provider_job_id TEXT,
      status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),
      payload         TEXT NOT NULL DEFAULT '{}',
      metadata        TEXT NOT NULL DEFAULT '{}',
      result          TEXT,
      error           TEXT,
      poll_count      INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_user_id ON jobs(user_id);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);

    -- ─── Transactions ───────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS transactions (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL,
      type        TEXT NOT NULL CHECK (type IN ('charge', 'consume', 'refund', 'bonus')),
      amount      INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      asset_id    TEXT,
      job_id      TEXT,
      description TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id);

    -- ─── Platform provider configs (admin only) ─────────────────────
    CREATE TABLE IF NOT EXISTS platform_providers (
      id                    TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      category              TEXT NOT NULL DEFAULT 'image',
      endpoint              TEXT NOT NULL DEFAULT '',
      method                TEXT NOT NULL DEFAULT 'POST',
      request_mode          TEXT NOT NULL DEFAULT 'generic-json',
      auth_type             TEXT NOT NULL DEFAULT 'bearer',
      api_key               TEXT NOT NULL DEFAULT '',
      secret_id             TEXT NOT NULL DEFAULT '',
      secret_key            TEXT NOT NULL DEFAULT '',
      model                 TEXT NOT NULL DEFAULT '',
      response_asset_url_path TEXT NOT NULL DEFAULT '',
      extra_headers         TEXT NOT NULL DEFAULT '{}',
      enabled               INTEGER NOT NULL DEFAULT 0,
      cost_per_call         INTEGER NOT NULL DEFAULT 1,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- ─── Audit logs ─────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS audit_logs (
      id          TEXT PRIMARY KEY,
      user_id     TEXT,
      action      TEXT NOT NULL,
      ip          TEXT NOT NULL DEFAULT '',
      user_agent  TEXT NOT NULL DEFAULT '',
      detail      TEXT NOT NULL DEFAULT '{}',
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

    -- ─── Refresh tokens ─────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL,
      token_hash  TEXT NOT NULL UNIQUE,
      expires_at  TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);
  `);

  // Seed default platform providers
  seedPlatformProviders(db);

  return db;
}

/**
 * Seed the platform_providers table with default catalog entries.
 */
function seedPlatformProviders(db) {
  const catalog = [
    {
      id: "doubao", name: "豆包图像生成", category: "image",
      endpoint: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
      method: "POST", request_mode: "volcengine-seedream-image",
      auth_type: "bearer", model: "doubao-seedream-4-0-250828",
      response_asset_url_path: "data.0.url", cost_per_call: 1
    },
    {
      id: "gpt", name: "GPT Image", category: "image",
      endpoint: "https://api.openai.com/v1/images/generations",
      method: "POST", request_mode: "openai-image",
      auth_type: "bearer", model: "gpt-image-1",
      response_asset_url_path: "data.0.url", cost_per_call: 2
    },
    {
      id: "nanobanana", name: "Nano Banana", category: "image",
      endpoint: "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
      method: "POST", request_mode: "gemini-image",
      auth_type: "x-goog-api-key", model: "gemini-2.5-flash-image",
      response_asset_url_path: "candidates.0.content.parts.1.inlineData.data", cost_per_call: 1
    },
    {
      id: "seedance", name: "Seedance", category: "video",
      endpoint: "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks",
      method: "POST", request_mode: "volcengine-seedance-task",
      auth_type: "bearer", model: "doubao-seedance-1-0-pro-250528",
      response_asset_url_path: "id", cost_per_call: 5
    },
    {
      id: "hunyuan", name: "腾讯混元 3D TokenHub", category: "model",
      endpoint: "https://tokenhub.tencentmaas.com/v1/api/3d/submit",
      method: "POST", request_mode: "tokenhub-hunyuan3d",
      auth_type: "bearer", model: "hy-3d-express",
      response_asset_url_path: "id", cost_per_call: 10
    }
  ];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO platform_providers
      (id, name, category, endpoint, method, request_mode, auth_type, model, response_asset_url_path, cost_per_call)
    VALUES
      (@id, @name, @category, @endpoint, @method, @request_mode, @auth_type, @model, @response_asset_url_path, @cost_per_call)
  `);

  const insertMany = db.transaction((items) => {
    for (const item of items) insert.run(item);
  });

  insertMany(catalog);

  // Migrate older Tencent Cloud TC3 default to the TokenHub OpenAI-compatible endpoint.
  // Preserve any existing API key while updating the non-secret connection defaults.
  db.prepare(`
    UPDATE platform_providers
    SET name = ?, endpoint = ?, request_mode = ?, auth_type = ?, model = ?, response_asset_url_path = ?, updated_at = datetime('now')
    WHERE id = 'hunyuan' AND request_mode = 'tencent-hunyuan3d'
  `).run(
    "腾讯混元 3D TokenHub",
    "https://tokenhub.tencentmaas.com/v1/api/3d/submit",
    "tokenhub-hunyuan3d",
    "bearer",
    "hy-3d-express",
    "id"
  );
}

/**
 * Create the default admin user if no users exist.
 */
function ensureAdmin() {
  const db = getDb();
  const count = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'").get().cnt;

  if (count === 0) {
    const bcrypt = require("bcryptjs");
    const crypto = require("node:crypto");
    const id = crypto.randomUUID();
    const passwordHash = bcrypt.hashSync("admin123", 10);

    db.prepare(`
      INSERT INTO users (id, email, password_hash, display_name, role, credits)
      VALUES (?, ?, ?, ?, 'admin', 9999)
    `).run(id, "admin@platform.local", passwordHash, "管理员");

    console.log("Default admin created: admin@platform.local / admin123");
    console.log("Please change the password after login.");
  }
}

module.exports = { getDb, initTables, ensureAdmin };

// Auto-init when run directly
if (require.main === module) {
  initTables();
  ensureAdmin();
  console.log("Database initialized:", dbPath);
}
