// Fil d'actualité, publications, import d'activités, réactions et commentaires.
import { uid, nowIso, numOrNull, posNum, toIsoDate, parseImage, cleanTrackpoints, httpError } from "../utils.mjs";
import { computeDerived } from "../models.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, requireUser } from "../http.mjs";
import { shapePost, shapeComment, canDeletePost } from "../shape.mjs";

export async function postRoutes({ req, res, url, method, p, seg }) {
  if (p === "/api/feed" && method === "GET") return feed(req, res, url);
  if (p === "/api/posts" && method === "POST") return createPost(req, res);
  if (p === "/api/activities/import" && method === "POST") return importActivity(req, res);
  if (seg[1] === "posts" && seg.length === 3 && method === "DELETE") return deletePost(req, res, seg[2]);
  if (seg[1] === "posts" && seg[2] && seg.length === 4 && method === "POST") {
    // L'interface appelle /reactions ; /reaction reste accepté.
    if (seg[3] === "reactions" || seg[3] === "reaction") return react(req, res, seg[2]);
    if (seg[3] === "save") return toggleSave(req, res, seg[2]);
    if (seg[3] === "report") return report(req, res, seg[2]);
    if (seg[3] === "comments") return comment(req, res, seg[2]);
  }
  return false;
}

function findPost(id) {
  const post = db.posts.find(x => x.id === id);
  if (!post) throw httpError(404, "Publication introuvable.");
  return post;
}

function feed(req, res, url) {
  const u = requireUser(req);
  const radius = Number(url.searchParams.get("radius")) || u.radiusKm || 50;
  let sport = u.role === "admin" ? url.searchParams.get("sport") || "" : u.sport || "";
  if (sport === "Multi-sport") sport = "";
  let posts = db.posts.map(x => shapePost(x, u));
  if (sport) posts = posts.filter(x => x.sport === sport || x.sport === "Multi-sport" || x.author?.sport === sport);
  // Ses propres publications et celles dont la distance est inconnue restent visibles.
  if (u.role !== "admin") posts = posts.filter(x => x.userId === u.id || x.distanceKm == null || x.distanceKm <= radius);
  posts.sort((a, b) => b.relevance - a.relevance);
  return json(res, 200, { posts: posts.slice(0, 60), radius, sport: sport || "tous" });
}

async function createPost(req, res) {
  const u = requireUser(req), b = await readBody(req);
  const text = String(b.text || "").trim(), image = parseImage(b.image);
  if (!text && !image) return json(res, 400, { error: "Post vide." });
  const post = { id: uid(), userId: u.id, type: "text", text, image, activityId: null, needId: null, source: "vestia", createdAt: nowIso() };
  db.posts.push(post);
  saveDb();
  return json(res, 201, { post: shapePost(post, u) });
}

function deletePost(req, res, postId) {
  const u = requireUser(req), post = findPost(postId);
  if (!canDeletePost(post, u)) return json(res, 403, { error: "Tu ne peux supprimer que tes publications." });

  const activity = post.activityId ? db.activities.find(a => a.id === post.activityId) : null;
  if (activity) {
    // Sans cela, une activité Strava reviendrait au prochain import.
    const owner = db.users.find(x => x.id === activity.userId);
    if (owner && activity.source === "strava" && activity.externalId) owner.stravaHiddenIds = [...(owner.stravaHiddenIds || []), activity.externalId];
    db.activities = db.activities.filter(a => a !== activity);
  }
  if (post.needId) db.clubNeeds = db.clubNeeds.filter(n => n.id !== post.needId);
  db.posts = db.posts.filter(x => x !== post);
  ["comments", "reactions", "saves", "reports"].forEach(k => { db[k] = db[k].filter(x => x.postId !== postId); });
  saveDb();
  return json(res, 200, { ok: true });
}

async function importActivity(req, res) {
  const u = requireUser(req), b = await readBody(req);
  const image = parseImage(b.image);
  const a = {
    id: uid(), userId: u.id, clubId: u.clubId || null,
    externalId: b.externalId ? String(b.externalId) : null,
    source: b.source === "gpx" ? "gpx" : "vestia",
    sport: String(b.sport || u.sport || "Multi-sport"),
    title: String(b.title || "Activité"),
    description: String(b.description || ""),
    locationName: String(b.locationName || u.city || ""),
    lat: numOrNull(b.lat), lng: numOrNull(b.lng), date: toIsoDate(b.date),
    distanceKm: posNum(b.distanceKm), movingMinutes: posNum(b.movingMinutes),
    elapsedMinutes: posNum(b.elapsedMinutes || b.movingMinutes), elevationGain: posNum(b.elevationGain),
    avgHr: numOrNull(b.avgHr), maxHr: numOrNull(b.maxHr), avgPower: numOrNull(b.avgPower), calories: numOrNull(b.calories),
    performanceScore: Math.min(99, posNum(b.performanceScore)),
    trackpoints: cleanTrackpoints(b.trackpoints),
    metrics: Array.isArray(b.metrics) ? b.metrics.slice(0, 20).map(String) : [],
    createdAt: nowIso()
  };
  computeDerived(a);
  if (!a.performanceScore) a.performanceScore = Math.max(20, Math.min(99, Math.round(50 + a.distanceKm * 2 + a.elevationGain / 50)));
  // La publication date d'aujourd'hui ; la date de la sortie est celle de l'activité.
  const post = { id: uid(), userId: u.id, type: "activity", text: String(b.text || a.title), image, activityId: a.id, needId: null, source: a.source, createdAt: nowIso() };
  db.activities.push(a);
  db.posts.push(post);
  saveDb();
  return json(res, 201, { activity: a, post: shapePost(post, u) });
}

async function react(req, res, postId) {
  const u = requireUser(req), b = await readBody(req), type = b.type === "kudos" ? "kudos" : "like";
  findPost(postId);
  const existing = db.reactions.find(r => r.postId === postId && r.userId === u.id);
  if (!existing) db.reactions.push({ id: uid(), postId, userId: u.id, type, createdAt: nowIso() });
  else if (existing.type === type) db.reactions = db.reactions.filter(r => r !== existing);
  else existing.type = type;
  saveDb();
  return json(res, 200, { ok: true });
}

function toggleSave(req, res, postId) {
  const u = requireUser(req);
  findPost(postId);
  const existing = db.saves.find(s => s.postId === postId && s.userId === u.id);
  if (existing) db.saves = db.saves.filter(s => s !== existing);
  else db.saves.push({ id: uid(), postId, userId: u.id, createdAt: nowIso() });
  saveDb();
  return json(res, 200, { ok: true });
}

async function report(req, res, postId) {
  const u = requireUser(req), b = await readBody(req);
  findPost(postId);
  if (db.reports.some(r => r.postId === postId && r.userId === u.id && !r.resolvedAt)) return json(res, 409, { error: "Tu as déjà signalé cette publication." });
  db.reports.push({ id: uid(), postId, userId: u.id, reason: String(b.reason || "Autre"), details: String(b.details || ""), createdAt: nowIso() });
  saveDb();
  return json(res, 200, { ok: true });
}

async function comment(req, res, postId) {
  const u = requireUser(req), b = await readBody(req), text = String(b.text || "").trim();
  if (!text) return json(res, 400, { error: "Vide." });
  findPost(postId);
  const c = { id: uid(), postId, userId: u.id, text, createdAt: nowIso() };
  db.comments.push(c);
  saveDb();
  return json(res, 201, { comment: shapeComment(c) });
}
