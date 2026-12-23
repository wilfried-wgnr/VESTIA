import { hashPassword } from "../crypto.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, withAdmin, withUser } from "../http.mjs";
import { makeUser } from "../models.mjs";
import { nowIso, uid } from "../utils.mjs";
import { adminUser, computeUserStats, publicUser, shapePost } from "../views.mjs";

function listUsers({ res, url }) {
  const role = url.searchParams.get("role"), sport = url.searchParams.get("sport");
  let users = db.users.map(publicUser);
  if (role) users = users.filter(u => u.role === role);
  if (sport && sport !== "Multi-sport") users = users.filter(u => u.sport === sport);
  return json(res, 200, { users });
}

function getProfile({ res, params, user }) {
  const target = db.users.find(u => u.id === params.id);
  if (!target) return json(res, 404, { error: "Introuvable." });
  const isSelf = target.id === user.id;
  const posts = db.posts.filter(p => p.userId === target.id).map(p => shapePost(p, user)).sort((a, b) => b.relevance - a.relevance);
  const savedPosts = isSelf ? db.saves.filter(s => s.userId === user.id).map(s => db.posts.find(p => p.id === s.postId)).filter(Boolean).map(p => shapePost(p, user)) : [];
  return json(res, 200, { user: publicUser(target), isSelf, stats: computeUserStats(target.id), posts, savedPosts });
}

async function adminCreateUser({ req, res }) {
  const b = await readBody(req);
  const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
  if (!email) return json(res, 400, { error: "Email requis." });
  if (pw.length < 8) return json(res, 400, { error: "Mot de passe requis (8 caractères minimum)." });
  if (db.users.some(u => u.email === email)) return json(res, 409, { error: "Email déjà utilisé." });
  const user = makeUser({ email, passwordHash: hashPassword(pw), name: String(b.name || "Simulation"), role: ["athlete", "coach", "recruiter", "brand", "admin"].includes(b.role) ? b.role : "athlete", sport: String(b.sport || "Multi-sport"), headline: String(b.headline || ""), bio: String(b.bio || ""), city: String(b.city || "") });
  if (b.clubName) {
    const club = { id: uid(), name: String(b.clubName), sport: user.sport, city: user.city, lat: null, lng: null, adminId: user.id, createdAt: nowIso() };
    db.clubs.push(club); user.clubId = club.id;
  }
  db.users.push(user); saveDb();
  return json(res, 201, { user: adminUser(user) });
}

export const userRoutes = [
  ["GET", "/api/users", withUser(listUsers)],
  ["GET", "/api/users/:id", withUser(getProfile)],
  ["GET", "/api/admin/users", withAdmin(({ res }) => json(res, 200, { users: db.users.map(adminUser) }))],
  ["POST", "/api/admin/users", withAdmin(adminCreateUser)]
];
