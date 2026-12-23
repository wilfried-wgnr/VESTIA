// Compte de l'utilisateur connecté : profil, confidentialité, export et suppression.
import { PRIVACY_RADII } from "../config.mjs";
import { nowIso, parseImage, httpError } from "../utils.mjs";
import { verifyPassword } from "../security.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, requireUser, clearCookie } from "../http.mjs";
import { sanitize } from "../shape.mjs";
import { revokeStrava } from "../strava.mjs";
import { locate } from "../geo.mjs";

export async function accountRoutes({ req, res, method, p }) {
  if (p === "/api/me" && method === "GET") {
    const u = requireUser(req);
    return json(res, 200, { user: sanitize(u), club: db.clubs.find(c => c.id === u.clubId) || null });
  }
  if (p === "/api/me" && method === "POST") return updateProfile(req, res);
  if (p === "/api/export" && method === "GET") return exportData(req, res);
  if (p === "/api/delete-account" && method === "POST") return deleteAccount(req, res);
  return false;
}

async function updateProfile(req, res) {
  const u = requireUser(req), b = await readBody(req);
  // Toutes les validations passent avant la première modification.
  const avatar = b.avatar !== undefined ? parseImage(b.avatar) : u.avatar;
  if (b.privacyRadiusM !== undefined && !PRIVACY_RADII.includes(b.privacyRadiusM)) throw httpError(400, "Rayon de confidentialité invalide.");
  const previousCity = u.city;
  ["name", "headline", "city", "bio"].forEach(k => { if (b[k] !== undefined) u[k] = String(b[k]); });
  u.avatar = avatar;
  if (b.privacyRadiusM !== undefined) u.privacyRadiusM = b.privacyRadiusM;
  const r = Number(b.radiusKm);
  if (Number.isFinite(r) && r > 0 && r <= 1000) u.radiusKm = r;
  // L'ancienne position ne vaut plus rien si la ville change.
  if (u.city !== previousCity) { u.lat = null; u.lng = null; }
  saveDb();
  if (b.city !== undefined && u.lat == null) await locate(u);
  return json(res, 200, { user: sanitize(u) });
}

function exportData(req, res) {
  const u = requireUser(req), mine = x => x.userId === u.id;
  return json(res, 200, {
    exportedAt: nowIso(),
    user: sanitize(u),
    activities: db.activities.filter(mine),
    posts: db.posts.filter(mine),
    comments: db.comments.filter(mine),
    reactions: db.reactions.filter(mine),
    saves: db.saves.filter(mine),
    reports: db.reports.filter(mine),
    clubNeeds: db.clubNeeds.filter(n => n.createdBy === u.id),
    conversations: db.conversations.filter(c => c.participantIds.includes(u.id)),
    messages: db.messages.filter(m => m.senderId === u.id)
  });
}

async function deleteAccount(req, res) {
  const u = requireUser(req), b = await readBody(req);
  // Une session ouverte ne suffit pas : mot de passe, ou mot à recopier pour les comptes Google/Apple.
  if (u.passwordHash) {
    if (!verifyPassword(String(b.password || ""), u.passwordHash)) return json(res, 403, { error: "Mot de passe incorrect." });
  } else if (b.confirm !== "SUPPRIMER") {
    return json(res, 400, { error: "Écris SUPPRIMER pour confirmer." });
  }
  if (u.role === "admin" && !db.users.some(x => x.role === "admin" && x.id !== u.id)) return json(res, 409, { error: "Impossible de supprimer le seul compte admin. Crée d'abord un autre admin." });

  removeUserData(u);
  saveDb();
  await revokeStrava(u);
  return json(res, 200, { ok: true }, clearCookie());
}

function removeUserData(u) {
  const other = x => x.userId !== u.id;
  const postIds = new Set(db.posts.filter(x => x.userId === u.id).map(x => x.id));
  db.users = db.users.filter(x => x.id !== u.id);
  db.activities = db.activities.filter(other);
  db.posts = db.posts.filter(other);
  // Ce que l'utilisateur a laissé, et ce que les autres ont laissé sous ses publications.
  ["comments", "reactions", "saves", "reports"].forEach(k => { db[k] = db[k].filter(x => other(x) && !postIds.has(x.postId)); });
  db.oauthStates = db.oauthStates.filter(other);

  // Ses messages sont effacés ; ceux de ses correspondants leur restent.
  db.messages = db.messages.filter(m => m.senderId !== u.id);
  db.messages.forEach(m => { m.readBy = (m.readBy || []).filter(id => id !== u.id); });
  const used = new Set(db.messages.map(m => m.conversationId));
  db.conversations = db.conversations.filter(c => !c.participantIds.includes(u.id) || used.has(c.id));

  // Les clubs et leurs annonces restent, sans lien avec le compte supprimé.
  db.clubs.forEach(c => { if (c.adminId === u.id) c.adminId = null; });
  db.clubNeeds.forEach(n => { if (n.createdBy === u.id) n.createdBy = null; });
}
