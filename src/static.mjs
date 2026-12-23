import fs from "node:fs";
import path from "node:path";
import { PUBLIC_DIR } from "./config.mjs";

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };

export function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const full = path.join(PUBLIC_DIR, path.normalize(requested).replace(/^(\.\.[/\\])+/, ""));
  if (!full.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); res.end("Forbidden"); return; }
  fs.readFile(full, (err, content) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" }); res.end("<h1>404</h1>"); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(full).toLowerCase()] || "application/octet-stream" });
    res.end(content);
  });
}
