const crypto = require("node:crypto");
const { getDb } = require("./db");

// Credit costs per generation type
const CREDIT_COSTS = {
  "pose-image": 1,
  "video": 5,
  "model": 10
};

// ─── Balance ────────────────────────────────────────────────────────

function getBalance(userId) {
  const db = getDb();
  const user = db.prepare("SELECT credits FROM users WHERE id = ?").get(userId);
  if (!user) {
    const error = new Error("用户不存在");
    error.statusCode = 404;
    throw error;
  }
  return user.credits;
}

/**
 * Check if user has enough credits for a generation type.
 * Returns the cost if sufficient, throws otherwise.
 */
function checkCredits(userId, generationType) {
  const balance = getBalance(userId);
  const cost = CREDIT_COSTS[generationType] || 1;

  if (balance < cost) {
    const error = new Error(`积分不足。当前余额 ${balance} 积分，需要 ${cost} 积分。请先充值。`);
    error.statusCode = 402;
    error.balance = balance;
    error.cost = cost;
    throw error;
  }

  return cost;
}

/**
 * Deduct credits for a generation call.
 * Uses a transaction to ensure atomicity.
 */
function deductCredits(userId, generationType, { assetId, jobId, description } = {}) {
  const db = getDb();
  const cost = CREDIT_COSTS[generationType] || 1;

  return db.transaction(() => {
    const user = db.prepare("SELECT credits FROM users WHERE id = ?").get(userId);
    if (!user) {
      const error = new Error("用户不存在");
      error.statusCode = 404;
      throw error;
    }

    if (user.credits < cost) {
      const error = new Error(`积分不足。当前余额 ${user.credits} 积分，需要 ${cost} 积分。`);
      error.statusCode = 402;
      throw error;
    }

    const newBalance = user.credits - cost;

    db.prepare("UPDATE users SET credits = ?, updated_at = datetime('now') WHERE id = ?")
      .run(newBalance, userId);

    db.prepare(`
      INSERT INTO transactions (id, user_id, type, amount, balance_after, asset_id, job_id, description)
      VALUES (?, ?, 'consume', ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      userId,
      -cost,
      newBalance,
      assetId || null,
      jobId || null,
      description || `${generationType} 生成消耗 ${cost} 积分`
    );

    return { cost, newBalance };
  })();
}

/**
 * Add credits to a user (admin action or charge).
 */
function addCredits(userId, amount, { type = "charge", description = "" } = {}) {
  const db = getDb();

  if (amount <= 0) {
    const error = new Error("充值金额必须大于 0");
    error.statusCode = 400;
    throw error;
  }

  return db.transaction(() => {
    const user = db.prepare("SELECT credits FROM users WHERE id = ?").get(userId);
    if (!user) {
      const error = new Error("用户不存在");
      error.statusCode = 404;
      throw error;
    }

    const newBalance = user.credits + amount;

    db.prepare("UPDATE users SET credits = ?, updated_at = datetime('now') WHERE id = ?")
      .run(newBalance, userId);

    db.prepare(`
      INSERT INTO transactions (id, user_id, type, amount, balance_after, description)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      userId,
      type,
      amount,
      newBalance,
      description || `充值 ${amount} 积分`
    );

    return { amount, newBalance };
  })();
}

/**
 * Refund credits for a failed generation.
 */
function refundCredits(userId, amount, { assetId, jobId, description } = {}) {
  const db = getDb();

  return db.transaction(() => {
    const user = db.prepare("SELECT credits FROM users WHERE id = ?").get(userId);
    if (!user) return;

    const newBalance = user.credits + amount;

    db.prepare("UPDATE users SET credits = ?, updated_at = datetime('now') WHERE id = ?")
      .run(newBalance, userId);

    db.prepare(`
      INSERT INTO transactions (id, user_id, type, amount, balance_after, asset_id, job_id, description)
      VALUES (?, ?, 'refund', ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      userId,
      amount,
      newBalance,
      assetId || null,
      jobId || null,
      description || `退款 ${amount} 积分`
    );

    return { amount, newBalance };
  })();
}

// ─── Transaction history ────────────────────────────────────────────

function getTransactionHistory(userId, { limit = 50, offset = 0 } = {}) {
  const db = getDb();
  const transactions = db.prepare(`
    SELECT id, type, amount, balance_after, asset_id, job_id, description, created_at
    FROM transactions
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).all(userId, limit, offset);

  const total = db.prepare("SELECT COUNT(*) as cnt FROM transactions WHERE user_id = ?")
    .get(userId).cnt;

  return { transactions, total, limit, offset };
}

// ─── Pricing ────────────────────────────────────────────────────────

function getPricing() {
  return {
    costs: CREDIT_COSTS,
    packages: [
      { id: "free", name: "免费体验", price: 0, credits: 10, validity: "永久" },
      { id: "monthly", name: "月卡", price: 29, credits: 500, validity: "30天" },
      { id: "quarterly", name: "季卡", price: 79, credits: 1500, validity: "90天" },
      { id: "yearly", name: "年卡", price: 299, credits: 7000, validity: "365天" }
    ]
  };
}

// ─── Admin: all users' credits overview ─────────────────────────────

function getCreditsOverview() {
  const db = getDb();
  const stats = db.prepare(`
    SELECT
      COUNT(*) as total_users,
      SUM(credits) as total_credits_outstanding,
      AVG(credits) as avg_credits,
      SUM(CASE WHEN credits < 10 THEN 1 ELSE 0 END) as low_balance_users
    FROM users WHERE status = 'active' AND role = 'user'
  `).get();

  const recentTransactions = db.prepare(`
    SELECT t.type, SUM(t.amount) as total_amount, COUNT(*) as count
    FROM transactions t
    WHERE t.created_at > datetime('now', '-7 days')
    GROUP BY t.type
  `).all();

  return { stats, recentTransactions };
}

module.exports = {
  CREDIT_COSTS,
  getBalance,
  checkCredits,
  deductCredits,
  addCredits,
  refundCredits,
  getTransactionHistory,
  getPricing,
  getCreditsOverview
};
