import { db, saveDb } from "../db.mjs";
import { json, readBody, withUser } from "../http.mjs";
import { httpError, nowIso, uid } from "../utils.mjs";
import { publicUser } from "../views.mjs";

function messagesOf(c) { return db.messages.filter(m => m.conversationId === c.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); }
// undefined si l'interlocuteur a supprimé son compte.
function otherUser(c, user) { const id = c.participantIds.find(i => i !== user.id); return db.users.find(u => u.id === id); }
function isUnread(m, user) { return m.senderId !== user.id && !(m.readBy || []).includes(user.id); }
function findConversation(id, user) {
  const c = db.conversations.find(x => x.id === id);
  if (!c || !c.participantIds.includes(user.id)) throw httpError(404, "Introuvable.");
  return c;
}

function listConversations({ res, user }) {
  const conversations = db.conversations.filter(c => c.participantIds.includes(user.id))
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
    .map(c => { const msgs = messagesOf(c); return { id: c.id, other: publicUser(otherUser(c, user)), lastMessage: msgs[msgs.length - 1]?.text || "", updatedAt: c.updatedAt, unread: msgs.filter(m => isUnread(m, user)).length }; });
  return json(res, 200, { conversations });
}

async function startConversation({ req, res, user }) {
  const { userId } = await readBody(req);
  if (!userId || userId === user.id) return json(res, 400, { error: "Invalide." });
  if (!db.users.some(u => u.id === userId)) return json(res, 404, { error: "Introuvable." });
  let c = db.conversations.find(x => x.participantIds.includes(user.id) && x.participantIds.includes(userId));
  if (!c) { c = { id: uid(), participantIds: [user.id, userId], createdAt: nowIso(), updatedAt: nowIso() }; db.conversations.push(c); saveDb(); }
  return json(res, 201, { conversationId: c.id });
}

function readConversation({ res, params, user }) {
  const c = findConversation(params.id, user), messages = messagesOf(c);
  const unread = messages.filter(m => isUnread(m, user));
  unread.forEach(m => { m.readBy = [...(m.readBy || []), user.id]; });
  if (unread.length) saveDb();
  return json(res, 200, { conversation: c, other: publicUser(otherUser(c, user)), messages });
}

async function sendMessage({ req, res, params, user }) {
  const c = findConversation(params.id, user), b = await readBody(req);
  const text = String(b.text || "").trim();
  if (!text) return json(res, 400, { error: "Vide." });
  if (!otherUser(c, user)) return json(res, 409, { error: "Ce compte a été supprimé." });
  const m = { id: uid(), conversationId: c.id, senderId: user.id, text, createdAt: nowIso(), readBy: [user.id] };
  db.messages.push(m); c.updatedAt = m.createdAt; saveDb();
  return json(res, 201, { message: m });
}

export const messageRoutes = [
  ["GET", "/api/conversations", withUser(listConversations)],
  ["POST", "/api/conversations", withUser(startConversation)],
  ["GET", "/api/conversations/:id", withUser(readConversation)],
  ["POST", "/api/conversations/:id/messages", withUser(sendMessage)]
];
