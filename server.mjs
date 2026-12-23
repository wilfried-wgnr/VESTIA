import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { PORT, HOST, PUBLIC_DIR, GOOGLE_CLIENT_ID, APPLE_CLIENT_ID, STRAVA_CLIENT_ID } from "./src/config.mjs";
import { json } from "./src/http.mjs";
import { locateMissing } from "./src/geo.mjs";
import { fillLegal, missingLegalFields } from "./src/legal.mjs";
import { authRoutes } from "./src/routes/auth.mjs";
import { stravaRoutes } from "./src/routes/strava.mjs";
import { accountRoutes } from "./src/routes/account.mjs";
import { postRoutes } from "./src/routes/posts.mjs";
import { messageRoutes } from "./src/routes/messages.mjs";
import { userRoutes } from "./src/routes/users.mjs";
import { clubRoutes } from "./src/routes/clubs.mjs";
import { adminRoutes } from "./src/routes/admin.mjs";

// Chaque module renvoie false quand l'adresse demandée ne le concerne pas.
const ROUTES = [authRoutes, stravaRoutes, accountRoutes, postRoutes, messageRoutes, userRoutes, clubRoutes, adminRoutes];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg"
};

async function handleApi(req, res, url) {
  const ctx = { req, res, url, method: req.method, p: url.pathname, seg: url.pathname.split("/").filter(Boolean) };
  try {
    for (const route of ROUTES) {
      if (await route(ctx) !== false) return;
    }
    json(res, 404, { error: "API introuvable." });
  } catch (e) {
    if (res.headersSent) { console.error(e); res.end(); return; }
    if (e.status) {
      if (e.status === 413) res.setHeader("Connection", "close");
      json(res, e.status, { error: e.message });
      return;
    }
    console.error(e);
    json(res, 500, { error: "Erreur serveur." });
  }
}

function serveStatic(res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const safe = path.normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const full = path.join(PUBLIC_DIR, safe);
  if (!full.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); res.end("Forbidden"); return; }
  fs.readFile(full, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h1>404</h1>");
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(ext === ".html" ? fillLegal(content.toString("utf8")) : content);
  });
}

const server = http.createServer((req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  let url;
  // Base fixe : un en-tête Host ou une adresse invalide ne doit pas faire planter le serveur.
  try { url = new URL(req.url, "http://localhost"); } catch { res.writeHead(400); res.end("Bad Request"); return; }
  if (url.pathname.startsWith("/api/")) return handleApi(req, res, url);
  return serveStatic(res, url);
});

server.listen(PORT, HOST, () => {
  const mark = v => v ? "✅" : "❌";
  console.log(`\n🏃 VESTIA démarré sur http://localhost:${PORT}\n🔑 Google: ${mark(GOOGLE_CLIENT_ID)} | Apple: ${mark(APPLE_CLIENT_ID)} | Strava: ${mark(STRAVA_CLIENT_ID)}\n`);
  if (missingLegalFields.length) console.warn(`⚠️  Pages légales incomplètes, à renseigner dans .env avant la mise en ligne : ${missingLegalFields.join(", ")}\n`);
  locateMissing();
});
