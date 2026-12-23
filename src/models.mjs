import { DEFAULT_PRIVACY_ZONE } from "./config.mjs";
import { uid, nowIso } from "./utils.mjs";

// Valeurs par défaut communes à tous les comptes.
export function makeUser(fields) {
  return {
    id: uid(), email: "", passwordHash: null, name: "", role: "athlete", sport: "Multi-sport",
    headline: "", bio: "", city: "", lat: null, lng: null, radiusKm: 50,
    privacyZoneM: DEFAULT_PRIVACY_ZONE,
    provider: null, providerId: null, clubId: null, avatar: null,
    stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null,
    createdAt: nowIso(), consent: true, consentAt: nowIso(),
    ...fields
  };
}

export function makePost(fields) {
  return { id: uid(), userId: null, type: "text", text: "", image: null, activityId: null, needId: null, source: "vestia", createdAt: nowIso(), ...fields };
}
