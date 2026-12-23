// Lecture des requêtes, réponses, cookies et session.
import { SESSION_COOKIE, OAUTH_COOKIE, OAUTH_TTL, MAX_BODY_BYTES } from "./config.mjs";
import { httpError } from "./utils.mjs";
import { signJWT, verifyJWT } from "./security.mjs";
import { db } from "./db.mjs";

export function parseCookies(req) {
  const c = {};
  (req.headers.cookie || "").split(";").forEach(p => { const [k, ...r] = p.trim().split("="); if (k) c[k] = r.join("="); });
  return c;
}
export function getSessionUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  const payload = token ? verifyJWT(token) : null;
  return payload?.sub ? db.users.find(u => u.id === payload.sub) || null : null;
}
// Renvoie l'utilisateur connecté, ou interrompt la requête avec une erreur 401.
export function requireUser(req) {
  const u = getSessionUser(req);
  if (!u) throw httpError(401, "Non connecté.");
  return u;
}

export function sessionCookie(u) { return `${SESSION_COOKIE}=${signJWT({ sub: u.id, role: u.role })}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}`; }
export function clearCookie() { return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`; }
export function oauthCookie(state) { return `${OAUTH_COOKIE}=${state}; HttpOnly; Path=/api/auth; SameSite=Lax; Max-Age=${state ? OAUTH_TTL : 0}`; }

export function redirect(res, location, cookies) {
  const h = { Location: location };
  if (cookies) h["Set-Cookie"] = cookies;
  res.writeHead(302, h);
  res.end();
}
export function json(res, status, data, cookie) {
  if (cookie) res.setHeader("Set-Cookie", cookie);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readRaw(req) {
  return new Promise((resolve, reject) => {
    let chunks = [], size = 0;
    req.on("data", c => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { chunks = []; reject(httpError(413, "Requête trop volumineuse.")); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
export async function readBody(req) {
  const raw = await readRaw(req);
  try { const b = JSON.parse(raw || "{}"); return b && typeof b === "object" ? b : {}; } catch { return {}; }
}
export async function readForm(req) { return Object.fromEntries(new URLSearchParams(await readRaw(req))); }
