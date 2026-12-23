import crypto from "node:crypto";
import { MAX_IMAGE_LENGTH } from "./config.mjs";

const IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/;

export function uid() { return crypto.randomUUID(); }
export function nowIso() { return new Date().toISOString(); }
export function numOrNull(v) { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
export function posNum(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
export function toIsoDate(v) { const d = new Date(v || Date.now()); return Number.isNaN(d.getTime()) ? nowIso() : d.toISOString(); }
export function isoDaysAgo(d, h = 9) { const x = new Date(); x.setDate(x.getDate() - d); x.setHours(h, 0, 0, 0); return x.toISOString(); }
export function isoDaysAhead(d, h = 18) { return isoDaysAgo(-d, h); }

export function httpError(status, message) { return Object.assign(new Error(message), { status }); }

// Image envoyée par un utilisateur : uniquement une data URL base64 d'un format connu.
export function parseImage(v) {
  if (!v) return null;
  if (typeof v !== "string") throw httpError(400, "Image invalide.");
  if (v.length > MAX_IMAGE_LENGTH) throw httpError(400, "Image trop lourde.");
  if (!IMAGE_DATA_URL.test(v)) throw httpError(400, "Format d'image non pris en charge (PNG, JPEG, GIF, WebP ou AVIF).");
  return v;
}
export function safeHttpsUrl(v) { try { const u = new URL(v); return u.protocol === "https:" ? u.href : null; } catch { return null; } }
// Image déjà stockée ou fournie par Google : data URL valide ou lien https.
export function cleanStoredImage(v) { if (typeof v !== "string" || !v) return null; return IMAGE_DATA_URL.test(v) ? v : safeHttpsUrl(v); }

export function cleanTrackpoints(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 700)
    .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180)
    .map(p => [p[0], p[1]]);
}

// Distance entre deux points { lat, lng }, sans arrondi.
export function rawDistanceKm(a, b) {
  const R = 6371, t = v => v * Math.PI / 180;
  const h = Math.sin(t(b.lat - a.lat) / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(t(b.lng - a.lng) / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
export function distanceKm(a, b) {
  if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return 0;
  return Math.round(rawDistanceKm(a, b) * 10) / 10;
}

export function computeDerived(a) {
  if (a.distanceKm > 0 && a.movingMinutes > 0) {
    a.avgSpeed = Number((a.distanceKm / (a.movingMinutes / 60)).toFixed(1));
    a.pace = Number((a.movingMinutes / a.distanceKm).toFixed(2));
  } else {
    a.avgSpeed = a.avgSpeed || null;
    a.pace = a.pace || null;
  }
}
