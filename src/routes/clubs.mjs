// Clubs, adhésions et annonces de besoins (arbitres, bénévoles...).
import { uid, nowIso, toIsoDate } from "../utils.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, requireUser } from "../http.mjs";
import { locate } from "../geo.mjs";

const NEED_ROLES = ["Arbitre", "Commissaire", "Bénévole buvette", "Bénévole snack", "Sécurité", "Logistique", "Autre"];

// Rejoindre un club est libre : seul son responsable (ou un admin) peut publier en son nom.
const isManager = (club, u) => u.role === "admin" || club.adminId === u.id;
const memberCount = club => db.users.filter(x => x.clubId === club.id).length;

export async function clubRoutes({ req, res, method, seg }) {
  if (seg[1] !== "clubs") return false;
  if (seg.length === 2 && method === "GET") return listClubs(req, res);
  if (seg.length === 2 && method === "POST") return createClub(req, res);

  const action = seg.length === 3 && method === "GET" ? "read" : seg.length === 4 && method === "POST" ? seg[3] : null;
  if (!["read", "join", "leave", "needs"].includes(action)) return false;
  const u = requireUser(req);
  const club = db.clubs.find(x => x.id === seg[2]);
  if (!club) return json(res, 404, { error: "Introuvable." });

  if (action === "read") return json(res, 200, { club, needs: db.clubNeeds.filter(n => n.clubId === club.id), isAdmin: isManager(club, u), isMember: u.clubId === club.id, members: memberCount(club) });
  if (action === "needs") return createNeed(req, res, u, club);
  if (action === "join") u.clubId = club.id;
  else if (u.clubId === club.id) u.clubId = null;
  saveDb();
  return json(res, 200, { ok: true });
}

function listClubs(req, res) {
  const u = requireUser(req);
  const clubs = db.clubs.map(c => ({ id: c.id, name: c.name, sport: c.sport, city: c.city, members: memberCount(c), isMember: u.clubId === c.id, isOwner: c.adminId === u.id }));
  clubs.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return json(res, 200, { clubs });
}

async function createClub(req, res) {
  const u = requireUser(req);
  if (!["coach", "admin", "recruiter"].includes(u.role)) return json(res, 403, { error: "Rôle insuffisant." });
  const b = await readBody(req);
  const club = { id: uid(), name: String(b.name || "Club"), sport: String(b.sport || "Multi-sport"), city: String(b.city || ""), lat: null, lng: null, adminId: u.id, createdAt: nowIso() };
  db.clubs.push(club);
  u.clubId = club.id;
  saveDb();
  await locate(club);
  return json(res, 201, { club });
}

async function createNeed(req, res, u, club) {
  if (!isManager(club, u)) return json(res, 403, { error: "Seul le responsable du club peut publier une annonce." });
  const b = await readBody(req);
  const need = { id: uid(), clubId: club.id, title: String(b.title || "Besoin"), competition: String(b.competition || ""), role: NEED_ROLES.includes(b.role) ? b.role : "Autre", description: String(b.description || ""), date: toIsoDate(b.date), location: String(b.location || ""), status: "open", createdBy: u.id, createdAt: nowIso() };
  db.clubNeeds.push(need);
  db.posts.push({ id: uid(), userId: u.id, type: "club_need", text: `${club.name} recherche ${need.role}`, image: null, activityId: null, needId: need.id, source: "vestia", createdAt: nowIso() });
  saveDb();
  return json(res, 201, { need });
}
