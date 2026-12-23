import http from "node:http";
import { PORT, HOST, GOOGLE_CLIENT_ID, APPLE_CLIENT_ID, STRAVA_CLIENT_ID } from "./src/config.mjs";
import { handleApi } from "./src/router.mjs";
import { serveStatic } from "./src/static.mjs";

const server = http.createServer((req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  let url;
  // Base fixe : un en-tête Host ou une adresse invalide ne doit pas faire planter le serveur.
  try { url = new URL(req.url, "http://localhost"); } catch { res.writeHead(400); res.end("Bad Request"); return; }
  if (url.pathname.startsWith("/api/")) return handleApi(req, res, url);
  return serveStatic(req, res, url);
});

server.listen(PORT, HOST, () => {
  const mark = v => (v ? "✅" : "❌");
  console.log(`\n🏃 VESTIA démarré sur http://localhost:${PORT}\n🔑 Google: ${mark(GOOGLE_CLIENT_ID)} | Apple: ${mark(APPLE_CLIENT_ID)} | Strava: ${mark(STRAVA_CLIENT_ID)}\n`);
});
