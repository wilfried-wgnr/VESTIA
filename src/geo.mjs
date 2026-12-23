// Convertit une ville en position avec l'API publique geo.api.gouv.fr (communes françaises, sans clé).
import { db, saveDb } from "./db.mjs";

function normalize(name) {
  return name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\bste\b/g, "sainte").replace(/\bst\b/g, "saint");
}

async function geocodeCity(city) {
  const text = String(city || "").slice(0, 100).replace(/\(.*?\)/g, " ");
  const postcode = text.match(/\b\d{5}\b/)?.[0];
  // « Toulouse, France » ou « 31000 Toulouse » : on ne garde que le nom.
  const name = normalize(text.split(",")[0].replace(/\d+/g, " "));
  if (!name && !postcode) return null;

  const params = new URLSearchParams({ fields: "nom,centre", boost: "population", limit: "10" });
  if (name) params.set("nom", name);
  if (postcode) params.set("codePostal", postcode);
  const res = await fetch(`https://geo.api.gouv.fr/communes?${params}`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`réponse ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list)) return null;
  // La recherche est approximative : sans nom identique, mieux vaut aucune position qu'une fausse.
  const match = name ? list.find(c => normalize(c.nom) === name) : list[0];
  const [lng, lat] = match?.centre?.coordinates || [];
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

// Renseigne lat/lng d'un utilisateur ou d'un club. Un échec n'est jamais bloquant.
export async function locate(target) {
  const city = target.city;
  if (!city) return;
  try {
    const position = await geocodeCity(city);
    // La ville a pu changer pendant l'appel.
    if (!position || target.city !== city) return;
    Object.assign(target, position);
    saveDb();
  } catch (e) { console.error("Position de la ville :", e.message); }
}

// Au démarrage : complète les comptes et les clubs créés sans position.
export async function locateMissing() {
  for (const target of [...db.users, ...db.clubs]) {
    if (target.city && (target.lat == null || target.lng == null)) await locate(target);
  }
}
