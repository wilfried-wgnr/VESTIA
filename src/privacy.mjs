import { DEFAULT_PRIVACY_ZONE } from "./config.mjs";
import { keyedDigest } from "./crypto.mjs";
import { distanceKm, rawDistanceKm } from "./utils.mjs";

const METERS_PER_DEGREE = 111_320;

// Le cercle masqué est décalé, sinon son centre désignerait exactement le domicile.
// Le décalage est fixe par compte : comparer plusieurs sorties ne permet pas de le compenser.
function shiftedCenter(point, zone, userId) {
  const digest = keyedDigest(`zone:${userId}`);
  const angle = digest.readUInt32BE(0) / 2 ** 32 * 2 * Math.PI;
  const shift = digest.readUInt32BE(4) / 2 ** 32 * zone * 0.5;
  return {
    lat: point[0] + shift * Math.cos(angle) / METERS_PER_DEGREE,
    lng: point[1] + shift * Math.sin(angle) / (METERS_PER_DEGREE * Math.max(0.01, Math.cos(point[0] * Math.PI / 180)))
  };
}

// Rayon de 1,5 x zone et décalage de 0,5 x zone au plus :
// tout point situé à moins de « zone » mètres du départ ou de l'arrivée est donc retiré.
export function maskTrack(points, zone, userId) {
  if (!zone || points.length === 0) return points;
  const centers = [points[0], points[points.length - 1]].map(p => shiftedCenter(p, zone, userId));
  const visible = points.filter(([lat, lng]) => centers.every(c => rawDistanceKm(c, { lat, lng }) * 1000 > zone * 1.5));
  return visible.length >= 2 ? visible : [];
}

// Version d'une activité visible par `viewer`. Seul son auteur voit la trace complète.
export function activityFor(activity, owner, viewer) {
  if (!activity || viewer?.id === activity.userId) return activity;
  const { externalId, ...shared } = activity;
  const zone = owner?.privacyZoneM ?? DEFAULT_PRIVACY_ZONE;
  if (!zone) return shared;
  return { ...shared, lat: null, lng: null, trackpoints: maskTrack(activity.trackpoints || [], zone, activity.userId) };
}

// Distance arrondie au kilomètre, depuis une position approximative, pour ne pas révéler le point de départ.
export function approximateDistanceKm(viewer, place) {
  if (!place || place.lat == null || place.lng == null) return 0;
  const coarse = v => Math.round(v * 100) / 100;
  return Math.round(distanceKm(viewer, { lat: coarse(place.lat), lng: coarse(place.lng) }));
}
