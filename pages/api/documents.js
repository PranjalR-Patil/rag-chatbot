import { requireUser } from "../../lib/session";
import { query } from "../../lib/db";
import { sendError, HttpError } from "../../lib/errors";
import { requireUuid } from "../../lib/validation";
import { remove } from "../../lib/storage";

export default async function handler(req, res) {
  try {
    const user = await requireUser(req, res);
    if (req.method === "GET") {
      const { rows } = await query(
        `SELECT d.id, d.filename, d.status, d.error, d.page_count, d.size_bytes, d.created_at,
                d.conversation_id, c.title AS conversation_title
           FROM documents d JOIN conversations c ON c.id = d.conversation_id AND c.user_id = d.user_id
          WHERE d.user_id=$1 ORDER BY d.created_at DESC`,
        [user.id]
      );
      return res.json({ documents: rows });
    }
    if (req.method === "DELETE") {
      const id = requireUuid(req.query.id, "id");
      const { rows } = await query("DELETE FROM documents WHERE id=$1 AND user_id=$2 RETURNING storage_path", [id, user.id]);
      if (!rows[0]) throw new HttpError(404, "Document not found.");
      await remove([rows[0].storage_path]);
      return res.json({ ok: true });
    }
    throw new HttpError(405, "Method not allowed");
  } catch (e) {
    sendError(res, e);
  }
}
