// Step 2: read the uploaded PDF from storage, extract -> chunk -> embed -> store.
import { requireUser } from "../../lib/session";
import { query } from "../../lib/db";
import { sendError, HttpError, normalize } from "../../lib/errors";
import { requireUuid } from "../../lib/validation";
import { ingestDocument } from "../../lib/ingest";

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
    const user = await requireUser(req, res);
    const documentId = requireUuid((req.body || {}).documentId, "documentId");

    // Atomically claim the document. Ownership is part of the WHERE clause, and the
    // status check stops two requests from processing the same file at once.
    const { rows } = await query(
      `UPDATE documents SET status='processing', error=NULL
        WHERE id=$1 AND user_id=$2 AND status IN ('uploading','failed') RETURNING *`,
      [documentId, user.id]
    );
    if (!rows[0]) {
      const { rows: ex } = await query("SELECT status FROM documents WHERE id=$1 AND user_id=$2", [documentId, user.id]);
      if (!ex[0]) throw new HttpError(404, "Document not found.");
      throw new HttpError(409, `Document is already ${ex[0].status}.`);
    }

    try {
      const result = await ingestDocument(rows[0], user.id);
      res.json({ ok: true, status: "ready", ...result });
    } catch (e) {
      // Never leave a half-processed document marked as ready.
      const friendly = normalize(e).message;
      await query("UPDATE documents SET status='failed', error=$3 WHERE id=$1 AND user_id=$2", [documentId, user.id, friendly]);
      throw e;
    }
  } catch (e) {
    sendError(res, e);
  }
}
