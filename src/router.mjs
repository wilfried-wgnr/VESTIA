import { json } from "./http.mjs";
import { authRoutes } from "./routes/auth.mjs";
import { accountRoutes } from "./routes/account.mjs";
import { postRoutes } from "./routes/posts.mjs";
import { messageRoutes } from "./routes/messages.mjs";
import { clubRoutes } from "./routes/clubs.mjs";
import { stravaRoutes } from "./routes/strava.mjs";
import { userRoutes } from "./routes/users.mjs";

// Chaque route est de la forme [méthode, chemin, fonction] ; « :id » capture un segment du chemin.
const routes = [...authRoutes, ...accountRoutes, ...postRoutes, ...messageRoutes, ...clubRoutes, ...stravaRoutes, ...userRoutes]
  .map(([method, pattern, handler]) => ({ method, handler, parts: pattern.split("/").filter(Boolean) }));

function matchRoute(method, pathname) {
  const seg = pathname.split("/").filter(Boolean);
  for (const r of routes) {
    if (r.method !== method || r.parts.length !== seg.length) continue;
    const params = {};
    if (r.parts.every((part, i) => part.startsWith(":") ? (params[part.slice(1)] = seg[i]) : part === seg[i])) return { handler: r.handler, params };
  }
  return null;
}

export async function handleApi(req, res, url) {
  try {
    const route = matchRoute(req.method, url.pathname);
    if (!route) return json(res, 404, { error: "API introuvable." });
    await route.handler({ req, res, url, params: route.params });
  } catch (e) {
    if (res.headersSent) { console.error(e); return res.end(); }
    if (e.status) { if (e.status === 413) res.setHeader("Connection", "close"); return json(res, e.status, { error: e.message }); }
    console.error(e);
    return json(res, 500, { error: "Erreur serveur." });
  }
}
