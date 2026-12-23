// Mise en forme des données envoyées au navigateur.
import { db } from "./db.mjs";
import { distanceKm } from "./utils.mjs";
import { computeDerived } from "./models.mjs";
import { maskRadius, maskActivity, approximatePosition } from "./privacy.mjs";

// Les jetons Strava et l'empreinte du mot de passe ne quittent jamais le serveur.
export function sanitize(u) {
  const { passwordHash, stravaRefreshToken, ...r } = u;
  r.stravaAccessToken = Boolean(u.stravaAccessToken);
  r.hasPassword = Boolean(passwordHash);
  return r;
}
function clubName(u) { return db.clubs.find(x => x.id === u.clubId)?.name || null; }
export function adminUser(u) { return { ...sanitize(u), clubName: clubName(u) }; }
export function publicUser(u) {
  if (!u) return { id: null, name: "Supprimé", role: "", sport: "", headline: "", bio: "", city: "", avatar: null, clubId: null, clubName: null };
  return { id: u.id, name: u.name, role: u.role, sport: u.sport, headline: u.headline || "", bio: u.bio || "", city: u.city || "", avatar: u.avatar || null, clubId: u.clubId || null, clubName: clubName(u) };
}
export function shapeComment(c) { return { id: c.id, text: c.text, createdAt: c.createdAt, author: publicUser(db.users.find(u => u.id === c.userId)) }; }

// Une publication se supprime par son auteur ou par un admin.
export function canDeletePost(post, user) { return Boolean(user) && (user.role === "admin" || user.id === post.userId); }

function postRelevance(post, act, need, dist, reactionCount, commentCount) {
  const age = (Date.now() - new Date(post.createdAt).getTime()) / 86400000;
  const recency = age <= 1 ? 100 : age <= 7 ? 80 : age <= 30 ? 50 : 20;
  const engagement = Math.min(100, reactionCount * 8 + commentCount * 12);
  const performance = act ? act.performanceScore || 60 : need ? 70 : 50;
  // Distance inconnue : valeur neutre.
  const proximity = dist == null ? 50 : dist <= 0.2 ? 100 : Math.max(0, 100 - dist);
  return Math.round(performance * .4 + proximity * .25 + recency * .2 + engagement * .15);
}

// Distance entre le lecteur et la publication, ou null si une position manque.
function postDistance(cur, activity, radius, club, author) {
  if (!cur) return null;
  if (activity && activity.lat != null && activity.lng != null) {
    if (!radius) return distanceKm(cur, activity);
    const d = distanceKm(cur, approximatePosition(activity));
    return d == null ? null : Math.round(d);
  }
  return distanceKm(cur, club && club.lat != null ? club : author);
}

export function shapePost(post, cur) {
  const author = db.users.find(u => u.id === post.userId);
  const activity = post.activityId ? db.activities.find(a => a.id === post.activityId) : null;
  if (activity) computeDerived(activity);
  const need = post.needId ? db.clubNeeds.find(n => n.id === post.needId) : null;
  const club = need ? db.clubs.find(c => c.id === need.clubId) : null;
  const reactions = db.reactions.filter(r => r.postId === post.id);
  const comments = db.comments.filter(c => c.postId === post.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const saved = cur ? db.saves.some(s => s.postId === post.id && s.userId === cur.id) : false;
  const mine = cur ? reactions.find(r => r.userId === cur.id) : null;

  const radius = activity ? maskRadius(activity, author, cur) : 0;
  const distance = postDistance(cur, activity, radius, club, author);

  return {
    ...post,
    author: publicUser(author),
    activity: activity ? maskActivity(activity, radius) : activity,
    need, club,
    sport: activity ? activity.sport : club ? club.sport : author?.sport || "",
    distanceKm: distance,
    relevance: postRelevance(post, activity, need, distance, reactions.length, comments.length),
    counts: { like: reactions.filter(r => r.type === "like").length, kudos: reactions.filter(r => r.type === "kudos").length, total: reactions.length },
    comments: comments.map(shapeComment),
    currentUser: { liked: mine?.type === "like", kudoed: mine?.type === "kudos", saved, canDelete: canDeletePost(post, cur) }
  };
}

export function computeUserStats(userId) {
  const acts = db.activities.filter(a => a.userId === userId), posts = db.posts.filter(p => p.userId === userId);
  const postIds = new Set(posts.map(p => p.id)), reactions = db.reactions.filter(r => postIds.has(r.postId));
  const sum = (list, k) => list.reduce((s, a) => s + (a[k] || 0), 0);
  const avg = (list, k, digits) => { const v = list.filter(a => a[k]); return v.length ? Number((sum(v, k) / v.length).toFixed(digits)) : null; };
  const totals = list => ({
    activities: list.length,
    timeMinutes: sum(list, "movingMinutes"),
    distanceKm: Number(sum(list, "distanceKm").toFixed(1)),
    elevationGain: Math.round(sum(list, "elevationGain")),
    calories: sum(list, "calories"),
    bestScore: list.reduce((m, a) => Math.max(m, a.performanceScore || 0), 0)
  });
  const bySport = new Map();
  acts.forEach(a => { const s = a.sport || "Autre"; if (!bySport.has(s)) bySport.set(s, []); bySport.get(s).push(a); });
  return {
    global: { ...totals(acts), posts: posts.length, likes: reactions.filter(r => r.type === "like").length, kudos: reactions.filter(r => r.type === "kudos").length },
    bySport: [...bySport].map(([sport, list]) => ({ sport, ...totals(list), avgSpeed: avg(list, "avgSpeed", 1), avgHr: avg(list, "avgHr", 0), avgPower: avg(list, "avgPower", 0) }))
  };
}
