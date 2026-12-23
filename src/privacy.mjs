// Zone de confidentialité : masque le départ et l'arrivée des activités aux autres utilisateurs.
// Le masquage se fait ici, côté serveur : les points retirés ne quittent jamais la base.
import { metersBetween } from "./utils.mjs";
import { secretDigest } from "./security.mjs";

const METERS_PER_DEGREE = 111320;

// Le cercle est décalé d'une distance secrète, propre à chaque utilisateur : sans cela,
// son centre (souvent le domicile) se déduirait en comparant plusieurs activités.
// Il est agrandi d'autant, donc tout point à moins de `radius` mètres reste masqué.
function hiddenZone([lat, lng], userId, radius) {
  const digest = secretDigest(`privacy-zone:${userId}`);
  const angle = digest.readUInt32BE(0) / 2 ** 32 * 2 * Math.PI;
  const shift = digest.readUInt32BE(4) / 2 ** 32 * radius * 0.4;
  const metersPerLng = METERS_PER_DEGREE * Math.max(0.01, Math.cos(lat * Math.PI / 180));
  return { lat: lat + shift * Math.cos(angle) / METERS_PER_DEGREE, lng: lng + shift * Math.sin(angle) / metersPerLng, radius: radius * 1.4 };
}

// Rayon à appliquer pour ce lecteur : 0 pour le propriétaire de l'activité.
export function maskRadius(activity, owner, viewer) {
  if (viewer && viewer.id === activity.userId) return 0;
  return owner?.privacyRadiusM || 0;
}

export function maskActivity(activity, radius) {
  if (!radius) return activity;
  const points = activity.trackpoints || [];
  const centers = points.length ? [points[0], points[points.length - 1]] : [];
  if (activity.lat != null && activity.lng != null) centers.push([activity.lat, activity.lng]);
  const zones = centers.map(c => hiddenZone(c, activity.userId, radius));
  const trackpoints = points.filter(([lat, lng]) => zones.every(z => metersBetween(lat, lng, z.lat, z.lng) > z.radius));
  // externalId est retiré : il mène à l'activité d'origine sur Strava.
  return { ...activity, lat: null, lng: null, externalId: null, trackpoints, trackMasked: true };
}

// Position approximative (environ 1 km) pour calculer une distance sans révéler le départ.
export function approximatePosition({ lat, lng }) {
  return { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
}
