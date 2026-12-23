import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  const env = {};
  if (fs.existsSync(envPath)) {
    fs.readFileSync(envPath, "utf8").split("\n").forEach(line => {
      const t = line.trim();
      if (t && !t.startsWith("#")) {
        const i = t.indexOf("=");
        if (i > 0) env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
      }
    });
  }
  return env;
}

const ENV = loadEnv();
const PORT = Number(ENV.PORT || 3000);
const HOST = "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const DB_PATH = path.join(__dirname, "vestia-db.json");
const SESSION_COOKIE = "vestia_session";
const OAUTH_COOKIE = "vestia_oauth";
const OAUTH_TTL = 600; // secondes
const SESSION_SECRET = getSessionSecret();
const ADMIN_EMAIL = "admin@vestia.local";
const OLD_ADMIN_PASSWORD = "Admin123!"; // ancien mot de passe public, remplacé au démarrage
const ADMIN_PASSWORD = ENV.ADMIN_PASSWORD || "";
const MAX_IMAGE_LENGTH = 3_000_000;
const MAX_BODY_BYTES = 5_000_000;
const IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/;
const ACTIVITY_SOURCES = ["vestia", "gpx", "strava"];
const GOOGLE_CLIENT_ID = ENV.GOOGLE_CLIENT_ID || "";
const GOOGLE_CLIENT_SECRET = ENV.GOOGLE_CLIENT_SECRET || "";
const GOOGLE_REDIRECT_URI = ENV.GOOGLE_REDIRECT_URI || `http://localhost:${PORT}/api/auth/google/callback`;
const STRAVA_CLIENT_ID = ENV.STRAVA_CLIENT_ID || "";
const STRAVA_CLIENT_SECRET = ENV.STRAVA_CLIENT_SECRET || "";
const STRAVA_REDIRECT_URI = ENV.STRAVA_REDIRECT_URI || `http://localhost:${PORT}/api/strava/oauth/callback`;
const APPLE_CLIENT_ID = ENV.APPLE_CLIENT_ID || "";
const APPLE_REDIRECT_URI = ENV.APPLE_REDIRECT_URI || `http://localhost:${PORT}/api/auth/apple/callback`;
const KEY_PATH = path.join(__dirname, "vestia-secret.key");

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
const ENCRYPTION_KEY = getEncryptionKey();
let db = loadDb();
migrate();
secureAdminAccount();
saveDb();

function uid() { return crypto.randomUUID(); }
function nowIso() { return new Date().toISOString(); }
function numOrNull(v) { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function posNum(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
function toIsoDate(v) { const d = new Date(v || Date.now()); return Number.isNaN(d.getTime()) ? nowIso() : d.toISOString(); }
function isoDaysAgo(d, h = 9) { const x = new Date(); x.setDate(x.getDate() - d); x.setHours(h, 0, 0, 0); return x.toISOString(); }
function isoDaysAhead(d, h = 18) { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x.toISOString(); }

function httpError(status, message) { return Object.assign(new Error(message), { status }); }
// Image envoyée par un utilisateur : uniquement une data URL base64 d'un format connu.
function parseImage(v) {
  if (!v) return null;
  if (typeof v !== "string") throw httpError(400, "Image invalide.");
  if (v.length > MAX_IMAGE_LENGTH) throw httpError(400, "Image trop lourde.");
  if (!IMAGE_DATA_URL.test(v)) throw httpError(400, "Format d'image non pris en charge (PNG, JPEG, GIF, WebP ou AVIF).");
  return v;
}
function safeHttpsUrl(v) { try { const u = new URL(v); return u.protocol === "https:" ? u.href : null; } catch { return null; } }
// Image déjà stockée ou fournie par Google : data URL valide ou lien https.
function cleanStoredImage(v) { if (typeof v !== "string" || !v) return null; return IMAGE_DATA_URL.test(v) ? v : safeHttpsUrl(v); }
function cleanTrackpoints(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 700).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180).map(p => [p[0], p[1]]);
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
}
function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(":");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(crypto.scryptSync(pw, salt, 64).toString("hex"), "hex"));
}
function encryptText(text) {
  if (!text) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  const enc = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
}
function decryptText(payload) {
  if (!payload) return null;
  try {
    const buf = Buffer.from(payload, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", ENCRYPTION_KEY, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
  } catch { return null; }
}

function safeEqual(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
function b64UrlEncode(s) { return Buffer.from(s).toString("base64url"); }
function b64UrlDecode(s) { return Buffer.from(s, "base64url").toString("utf8"); }
function signJWT(payload, exp = 7 * 24 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + exp }));
  return `${h}.${p}.${crypto.createHmac("sha256", SESSION_SECRET).update(`${h}.${p}`).digest("base64url")}`;
}
function verifyJWT(token) {
  try {
    const [h, p, sig] = token.split(".");
    if (!safeEqual(sig, crypto.createHmac("sha256", SESSION_SECRET).update(`${h}.${p}`).digest("base64url"))) return null;
    const payload = JSON.parse(b64UrlDecode(p));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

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

function loadDb() {
  if (fs.existsSync(DB_PATH)) return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  return seed();
}
function saveDb() { fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }

// Le compte admin reçoit ADMIN_PASSWORD (.env) ou, à défaut, un mot de passe aléatoire affiché une seule fois.
function secureAdminAccount() {
  const admin = db.users.find(u => u.email === ADMIN_EMAIL);
  if (!admin || (admin.passwordHash && !verifyPassword(OLD_ADMIN_PASSWORD, admin.passwordHash))) return;
  const custom = ADMIN_PASSWORD.length >= 8 && ADMIN_PASSWORD !== OLD_ADMIN_PASSWORD;
  const pw = custom ? ADMIN_PASSWORD : crypto.randomBytes(12).toString("base64url");
  admin.passwordHash = hashPassword(pw);
  console.log(custom ? `🔐 Compte ${ADMIN_EMAIL} : mot de passe défini depuis ADMIN_PASSWORD.` : `🔐 Compte ${ADMIN_EMAIL} : mot de passe généré, à noter maintenant : ${pw}`);
}

function migrate() {
  ["users","sessions","clubs","activities","clubNeeds","posts","reactions","saves","reports","comments","conversations","messages","oauthStates"].forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });
  db.users.forEach(u => { u.avatar = cleanStoredImage(u.avatar); u.bio = u.bio || ""; u.provider = u.provider || null; u.providerId = u.providerId || null; u.stravaConnected = Boolean(u.stravaConnected); u.stravaAccessToken = u.stravaAccessToken || null; u.stravaRefreshToken = u.stravaRefreshToken || null; u.stravaTokenExpiresAt = u.stravaTokenExpiresAt || null; u.stravaAthleteId = u.stravaAthleteId || null; });
  db.activities.forEach(a => { a.source = ACTIVITY_SOURCES.includes(a.source) ? a.source : "vestia"; a.externalId = a.externalId || null; a.distanceKm = posNum(a.distanceKm); a.movingMinutes = posNum(a.movingMinutes); a.elapsedMinutes = posNum(a.elapsedMinutes); a.elevationGain = posNum(a.elevationGain); a.avgHr = numOrNull(a.avgHr); a.maxHr = numOrNull(a.maxHr); a.avgPower = numOrNull(a.avgPower); a.calories = numOrNull(a.calories); a.performanceScore = Math.min(99, posNum(a.performanceScore)); a.trackpoints = cleanTrackpoints(a.trackpoints); a.metrics = Array.isArray(a.metrics) ? a.metrics : []; computeDerived(a); });
  db.posts.forEach(p => { p.image = cleanStoredImage(p.image); p.source = ACTIVITY_SOURCES.includes(p.source) ? p.source : "vestia"; p.createdAt = toIsoDate(p.createdAt); });
  if (db.posts.length === 0) {
    db.activities.forEach(a => db.posts.push({ id: uid(), userId: a.userId, type: "activity", text: a.title, image: null, activityId: a.id, needId: null, source: a.source || "vestia", createdAt: toIsoDate(a.date) }));
    db.clubNeeds.forEach(n => { const c = db.clubs.find(x => x.id === n.clubId); db.posts.push({ id: uid(), userId: c?.adminId || null, type: "club_need", text: `${c?.name || "Club"} recherche ${n.role}`, image: null, activityId: null, needId: n.id, source: "vestia", createdAt: nowIso() }); });
  }
  db.version = 4;
}

