// Base de données : un fichier JSON chargé en mémoire au démarrage.
import fs from "node:fs";
import crypto from "node:crypto";
import { DB_PATH, ADMIN_EMAIL, ADMIN_PASSWORD, OLD_ADMIN_PASSWORD, ACTIVITY_SOURCES, PRIVACY_RADII, DEFAULT_PRIVACY_RADIUS } from "./config.mjs";
import { uid, nowIso, numOrNull, posNum, toIsoDate, cleanStoredImage, cleanTrackpoints } from "./utils.mjs";
import { hashPassword, verifyPassword } from "./security.mjs";
import { computeDerived } from "./models.mjs";
import { seed } from "./seed.mjs";

const COLLECTIONS = ["users", "sessions", "clubs", "activities", "clubNeeds", "posts", "reactions", "saves", "reports", "comments", "conversations", "messages", "oauthStates"];

export const db = fs.existsSync(DB_PATH) ? JSON.parse(fs.readFileSync(DB_PATH, "utf8")) : seed();
export function saveDb() { fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }

function migrate() {
  COLLECTIONS.forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });
  db.users.forEach(u => {
    u.avatar = cleanStoredImage(u.avatar);
    u.bio = u.bio || "";
    u.provider = u.provider || null;
    u.providerId = u.providerId || null;
    u.stravaConnected = Boolean(u.stravaConnected);
    u.stravaAccessToken = u.stravaAccessToken || null;
    u.stravaRefreshToken = u.stravaRefreshToken || null;
    u.stravaTokenExpiresAt = u.stravaTokenExpiresAt || null;
    u.stravaAthleteId = u.stravaAthleteId || null;
    // Les comptes déjà existants sont protégés par défaut.
    if (!PRIVACY_RADII.includes(u.privacyRadiusM)) u.privacyRadiusM = DEFAULT_PRIVACY_RADIUS;
  });
  db.activities.forEach(a => {
    a.source = ACTIVITY_SOURCES.includes(a.source) ? a.source : "vestia";
    a.externalId = a.externalId || null;
    ["distanceKm", "movingMinutes", "elapsedMinutes", "elevationGain"].forEach(k => { a[k] = posNum(a[k]); });
    ["avgHr", "maxHr", "avgPower", "calories"].forEach(k => { a[k] = numOrNull(a[k]); });
    a.performanceScore = Math.min(99, posNum(a.performanceScore));
    a.trackpoints = cleanTrackpoints(a.trackpoints);
    a.metrics = Array.isArray(a.metrics) ? a.metrics : [];
    computeDerived(a);
  });
  db.posts.forEach(p => {
    p.image = cleanStoredImage(p.image);
    p.source = ACTIVITY_SOURCES.includes(p.source) ? p.source : "vestia";
    p.createdAt = toIsoDate(p.createdAt);
  });
  if (db.posts.length === 0) {
    db.activities.forEach(a => db.posts.push({ id: uid(), userId: a.userId, type: "activity", text: a.title, image: null, activityId: a.id, needId: null, source: a.source, createdAt: toIsoDate(a.date) }));
    db.clubNeeds.forEach(n => {
      const c = db.clubs.find(x => x.id === n.clubId);
      db.posts.push({ id: uid(), userId: c?.adminId || null, type: "club_need", text: `${c?.name || "Club"} recherche ${n.role}`, image: null, activityId: null, needId: n.id, source: "vestia", createdAt: nowIso() });
    });
  }
  db.version = 5;
}

// Le compte admin reçoit ADMIN_PASSWORD (.env) ou, à défaut, un mot de passe aléatoire affiché une seule fois.
function secureAdminAccount() {
  const admin = db.users.find(u => u.email === ADMIN_EMAIL);
  if (!admin || (admin.passwordHash && !verifyPassword(OLD_ADMIN_PASSWORD, admin.passwordHash))) return;
  const custom = ADMIN_PASSWORD.length >= 8 && ADMIN_PASSWORD !== OLD_ADMIN_PASSWORD;
  const pw = custom ? ADMIN_PASSWORD : crypto.randomBytes(12).toString("base64url");
  admin.passwordHash = hashPassword(pw);
  console.log(custom ? `🔐 Compte ${ADMIN_EMAIL} : mot de passe défini depuis ADMIN_PASSWORD.` : `🔐 Compte ${ADMIN_EMAIL} : mot de passe généré, à noter maintenant : ${pw}`);
}

migrate();
secureAdminAccount();
saveDb();
