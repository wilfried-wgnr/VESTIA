// Messagerie privée entre deux utilisateurs.
import { uid, nowIso } from "../utils.mjs";
import { db, saveDb } from "../db.mjs";
import { json, readBody, requireUser } from "../http.mjs";
import { publicUser } from "../shape.mjs";

const messagesOf = c => db.messages.filter(m => m.conversationId === c.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
const otherOf = (c, u) => publicUser(db.users.find(x => x.id === c.participantIds.find(i => i !== u.id)));
const isUnread = (m, u) => m.senderId !== u.id && !(m.readBy || []).includes(u.id);

export async function messageRoutes({ req, res, method, seg }) {
  if (seg[1] !== "conversations") return false;

  if (seg.length === 2 && method === "GET") {
    const u = requireUser(req);
    const conversations = db.conversations
      .filter(c => c.participantIds.includes(u.id))
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
      .map(c => {
        const msgs = messagesOf(c);
        return { id: c.id, other: otherOf(c, u), lastMessage: msgs[msgs.length - 1]?.text || "", updatedAt: c.updatedAt, unread: msgs.filter(m => isUnread(m, u)).length };
      });
    return json(res, 200, { conversations });
  }

  if (seg.length === 2 && method === "POST") {
    const u = requireUser(req), { userId } = await readBody(req);
    if (!userId || userId === u.id) return json(res, 400, { error: "Invalide." });
    if (!db.users.some(x => x.id === userId)) return json(res, 404, { error: "Introuvable." });
    let c = db.conversations.find(x => x.participantIds.includes(u.id) && x.participantIds.includes(userId));
    if (!c) {
      c = { id: uid(), participantIds: [u.id, userId], createdAt: nowIso(), updatedAt: nowIso() };
      db.conversations.push(c);
      saveDb();
    }
    return json(res, 201, { conversationId: c.id });
  }

  const isRead = seg.length === 3 && method === "GET";
  const isSend = seg.length === 4 && seg[3] === "messages" && method === "POST";
  if (!isRead && !isSend) return false;

  const u = requireUser(req);
  const c = db.conversations.find(x => x.id === seg[2]);
  if (!c || !c.participantIds.includes(u.id)) return json(res, 404, { error: "Introuvable." });

  if (isRead) {
    const messages = messagesOf(c);
    messages.forEach(m => { if (isUnread(m, u)) m.readBy = [...(m.readBy || []), u.id]; });
    saveDb();
    return json(res, 200, { conversation: c, other: otherOf(c, u), messages });
  }

  const text = String((await readBody(req)).text || "").trim();
  if (!text) return json(res, 400, { error: "Vide." });
  const message = { id: uid(), conversationId: c.id, senderId: u.id, text, createdAt: nowIso(), readBy: [u.id] };
  db.messages.push(message);
  c.updatedAt = nowIso();
  saveDb();
  return json(res, 201, { message });
}
