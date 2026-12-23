// Mots de passe, chiffrement des jetons Strava et sessions signées.
import fs from "node:fs";
import crypto from "node:crypto";
import { ENV, KEY_PATH, APPLE_CLIENT_ID } from "./config.mjs";

function getSessionSecret() {
  const s = ENV.SESSION_SECRET || "";
  if (s.length >= 32 && !s.startsWith("change_me")) return s;
  console.warn("⚠️  SESSION_SECRET absent, trop court ou laissé à sa valeur d'exemple : secret temporaire utilisé, les sessions seront perdues au redémarrage.");
  return crypto.randomBytes(32).toString("hex");
}

function getEncryptionKey() {
  if (fs.existsSync(KEY_PATH)) return fs.readFileSync(KEY_PATH);
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_PATH, key, { mode: 0o600 });
  return key;
}

const SESSION_SECRET = getSessionSecret();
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
// Valeur stable et imprévisible, dérivée de la clé secrète du serveur.
export function secretDigest(text) { return crypto.createHmac("sha256", ENCRYPTION_KEY).update(text).digest(); }

export function safeEqual(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
function b64UrlEncode(s) { return Buffer.from(s).toString("base64url"); }
export function b64UrlDecode(s) { return Buffer.from(s, "base64url").toString("utf8"); }

function sign(data) { return crypto.createHmac("sha256", SESSION_SECRET).update(data).digest("base64url"); }
export function signJWT(payload, exp = 7 * 24 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + exp }));
  return `${h}.${p}.${sign(`${h}.${p}`)}`;
}
export function verifyJWT(token) {
  try {
    const [h, p, sig] = token.split(".");
    if (!safeEqual(sig, sign(`${h}.${p}`))) return null;
    const payload = JSON.parse(b64UrlDecode(p));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

// Vérifie la signature du jeton Apple avec les clés publiques d'Apple, puis son contenu.
export async function verifyAppleIdToken(token, nonce) {
  const [h, p, sig] = String(token || "").split(".");
  if (!h || !p || !sig) throw new Error("Jeton Apple absent ou mal formé");
  const header = JSON.parse(b64UrlDecode(h));
  if (header.alg !== "RS256") throw new Error("Algorithme Apple inattendu");
  const r = await fetch("https://appleid.apple.com/auth/keys");
  if (!r.ok) throw new Error("Clés Apple indisponibles");
  const { keys } = await r.json();
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error("Clé Apple inconnue");
  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  if (!crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(sig, "base64url"))) throw new Error("Signature Apple invalide");
  const c = JSON.parse(b64UrlDecode(p));
  if (c.iss !== "https://appleid.apple.com" || c.aud !== APPLE_CLIENT_ID) throw new Error("Jeton Apple destiné à un autre service");
  if (!c.exp || c.exp < Math.floor(Date.now() / 1000)) throw new Error("Jeton Apple expiré");
  if (!nonce || c.nonce !== nonce) throw new Error("Nonce Apple invalide");
  return c;
}
