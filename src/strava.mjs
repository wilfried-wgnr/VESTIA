// Échanges avec l'API Strava : jetons, import des activités, révocation.
import { STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET } from "./config.mjs";
import { uid, nowIso, numOrNull, cleanTrackpoints } from "./utils.mjs";
import { encryptText, decryptText } from "./security.mjs";
import { computeDerived } from "./models.mjs";
import { db, saveDb } from "./db.mjs";

const SPORTS = { Run: "Course à pied", TrailRun: "Course à pied", Ride: "Cyclisme", GravelRide: "Cyclisme", MountainBikeRide: "Cyclisme", Swim: "Natation", Walk: "Marche", Hike: "Randonnée", Workout: "Entraînement", WeightTraining: "Renforcement", Climbing: "Escalade", Tennis: "Tennis", Soccer: "Football", Basketball: "Basket-ball" };

function decodePolyline(e) {
  const pts = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let b, shift = 0, result = 0;
    do { b = e.charCodeAt(i++) - 63; result |= (b & 31) << shift; shift += 5; } while (b >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < e.length) { lat += next(); lng += next(); pts.push([lat / 1e5, lng / 1e5]); }
  return pts;
}

export async function stravaTokenReq(params) {
  const res = await fetch("https://www.strava.com/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: STRAVA_CLIENT_ID, client_secret: STRAVA_CLIENT_SECRET, ...params }), signal: AbortSignal.timeout(10000) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.message || "Strava OAuth error");
  return d;
}
async function stravaApi(pathname, token) {
  const res = await fetch(`https://www.strava.com${pathname}`, { headers: { Authorization: `Bearer ${token}` } });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.message || "Strava API error");
  return d;
}

// Jeton d'accès valide, renouvelé si besoin ; null si le compte n'est pas relié.
async function getAccessToken(user) {
  const token = decryptText(user.stravaAccessToken);
  if (!token) return null;
  if (!user.stravaTokenExpiresAt || Math.floor(Date.now() / 1000) <= user.stravaTokenExpiresAt - 120) return token;
  const refresh = decryptText(user.stravaRefreshToken);
  if (!refresh) return null;
  const ref = await stravaTokenReq({ refresh_token: refresh, grant_type: "refresh_token" });
  user.stravaAccessToken = encryptText(ref.access_token);
  if (ref.refresh_token) user.stravaRefreshToken = encryptText(ref.refresh_token);
  user.stravaTokenExpiresAt = ref.expires_at || null;
  saveDb();
  return ref.access_token;
}

export async function pullStrava(user) {
  const token = await getAccessToken(user);
  if (!token) return 0;
  const acts = await stravaApi("/api/v3/athlete/activities?per_page=50", token);
  // Le compte a pu être supprimé pendant l'appel à Strava.
  if (!Array.isArray(acts) || !db.users.includes(user)) return 0;
  // Activités supprimées de VESTIA : elles ne doivent pas revenir au prochain import.
  const hidden = new Set(user.stravaHiddenIds || []);
  let imported = 0;
  for (const s of acts) {
    const externalId = String(s.id);
    if (hidden.has(externalId) || db.activities.some(a => a.externalId === externalId && a.userId === user.id)) continue;
    const start = Array.isArray(s.start_latlng) ? s.start_latlng : [];
    const km = Number(((s.distance || 0) / 1000).toFixed(2)), elevation = Math.round(s.total_elevation_gain || 0);
    const type = s.sport_type || s.type;
    const a = {
      id: uid(), userId: user.id, clubId: user.clubId || null, externalId, source: "strava",
      sport: SPORTS[type] || type || "Multi-sport", title: s.name || "Strava", description: s.description || "",
      locationName: s.location_city || user.city || "", lat: numOrNull(start[0]), lng: numOrNull(start[1]), date: s.start_date || nowIso(),
      distanceKm: km, movingMinutes: Math.round((s.moving_time || 0) / 60), elapsedMinutes: Math.round((s.elapsed_time || 0) / 60), elevationGain: elevation,
      avgHr: numOrNull(s.average_heartrate), maxHr: numOrNull(s.max_heartrate), avgPower: numOrNull(s.average_watts), calories: numOrNull(s.calories),
      performanceScore: Math.min(99, Math.round(50 + km * 2 + elevation / 30)),
      trackpoints: s.map?.summary_polyline ? cleanTrackpoints(decodePolyline(s.map.summary_polyline)) : [], metrics: [], createdAt: nowIso()
    };
    computeDerived(a);
    db.activities.push(a);
    db.posts.push({ id: uid(), userId: user.id, type: "activity", text: a.title, image: null, activityId: a.id, needId: null, source: "strava", createdAt: a.date });
    imported++;
  }
  saveDb();
  return imported;
}

// Retire l'accès de VESTIA côté Strava. Un échec ne bloque pas la déconnexion locale.
export async function revokeStrava(user) {
  try {
    const token = await getAccessToken(user);
    if (!token) return;
    const res = await fetch("https://www.strava.com/oauth/deauthorize", { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`réponse ${res.status}`);
  } catch (e) { console.error("Révocation Strava :", e.message); }
}
