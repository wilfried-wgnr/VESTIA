// Clubs et annonces de besoins (arbitres, bénévoles...).
import { uid, nowIso, numOrNull, toIsoDate } from "../utils.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, requireUser } from "../http.mjs";

const NEED_ROLES = ["Arbitre", "Commissaire", "Bénévole buvette", "Bénévole snack", "Sécurité", "Logistique", "Autre"];

export async function clubRoutes({ req, res, method, seg }) {
  if (seg[1] !== "clubs") return false;

  if (seg.length === 2 && method === "POST") {
    const u = requireUser(req);
    if (!["coach", "admin", "recruiter"].includes(u.role)) return json(res, 403, { error: "Rôle insuffisant." });
    const b = await readBody(req);
    const club = { id: uid(), name: String(b.name || "Club"), sport: String(b.sport || "Multi-sport"), city: String(b.city || ""), lat: numOrNull(b.lat), lng: numOrNull(b.lng), adminId: u.id, createdAt: nowIso() };
    db.clubs.push(club);
    u.clubId = club.id;
    saveDb();
    return json(res, 201, { club });
  }

  const isRead = seg.length === 3 && method === "GET";
  const isNeed = seg.length === 4 && seg[3] === "needs" && method === "POST";
  if (!isRead && !isNeed) return false;

  const u = requireUser(req);
  const club = db.clubs.find(x => x.id === seg[2]);
  if (!club) return json(res, 404, { error: "Introuvable." });
  const isAdmin = u.role === "admin" || u.clubId === club.id;
  if (isRead) return json(res, 200, { club, needs: db.clubNeeds.filter(n => n.clubId === club.id), isAdmin });

  if (!isAdmin) return json(res, 403, { error: "Non admin." });
  const b = await readBody(req);
  const need = { id: uid(), clubId: club.id, title: String(b.title || "Besoin"), competition: String(b.competition || ""), role: NEED_ROLES.includes(b.role) ? b.role : "Autre", description: String(b.description || ""), date: toIsoDate(b.date), location: String(b.location || ""), status: "open", createdBy: u.id, createdAt: nowIso() };
  db.clubNeeds.push(need);
  db.posts.push({ id: uid(), userId: u.id, type: "club_need", text: `${club.name} recherche ${need.role}`, image: null, activityId: null, needId: need.id, source: "vestia", createdAt: nowIso() });
  saveDb();
  return json(res, 201, { need });
}
