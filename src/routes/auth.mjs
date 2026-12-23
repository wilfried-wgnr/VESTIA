import crypto from "node:crypto";
import { OAUTH_COOKIE, OAUTH_TTL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, APPLE_CLIENT_ID, APPLE_REDIRECT_URI } from "../config.mjs";
import { b64UrlDecode, hashPassword, safeEqual, signJWT, verifyJWT, verifyPassword } from "../crypto.mjs";
import { db, saveDb } from "../db.mjs";
import { clearCookie, json, oauthCookie, parseCookies, readBody, readForm, redirect, sessionCookie } from "../http.mjs";
import { makeUser } from "../models.mjs";
import { safeHttpsUrl, uid } from "../utils.mjs";
import { sanitize } from "../views.mjs";

// Vérifie la signature du jeton Apple avec les clés publiques d'Apple, puis son contenu.
async function verifyAppleIdToken(token, nonce) {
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

// prof : contenu d'un jeton déjà vérifié. Un email non vérifié ne permet jamais de rejoindre un compte existant.
function findOrCreateOAuth(provider, prof, name, avatarUrl) {
  if (!prof.sub) throw new Error("Identifiant du fournisseur absent");
  let u = db.users.find(x => x.provider === provider && x.providerId === prof.sub);
  if (u) return u;
  const verified = prof.email_verified === true || prof.email_verified === "true";
  if (!prof.email || !verified) throw new Error("Email non vérifié par le fournisseur");
  const email = String(prof.email).trim().toLowerCase(), avatar = safeHttpsUrl(avatarUrl);
  u = db.users.find(x => x.email === email);
  if (u) { u.provider = provider; u.providerId = prof.sub; if (avatar && !u.avatar) u.avatar = avatar; }
  else { u = makeUser({ email, name: name || email.split("@")[0], provider, providerId: prof.sub, avatar }); db.users.push(u); }
  saveDb();
  return u;
}

async function signup({ req, res }) {
  const b = await readBody(req);
  const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || ""), name = String(b.name || "").trim();
  if (!email || !pw || !name) return json(res, 400, { error: "Champs obligatoires manquants." });
  if (!b.consent) return json(res, 400, { error: "Acceptez la politique de confidentialité." });
  if (pw.length < 8) return json(res, 400, { error: "8 caractères minimum." });
  if (db.users.some(u => u.email === email)) return json(res, 409, { error: "Email déjà utilisé." });
  const role = ["athlete", "coach", "recruiter", "brand"].includes(b.role) ? b.role : "athlete";
  const u = makeUser({ email, passwordHash: hashPassword(pw), name, role, sport: String(b.sport || "Multi-sport"), city: String(b.city || "") });
  db.users.push(u); saveDb();
  return json(res, 201, { user: sanitize(u) }, sessionCookie(u));
}

async function login({ req, res }) {
  const b = await readBody(req);
  const u = db.users.find(x => x.email === String(b.email || "").trim().toLowerCase());
  if (!u || !verifyPassword(String(b.password || ""), u.passwordHash)) return json(res, 401, { error: "Identifiants incorrects." });
  return json(res, 200, { user: sanitize(u) }, sessionCookie(u));
}

function googleStart({ res }) {
  if (!GOOGLE_CLIENT_ID) return json(res, 500, { error: "Google non configuré." });
  const state = uid();
  const params = new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, redirect_uri: GOOGLE_REDIRECT_URI, response_type: "code", scope: "openid email profile", prompt: "select_account", state });
  return redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${params}`, oauthCookie(state));
}

async function googleCallback({ req, res, url }) {
  const code = url.searchParams.get("code"), state = url.searchParams.get("state"), expected = parseCookies(req)[OAUTH_COOKIE];
  if (!code || !state || !expected || !safeEqual(state, expected)) return redirect(res, "/?auth_error=google", oauthCookie(""));
  try {
    const tr = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, redirect_uri: GOOGLE_REDIRECT_URI, grant_type: "authorization_code" }) });
    const td = await tr.json();
    if (!td.id_token) throw new Error("no id_token");
    // Jeton reçu directement de Google en HTTPS : son origine est garantie par la connexion.
    const prof = JSON.parse(b64UrlDecode(td.id_token.split(".")[1]));
    const u = findOrCreateOAuth("google", prof, prof.name, prof.picture);
    return redirect(res, "/?auth=google_success", [sessionCookie(u), oauthCookie("")]);
  } catch (e) { console.error("Connexion Google :", e.message); return redirect(res, "/?auth_error=google_failed", oauthCookie("")); }
}

function appleStart({ res }) {
  if (!APPLE_CLIENT_ID) return json(res, 500, { error: "Apple non configuré." });
  // Le retour d'Apple est un POST intersite, sans cookie Lax : le nonce voyage dans un state signé.
  const nonce = uid(), state = signJWT({ purpose: "apple", nonce }, OAUTH_TTL);
  const params = new URLSearchParams({ client_id: APPLE_CLIENT_ID, redirect_uri: APPLE_REDIRECT_URI, response_type: "code id_token", scope: "name email", response_mode: "form_post", state, nonce });
  return redirect(res, `https://appleid.apple.com/auth/authorize?${params}`);
}

async function appleCallback({ req, res }) {
  const b = await readForm(req);
  try {
    const st = verifyJWT(b.state || "");
    if (!st || st.purpose !== "apple") throw new Error("State invalide ou expiré");
    const prof = await verifyAppleIdToken(b.id_token, st.nonce);
    let name = null;
    try { const n = JSON.parse(b.user || "{}").name; if (n) name = `${n.firstName || ""} ${n.lastName || ""}`.trim(); } catch { /* nom facultatif */ }
    const u = findOrCreateOAuth("apple", prof, name, null);
    return redirect(res, "/?auth=apple_success", sessionCookie(u));
  } catch (e) { console.error("Connexion Apple :", e.message); return redirect(res, "/?auth_error=apple_failed"); }
}

export const authRoutes = [
  ["POST", "/api/auth/signup", signup],
  ["POST", "/api/auth/login", login],
  ["POST", "/api/auth/logout", ({ res }) => json(res, 200, { ok: true }, clearCookie())],
  ["GET", "/api/auth/google", googleStart],
  ["GET", "/api/auth/google/callback", googleCallback],
  ["GET", "/api/auth/apple", appleStart],
  ["POST", "/api/auth/apple/callback", appleCallback]
];
