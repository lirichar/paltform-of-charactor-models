const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");
const { getDb } = require("./db");

const JWT_SECRET = process.env.JWT_SECRET || "change-me-in-production-use-a-strong-secret";
const JWT_EXPIRES_IN = "2h";
const REFRESH_TOKEN_EXPIRES_DAYS = 30;

// ─── Registration ───────────────────────────────────────────────────

function register({ email, password, displayName }) {
  const db = getDb();

  // Validate
  if (!email || !password) {
    const error = new Error("邮箱和密码不能为空");
    error.statusCode = 400;
    throw error;
  }

  if (password.length < 6) {
    const error = new Error("密码长度至少 6 位");
    error.statusCode = 400;
    throw error;
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    const error = new Error("邮箱格式不正确");
    error.statusCode = 400;
    throw error;
  }

  // Check if email already taken
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) {
    const error = new Error("该邮箱已注册");
    error.statusCode = 409;
    throw error;
  }

  const id = crypto.randomUUID();
  const passwordHash = bcrypt.hashSync(password, 10);
  const name = displayName || email.split("@")[0];

  db.prepare(`
    INSERT INTO users (id, email, password_hash, display_name, credits)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, email, passwordHash, name, 10); // 10 free credits on signup

  // Log the bonus
  db.prepare(`
    INSERT INTO transactions (id, user_id, type, amount, balance_after, description)
    VALUES (?, ?, 'bonus', 10, 10, '注册赠送 10 积分')
  `).run(crypto.randomUUID(), id);

  const tokens = issueTokens(id, email, "user");
  return {
    user: { id, email, displayName: name, role: "user", credits: 10 },
    ...tokens
  };
}

// ─── Login ──────────────────────────────────────────────────────────

function login({ email, password }) {
  const db = getDb();

  if (!email || !password) {
    const error = new Error("邮箱和密码不能为空");
    error.statusCode = 400;
    throw error;
  }

  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user) {
    const error = new Error("邮箱或密码不正确");
    error.statusCode = 401;
    throw error;
  }

  if (user.status === "suspended") {
    const error = new Error("账号已被停用，请联系管理员");
    error.statusCode = 403;
    throw error;
  }

  const valid = bcrypt.compareSync(password, user.password_hash);
  if (!valid) {
    const error = new Error("邮箱或密码不正确");
    error.statusCode = 401;
    throw error;
  }

  // Update last login
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);

  const tokens = issueTokens(user.id, user.email, user.role);
  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      role: user.role,
      credits: user.credits
    },
    ...tokens
  };
}

// ─── Token management ───────────────────────────────────────────────

function issueTokens(userId, email, role) {
  const accessToken = jwt.sign(
    { userId, email, role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );

  const refreshToken = crypto.randomUUID();
  const refreshTokenHash = bcrypt.hashSync(refreshToken, 10);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRES_DAYS * 86400000).toISOString();

  const db = getDb();
  db.prepare(`
    INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(crypto.randomUUID(), userId, refreshTokenHash, expiresAt);

  return {
    accessToken,
    refreshToken,
    expiresIn: JWT_EXPIRES_IN
  };
}

function refreshAccessToken(refreshToken) {
  const db = getDb();

  // Find all non-expired refresh tokens
  const tokens = db.prepare(`
    SELECT rt.*, u.email, u.role, u.status
    FROM refresh_tokens rt
    JOIN users u ON rt.user_id = u.id
    WHERE rt.expires_at > datetime('now')
  `).all();

  let matched = null;
  for (const token of tokens) {
    if (bcrypt.compareSync(refreshToken, token.token_hash)) {
      matched = token;
      break;
    }
  }

  if (!matched) {
    const error = new Error("无效或已过期的刷新令牌");
    error.statusCode = 401;
    throw error;
  }

  if (matched.status === "suspended") {
    const error = new Error("账号已被停用");
    error.statusCode = 403;
    throw error;
  }

  // Delete old refresh token
  db.prepare("DELETE FROM refresh_tokens WHERE id = ?").run(matched.id);

  // Issue new tokens
  return issueTokens(matched.user_id, matched.email, matched.role);
}

function revokeRefreshToken(refreshToken) {
  const db = getDb();
  const tokens = db.prepare("SELECT * FROM refresh_tokens WHERE expires_at > datetime('now')").all();

  for (const token of tokens) {
    if (bcrypt.compareSync(refreshToken, token.token_hash)) {
      db.prepare("DELETE FROM refresh_tokens WHERE id = ?").run(token.id);
      return true;
    }
  }
  return false;
}

// ─── JWT verification middleware ─────────────────────────────────────

function verifyToken(accessToken) {
  try {
    return jwt.verify(accessToken, JWT_SECRET);
  } catch (error) {
    const err = new Error("无效或已过期的访问令牌");
    err.statusCode = 401;
    throw err;
  }
}

/**
 * Express-style middleware for Node.js http server.
 * Reads Authorization header, verifies JWT, attaches req.user.
 */
function authMiddleware(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    const error = new Error("未提供认证令牌，请先登录");
    error.statusCode = 401;
    return next(error);
  }

  const token = authHeader.slice(7);
  try {
    const payload = verifyToken(token);
    req.user = {
      userId: payload.userId,
      email: payload.email,
      role: payload.role
    };
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Middleware that requires admin role.
 * Must be used after authMiddleware.
 */
function requireAdmin(req, _res, next) {
  if (!req.user || req.user.role !== "admin") {
    const error = new Error("需要管理员权限");
    error.statusCode = 403;
    return next(error);
  }
  next();
}

// ─── User profile ───────────────────────────────────────────────────

function getProfile(userId) {
  const db = getDb();
  const user = db.prepare(`
    SELECT id, email, display_name, role, credits, status, created_at, last_login_at
    FROM users WHERE id = ?
  `).get(userId);

  if (!user) {
    const error = new Error("用户不存在");
    error.statusCode = 404;
    throw error;
  }

  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    role: user.role,
    credits: user.credits,
    status: user.status,
    createdAt: user.created_at,
    lastLoginAt: user.last_login_at
  };
}

function updateProfile(userId, { displayName, password }) {
  const db = getDb();

  if (displayName) {
    db.prepare("UPDATE users SET display_name = ?, updated_at = datetime('now') WHERE id = ?")
      .run(displayName, userId);
  }

  if (password) {
    if (password.length < 6) {
      const error = new Error("密码长度至少 6 位");
      error.statusCode = 400;
      throw error;
    }
    const hash = bcrypt.hashSync(password, 10);
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
      .run(hash, userId);
  }

  return getProfile(userId);
}

// ─── Audit logging ──────────────────────────────────────────────────

function auditLog({ userId, action, ip, userAgent, detail }) {
  const db = getDb();
  db.prepare(`
    INSERT INTO audit_logs (id, user_id, action, ip, user_agent, detail)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    userId || null,
    action,
    ip || "",
    userAgent || "",
    JSON.stringify(detail || {})
  );
}

module.exports = {
  register,
  login,
  refreshAccessToken,
  revokeRefreshToken,
  verifyToken,
  authMiddleware,
  requireAdmin,
  getProfile,
  updateProfile,
  auditLog
};
