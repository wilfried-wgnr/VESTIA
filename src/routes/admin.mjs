// Administration : liste et création de comptes.
import { uid, nowIso } from "../utils.mjs";
import { hashPassword } from "../security.mjs";
import { newUser } from "../models.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, getSessionUser } from "../http.mjs";
import { adminUser } from "../shape.mjs";

export async function adminRoutes({ req, res, method, p }) {
  if (p !== "/api/admin/users" || !["GET", "POST"].includes(method)) return false;
  if (getSessionUser(req)?.role !== "admin") return json(res, 403, { error: "Admin uniquement." });
  if (method === "GET") return json(res, 200, { users: db.users.map(adminUser) });

  const b = await readBody(req);
  const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
  if (!email) return json(res, 400, { error: "Email requis." });
  if (pw.length < 8) return json(res, 400, { error: "Mot de passe requis (8 caractères minimum)." });
  if (db.users.some(x => x.email === email)) return json(res, 409, { error: "Email déjà utilisé." });

  const sport = String(b.sport || "Multi-sport"), city = String(b.city || "");
  const role = ["athlete", "coach", "recruiter", "brand", "admin"].includes(b.role) ? b.role : "athlete";
  const u = newUser({ email, passwordHash: hashPassword(pw), name: String(b.name || "Simulation"), role, sport, headline: String(b.headline || ""), bio: String(b.bio || ""), city });
  if (b.clubName) {
    const club = { id: uid(), name: String(b.clubName), sport, city, lat: null, lng: null, adminId: u.id, createdAt: nowIso() };
    db.clubs.push(club);
    u.clubId = club.id;
  }
  db.users.push(u);
  saveDb();
  return json(res, 201, { user: adminUser(u) });
}
