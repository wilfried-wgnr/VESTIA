import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnv() {
  const envPath = path.join(ROOT, ".env");
  const env = {};
  if (fs.existsSync(envPath)) {
    fs.readFileSync(envPath, "utf8").split("\n").forEach(line => {
      const t = line.trim();
      if (t && !t.startsWith("#")) {
        const i = t.indexOf("=");
        if (i > 0) env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
      }
    });
  }
  return env;
}

const ENV = loadEnv();

function getSessionSecret() {
  const s = ENV.SESSION_SECRET || "";
  if (s.length >= 32 && !s.startsWith("change_me")) return s;
  console.warn("⚠️  SESSION_SECRET absent, trop court ou laissé à sa valeur d'exemple : secret temporaire utilisé, les sessions seront perdues au redémarrage.");
  return crypto.randomBytes(32).toString("hex");
}

export const PORT = Number(ENV.PORT || 3000);
export const HOST = "0.0.0.0";
export const PUBLIC_DIR = path.join(ROOT, "public");
export const DB_PATH = path.join(ROOT, "vestia-db.json");
export const KEY_PATH = path.join(ROOT, "vestia-secret.key");

export const SESSION_COOKIE = "vestia_session";
export const OAUTH_COOKIE = "vestia_oauth";
export const OAUTH_TTL = 600; // secondes
export const SESSION_SECRET = getSessionSecret();

export const ADMIN_EMAIL = "admin@vestia.local";
export const OLD_ADMIN_PASSWORD = "Admin123!"; // ancien mot de passe public, remplacé au démarrage
export const ADMIN_PASSWORD = ENV.ADMIN_PASSWORD || "";

export const MAX_IMAGE_LENGTH = 3_000_000;
export const MAX_BODY_BYTES = 5_000_000;
export const ACTIVITY_SOURCES = ["vestia", "gpx", "strava"];

// Zone masquée autour du départ et de l'arrivée, en mètres (0 = désactivée).
export const PRIVACY_ZONES = [0, 200, 500, 1000, 2000];
export const DEFAULT_PRIVACY_ZONE = 500;

export const GOOGLE_CLIENT_ID = ENV.GOOGLE_CLIENT_ID || "";
export const GOOGLE_CLIENT_SECRET = ENV.GOOGLE_CLIENT_SECRET || "";
export const GOOGLE_REDIRECT_URI = ENV.GOOGLE_REDIRECT_URI || `http://localhost:${PORT}/api/auth/google/callback`;
export const STRAVA_CLIENT_ID = ENV.STRAVA_CLIENT_ID || "";
export const STRAVA_CLIENT_SECRET = ENV.STRAVA_CLIENT_SECRET || "";
export const STRAVA_REDIRECT_URI = ENV.STRAVA_REDIRECT_URI || `http://localhost:${PORT}/api/strava/oauth/callback`;
export const APPLE_CLIENT_ID = ENV.APPLE_CLIENT_ID || "";
export const APPLE_REDIRECT_URI = ENV.APPLE_REDIRECT_URI || `http://localhost:${PORT}/api/auth/apple/callback`;
