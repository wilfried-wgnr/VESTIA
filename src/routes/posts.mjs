import { db, saveDb } from "../db.mjs";
import { json, readBody, withUser } from "../http.mjs";
import { makePost } from "../models.mjs";
import { cleanTrackpoints, computeDerived, httpError, nowIso, numOrNull, parseImage, posNum, toIsoDate, uid } from "../utils.mjs";
import { shapeComment, shapePost } from "../views.mjs";

function findPost(id) {
  const post = db.posts.find(p => p.id === id);
  if (!post) throw httpError(404, "Introuvable.");
  return post;
}

function feed({ res, url, user }) {
  const radius = Number(url.searchParams.get("radius")) || user.radiusKm || 50;
  let sport = user.role === "admin" ? url.searchParams.get("sport") || "" : user.sport || "";
  if (sport === "Multi-sport") sport = "";
  let posts = db.posts.map(p => shapePost(p, user));
  if (sport) posts = posts.filter(p => p.sport === sport || p.sport === "Multi-sport" || p.author.sport === sport);
  if (user.role !== "admin") posts = posts.filter(p => p.distanceKm <= radius);
  posts.sort((a, b) => b.relevance - a.relevance);
  return json(res, 200, { posts: posts.slice(0, 60), radius, sport: sport || "tous" });
}

async function createPost({ req, res, user }) {
  const b = await readBody(req);
  const text = String(b.text || "").trim(), image = parseImage(b.image);
  if (!text && !image) return json(res, 400, { error: "Post vide." });
  const post = makePost({ userId: user.id, text, image });
  db.posts.push(post); saveDb();
  return json(res, 201, { post: shapePost(post, user) });
}

async function importActivity({ req, res, user }) {
  const b = await readBody(req);
  const image = parseImage(b.image);
  const a = {
    id: uid(), userId: user.id, clubId: user.clubId || null, externalId: b.externalId ? String(b.externalId) : null, source: b.source === "gpx" ? "gpx" : "vestia",
    sport: String(b.sport || user.sport || "Multi-sport"), title: String(b.title || "Activité"), description: String(b.description || ""), locationName: String(b.locationName || user.city || ""),
    lat: numOrNull(b.lat), lng: numOrNull(b.lng), date: toIsoDate(b.date),
    distanceKm: posNum(b.distanceKm), movingMinutes: posNum(b.movingMinutes), elapsedMinutes: posNum(b.elapsedMinutes || b.movingMinutes), elevationGain: posNum(b.elevationGain),
    avgHr: numOrNull(b.avgHr), maxHr: numOrNull(b.maxHr), avgPower: numOrNull(b.avgPower), calories: numOrNull(b.calories), performanceScore: Math.min(99, posNum(b.performanceScore)),
    trackpoints: cleanTrackpoints(b.trackpoints), metrics: Array.isArray(b.metrics) ? b.metrics.slice(0, 20).map(String) : [], createdAt: nowIso()
  };
  computeDerived(a);
  if (!a.performanceScore) a.performanceScore = Math.max(20, Math.min(99, Math.round(50 + a.distanceKm * 2 + a.elevationGain / 50)));
  const post = makePost({ userId: user.id, type: "activity", text: String(b.text || a.title), image, activityId: a.id, source: a.source, createdAt: a.date });
  db.activities.push(a); db.posts.push(post); saveDb();
  return json(res, 201, { activity: a, post: shapePost(post, user) });
}

async function react({ req, res, params, user }) {
  const post = findPost(params.id), b = await readBody(req);
  const type = b.type === "kudos" ? "kudos" : "like";
  const existing = db.reactions.find(r => r.postId === post.id && r.userId === user.id);
  if (!existing) db.reactions.push({ id: uid(), postId: post.id, userId: user.id, type, createdAt: nowIso() });
  else if (existing.type === type) db.reactions = db.reactions.filter(r => r !== existing);
  else existing.type = type;
  saveDb();
  return json(res, 200, { ok: true });
}

function toggleSave({ res, params, user }) {
  const post = findPost(params.id);
  const existing = db.saves.find(s => s.postId === post.id && s.userId === user.id);
  if (existing) db.saves = db.saves.filter(s => s !== existing);
  else db.saves.push({ id: uid(), postId: post.id, userId: user.id, createdAt: nowIso() });
  saveDb();
  return json(res, 200, { ok: true });
}

async function report({ req, res, params, user }) {
  const post = findPost(params.id), b = await readBody(req);
  db.reports.push({ id: uid(), postId: post.id, userId: user.id, reason: String(b.reason || "Autre"), details: String(b.details || ""), createdAt: nowIso() });
  saveDb();
  return json(res, 200, { ok: true });
}

async function comment({ req, res, params, user }) {
  const post = findPost(params.id), b = await readBody(req);
  const text = String(b.text || "").trim();
  if (!text) return json(res, 400, { error: "Vide." });
  const c = { id: uid(), postId: post.id, userId: user.id, text, createdAt: nowIso() };
  db.comments.push(c); saveDb();
  return json(res, 201, { comment: shapeComment(c) });
}

export const postRoutes = [
  ["GET", "/api/feed", withUser(feed)],
  ["POST", "/api/posts", withUser(createPost)],
  ["POST", "/api/activities/import", withUser(importActivity)],
  ["POST", "/api/posts/:id/reactions", withUser(react)],
  ["POST", "/api/posts/:id/save", withUser(toggleSave)],
  ["POST", "/api/posts/:id/report", withUser(report)],
  ["POST", "/api/posts/:id/comments", withUser(comment)]
];
