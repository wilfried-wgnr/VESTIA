// Inscription, connexion par mot de passe, Google et Apple.
import { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, APPLE_CLIENT_ID, APPLE_REDIRECT_URI, OAUTH_COOKIE, OAUTH_TTL } from "../config.mjs";
import { uid, safeHttpsUrl } from "../utils.mjs";
import { hashPassword, verifyPassword, safeEqual, b64UrlDecode, signJWT, verifyJWT, verifyAppleIdToken } from "../security.mjs";
import { newUser } from "../models.mjs";
import { db, saveDb } from "../db.mjs";
import { json, redirect, readBody, readForm, parseCookies, sessionCookie, clearCookie, oauthCookie } from "../http.mjs";
import { sanitize } from "../shape.mjs";
import { locate } from "../geo.mjs";

export async function authRoutes({ req, res, url, method, p }) {
  if (p === "/api/auth/signup" && method === "POST") return signup(req, res);
  if (p === "/api/auth/login" && method === "POST") return login(req, res);
  if (p === "/api/auth/logout" && method === "POST") return json(res, 200, { ok: true }, clearCookie());
  if (p === "/api/auth/google" && method === "GET") return googleStart(res);
  if (p === "/api/auth/google/callback" && method === "GET") return googleCallback(req, res, url);
  if (p === "/api/auth/apple" && method === "GET") return appleStart(res);
  if (p === "/api/auth/apple/callback" && method === "POST") return appleCallback(req, res);
  return false;
}

async function signup(req, res) {
  const b = await readBody(req);
  const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || ""), name = String(b.name || "").trim();
  if (!email || !pw || !name) return json(res, 400, { error: "Champs obligatoires manquants." });
  if (!b.consent) return json(res, 400, { error: "Acceptez la politique de confidentialité." });
  if (pw.length < 8) return json(res, 400, { error: "8 caractères minimum." });
  if (db.users.some(u => u.email === email)) return json(res, 409, { error: "Email déjà utilisé." });
  const role = ["athlete", "coach", "recruiter", "brand"].includes(b.role) ? b.role : "athlete";
  const u = newUser({ email, passwordHash: hashPassword(pw), name, role, sport: String(b.sport || "Multi-sport"), city: String(b.city || "") });
  db.users.push(u);
  saveDb();
  await locate(u);
  return json(res, 201, { user: sanitize(u) }, sessionCookie(u));
}

async function login(req, res) {
  const b = await readBody(req);
  const u = db.users.find(x => x.email === String(b.email || "").trim().toLowerCase());
  if (!u || !verifyPassword(String(b.password || ""), u.passwordHash)) return json(res, 401, { error: "Identifiants incorrects." });
  return json(res, 200, { user: sanitize(u) }, sessionCookie(u));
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
  if (u) {
    u.provider = provider;
    u.providerId = prof.sub;
    if (avatar && !u.avatar) u.avatar = avatar;
  } else {
    u = newUser({ email, name: name || email.split("@")[0], provider, providerId: prof.sub, avatar });
    db.users.push(u);
  }
  saveDb();
  return u;
}

function googleStart(res) {
  if (!GOOGLE_CLIENT_ID) return json(res, 500, { error: "Google non configuré." });
  const state = uid();
  const params = new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, redirect_uri: GOOGLE_REDIRECT_URI, response_type: "code", scope: "openid email profile", prompt: "select_account", state });
  return redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${params}`, oauthCookie(state));
}

async function googleCallback(req, res, url) {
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
  } catch (e) {
    console.error("Connexion Google :", e.message);
    return redirect(res, "/?auth_error=google_failed", oauthCookie(""));
  }
}

function appleStart(res) {
  if (!APPLE_CLIENT_ID) return json(res, 500, { error: "Apple non configuré." });
  // Le retour d'Apple est un POST intersite, sans cookie Lax : le nonce voyage dans un state signé.
  const nonce = uid(), state = signJWT({ purpose: "apple", nonce }, OAUTH_TTL);
  const params = new URLSearchParams({ client_id: APPLE_CLIENT_ID, redirect_uri: APPLE_REDIRECT_URI, response_type: "code id_token", scope: "name email", response_mode: "form_post", state, nonce });
  return redirect(res, `https://appleid.apple.com/auth/authorize?${params}`);
}

async function appleCallback(req, res) {
  const b = await readForm(req);
  try {
    const st = verifyJWT(b.state || "");
    if (!st || st.purpose !== "apple") throw new Error("State invalide ou expiré");
    const prof = await verifyAppleIdToken(b.id_token, st.nonce);
    let name = null;
    try { const n = JSON.parse(b.user || "{}").name; if (n) name = `${n.firstName || ""} ${n.lastName || ""}`.trim(); } catch { /* nom facultatif */ }
    const u = findOrCreateOAuth("apple", prof, name, null);
    return redirect(res, "/?auth=apple_success", sessionCookie(u));
  } catch (e) {
    console.error("Connexion Apple :", e.message);
    return redirect(res, "/?auth_error=apple_failed");
  }
}
