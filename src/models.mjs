// Forme des objets enregistrés en base.
import { DEFAULT_PRIVACY_RADIUS } from "./config.mjs";
import { uid, nowIso } from "./utils.mjs";

export function newUser(fields) {
  return {
    id: uid(), email: "", passwordHash: null, name: "", role: "athlete", sport: "Multi-sport",
    headline: "", bio: "", city: "", lat: null, lng: null, radiusKm: 50,
    provider: null, providerId: null, clubId: null, avatar: null,
    stravaConnected: false, stravaAccessToken: null, stravaRefreshToken: null, stravaTokenExpiresAt: null, stravaAthleteId: null,
    privacyRadiusM: DEFAULT_PRIVACY_RADIUS,
    createdAt: nowIso(), consent: true, consentAt: nowIso(),
    ...fields
  };
}

// Vitesse et allure, calculées à partir de la distance et du temps.
export function computeDerived(a) {
  if (a.distanceKm > 0 && a.movingMinutes > 0) {
    a.avgSpeed = Number((a.distanceKm / (a.movingMinutes / 60)).toFixed(1));
    a.pace = Number((a.movingMinutes / a.distanceKm).toFixed(2));
  } else {
    a.avgSpeed = a.avgSpeed || null;
    a.pace = a.pace || null;
  }
}
