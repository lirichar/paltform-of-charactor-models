const crypto = require("node:crypto");

/**
 * TC3-HMAC-SHA256 signing for Tencent Cloud APIs.
 *
 * Usage:
 *   const headers = signTc3({
 *     secretId: "AKID...",
 *     secretKey: "xxxx",
 *     service: "hunyuan",
 *     action: "SubmitHunyuanTo3DJob",
 *     payload: { ... }
 *   });
 *
 * Returns the full set of headers needed for the request.
 */

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function hmacSha256Hex(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest("hex");
}

/**
 * Sign a Tencent Cloud API request.
 *
 * @param {Object} options
 * @param {string} options.secretId  - Tencent Cloud SecretId
 * @param {string} options.secretKey - Tencent Cloud SecretKey
 * @param {string} options.service   - Service name (e.g. "hunyuan")
 * @param {string} options.action    - API action name
 * @param {string} [options.host]    - Override host (defaults to {service}.tencentcloudapi.com)
 * @param {string} [options.region]  - Region (defaults to ap-guangzhou)
 * @param {Object} [options.payload] - Request body object (will be JSON-stringified)
 * @param {string} [options.timestamp] - ISO timestamp or epoch seconds
 * @returns {{ headers: Object, body: string }}
 */
function signTc3(options) {
  const {
    secretId,
    secretKey,
    service,
    action,
    host = `${service}.tencentcloudapi.com`,
    region = "ap-guangzhou",
    payload = {},
    timestamp
  } = options;

  const body = JSON.stringify(payload);
  const now = timestamp ? new Date(timestamp) : new Date();
  const date = now.toISOString().replace(/\.\d+Z$/, "Z");
  const dateStamp = date.split("T")[0];

  // Step 1: Build canonical request
  const httpRequestMethod = "POST";
  const canonicalUri = "/";
  const canonicalQueryString = "";
  const contentType = "application/json; charset=utf-8";
  const canonicalHeaders = [
    `content-type:${contentType}`,
    `host:${host}`,
    `x-tc-action:${action.toLowerCase()}`
  ].join("\n") + "\n";
  const signedHeaders = "content-type;host;x-tc-action";
  const hashedPayload = sha256Hex(body);

  const canonicalRequest = [
    httpRequestMethod,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    hashedPayload
  ].join("\n");

  // Step 2: Build string to sign
  const algorithm = "TC3-HMAC-SHA256";
  const credentialScope = `${dateStamp}/${service}/tc3_request`;
  const hashedCanonicalRequest = sha256Hex(canonicalRequest);

  const stringToSign = [
    algorithm,
    date,
    credentialScope,
    hashedCanonicalRequest
  ].join("\n");

  // Step 3: Calculate signature
  const secretDate = hmacSha256(`TC3${secretKey}`, dateStamp);
  const secretService = hmacSha256(secretDate, service);
  const secretSigning = hmacSha256(secretService, "tc3_request");
  const signature = hmacSha256Hex(secretSigning, stringToSign);

  // Step 4: Build authorization header
  const authorization = `${algorithm} Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    headers: {
      "Content-Type": contentType,
      "Host": host,
      "X-TC-Action": action,
      "X-TC-Version": "2023-09-01",
      "X-TC-Region": region,
      "X-TC-Timestamp": String(Math.floor(now.getTime() / 1000)),
      "Authorization": authorization
    },
    body
  };
}

module.exports = { signTc3 };