function seed() {
  const d = { version: 4, users: [], sessions: [], clubs: [], activities: [], clubNeeds: [], posts: [], reactions: [], saves: [], reports: [], comments: [], conversations: [], messages: [], oauthStates: [] };
  const ids = { admin: uid(), coach: uid(), recruteur: uid(), brand: uid(), foot1: uid(), run1: uid(), clubRun: uid(), clubFoot: uid() };
  const bc = { consent: true, consentAt: nowIso() };
  const mkU = (id, email, pw, name, role, sport, hl, bio, city, lat, lng, r, clubId = null) => ({ id, email, passwordHash: pw ? hashPassword(pw) : null, name, role, sport, headline: hl, bio, city, lat, lng, radiusKm: r, provider: null, providerId: null, clubId, avatar: null, stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null, createdAt: nowIso(), ...bc });
  d.users.push(
    mkU(ids.admin, ADMIN_EMAIL, null, "Admin VESTIA", "admin", "Multi-sport", "Admin", "Admin.", "Toulouse", 43.6045, 1.4442, 150), // mot de passe : voir secureAdminAccount()
    mkU(ids.coach, "coach.course@vestia.local", "Coach123!", "Coach Course à Pied", "coach", "Course à pied", "Coach running", "Endurance.", "Toulouse", 43.6045, 1.4442, 80, ids.clubRun),
    mkU(ids.recruteur, "recruteur.foot@vestia.local", "Recruteur123!", "Recruteur Football", "recruiter", "Football", "Recruteur", "Détection.", "Toulouse", 43.6045, 1.4442, 120, ids.clubFoot),
    mkU(ids.brand, "marque.demo@vestia.local", "Marque123!", "Marque Sponsor", "brand", "Multi-sport", "Sponsor", "Partenariats.", "Montpellier", 43.6108, 3.8767, 250),
    mkU(ids.foot1, "athlete.foot1@vestia.local", "Athlete123!", "Kylian T.", "athlete", "Football", "Attaquant U19", "Vitesse.", "Toulouse", 43.6045, 1.4442, 50, ids.clubFoot),
    mkU(ids.run1, "athlete.run1@vestia.local", "Athlete123!", "Léa P.", "athlete", "Course à pied", "Coureuse 10km", "Prépa semi.", "Toulouse", 43.598, 1.452, 50, ids.clubRun)
  );
  d.clubs.push(
    { id: ids.clubRun, name: "Toulouse Running Club", sport: "Course à pied", city: "Toulouse", lat: 43.6045, lng: 1.4442, adminId: ids.coach, createdAt: nowIso() },
    { id: ids.clubFoot, name: "Toulouse Football Académie", sport: "Football", city: "Toulouse", lat: 43.61, lng: 1.43, adminId: ids.recruteur, createdAt: nowIso() }
  );
  const mkA = (o) => { const a = { id: uid(), ...o, createdAt: nowIso() }; computeDerived(a); return a; };
  d.activities.push(
    mkA({ userId: ids.foot1, clubId: ids.clubFoot, externalId: null, source: "vestia", sport: "Football", title: "Match U19", description: "2 buts.", locationName: "Toulouse", lat: 43.6045, lng: 1.4442, date: isoDaysAgo(1, 18), distanceKm: 9.6, movingMinutes: 88, elapsedMinutes: 88, elevationGain: 12, avgHr: 162, maxHr: 188, avgPower: null, calories: null, performanceScore: 94, trackpoints: [[43.6045,1.4442],[43.606,1.446],[43.607,1.4435],[43.6045,1.4442]], metrics: ["2 buts"] }),
    mkA({ userId: ids.run1, clubId: ids.clubRun, externalId: null, source: "vestia", sport: "Course à pied", title: "10 km tempo", description: "Sortie tempo.", locationName: "Toulouse", lat: 43.598, lng: 1.452, date: isoDaysAgo(1, 7), distanceKm: 10, movingMinutes: 45, elapsedMinutes: 47, elevationGain: 35, avgHr: 168, maxHr: 181, avgPower: null, calories: null, performanceScore: 87, trackpoints: [[43.598,1.452],[43.6,1.455],[43.602,1.452],[43.598,1.452]], metrics: ["Allure 4:30/km"] })
  );
  d.clubNeeds.push(
    { id: uid(), clubId: ids.clubFoot, title: "Arbitre recherché", competition: "Tournoi U17", role: "Arbitre", description: "Besoin d'un arbitre.", date: isoDaysAhead(6), location: "Stade Sud", status: "open", createdBy: ids.recruteur, createdAt: nowIso() },
    { id: uid(), clubId: ids.clubRun, title: "Commissaire", competition: "Cross", role: "Commissaire", description: "Sécuriser le parcours.", date: isoDaysAhead(10), location: "Prairie des Filtres", status: "open", createdBy: ids.coach, createdAt: nowIso() }
  );
  d.activities.forEach(a => d.posts.push({ id: uid(), userId: a.userId, type: "activity", text: a.title, image: null, activityId: a.id, needId: null, source: a.source, createdAt: a.date }));
  d.clubNeeds.forEach(n => { const c = d.clubs.find(x => x.id === n.clubId); d.posts.push({ id: uid(), userId: c?.adminId || ids.admin, type: "club_need", text: `${c?.name} recherche ${n.role}`, image: null, activityId: null, needId: n.id, source: "vestia", createdAt: nowIso() }); });
  const cv = uid();
  d.conversations.push({ id: cv, participantIds: [ids.coach, ids.recruteur], createdAt: nowIso(), updatedAt: nowIso() });
  d.messages.push(
    { id: uid(), conversationId: cv, senderId: ids.recruteur, text: "Salut, des profils intéressants ?", createdAt: nowIso(), readBy: [ids.recruteur] },
    { id: uid(), conversationId: cv, senderId: ids.coach, text: "Oui, je te partage.", createdAt: nowIso(), readBy: [ids.coach] }
  );
  fs.writeFileSync(DB_PATH, JSON.stringify(d, null, 2));
  return d;
}

