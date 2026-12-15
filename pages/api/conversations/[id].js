import { requireUser } from "../../../lib/session";
import { query } from "../../../lib/db";
import { sendError, HttpError } from "../../../lib/errors";
import { getOwnedConversation } from "../../../lib/history";
import { signedUrls, remove } from "../../../lib/storage";

export default async function handler(req, res) {
  try {
    const user = await requireUser(req, res);
    const convo = await getOwnedConversation(req.query.id, user.id); // ownership check

    if (req.method === "GET") {
      const { rows: messages } = await query(
        `SELECT id, role, content, image_paths, sources, created_at FROM messages
          WHERE conversation_id=$1 AND user_id=$2 ORDER BY created_at ASC`,
        [convo.id, user.id]
      );
      // Private images: turn stored paths into short-lived signed URLs.
      const allPaths = messages.flatMap((m) => m.image_paths);
      const urls = await signedUrls(allPaths);
      const urlByPath = new Map(allPaths.map((p, i) => [p, urls[i]]));
      const out = messages.map(({ image_paths, ...m }) => ({ ...m, images: image_paths.map((p) => urlByPath.get(p)) }));
      const { rows: documents } = await query(
        `SELECT id, filename, status, error, page_count FROM documents
          WHERE conversation_id=$1 AND user_id=$2 ORDER BY created_at ASC`,
        [convo.id, user.id]
      );
      return res.json({ conversation: convo, messages: out, documents });
    }

    if (req.method === "DELETE") {
      const { rows: files } = await query(
        `SELECT storage_path AS p FROM documents WHERE conversation_id=$1 AND user_id=$2
         UNION ALL SELECT unnest(image_paths) FROM messages WHERE conversation_id=$1 AND user_id=$2`,
        [convo.id, user.id]
      );
      // ON DELETE CASCADE removes messages, documents and chunks with the conversation.
      await query("DELETE FROM conversations WHERE id=$1 AND user_id=$2", [convo.id, user.id]);
      await remove(files.map((f) => f.p));
      return res.json({ ok: true });
    }
    throw new HttpError(405, "Method not allowed");
  } catch (e) {
    sendError(res, e);
  }
}
