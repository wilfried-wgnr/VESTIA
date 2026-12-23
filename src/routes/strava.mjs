import { OAUTH_TTL, STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_REDIRECT_URI } from "../config.mjs";
import { decryptText, encryptText } from "../crypto.mjs";
import { db, saveDb } from "../db.mjs";
import { getSessionUser, json, redirect, withUser } from "../http.mjs";
import { makePost } from "../models.mjs";
import { computeDerived, nowIso, numOrNull, uid } from "../utils.mjs";

const SPORTS = { Run: "Course à pied", TrailRun: "Course à pied", Ride: "Cyclisme", GravelRide: "Cyclisme", MountainBikeRide: "Cyclisme", Swim: "Natation", Walk: "Marche", Hike: "Randonnée", Workout: "Entraînement", WeightTraining: "Renforcement", Climbing: "Escalade", Tennis: "Tennis", Soccer: "Football", Basketball: "Basket-ball" };

function decodePolyline(e) {
  const pts = []; let i = 0, lat = 0, lng = 0;
  const next = () => { let b, s = 0, r = 0; do { b = e.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < e.length) { lat += next(); lng += next(); pts.push([lat / 1e5, lng / 1e5]); }
  return pts;
}

async function tokenRequest(params) {
  const res = await fetch("https://www.strava.com/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: STRAVA_CLIENT_ID, client_secret: STRAVA_CLIENT_SECRET, ...params }), signal: AbortSignal.timeout(10_000) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.message || "Strava OAuth error");
  return d;
}
function storeTokens(user, t) {
  user.stravaAccessToken = encryptText(t.access_token);
  if (t.refresh_token) user.stravaRefreshToken = encryptText(t.refresh_token);
  user.stravaTokenExpiresAt = t.expires_at || null;
}
// Jeton d'accès valide, renouvelé si besoin ; null si Strava n'est pas connecté.
async function getAccessToken(user) {
  const token = decryptText(user.stravaAccessToken);
  if (!token) return null;
  if (!user.stravaTokenExpiresAt || Math.floor(Date.now() / 1000) <= user.stravaTokenExpiresAt - 120) return token;
  const refresh = decryptText(user.stravaRefreshToken);
  if (!refresh) return null;
  const t = await tokenRequest({ refresh_token: refresh, grant_type: "refresh_token" });
  storeTokens(user, t); saveDb();
  return t.access_token;
}

// Retire l'autorisation côté Strava. Un échec ne doit pas empêcher la déconnexion ni la suppression du compte.
export async function revokeStrava(user) {
  if (!user.stravaAccessToken) return;
  try {
    const token = await getAccessToken(user);
    if (!token) return;
    const r = await fetch("https://www.strava.com/oauth/deauthorize", { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`réponse ${r.status}`);
  } catch (e) { console.error("Révocation Strava :", e.message); }
}

async function importActivities(user) {
  const token = await getAccessToken(user);
  if (!token) return 0;
  const res = await fetch("https://www.strava.com/api/v3/athlete/activities?per_page=50", { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  const list = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(list.message || "Strava API error");
  if (!Array.isArray(list)) return 0;
  let imported = 0;
  for (const s of list) {
    // Une activité privée sur Strava ne doit pas devenir visible sur VESTIA.
    if (s.private || s.visibility === "only_me") continue;
    const externalId = String(s.id);
    if (db.activities.some(a => a.externalId === externalId && a.userId === user.id)) continue;
    const start = Array.isArray(s.start_latlng) ? s.start_latlng : [];
    const distance = Number(((s.distance || 0) / 1000).toFixed(2)), climb = Math.round(s.total_elevation_gain || 0), kind = s.sport_type || s.type;
    const a = {
      id: uid(), userId: user.id, clubId: user.clubId || null, externalId, source: "strava", sport: SPORTS[kind] || kind || "Multi-sport",
      title: s.name || "Strava", description: s.description || "", locationName: s.location_city || user.city || "", lat: numOrNull(start[0]), lng: numOrNull(start[1]), date: s.start_date || nowIso(),
      distanceKm: distance, movingMinutes: Math.round((s.moving_time || 0) / 60), elapsedMinutes: Math.round((s.elapsed_time || 0) / 60), elevationGain: climb,
      avgHr: numOrNull(s.average_heartrate), maxHr: numOrNull(s.max_heartrate), avgPower: numOrNull(s.average_watts), calories: numOrNull(s.calories),
      performanceScore: Math.min(99, Math.round(50 + distance * 2 + climb / 30)), trackpoints: decodePolyline(s.map?.summary_polyline || "").slice(0, 700), metrics: [], createdAt: nowIso()
    };
    computeDerived(a);
    db.activities.push(a);
    db.posts.push(makePost({ userId: user.id, type: "activity", text: a.title, activityId: a.id, source: "strava", createdAt: a.date }));
    imported++;
  }
  saveDb();
  return imported;
}

function start({ req, res }) {
  const user = getSessionUser(req);
  if (!user) return redirect(res, "/");
  if (!STRAVA_CLIENT_ID) return redirect(res, "/?strava_error=config");
  const state = uid();
  db.oauthStates = db.oauthStates.filter(s => Date.now() - Date.parse(s.createdAt) < OAUTH_TTL * 1000);
  db.oauthStates.push({ state, userId: user.id, provider: "strava", createdAt: nowIso() });
  saveDb();
  // activity:read ne donne pas accès aux activités « Vous uniquement ».
  const params = new URLSearchParams({ client_id: STRAVA_CLIENT_ID, redirect_uri: STRAVA_REDIRECT_URI, response_type: "code", scope: "read,activity:read", approval_prompt: "auto", state });
  return redirect(res, `https://www.strava.com/oauth/authorize?${params}`);
}

async function callback({ req, res, url }) {
  const state = url.searchParams.get("state"), pending = db.oauthStates.find(s => s.state === state);
  if (pending) { db.oauthStates = db.oauthStates.filter(s => s !== pending); saveDb(); }
  const user = getSessionUser(req);
  // Le retour doit venir du navigateur de l'utilisateur qui a lancé la connexion.
  if (!user || !pending || pending.userId !== user.id || Date.now() - Date.parse(pending.createdAt) > OAUTH_TTL * 1000) return redirect(res, "/?strava_error=state");
  if (url.searchParams.get("error")) return redirect(res, "/?strava_error=denied");
  try {
    const t = await tokenRequest({ code: url.searchParams.get("code") || "", grant_type: "authorization_code" });
    storeTokens(user, t);
    user.stravaAthleteId = t.athlete?.id || null; user.stravaConnected = true; saveDb();
    await importActivities(user);
    return redirect(res, "/?strava=connected");
  } catch (e) { console.error("Connexion Strava :", e.message); return redirect(res, "/?strava_error=token"); }
}

async function pull({ res, user }) {
  try { return json(res, 200, { imported: await importActivities(user) }); }
  catch (e) { console.error("Import Strava :", e.message); return json(res, 500, { error: "Erreur Strava." }); }
}

async function disconnect({ res, user }) {
  await revokeStrava(user);
  Object.assign(user, { stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null });
  saveDb();
  return json(res, 200, { ok: true });
}

export const stravaRoutes = [
  ["GET", "/api/strava/oauth/start", start],
  ["GET", "/api/strava/oauth/callback", callback],
  ["POST", "/api/strava/pull", withUser(pull)],
  ["POST", "/api/strava/disconnect", withUser(disconnect)]
];
