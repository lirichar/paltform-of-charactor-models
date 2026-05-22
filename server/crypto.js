const crypto = require("node:crypto");

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/**
 * Derive a 32-byte key from the ENCRYPTION_KEY env var.
 * If no key is set, returns null (encryption disabled).
 */
function getKey() {
  const envKey = process.env.ENCRYPTION_KEY;
  if (!envKey) return null;
  return crypto.createHash("sha256").update(envKey).digest();
}

/**
 * Encrypt a plaintext string.
 * Returns `plaintext` unchanged if ENCRYPTION_KEY is not set.
 * Output format: `enc:<iv>:<tag>:<ciphertext>` (all hex).
 */
function encrypt(plaintext) {
  if (typeof plaintext !== "string" || !plaintext) return plaintext;
  const key = getKey();
  if (!key) return plaintext;

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `enc:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypt a string produced by encrypt().
 * If the value does not start with `enc:`, returns it unchanged.
 * If ENCRYPTION_KEY is not set but value is encrypted, throws.
 */
function decrypt(ciphertext) {
  if (typeof ciphertext !== "string") return ciphertext;
  if (!ciphertext.startsWith("enc:")) return ciphertext;

  const key = getKey();
  if (!key) {
    const error = new Error("ENCRYPTION_KEY is not set but encrypted data was found. Set ENCRYPTION_KEY to decrypt.");
    error.statusCode = 500;
    throw error;
  }

  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "enc") {
    const error = new Error("Invalid encrypted value format");
    error.statusCode = 500;
    throw error;
  }

  const iv = Buffer.from(parts[1], "hex");
  const tag = Buffer.from(parts[2], "hex");
  const data = Buffer.from(parts[3], "hex");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(tag);

  try {
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString("utf8");
  } catch (error) {
    const wrapped = new Error("Failed to decrypt value. ENCRYPTION_KEY may be incorrect.");
    wrapped.statusCode = 500;
    throw wrapped;
  }
}

/**
 * Check if a value is encrypted (starts with enc:).
 */
function isEncrypted(value) {
  return typeof value === "string" && value.startsWith("enc:");
}

/**
 * Ensure a value is encrypted. If already encrypted, returns as-is.
 * If ENCRYPTION_KEY is not set, returns plaintext.
 */
function ensureEncrypted(value) {
  if (!value || isEncrypted(value)) return value;
  return encrypt(value);
}

/**
 * Ensure a value is decrypted. If not encrypted, returns as-is.
 */
function ensureDecrypted(value) {
  if (!value || !isEncrypted(value)) return value;
  return decrypt(value);
}

module.exports = {
  encrypt,
  decrypt,
  isEncrypted,
  ensureEncrypted,
  ensureDecrypted
};
