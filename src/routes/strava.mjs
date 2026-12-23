// Liaison d'un compte Strava, import et déconnexion.
import { STRAVA_CLIENT_ID, STRAVA_REDIRECT_URI, OAUTH_TTL } from "../config.mjs";
import { uid, nowIso } from "../utils.mjs";
import { encryptText } from "../security.mjs";
import { db, saveDb } from "../db.mjs";
import { json, redirect, getSessionUser, requireUser } from "../http.mjs";
import { stravaTokenReq, pullStrava, revokeStrava } from "../strava.mjs";

const isExpired = s => Date.now() - Date.parse(s.createdAt) > OAUTH_TTL * 1000;

export async function stravaRoutes({ req, res, url, method, p }) {
  if (p === "/api/strava/oauth/start" && method === "GET") {
    const u = getSessionUser(req);
    if (!u) return redirect(res, "/");
    if (!STRAVA_CLIENT_ID) return redirect(res, "/?strava_error=config");
    // L'interface demande l'accord avant d'envoyer consent=1 (publication et fréquence cardiaque).
    if (url.searchParams.get("consent") !== "1") return redirect(res, "/?strava_error=consent");
    u.stravaConsentAt = nowIso();
    const state = uid();
    db.oauthStates = db.oauthStates.filter(s => !isExpired(s));
    db.oauthStates.push({ state, userId: u.id, provider: "strava", createdAt: nowIso() });
    saveDb();
    const params = new URLSearchParams({ client_id: STRAVA_CLIENT_ID, redirect_uri: STRAVA_REDIRECT_URI, response_type: "code", scope: "read,activity:read_all", approval_prompt: "auto", state });
    return redirect(res, `https://www.strava.com/oauth/authorize?${params}`);
  }

  if (p === "/api/strava/oauth/callback" && method === "GET") {
    const state = url.searchParams.get("state");
    const saved = db.oauthStates.find(s => s.state === state);
    if (saved) { db.oauthStates = db.oauthStates.filter(s => s !== saved); saveDb(); }
    const u = getSessionUser(req);
    // Le retour doit venir du navigateur de l'utilisateur qui a lancé la connexion.
    if (!u || !saved || saved.userId !== u.id || isExpired(saved)) return redirect(res, "/?strava_error=state");
    if (url.searchParams.get("error")) return redirect(res, "/?strava_error=denied");
    try {
      const tr = await stravaTokenReq({ code: url.searchParams.get("code") || "", grant_type: "authorization_code" });
      u.stravaAccessToken = encryptText(tr.access_token);
      if (tr.refresh_token) u.stravaRefreshToken = encryptText(tr.refresh_token);
      u.stravaTokenExpiresAt = tr.expires_at || null;
      u.stravaAthleteId = tr.athlete?.id || null;
      u.stravaConnected = true;
      saveDb();
      await pullStrava(u);
      return redirect(res, "/?strava=connected");
    } catch (e) {
      console.error("Connexion Strava :", e.message);
      return redirect(res, "/?strava_error=token");
    }
  }

  if (p === "/api/strava/pull" && method === "POST") {
    const u = requireUser(req);
    try { return json(res, 200, { imported: await pullStrava(u) }); }
    catch (e) { console.error("Import Strava :", e.message); return json(res, 500, { error: "Erreur Strava." }); }
  }

  if (p === "/api/strava/disconnect" && method === "POST") {
    const u = requireUser(req);
    await revokeStrava(u);
    Object.assign(u, { stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null, stravaConsentAt: null });
    saveDb();
    return json(res, 200, { ok: true });
  }
  return false;
}