function parseCookies(req) { const c = {}; (req.headers.cookie || "").split(";").forEach(p => { const [k, ...r] = p.trim().split("="); if (k) c[k] = r.join("="); }); return c; }
function getSessionUser(req) { const t = parseCookies(req)[SESSION_COOKIE]; if (!t) return null; const p = verifyJWT(t); if (!p || !p.sub) return null; return db.users.find(u => u.id === p.sub) || null; }
function createSessionToken(u) { return signJWT({ sub: u.id, role: u.role }); }
function sessionCookie(t) { return `${SESSION_COOKIE}=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60*60*24*7}`; }
function clearCookie() { return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`; }
function oauthCookie(state) { return `${OAUTH_COOKIE}=${state}; HttpOnly; Path=/api/auth; SameSite=Lax; Max-Age=${state ? OAUTH_TTL : 0}`; }
function redirect(res, location, cookies) { const h = { Location: location }; if (cookies) h["Set-Cookie"] = cookies; res.writeHead(302, h); res.end(); }
// Les jetons Strava ne quittent jamais le serveur : le client sait seulement s'il y en a un.
function sanitize(u) { const { passwordHash, stravaRefreshToken, ...r } = u; r.stravaAccessToken = Boolean(u.stravaAccessToken); return r; }
function publicUser(u) { if (!u) return { id: null, name: "Supprimé", role: "", sport: "", headline: "", bio: "", city: "", avatar: null, clubId: null, clubName: null }; const c = db.clubs.find(x => x.id === u.clubId); return { id: u.id, name: u.name, role: u.role, sport: u.sport, headline: u.headline || "", bio: u.bio || "", city: u.city || "", avatar: u.avatar || null, clubId: u.clubId || null, clubName: c ? c.name : null }; }
function adminUser(u) { const c = db.clubs.find(x => x.id === u.clubId); return { ...sanitize(u), clubName: c ? c.name : null }; }
function json(res, status, data, cookie) { if (cookie) res.setHeader("Set-Cookie", cookie); res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(data)); }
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
async function readBody(req) { const raw = await readRaw(req); try { const b = JSON.parse(raw || "{}"); return b && typeof b === "object" ? b : {}; } catch { return {}; } }
async function readForm(req) { return Object.fromEntries(new URLSearchParams(await readRaw(req))); }
function distanceKm(a, b) { if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return 0; const R = 6371, t = v => v * Math.PI / 180; const h = Math.sin(t(b.lat - a.lat) / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(t(b.lng - a.lng) / 2) ** 2; return Math.round(R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)) * 10) / 10; }
function computeDerived(a) { if (a.distanceKm > 0 && a.movingMinutes > 0) { a.avgSpeed = Number((a.distanceKm / (a.movingMinutes / 60)).toFixed(1)); a.pace = Number((a.movingMinutes / a.distanceKm).toFixed(2)); } else { a.avgSpeed = a.avgSpeed || null; a.pace = a.pace || null; } }

function createActivityAndPost(user, input, postText) {
  const image = parseImage(input.image);
  const a = { id: uid(), userId: user.id, clubId: user.clubId || null, externalId: input.externalId ? String(input.externalId) : null, source: input.source === "gpx" ? "gpx" : "vestia", sport: String(input.sport || user.sport || "Multi-sport"), title: String(input.title || "Activité"), description: String(input.description || ""), locationName: String(input.locationName || user.city || ""), lat: numOrNull(input.lat), lng: numOrNull(input.lng), date: toIsoDate(input.date), distanceKm: posNum(input.distanceKm), movingMinutes: posNum(input.movingMinutes), elapsedMinutes: posNum(input.elapsedMinutes || input.movingMinutes), elevationGain: posNum(input.elevationGain), avgHr: numOrNull(input.avgHr), maxHr: numOrNull(input.maxHr), avgPower: numOrNull(input.avgPower), calories: numOrNull(input.calories), performanceScore: Math.min(99, posNum(input.performanceScore)), trackpoints: cleanTrackpoints(input.trackpoints), metrics: Array.isArray(input.metrics) ? input.metrics.slice(0, 20).map(String) : [], createdAt: nowIso() };
  computeDerived(a);
  if (!a.performanceScore) a.performanceScore = Math.max(20, Math.min(99, Math.round(50 + a.distanceKm * 2 + a.elevationGain / 50)));
  db.activities.push(a);
  const p = { id: uid(), userId: user.id, type: "activity", text: String(postText || a.title), image, activityId: a.id, needId: null, source: a.source, createdAt: a.date };
  db.posts.push(p); saveDb();
  return { activity: a, post: p };
}

function shapeComment(c) { return { id: c.id, text: c.text, createdAt: c.createdAt, author: publicUser(db.users.find(u => u.id === c.userId)) }; }
function postRelevance(post, act, need, dist, rc, cc) { const age = (Date.now() - new Date(post.createdAt).getTime()) / 86400000; const rec = age <= 1 ? 100 : age <= 7 ? 80 : age <= 30 ? 50 : 20; const eng = Math.min(100, rc * 8 + cc * 12); const perf = act ? act.performanceScore || 60 : need ? 70 : 50; const prox = dist <= 0.2 ? 100 : Math.max(0, 100 - dist); return Math.round(perf * .4 + prox * .25 + rec * .2 + eng * .15); }
function shapePost(post, cur) {
  const author = db.users.find(u => u.id === post.userId);
  const activity = post.activityId ? db.activities.find(a => a.id === post.activityId) : null;
  if (activity) computeDerived(activity);
  const need = post.needId ? db.clubNeeds.find(n => n.id === post.needId) : null;
  const club = need ? db.clubs.find(c => c.id === need.clubId) : null;
  const reactions = db.reactions.filter(r => r.postId === post.id);
  const comments = db.comments.filter(c => c.postId === post.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const saved = cur ? db.saves.some(s => s.postId === post.id && s.userId === cur.id) : false;
  const my = cur ? reactions.find(r => r.userId === cur.id) : null;
  const geo = activity && activity.lat != null ? activity : need && club && club.lat != null ? club : author || {};
  const d = cur ? distanceKm(cur, geo) : 0;
  const sport = activity ? activity.sport : club ? club.sport : author?.sport || "";
  return { ...post, author: publicUser(author), activity, need, club, sport, distanceKm: d, relevance: postRelevance(post, activity, need, d, reactions.length, comments.length), counts: { like: reactions.filter(r => r.type === "like").length, kudos: reactions.filter(r => r.type === "kudos").length, total: reactions.length }, comments: comments.map(shapeComment), currentUser: { liked: my?.type === "like", kudoed: my?.type === "kudos", saved } };
}
function computeUserStats(uid_) {
  const acts = db.activities.filter(a => a.userId === uid_), posts = db.posts.filter(p => p.userId === uid_);
  const pids = new Set(posts.map(p => p.id)), reactions = db.reactions.filter(r => pids.has(r.postId));
  const g = { activities: acts.length, posts: posts.length, timeMinutes: acts.reduce((s, a) => s + (a.movingMinutes || 0), 0), distanceKm: Number(acts.reduce((s, a) => s + (a.distanceKm || 0), 0).toFixed(1)), elevationGain: Number(acts.reduce((s, a) => s + (a.elevationGain || 0), 0).toFixed(0)), calories: acts.reduce((s, a) => s + (a.calories || 0), 0), bestScore: acts.reduce((m, a) => Math.max(m, a.performanceScore || 0), 0), likes: reactions.filter(r => r.type === "like").length, kudos: reactions.filter(r => r.type === "kudos").length };
  const bm = {};
  acts.forEach(a => { const s = a.sport || "Autre"; if (!bm[s]) bm[s] = { sport: s, activities: 0, timeMinutes: 0, distanceKm: 0, elevationGain: 0, calories: 0, bestScore: 0, avgSpeedSum: 0, avgSpeedCount: 0, avgHrSum: 0, avgHrCount: 0, avgPowerSum: 0, avgPowerCount: 0 }; const r = bm[s]; r.activities++; r.timeMinutes += a.movingMinutes || 0; r.distanceKm += a.distanceKm || 0; r.elevationGain += a.elevationGain || 0; r.calories += a.calories || 0; r.bestScore = Math.max(r.bestScore, a.performanceScore || 0); if (a.avgSpeed) { r.avgSpeedSum += a.avgSpeed; r.avgSpeedCount++; } if (a.avgHr) { r.avgHrSum += a.avgHr; r.avgHrCount++; } if (a.avgPower) { r.avgPowerSum += a.avgPower; r.avgPowerCount++; } });
  return { global: g, bySport: Object.values(bm).map(r => ({ ...r, distanceKm: Number(r.distanceKm.toFixed(1)), avgSpeed: r.avgSpeedCount ? Number((r.avgSpeedSum / r.avgSpeedCount).toFixed(1)) : null, avgHr: r.avgHrCount ? Math.round(r.avgHrSum / r.avgHrCount) : null, avgPower: r.avgPowerCount ? Math.round(r.avgPowerSum / r.avgPowerCount) : null })) };
}

function mapStravaSport(i) { const m = { Run: "Course à pied", TrailRun: "Course à pied", Ride: "Cyclisme", GravelRide: "Cyclisme", MountainBikeRide: "Cyclisme", Swim: "Natation", Walk: "Marche", Hike: "Randonnée", Workout: "Entraînement", WeightTraining: "Renforcement", Climbing: "Escalade", Tennis: "Tennis", Soccer: "Football", Basketball: "Basket-ball" }; return m[i] || i || "Multi-sport"; }
function decodePolyline(e) { if (!e) return []; const pts = []; let i = 0, lat = 0, lng = 0; while (i < e.length) { let b, s = 0, r = 0; do { b = e.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); lat += r & 1 ? ~(r >> 1) : r >> 1; s = 0; r = 0; do { b = e.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); lng += r & 1 ? ~(r >> 1) : r >> 1; pts.push([lat / 1e5, lng / 1e5]); } return pts; }

async function stravaTokenReq(params) { const res = await fetch("https://www.strava.com/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: STRAVA_CLIENT_ID, client_secret: STRAVA_CLIENT_SECRET, ...params }) }); const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.message || "Strava OAuth error"); return d; }
async function stravaApi(pathname, token) { const res = await fetch(`https://www.strava.com${pathname}`, { headers: { Authorization: `Bearer ${token}` } }); const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.message || "Strava API error"); return d; }

async function pullStrava(user) {
  const at = decryptText(user.stravaAccessToken), rt = decryptText(user.stravaRefreshToken);
  if (!at) return 0;
  let token = at;
  if (user.stravaTokenExpiresAt && Math.floor(Date.now() / 1000) > user.stravaTokenExpiresAt - 120) {
    if (!rt) return 0;
    const ref = await stravaTokenReq({ refresh_token: rt, grant_type: "refresh_token" });
    user.stravaAccessToken = encryptText(ref.access_token);
    if (ref.refresh_token) user.stravaRefreshToken = encryptText(ref.refresh_token);
    user.stravaTokenExpiresAt = ref.expires_at || null;
    saveDb(); token = ref.access_token;
  }
  const acts = await stravaApi("/api/v3/athlete/activities?per_page=50", token);
  if (!Array.isArray(acts)) return 0;
  let imported = 0;
  for (const s of acts) {
    const eid = String(s.id);
    if (db.activities.some(a => a.externalId === eid && a.userId === user.id)) continue;
    const tp = s.map?.summary_polyline ? decodePolyline(s.map.summary_polyline).slice(0, 700) : [];
    const dk = Number(((s.distance || 0) / 1000).toFixed(2)), mm = Math.round((s.moving_time || 0) / 60), eg = Math.round(s.total_elevation_gain || 0);
    const a = { id: uid(), userId: user.id, clubId: user.clubId || null, externalId: eid, source: "strava", sport: mapStravaSport(s.sport_type || s.type), title: s.name || "Strava", description: s.description || "", locationName: s.location_city || user.city || "", lat: Array.isArray(s.start_latlng) ? numOrNull(s.start_latlng[0]) : null, lng: Array.isArray(s.start_latlng) ? numOrNull(s.start_latlng[1]) : null, date: s.start_date || nowIso(), distanceKm: dk, movingMinutes: mm, elapsedMinutes: Math.round((s.elapsed_time || 0) / 60), elevationGain: eg, avgHr: numOrNull(s.average_heartrate), maxHr: numOrNull(s.max_heartrate), avgPower: numOrNull(s.average_watts), calories: numOrNull(s.calories), performanceScore: Math.min(99, Math.round(50 + dk * 2 + eg / 30)), trackpoints: tp, metrics: [], createdAt: nowIso() };
    computeDerived(a);
    db.activities.push(a);
    db.posts.push({ id: uid(), userId: user.id, type: "activity", text: a.title, image: null, activityId: a.id, needId: null, source: "strava", createdAt: a.date });
    imported++;
  }
  saveDb(); return imported;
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
  if (u) { u.provider = provider; u.providerId = prof.sub; if (avatar && !u.avatar) u.avatar = avatar; saveDb(); return u; }
  u = { id: uid(), email, passwordHash: null, name: name || email.split("@")[0], role: "athlete", sport: "Multi-sport", headline: "", bio: "", city: "", lat: null, lng: null, radiusKm: 50, provider, providerId: prof.sub, clubId: null, avatar, stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null, createdAt: nowIso(), consent: true, consentAt: nowIso() };
  db.users.push(u); saveDb(); return u;
}

async function handleApi(req, res, url) {
  const method = req.method, p = url.pathname, seg = p.split("/").filter(Boolean);
  try {
    if (p === "/api/auth/signup" && method === "POST") { const b = await readBody(req); const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || ""), name = String(b.name || "").trim(); const role = ["athlete","coach","recruiter","brand"].includes(b.role) ? b.role : "athlete"; if (!email || !pw || !name) return json(res, 400, { error: "Champs obligatoires manquants." }); if (!b.consent) return json(res, 400, { error: "Acceptez la politique de confidentialité." }); if (pw.length < 8) return json(res, 400, { error: "8 caractères minimum." }); if (db.users.some(u => u.email === email)) return json(res, 409, { error: "Email déjà utilisé." }); const u = { id: uid(), email, passwordHash: hashPassword(pw), name, role, sport: String(b.sport || "Multi-sport"), headline: "", bio: "", city: String(b.city || ""), lat: null, lng: null, radiusKm: 50, provider: null, providerId: null, clubId: null, avatar: null, stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null, createdAt: nowIso(), consent: true, consentAt: nowIso() }; db.users.push(u); saveDb(); return json(res, 201, { user: sanitize(u) }, sessionCookie(createSessionToken(u))); }
    if (p === "/api/auth/login" && method === "POST") { const b = await readBody(req); const u = db.users.find(x => x.email === String(b.email || "").trim().toLowerCase()); if (!u || !u.passwordHash || !verifyPassword(String(b.password || ""), u.passwordHash)) return json(res, 401, { error: "Identifiants incorrects." }); return json(res, 200, { user: sanitize(u) }, sessionCookie(createSessionToken(u))); }
    if (p === "/api/auth/logout" && method === "POST") return json(res, 200, { ok: true }, clearCookie());
    if (p === "/api/auth/google" && method === "GET") {
      if (!GOOGLE_CLIENT_ID) return json(res, 500, { error: "Google non configuré." });
      const state = uid();
      const params = new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, redirect_uri: GOOGLE_REDIRECT_URI, response_type: "code", scope: "openid email profile", prompt: "select_account", state });
      return redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${params}`, oauthCookie(state));
    }
    if (p === "/api/auth/google/callback" && method === "GET") {
      const code = url.searchParams.get("code"), state = url.searchParams.get("state"), expected = parseCookies(req)[OAUTH_COOKIE];
      if (!code || !state || !expected || !safeEqual(state, expected)) return redirect(res, "/?auth_error=google", oauthCookie(""));
      try {
        const tr = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, redirect_uri: GOOGLE_REDIRECT_URI, grant_type: "authorization_code" }) });
        const td = await tr.json();
        if (!td.id_token) throw new Error("no id_token");
        // Jeton reçu directement de Google en HTTPS : son origine est garantie par la connexion.
        const prof = JSON.parse(b64UrlDecode(td.id_token.split(".")[1]));
        const u = findOrCreateOAuth("google", prof, prof.name, prof.picture);
        return redirect(res, "/?auth=google_success", [sessionCookie(createSessionToken(u)), oauthCookie("")]);
      } catch (e) { console.error("Connexion Google :", e.message); return redirect(res, "/?auth_error=google_failed", oauthCookie("")); }
    }
    if (p === "/api/auth/apple" && method === "GET") {
      if (!APPLE_CLIENT_ID) return json(res, 500, { error: "Apple non configuré." });
      // Le retour d'Apple est un POST intersite, sans cookie Lax : le nonce voyage dans un state signé.
      const nonce = uid(), state = signJWT({ purpose: "apple", nonce }, OAUTH_TTL);
      const params = new URLSearchParams({ client_id: APPLE_CLIENT_ID, redirect_uri: APPLE_REDIRECT_URI, response_type: "code id_token", scope: "name email", response_mode: "form_post", state, nonce });
      return redirect(res, `https://appleid.apple.com/auth/authorize?${params}`);
    }
    if (p === "/api/auth/apple/callback" && method === "POST") {
      const b = await readForm(req);
      try {
        const st = verifyJWT(b.state || "");
        if (!st || st.purpose !== "apple") throw new Error("State invalide ou expiré");
        const prof = await verifyAppleIdToken(b.id_token, st.nonce);
        let name = null;
        try { const n = JSON.parse(b.user || "{}").name; if (n) name = `${n.firstName || ""} ${n.lastName || ""}`.trim(); } catch { /* nom facultatif */ }
        const u = findOrCreateOAuth("apple", prof, name, null);
        return redirect(res, "/?auth=apple_success", sessionCookie(createSessionToken(u)));
      } catch (e) { console.error("Connexion Apple :", e.message); return redirect(res, "/?auth_error=apple_failed"); }
    }
    if (p === "/api/strava/oauth/start" && method === "GET") { const u = getSessionUser(req); if (!u) return redirect(res, "/"); if (!STRAVA_CLIENT_ID) return redirect(res, "/?strava_error=config"); const state = uid(); db.oauthStates = db.oauthStates.filter(s => Date.now() - Date.parse(s.createdAt) < OAUTH_TTL * 1000); db.oauthStates.push({ state, userId: u.id, provider: "strava", createdAt: nowIso() }); saveDb(); const params = new URLSearchParams({ client_id: STRAVA_CLIENT_ID, redirect_uri: STRAVA_REDIRECT_URI, response_type: "code", scope: "read,activity:read_all", approval_prompt: "auto", state }); return redirect(res, `https://www.strava.com/oauth/authorize?${params}`); }
    if (p === "/api/strava/oauth/callback" && method === "GET") {
      const code = url.searchParams.get("code"), state = url.searchParams.get("state");
      const ss = db.oauthStates.find(s => s.state === state);
      if (ss) { db.oauthStates = db.oauthStates.filter(s => s.state !== state); saveDb(); }
      const u = getSessionUser(req);
      // Le retour doit venir du navigateur de l'utilisateur qui a lancé la connexion.
      if (!u || !ss || ss.userId !== u.id || Date.now() - Date.parse(ss.createdAt) > OAUTH_TTL * 1000) return redirect(res, "/?strava_error=state");
      if (url.searchParams.get("error")) return redirect(res, "/?strava_error=denied");
      try {
        const tr = await stravaTokenReq({ code: code || "", grant_type: "authorization_code" });
        u.stravaAccessToken = encryptText(tr.access_token);
        if (tr.refresh_token) u.stravaRefreshToken = encryptText(tr.refresh_token);
        u.stravaTokenExpiresAt = tr.expires_at || null; u.stravaAthleteId = tr.athlete?.id || null; u.stravaConnected = true; saveDb();
        await pullStrava(u);
        return redirect(res, "/?strava=connected");
      } catch (e) { console.error("Connexion Strava :", e.message); return redirect(res, "/?strava_error=token"); }
    }
    if (p === "/api/strava/pull" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); try { return json(res, 200, { imported: await pullStrava(u) }); } catch { return json(res, 500, { error: "Erreur Strava." }); } }
    if (p === "/api/strava/disconnect" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); u.stravaConnected = false; u.stravaAccessToken = null; u.stravaRefreshToken = null; u.stravaTokenExpiresAt = null; u.stravaAthleteId = null; saveDb(); return json(res, 200, { ok: true }); }
    if (p === "/api/me" && method === "GET") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); return json(res, 200, { user: sanitize(u), club: db.clubs.find(c => c.id === u.clubId) || null }); }
    if (p === "/api/me" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const b = await readBody(req); const avatar = b.avatar !== undefined ? parseImage(b.avatar) : u.avatar; if (b.name !== undefined) u.name = String(b.name); if (b.headline !== undefined) u.headline = String(b.headline); if (b.city !== undefined) u.city = String(b.city); if (b.bio !== undefined) u.bio = String(b.bio); u.avatar = avatar; const r = Number(b.radiusKm); if (Number.isFinite(r) && r > 0 && r <= 1000) u.radiusKm = r; saveDb(); return json(res, 200, { user: sanitize(u) }); }
    if (p === "/api/feed" && method === "GET") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const radius = Number(url.searchParams.get("radius")) || u.radiusKm || 50; let sf = url.searchParams.get("sport") || ""; if (u.role !== "admin") sf = u.sport || ""; if (sf === "Multi-sport") sf = ""; let posts = db.posts.map(x => shapePost(x, u)); if (sf) posts = posts.filter(x => x.sport === sf || x.sport === "Multi-sport" || x.author?.sport === sf); if (u.role !== "admin") posts = posts.filter(x => x.distanceKm <= radius || x.distanceKm === 0); posts.sort((a, b) => b.relevance - a.relevance); return json(res, 200, { posts: posts.slice(0, 60), radius, sport: sf || "tous" }); }
    if (p === "/api/posts" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const b = await readBody(req); const text = String(b.text || "").trim(), image = parseImage(b.image); if (!text && !image) return json(res, 400, { error: "Post vide." }); const post = { id: uid(), userId: u.id, type: "text", text, image, activityId: null, needId: null, source: "vestia", createdAt: nowIso() }; db.posts.push(post); saveDb(); return json(res, 201, { post: shapePost(post, u) }); }
    if (p === "/api/activities/import" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const b = await readBody(req); const { activity, post } = createActivityAndPost(u, b, b.text || b.title); return json(res, 201, { activity, post: shapePost(post, u) }); }
    if (p === "/api/conversations" && method === "GET") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); return json(res, 200, { conversations: db.conversations.filter(c => c.participantIds.includes(u.id)).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "")).map(c => { const oid = c.participantIds.find(i => i !== u.id); const msgs = db.messages.filter(m => m.conversationId === c.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); const last = msgs[msgs.length - 1]; return { id: c.id, other: publicUser(db.users.find(x => x.id === oid)), lastMessage: last ? last.text : "", updatedAt: c.updatedAt, unread: msgs.filter(m => m.senderId !== u.id && !(m.readBy || []).includes(u.id)).length }; }) }); }
    if (p === "/api/conversations" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const b = await readBody(req); const oid = b.userId; if (!oid || oid === u.id) return json(res, 400, { error: "Invalide." }); if (!db.users.find(x => x.id === oid)) return json(res, 404, { error: "Introuvable." }); let c = db.conversations.find(x => x.participantIds.includes(u.id) && x.participantIds.includes(oid)); if (!c) { c = { id: uid(), participantIds: [u.id, oid], createdAt: nowIso(), updatedAt: nowIso() }; db.conversations.push(c); saveDb(); } return json(res, 201, { conversationId: c.id }); }
    if (seg[1] === "conversations" && seg[2] && seg.length === 3 && method === "GET") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const c = db.conversations.find(x => x.id === seg[2]); if (!c || !c.participantIds.includes(u.id)) return json(res, 404, { error: "Introuvable." }); const msgs = db.messages.filter(m => m.conversationId === c.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); msgs.forEach(m => { if (m.senderId !== u.id && !(m.readBy || []).includes(u.id)) { m.readBy = m.readBy || []; m.readBy.push(u.id); } }); saveDb(); return json(res, 200, { conversation: c, other: publicUser(db.users.find(x => x.id === c.participantIds.find(i => i !== u.id))), messages: msgs }); }
    if (seg[1] === "conversations" && seg[2] && seg[3] === "messages" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const c = db.conversations.find(x => x.id === seg[2]); if (!c || !c.participantIds.includes(u.id)) return json(res, 404, { error: "Introuvable." }); const b = await readBody(req); if (!String(b.text || "").trim()) return json(res, 400, { error: "Vide." }); const m = { id: uid(), conversationId: c.id, senderId: u.id, text: String(b.text).trim(), createdAt: nowIso(), readBy: [u.id] }; db.messages.push(m); c.updatedAt = nowIso(); saveDb(); return json(res, 201, { message: m }); }
    if (p === "/api/users" && method === "GET") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); let users = db.users.map(publicUser); const role = url.searchParams.get("role"), sport = url.searchParams.get("sport"); if (role) users = users.filter(x => x.role === role); if (sport && sport !== "Multi-sport") users = users.filter(x => x.sport === sport); return json(res, 200, { users }); }
    if (seg[1] === "users" && seg[2] && seg.length === 3 && method === "GET") { const cu = getSessionUser(req); if (!cu) return json(res, 401, { error: "Non connecté." }); const t = db.users.find(x => x.id === seg[2]); if (!t) return json(res, 404, { error: "Introuvable." }); const posts = db.posts.filter(x => x.userId === t.id).map(x => shapePost(x, cu)).sort((a, b) => b.relevance - a.relevance); const saved = cu.id === t.id ? db.saves.filter(s => s.userId === cu.id).map(s => db.posts.find(x => x.id === s.postId)).filter(Boolean).map(x => shapePost(x, cu)) : []; return json(res, 200, { user: publicUser(t), isSelf: cu.id === t.id, stats: computeUserStats(t.id), posts, savedPosts: saved }); }
    if (p === "/api/admin/users" && method === "GET") { const u = getSessionUser(req); if (!u || u.role !== "admin") return json(res, 403, { error: "Admin uniquement." }); return json(res, 200, { users: db.users.map(adminUser) }); }
    if (p === "/api/admin/users" && method === "POST") { const u = getSessionUser(req); if (!u || u.role !== "admin") return json(res, 403, { error: "Admin uniquement." }); const b = await readBody(req); const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || ""); if (!email) return json(res, 400, { error: "Email requis." }); if (pw.length < 8) return json(res, 400, { error: "Mot de passe requis (8 caractères minimum)." }); if (db.users.some(x => x.email === email)) return json(res, 409, { error: "Email déjà utilisé." }); let clubId = null; if (b.clubName) { const c = { id: uid(), name: String(b.clubName), sport: String(b.sport || "Multi-sport"), city: String(b.city || ""), lat: null, lng: null, adminId: null, createdAt: nowIso() }; db.clubs.push(c); clubId = c.id; } const nu = { id: uid(), email, passwordHash: hashPassword(pw), name: String(b.name || "Simulation"), role: ["athlete","coach","recruiter","brand","admin"].includes(b.role) ? b.role : "athlete", sport: String(b.sport || "Multi-sport"), headline: String(b.headline || ""), bio: String(b.bio || ""), city: String(b.city || ""), lat: null, lng: null, radiusKm: 50, provider: null, providerId: null, clubId, avatar: null, stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null, createdAt: nowIso(), consent: true, consentAt: nowIso() }; if (clubId) { const c = db.clubs.find(x => x.id === clubId); if (c) c.adminId = nu.id; } db.users.push(nu); saveDb(); return json(res, 201, { user: adminUser(nu) }); }
    if (p === "/api/clubs" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); if (!["coach","admin","recruiter"].includes(u.role)) return json(res, 403, { error: "Rôle insuffisant." }); const b = await readBody(req); const c = { id: uid(), name: String(b.name || "Club"), sport: String(b.sport || "Multi-sport"), city: String(b.city || ""), lat: numOrNull(b.lat), lng: numOrNull(b.lng), adminId: u.id, createdAt: nowIso() }; db.clubs.push(c); u.clubId = c.id; saveDb(); return json(res, 201, { club: c }); }
    if (seg[1] === "clubs" && seg[2] && seg.length === 3 && method === "GET") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const c = db.clubs.find(x => x.id === seg[2]); if (!c) return json(res, 404, { error: "Introuvable." }); return json(res, 200, { club: c, needs: db.clubNeeds.filter(n => n.clubId === c.id), isAdmin: u.role === "admin" || u.clubId === c.id }); }
    if (seg[1] === "clubs" && seg[2] && seg[3] === "needs" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const c = db.clubs.find(x => x.id === seg[2]); if (!c) return json(res, 404, { error: "Introuvable." }); if (u.role !== "admin" && u.clubId !== c.id) return json(res, 403, { error: "Non admin." }); const b = await readBody(req); const roles = ["Arbitre","Commissaire","Bénévole buvette","Bénévole snack","Sécurité","Logistique","Autre"]; const n = { id: uid(), clubId: c.id, title: String(b.title || "Besoin"), competition: String(b.competition || ""), role: roles.includes(b.role) ? b.role : "Autre", description: String(b.description || ""), date: toIsoDate(b.date), location: String(b.location || ""), status: "open", createdBy: u.id, createdAt: nowIso() }; db.clubNeeds.push(n); db.posts.push({ id: uid(), userId: u.id, type: "club_need", text: `${c.name} recherche ${n.role}`, image: null, activityId: null, needId: n.id, source: "vestia", createdAt: nowIso() }); saveDb(); return json(res, 201, { need: n }); }
    if (seg[1] === "posts" && seg[2] && seg[3] === "reactions" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const post = db.posts.find(x => x.id === seg[2]); if (!post) return json(res, 404, { error: "Introuvable." }); const b = await readBody(req); const type = ["like","kudos"].includes(b.type) ? b.type : "like"; const ex = db.reactions.find(r => r.postId === seg[2] && r.userId === u.id); if (ex && ex.type === type) db.reactions = db.reactions.filter(r => r.id !== ex.id); else if (ex) ex.type = type; else db.reactions.push({ id: uid(), postId: seg[2], userId: u.id, type, createdAt: nowIso() }); saveDb(); return json(res, 200, { ok: true }); }
    if (seg[1] === "posts" && seg[2] && seg[3] === "save" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const ex = db.saves.find(s => s.postId === seg[2] && s.userId === u.id); if (ex) db.saves = db.saves.filter(s => s.id !== ex.id); else db.saves.push({ id: uid(), postId: seg[2], userId: u.id, createdAt: nowIso() }); saveDb(); return json(res, 200, { ok: true }); }
    if (seg[1] === "posts" && seg[2] && seg[3] === "report" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const b = await readBody(req); db.reports.push({ id: uid(), postId: seg[2], userId: u.id, reason: String(b.reason || "Autre"), details: String(b.details || ""), createdAt: nowIso() }); saveDb(); return json(res, 200, { ok: true }); }
    if (seg[1] === "posts" && seg[2] && seg[3] === "comments" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); const b = await readBody(req); if (!String(b.text || "").trim()) return json(res, 400, { error: "Vide." }); const c = { id: uid(), postId: seg[2], userId: u.id, text: String(b.text).trim(), createdAt: nowIso() }; db.comments.push(c); saveDb(); return json(res, 201, { comment: shapeComment(c) }); }
    if (p === "/api/export" && method === "GET") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); return json(res, 200, { exportedAt: nowIso(), user: sanitize(u), activities: db.activities.filter(a => a.userId === u.id), posts: db.posts.filter(x => x.userId === u.id), saves: db.saves.filter(s => s.userId === u.id), comments: db.comments.filter(c => c.userId === u.id), conversations: db.conversations.filter(c => c.participantIds.includes(u.id)), messages: db.messages.filter(m => m.senderId === u.id) }); }
    if (p === "/api/delete-account" && method === "POST") { const u = getSessionUser(req); if (!u) return json(res, 401, { error: "Non connecté." }); db.users = db.users.filter(x => x.id !== u.id); db.activities = db.activities.filter(a => a.userId !== u.id); db.posts = db.posts.filter(x => x.userId !== u.id); db.comments = db.comments.filter(c => c.userId !== u.id); db.reactions = db.reactions.filter(r => r.userId !== u.id); db.saves = db.saves.filter(s => s.userId !== u.id); db.reports = db.reports.filter(r => r.userId !== u.id); db.clubs.forEach(c => { if (c.adminId === u.id) c.adminId = null; }); saveDb(); return json(res, 200, { ok: true }, clearCookie()); }
    return json(res, 404, { error: "API introuvable." });
  } catch (e) {
    if (res.headersSent) { console.error(e); return res.end(); }
    if (e.status) { if (e.status === 413) res.setHeader("Connection", "close"); return json(res, e.status, { error: e.message }); }
    console.error(e);
    return json(res, 500, { error: "Erreur serveur." });
  }
}

