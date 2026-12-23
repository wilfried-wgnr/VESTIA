import fs from "node:fs";
import crypto from "node:crypto";
import { KEY_PATH, SESSION_SECRET } from "./config.mjs";

function getEncryptionKey() {
  if (fs.existsSync(KEY_PATH)) return fs.readFileSync(KEY_PATH);
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_PATH, key, { mode: 0o600 });
  return key;
}
const ENCRYPTION_KEY = getEncryptionKey();

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
}
export function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(":");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), crypto.scryptSync(pw, salt, 64));
}

export function encryptText(text) {
  if (!text) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  const enc = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
}
export function decryptText(payload) {
  if (!payload) return null;
  try {
    const buf = Buffer.from(payload, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", ENCRYPTION_KEY, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
  } catch { return null; }
}

// Empreinte secrète et stable : impossible à recalculer sans la clé du serveur.
export function keyedDigest(text) { return crypto.createHmac("sha256", ENCRYPTION_KEY).update(text).digest(); }

export function safeEqual(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
export function b64UrlDecode(s) { return Buffer.from(s, "base64url").toString("utf8"); }
function b64UrlEncode(s) { return Buffer.from(s).toString("base64url"); }
function jwtSignature(content) { return crypto.createHmac("sha256", SESSION_SECRET).update(content).digest("base64url"); }

export function signJWT(payload, exp = 7 * 24 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + exp }));
  return `${h}.${p}.${jwtSignature(`${h}.${p}`)}`;
}
export function verifyJWT(token) {
  try {
    const [h, p, sig] = token.split(".");
    if (!safeEqual(sig, jwtSignature(`${h}.${p}`))) return null;
    const payload = JSON.parse(b64UrlDecode(p));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}
