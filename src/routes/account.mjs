import { PRIVACY_ZONES } from "../config.mjs";
import { verifyPassword } from "../crypto.mjs";
import { db, saveDb } from "../db.mjs";
import { clearCookie, json, readBody, withUser } from "../http.mjs";
import { nowIso, parseImage } from "../utils.mjs";
import { sanitize } from "../views.mjs";
import { revokeStrava } from "./strava.mjs";

function getMe({ res, user }) {
  return json(res, 200, { user: sanitize(user), club: db.clubs.find(c => c.id === user.clubId) || null });
}

async function updateMe({ req, res, user }) {
  const b = await readBody(req);
  // Tout est validé avant la première modification.
  const avatar = b.avatar !== undefined ? parseImage(b.avatar) : user.avatar;
  if (b.privacyZoneM !== undefined && !PRIVACY_ZONES.includes(b.privacyZoneM)) return json(res, 400, { error: "Zone de confidentialité invalide." });
  ["name", "headline", "city", "bio"].forEach(k => { if (b[k] !== undefined) user[k] = String(b[k]); });
  user.avatar = avatar;
  if (b.privacyZoneM !== undefined) user.privacyZoneM = b.privacyZoneM;
  const r = Number(b.radiusKm);
  if (Number.isFinite(r) && r > 0 && r <= 1000) user.radiusKm = r;
  saveDb();
  return json(res, 200, { user: sanitize(user) });
}

function exportMe({ res, user }) {
  const mine = list => list.filter(x => x.userId === user.id);
  return json(res, 200, {
    exportedAt: nowIso(), user: sanitize(user),
    activities: mine(db.activities), posts: mine(db.posts), comments: mine(db.comments), reactions: mine(db.reactions), saves: mine(db.saves), reports: mine(db.reports),
    conversations: db.conversations.filter(c => c.participantIds.includes(user.id)),
    messages: db.messages.filter(m => m.senderId === user.id)
  });
}

// Efface le compte et tout ce qui s'y rattache.
function eraseUser(id) {
  const postIds = new Set(db.posts.filter(p => p.userId === id).map(p => p.id));
  db.posts = db.posts.filter(p => p.userId !== id);
  // Ses propres interactions, et celles des autres sur ses publications.
  ["comments", "reactions", "saves", "reports"].forEach(k => { db[k] = db[k].filter(x => x.userId !== id && !postIds.has(x.postId)); });
  ["activities", "oauthStates", "sessions"].forEach(k => { db[k] = db[k].filter(x => x.userId !== id); });

  // Ses messages disparaissent ; les interlocuteurs gardent les leurs, face à un compte « Supprimé ».
  db.messages = db.messages.filter(m => m.senderId !== id);
  db.messages.forEach(m => { m.readBy = (m.readBy || []).filter(r => r !== id); });
  db.conversations = db.conversations.filter(c => !c.participantIds.includes(id) || db.messages.some(m => m.conversationId === c.id));
  db.conversations.forEach(c => { c.participantIds = c.participantIds.map(p => p === id ? null : p); });

  // Les clubs et leurs annonces restent, sans lien avec la personne.
  db.clubs.forEach(c => { if (c.adminId === id) c.adminId = null; });
  db.clubNeeds.forEach(n => { if (n.createdBy === id) n.createdBy = null; });
  db.users = db.users.filter(u => u.id !== id);
}

async function deleteMe({ req, res, user }) {
  const b = await readBody(req);
  if (user.passwordHash) {
    if (!verifyPassword(String(b.password || ""), user.passwordHash)) return json(res, 403, { error: "Mot de passe incorrect." });
  } else if (b.confirm !== "SUPPRIMER") return json(res, 400, { error: "Écrivez SUPPRIMER pour confirmer." });
  if (user.role === "admin" && db.users.filter(u => u.role === "admin").length === 1) return json(res, 409, { error: "Créez un autre administrateur avant de supprimer ce compte." });
  await revokeStrava(user);
  eraseUser(user.id);
  saveDb();
  return json(res, 200, { ok: true }, clearCookie());
}

export const accountRoutes = [
  ["GET", "/api/me", withUser(getMe)],
  ["POST", "/api/me", withUser(updateMe)],
  ["GET", "/api/export", withUser(exportMe)],
  ["POST", "/api/delete-account", withUser(deleteMe)]
];
