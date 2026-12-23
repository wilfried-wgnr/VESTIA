import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Le serveur tourne dans une copie temporaire : la vraie base n'est jamais touchée.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vestia-"));
const port = 3999, base = `http://127.0.0.1:${port}`;
let server;

before(async () => {
  ["server.mjs", "src", "public"].forEach(f => fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true }));
  fs.writeFileSync(path.join(dir, ".env"), `PORT=${port}\nSESSION_SECRET=${"x".repeat(40)}\nADMIN_PASSWORD=motdepasse-test\n`);
  server = spawn(process.execPath, ["server.mjs"], { cwd: dir, stdio: "inherit" });
  for (let i = 0; i < 100; i++) {
    try { await fetch(base); return; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error("Le serveur n'a pas démarré.");
});
after(() => { server?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

async function call(method, url, { cookie, body } = {}) {
  const res = await fetch(base + url, { method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json(), cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
async function signup(name) {
  const r = await call("POST", "/api/auth/signup", { body: { name, email: `${name}@test.local`, password: "motdepasse", consent: true, role: "coach", sport: "Course à pied" } });
  assert.equal(r.status, 201);
  return { id: r.data.user.id, cookie: r.cookie };
}
function meters(a, b) {
  const t = v => v * Math.PI / 180;
  const h = Math.sin(t(b[0] - a[0]) / 2) ** 2 + Math.cos(t(a[0])) * Math.cos(t(b[0])) * Math.sin(t(b[1] - a[1]) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(h));
}

test("les pages et scripts sont servis", async () => {
  for (const p of ["/", "/app.js", "/privacy.js", "/confidentialite.html", "/cgu.html", "/mentions-legales.html"]) assert.equal((await fetch(base + p)).status, 200, p);
});

test("connexion et accès protégés", async () => {
  assert.equal((await call("GET", "/api/me")).status, 401);
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "admin@vestia.local", password: "Admin123!" } })).status, 401);
  const admin = await call("POST", "/api/auth/login", { body: { email: "admin@vestia.local", password: "motdepasse-test" } });
  assert.equal(admin.status, 200);
  assert.equal((await call("GET", "/api/admin/users", { cookie: admin.cookie })).status, 200);
  const member = await signup("membre");
  assert.equal((await call("GET", "/api/admin/users", { cookie: member.cookie })).status, 403);
  assert.equal((await call("GET", "/api/feed", { cookie: member.cookie })).status, 200);
});

test("le départ et l'arrivée sont masqués aux autres membres", async () => {
  const owner = await signup("auteur"), viewer = await signup("lecteur");
  const track = Array.from({ length: 101 }, (_, i) => [43.6 + i * 0.0005, 1.44]); // environ 5,5 km
  const created = await call("POST", "/api/activities/import", { cookie: owner.cookie, body: { source: "gpx", title: "Sortie", lat: track[0][0], lng: track[0][1], distanceKm: 5.5, movingMinutes: 30, trackpoints: track } });
  assert.equal(created.status, 201);
  const seenBy = async u => (await call("GET", `/api/users/${owner.id}`, { cookie: u.cookie })).data.posts[0].activity;

  assert.equal((await seenBy(owner)).trackpoints.length, 101);
  const masked = await seenBy(viewer);
  assert.equal(masked.lat, null);
  assert.ok(masked.trackpoints.length >= 2);
  for (const p of masked.trackpoints) { assert.ok(meters(p, track[0]) > 499); assert.ok(meters(p, track[100]) > 499); }

  assert.equal((await call("POST", "/api/me", { cookie: owner.cookie, body: { privacyZoneM: 123 } })).status, 400);
  assert.equal((await call("POST", "/api/me", { cookie: owner.cookie, body: { privacyZoneM: 0 } })).status, 200);
  assert.equal((await seenBy(viewer)).trackpoints.length, 101);
});

test("la suppression efface toutes les traces du compte", async () => {
  const gone = await signup("partant"), friend = await signup("ami");
  const as = u => (method, url, body) => call(method, url, { cookie: u.cookie, body });
  const goneCall = as(gone), friendCall = as(friend);

  const post = (await goneCall("POST", "/api/posts", { text: "Bonjour" })).data.post;
  assert.equal((await friendCall("POST", `/api/posts/${post.id}/reactions`, { type: "kudos" })).status, 200);
  assert.equal((await friendCall("POST", `/api/posts/${post.id}/comments`, { text: "Bravo" })).status, 201);
  const club = (await goneCall("POST", "/api/clubs", { name: "Club test" })).data.club;
  assert.equal((await goneCall("POST", `/api/clubs/${club.id}/needs`, { title: "Aide" })).status, 201);
  const { conversationId } = (await goneCall("POST", "/api/conversations", { userId: friend.id })).data;
  await goneCall("POST", `/api/conversations/${conversationId}/messages`, { text: "message à effacer" });
  await friendCall("POST", `/api/conversations/${conversationId}/messages`, { text: "réponse à garder" });
  await goneCall("GET", `/api/conversations/${conversationId}`);

  assert.equal((await goneCall("POST", "/api/delete-account", { password: "mauvais" })).status, 403);
  assert.equal((await goneCall("POST", "/api/delete-account", { password: "motdepasse" })).status, 200);

  const raw = fs.readFileSync(path.join(dir, "vestia-db.json"), "utf8");
  for (const trace of [gone.id, "partant@test.local", "message à effacer", post.id]) assert.ok(!raw.includes(trace), trace);
  assert.equal((await goneCall("GET", "/api/me")).status, 401);

  const conv = (await friendCall("GET", `/api/conversations/${conversationId}`)).data;
  assert.equal(conv.other.name, "Supprimé");
  assert.deepEqual(conv.messages.map(m => m.text), ["réponse à garder"]);
  assert.equal((await friendCall("POST", `/api/conversations/${conversationId}/messages`, { text: "?" })).status, 409);
});
