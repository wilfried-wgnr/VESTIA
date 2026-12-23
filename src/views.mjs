import { db } from "./db.mjs";
import { activityFor, approximateDistanceKm } from "./privacy.mjs";
import { computeDerived, distanceKm } from "./utils.mjs";

function clubName(u) { return db.clubs.find(c => c.id === u.clubId)?.name || null; }

// Les jetons Strava ne quittent jamais le serveur : le client sait seulement s'il y en a un.
export function sanitize(u) {
  const { passwordHash, stravaRefreshToken, ...r } = u;
  r.stravaAccessToken = Boolean(u.stravaAccessToken);
  r.hasPassword = Boolean(passwordHash);
  return r;
}
export function publicUser(u) {
  if (!u) return { id: null, name: "Supprimé", role: "", sport: "", headline: "", bio: "", city: "", avatar: null, clubId: null, clubName: null };
  return { id: u.id, name: u.name, role: u.role, sport: u.sport, headline: u.headline || "", bio: u.bio || "", city: u.city || "", avatar: u.avatar || null, clubId: u.clubId || null, clubName: clubName(u) };
}
export function adminUser(u) { return { ...sanitize(u), clubName: clubName(u) }; }
export function shapeComment(c) { return { id: c.id, text: c.text, createdAt: c.createdAt, author: publicUser(db.users.find(u => u.id === c.userId)) }; }

function postRelevance(post, act, need, dist, rc, cc) {
  const age = (Date.now() - new Date(post.createdAt).getTime()) / 86400000;
  const rec = age <= 1 ? 100 : age <= 7 ? 80 : age <= 30 ? 50 : 20;
  const eng = Math.min(100, rc * 8 + cc * 12);
  const perf = act ? act.performanceScore || 60 : need ? 70 : 50;
  const prox = dist <= 0.2 ? 100 : Math.max(0, 100 - dist);
  return Math.round(perf * .4 + prox * .25 + rec * .2 + eng * .15);
}

export function shapePost(post, viewer) {
  const author = db.users.find(u => u.id === post.userId);
  const activity = post.activityId ? db.activities.find(a => a.id === post.activityId) : null;
  if (activity) computeDerived(activity);
  const need = post.needId ? db.clubNeeds.find(n => n.id === post.needId) : null;
  const club = need ? db.clubs.find(c => c.id === need.clubId) : null;
  const reactions = db.reactions.filter(r => r.postId === post.id);
  const comments = db.comments.filter(c => c.postId === post.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const mine = reactions.find(r => r.userId === viewer.id);

  let distance;
  if (need && club && club.lat != null) distance = distanceKm(viewer, club);
  else {
    const place = activity && activity.lat != null ? activity : author;
    distance = viewer.id === post.userId ? distanceKm(viewer, place) : approximateDistanceKm(viewer, place);
  }

  return {
    ...post,
    author: publicUser(author),
    activity: activityFor(activity, author, viewer),
    need, club,
    sport: activity ? activity.sport : club ? club.sport : author?.sport || "",
    distanceKm: distance,
    relevance: postRelevance(post, activity, need, distance, reactions.length, comments.length),
    counts: { like: reactions.filter(r => r.type === "like").length, kudos: reactions.filter(r => r.type === "kudos").length, total: reactions.length },
    comments: comments.map(shapeComment),
    currentUser: { liked: mine?.type === "like", kudoed: mine?.type === "kudos", saved: db.saves.some(s => s.postId === post.id && s.userId === viewer.id) }
  };
}

export function computeUserStats(userId) {
  const acts = db.activities.filter(a => a.userId === userId), posts = db.posts.filter(p => p.userId === userId);
  const postIds = new Set(posts.map(p => p.id)), reactions = db.reactions.filter(r => postIds.has(r.postId));
  const sum = (list, k) => list.reduce((s, a) => s + (a[k] || 0), 0);
  const best = list => list.reduce((m, a) => Math.max(m, a.performanceScore || 0), 0);
  const avg = (list, k, digits) => { const v = list.map(a => a[k]).filter(Boolean); return v.length ? Number((v.reduce((s, x) => s + x, 0) / v.length).toFixed(digits)) : null; };
  const totals = list => ({ activities: list.length, timeMinutes: sum(list, "movingMinutes"), distanceKm: Number(sum(list, "distanceKm").toFixed(1)), elevationGain: Math.round(sum(list, "elevationGain")), calories: sum(list, "calories"), bestScore: best(list) });

  const bySport = new Map();
  acts.forEach(a => { const s = a.sport || "Autre"; if (!bySport.has(s)) bySport.set(s, []); bySport.get(s).push(a); });
  return {
    global: { ...totals(acts), posts: posts.length, likes: reactions.filter(r => r.type === "like").length, kudos: reactions.filter(r => r.type === "kudos").length },
    bySport: [...bySport].map(([sport, list]) => ({ sport, ...totals(list), avgSpeed: avg(list, "avgSpeed", 1), avgHr: avg(list, "avgHr", 0), avgPower: avg(list, "avgPower", 0) }))
  };
}
