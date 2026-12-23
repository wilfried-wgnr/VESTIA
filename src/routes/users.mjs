// Annuaire et profils publics.
import { db } from "../db.mjs";
import { json, requireUser } from "../http.mjs";
import { publicUser, shapePost, computeUserStats } from "../shape.mjs";

export async function userRoutes({ req, res, url, method, seg }) {
  if (seg[1] !== "users" || method !== "GET") return false;

  if (seg.length === 2) {
    requireUser(req);
    const role = url.searchParams.get("role"), sport = url.searchParams.get("sport");
    let users = db.users.map(publicUser);
    if (role) users = users.filter(x => x.role === role);
    if (sport && sport !== "Multi-sport") users = users.filter(x => x.sport === sport);
    return json(res, 200, { users });
  }

  if (seg.length === 3) {
    const u = requireUser(req);
    const target = db.users.find(x => x.id === seg[2]);
    if (!target) return json(res, 404, { error: "Introuvable." });
    const isSelf = u.id === target.id;
    const posts = db.posts.filter(x => x.userId === target.id).map(x => shapePost(x, u)).sort((a, b) => b.relevance - a.relevance);
    const savedPosts = isSelf ? db.saves.filter(s => s.userId === u.id).map(s => db.posts.find(x => x.id === s.postId)).filter(Boolean).map(x => shapePost(x, u)) : [];
    return json(res, 200, { user: publicUser(target), isSelf, stats: computeUserStats(target.id), posts, savedPosts });
  }
  return false;
}
