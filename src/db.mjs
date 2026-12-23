import fs from "node:fs";
import crypto from "node:crypto";
import { DB_PATH, ADMIN_EMAIL, ADMIN_PASSWORD, OLD_ADMIN_PASSWORD, ACTIVITY_SOURCES, PRIVACY_ZONES, DEFAULT_PRIVACY_ZONE } from "./config.mjs";
import { hashPassword, verifyPassword } from "./crypto.mjs";
import { makePost } from "./models.mjs";
import { seed } from "./seed.mjs";
import { cleanStoredImage, cleanTrackpoints, computeDerived, numOrNull, posNum, toIsoDate } from "./utils.mjs";

export const db = fs.existsSync(DB_PATH) ? JSON.parse(fs.readFileSync(DB_PATH, "utf8")) : seed();
export function saveDb() { fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }

// Met à niveau et nettoie une base créée par une version précédente.
function migrate() {
  ["users", "sessions", "clubs", "activities", "clubNeeds", "posts", "reactions", "saves", "reports", "comments", "conversations", "messages", "oauthStates"].forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });
  db.users.forEach(u => {
    u.avatar = cleanStoredImage(u.avatar);
    u.bio = u.bio || "";
    if (!PRIVACY_ZONES.includes(u.privacyZoneM)) u.privacyZoneM = DEFAULT_PRIVACY_ZONE;
    u.stravaConnected = Boolean(u.stravaConnected);
    ["provider", "providerId", "stravaAccessToken", "stravaRefreshToken", "stravaTokenExpiresAt", "stravaAthleteId"].forEach(k => { u[k] = u[k] || null; });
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
    db.activities.forEach(a => db.posts.push(makePost({ userId: a.userId, type: "activity", text: a.title, activityId: a.id, source: a.source, createdAt: toIsoDate(a.date) })));
    db.clubNeeds.forEach(n => { const c = db.clubs.find(x => x.id === n.clubId); db.posts.push(makePost({ userId: c?.adminId || null, type: "club_need", text: `${c?.name || "Club"} recherche ${n.role}`, needId: n.id })); });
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
