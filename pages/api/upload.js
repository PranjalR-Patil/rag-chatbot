// Step 1 of PDF upload. The PDF itself does NOT pass through this function: Vercel
// limits request bodies to ~4.5 MB. Instead we validate the request, create the
// document row, and return a one-time signed URL so the browser uploads straight
// to Supabase Storage. Step 2 (/api/process) then reads it back from storage.
import { requireUser } from "../../lib/session";
import { query } from "../../lib/db";
import { sendError, HttpError } from "../../lib/errors";
import { getOwnedConversation } from "../../lib/history";
import { validatePdfMeta } from "../../lib/validation";
import { createSignedUpload } from "../../lib/storage";
import config from "../../lib/config";

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
    const user = await requireUser(req, res);
    const { conversationId, filename, size, contentType } = req.body || {};
    const convo = await getOwnedConversation(conversationId, user.id);
    const safeName = validatePdfMeta({ filename, size, contentType });

    const { rows: cnt } = await query("SELECT count(*)::int AS n FROM documents WHERE conversation_id=$1 AND user_id=$2", [convo.id, user.id]);
    if (cnt[0].n >= config.maxDocsPerConversation)
      throw new HttpError(400, `Limit of ${config.maxDocsPerConversation} PDFs per conversation reached.`);

    const { rows } = await query(
      `INSERT INTO documents (user_id, conversation_id, filename, storage_path, size_bytes, status)
       VALUES ($1,$2,$3,'pending',$4,'uploading') RETURNING id`,
      [user.id, convo.id, safeName, size]
    );
    const docId = rows[0].id;
    const path = `${user.id}/docs/${docId}.pdf`; // folder = owner id
    await query("UPDATE documents SET storage_path=$3 WHERE id=$1 AND user_id=$2", [docId, user.id, path]);
    const signed = await createSignedUpload(path);
    res.status(201).json({ documentId: docId, path, token: signed.token, bucket: config.bucket });
  } catch (e) {
    sendError(res, e);
  }
}