function serveStatic(req, res, url) {
  let fp = url.pathname; if (fp === "/") fp = "/index.html";
  const safe = path.normalize(fp).replace(/^(\.\.[/\\])+/, ""); const full = path.join(PUBLIC_DIR, safe);
  if (!full.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); res.end("Forbidden"); return; }
  fs.readFile(full, (err, content) => { if (err) { res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" }); res.end("<h1>404</h1>"); return; } const ext = path.extname(full).toLowerCase(); const mt = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" }; res.writeHead(200, { "Content-Type": mt[ext] || "application/octet-stream" }); res.end(content); });
}

const server = http.createServer((req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  let url;
  // Base fixe : un en-tête Host ou une adresse invalide ne doit pas faire planter le serveur.
  try { url = new URL(req.url, "http://localhost"); } catch { res.writeHead(400); res.end("Bad Request"); return; }
  if (url.pathname.startsWith("/api/")) return handleApi(req, res, url);
  return serveStatic(req, res, url);
});
server.listen(PORT, HOST, () => { console.log(`\n🏃 VESTIA démarré sur http://localhost:${PORT}\n🔑 Google: ${GOOGLE_CLIENT_ID ? "✅" : "❌"} | Apple: ${APPLE_CLIENT_ID ? "✅" : "❌"} | Strava: ${STRAVA_CLIENT_ID ? "✅" : "❌"}\n`); });
