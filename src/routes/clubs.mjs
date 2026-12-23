import { db, saveDb } from "../db.mjs";
import { json, readBody, withUser } from "../http.mjs";
import { makePost } from "../models.mjs";
import { httpError, nowIso, numOrNull, toIsoDate, uid } from "../utils.mjs";

const NEED_ROLES = ["Arbitre", "Commissaire", "Bénévole buvette", "Bénévole snack", "Sécurité", "Logistique", "Autre"];

function findClub(id) {
  const club = db.clubs.find(c => c.id === id);
  if (!club) throw httpError(404, "Introuvable.");
  return club;
}
function canManage(user, club) { return user.role === "admin" || user.clubId === club.id; }

async function createClub({ req, res, user }) {
  if (!["coach", "admin", "recruiter"].includes(user.role)) return json(res, 403, { error: "Rôle insuffisant." });
  const b = await readBody(req);
  const club = { id: uid(), name: String(b.name || "Club"), sport: String(b.sport || "Multi-sport"), city: String(b.city || ""), lat: numOrNull(b.lat), lng: numOrNull(b.lng), adminId: user.id, createdAt: nowIso() };
  db.clubs.push(club); user.clubId = club.id; saveDb();
  return json(res, 201, { club });
}

function getClub({ res, params, user }) {
  const club = findClub(params.id);
  return json(res, 200, { club, needs: db.clubNeeds.filter(n => n.clubId === club.id), isAdmin: canManage(user, club) });
}

async function createNeed({ req, res, params, user }) {
  const club = findClub(params.id);
  if (!canManage(user, club)) return json(res, 403, { error: "Non admin." });
  const b = await readBody(req);
  const need = { id: uid(), clubId: club.id, title: String(b.title || "Besoin"), competition: String(b.competition || ""), role: NEED_ROLES.includes(b.role) ? b.role : "Autre", description: String(b.description || ""), date: toIsoDate(b.date), location: String(b.location || ""), status: "open", createdBy: user.id, createdAt: nowIso() };
  db.clubNeeds.push(need);
  db.posts.push(makePost({ userId: user.id, type: "club_need", text: `${club.name} recherche ${need.role}`, needId: need.id }));
  saveDb();
  return json(res, 201, { need });
}

export const clubRoutes = [
  ["POST", "/api/clubs", withUser(createClub)],
  ["GET", "/api/clubs/:id", withUser(getClub)],
  ["POST", "/api/clubs/:id/needs", withUser(createNeed)]
];
