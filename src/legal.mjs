// Remplit les pages légales avec les variables LEGAL_* du fichier .env.
import { ENV } from "./config.mjs";

const FIELDS = ["LEGAL_NAME", "LEGAL_ADDRESS", "LEGAL_EMAIL", "LEGAL_PHONE", "LEGAL_HOST"];
const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = s => s.replace(/[&<>"']/g, c => ENTITIES[c]);

export const missingLegalFields = FIELDS.filter(k => !ENV[k]);

export function fillLegal(html) {
  return html.replace(/\{\{(LEGAL_[A-Z]+)\}\}/g, (_, key) => escapeHtml(ENV[key] || "non renseigné"));
}
