// Conversation memory, shared by all three chat modes. History comes from the
// DATABASE (not React state) so it survives refreshes, and every query is scoped to
// the owning user so conversations can never mix.
const { query } = require("./db");
const { HttpError } = require("./errors");
const { requireUuid } = require("./validation");

async function getOwnedConversation(conversationId, userId) {
  requireUuid(conversationId, "conversationId");
  const { rows } = await query("SELECT id, title FROM conversations WHERE id=$1 AND user_id=$2", [conversationId, userId]);
  // 404 (not 403) so we don't reveal whether someone else's conversation exists
  if (!rows[0]) throw new HttpError(404, "Conversation not found.");
  return rows[0];
}

// Last N messages, oldest first. Inner query takes the newest N; outer re-sorts.
async function getRecentMessages(conversationId, userId, limit) {
  const { rows } = await query(
    `SELECT role, content FROM (
       SELECT role, content, created_at FROM messages
        WHERE conversation_id=$1 AND user_id=$2
        ORDER BY created_at DESC LIMIT $3
     ) t ORDER BY created_at ASC`,
    [conversationId, userId, limit]
  );
  return rows;
}

// Gemini calls the assistant role "model".
const toGeminiHistory = (rows) =>
  rows.filter((m) => m.content).map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));

async function insertMessage({ conversationId, userId, role, content, imagePaths = [], sources = null }) {
  const { rows } = await query(
    `INSERT INTO messages (conversation_id, user_id, role, content, image_paths, sources)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [conversationId, userId, role, content, imagePaths, sources ? JSON.stringify(sources) : null]
  );
  await query("UPDATE conversations SET updated_at=now() WHERE id=$1 AND user_id=$2", [conversationId, userId]);
  return rows[0].id;
}

module.exports = { getOwnedConversation, getRecentMessages, toGeminiHistory, insertMessage };
