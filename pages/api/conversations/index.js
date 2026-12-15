import { requireUser } from "../../../lib/session";
import { query } from "../../../lib/db";
import { sendError, HttpError } from "../../../lib/errors";

export default async function handler(req, res) {
  try {
    const user = await requireUser(req, res);
    if (req.method === "GET") {
      const { rows } = await query(
        "SELECT id, title, updated_at FROM conversations WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 100",
        [user.id]
      );
      return res.json({ conversations: rows });
    }
    if (req.method === "POST") {
      const { rows } = await query("INSERT INTO conversations (user_id) VALUES ($1) RETURNING id, title, updated_at", [user.id]);
      return res.status(201).json({ conversation: rows[0] });
    }
    throw new HttpError(405, "Method not allowed");
  } catch (e) {
    sendError(res, e);
  }
}
