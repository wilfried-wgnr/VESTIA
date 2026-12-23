// Administration : comptes et signalements.
import { uid, nowIso } from "../utils.mjs";
import { hashPassword } from "../security.mjs";
import { newUser } from "../models.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, getSessionUser } from "../http.mjs";
import { adminUser } from "../shape.mjs";
import { locate } from "../geo.mjs";

export async function adminRoutes({ req, res, method, p, seg }) {
  if (seg[1] !== "admin") return false;
  if (getSessionUser(req)?.role !== "admin") return json(res, 403, { error: "Admin uniquement." });
  if (p === "/api/admin/users" && method === "GET") return json(res, 200, { users: db.users.map(adminUser) });
  if (p === "/api/admin/users" && method === "POST") return createUser(req, res);
  if (p === "/api/admin/reports" && method === "GET") return json(res, 200, { reports: openReports() });
  if (seg[2] === "reports" && seg.length === 5 && seg[4] === "resolve" && method === "POST") return resolveReport(res, seg[3]);
  return false;
}

// Signalements à traiter, du plus récent au plus ancien, avec la publication visée.
function openReports() {
  const nameOf = id => db.users.find(u => u.id === id)?.name || "Compte supprimé";
  return db.reports.filter(r => !r.resolvedAt).map(r => {
    const post = db.posts.find(x => x.id === r.postId);
    return post && {
      id: r.id, reason: r.reason, createdAt: r.createdAt, reporter: nameOf(r.userId),
      post: { id: post.id, text: post.text, image: post.image, authorId: post.userId, author: nameOf(post.userId) }
    };
  }).filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function resolveReport(res, id) {
  const report = db.reports.find(r => r.id === id);
  if (!report) return json(res, 404, { error: "Signalement introuvable." });
  report.resolvedAt = nowIso();
  saveDb();
  return json(res, 200, { ok: true });
}

async function createUser(req, res) {
  const b = await readBody(req);
  const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
  if (!email) return json(res, 400, { error: "Email requis." });
  if (pw.length < 8) return json(res, 400, { error: "Mot de passe requis (8 caractères minimum)." });
  if (db.users.some(x => x.email === email)) return json(res, 409, { error: "Email déjà utilisé." });

  const sport = String(b.sport || "Multi-sport"), city = String(b.city || "");
  const role = ["athlete", "coach", "recruiter", "brand", "admin"].includes(b.role) ? b.role : "athlete";
  const u = newUser({ email, passwordHash: hashPassword(pw), name: String(b.name || "Simulation"), role, sport, headline: String(b.headline || ""), bio: String(b.bio || ""), city });
  let club = null;
  if (b.clubName) {
    club = { id: uid(), name: String(b.clubName), sport, city, lat: null, lng: null, adminId: u.id, createdAt: nowIso() };
    db.clubs.push(club);
    u.clubId = club.id;
  }
  db.users.push(u);
  saveDb();
  await locate(u);
  if (club) { club.lat = u.lat; club.lng = u.lng; saveDb(); }
  return json(res, 201, { user: adminUser(u) });
}
