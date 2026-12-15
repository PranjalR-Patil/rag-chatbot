// The unified chat endpoint. One route handles all three modes:
//   plain text            -> normal chat (with memory)
//   conversation has PDFs -> RAG (retrieve chunks, answer from them, cite sources)
//   message has images    -> multimodal (image parts sent to Gemini)
// Image + PDF question in one message: BOTH are used (excerpts + images go to Gemini together).
import crypto from "crypto";
import { requireUser } from "../../lib/session";
import { query } from "../../lib/db";
import { sendError, HttpError, normalize } from "../../lib/errors";
import { validateImages } from "../../lib/validation";
import { getOwnedConversation, getRecentMessages, toGeminiHistory, insertMessage } from "../../lib/history";
import { embedQuery } from "../../lib/embedder";
import { searchChunks } from "../../lib/vectorSearch";
import { streamChat } from "../../lib/gemini";
import { SYSTEM_PROMPT, buildUserPrompt } from "../../lib/prompts";
import { upload } from "../../lib/storage";
import { logUsage } from "../../lib/usage";
import { estimateTokens } from "../../lib/chunker";
import appConfig from "../../lib/config";

// Next.js reads this export. Images travel as base64 inside the JSON body; Vercel
// itself rejects bodies over ~4.5 MB, so we cap at 4 MB.
export const config = { api: { bodyParser: { sizeLimit: "4mb" } } };

export default async function handler(req, res) {
  let streaming = false;
  try {
    if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
    const user = await requireUser(req, res); // identity from the signed session, never the body

    // ---- 1. Validate input -------------------------------------------------
    const { conversationId, message, images } = req.body || {};
    const text = typeof message === "string" ? message.trim() : "";
    const imgs = validateImages(images);
    if (!text && imgs.length === 0) throw new HttpError(400, "Message is empty.");
    if (text.length > appConfig.maxMessageChars) throw new HttpError(400, "Message is too long.");
    const convo = await getOwnedConversation(conversationId, user.id);

    // ---- 2. Memory: last N messages from the database ----------------------
    const history = await getRecentMessages(convo.id, user.id, appConfig.historyLimit);

    // ---- 3. RAG retrieval (only if this conversation has ready PDFs) -------
    const { rows: dc } = await query(
      "SELECT count(*)::int AS n FROM documents WHERE conversation_id=$1 AND user_id=$2 AND status='ready'",
      [convo.id, user.id]
    );
    const hasDocuments = dc[0].n > 0;
    let chunks = [];
    if (hasDocuments && text) {
      // Very short follow-ups ("and page 3?") embed poorly, so add the previous question.
      const lastUser = [...history].reverse().find((m) => m.role === "user");
      const searchText = text.length < 40 && lastUser ? `${lastUser.content}\n${text}` : text;
      const qVec = await embedQuery(searchText); // same model + dimensions as the chunks
      await logUsage(user.id, "embedding", appConfig.embeddingModel, estimateTokens(searchText));
      chunks = await searchChunks({ userId: user.id, conversationId: convo.id, queryEmbedding: qVec });
    }
    // Citations come from the rows the database returned - never from model output.
    const sources = chunks.map((c, i) => ({
      index: i + 1,
      documentId: c.document_id,
      filename: c.filename,
      page: c.page_number,
      similarity: Math.round(c.similarity * 1000) / 1000,
      snippet: c.content.slice(0, 160),
    }));

    // ---- 4. Build the Gemini request --------------------------------------
    let userPrompt = buildUserPrompt({ question: text, chunks, hasDocuments });
    if (userPrompt.length > appConfig.maxContextChars + appConfig.maxMessageChars)
      throw new HttpError(413, "The request is too large for the model's context window.");
    const parts = [
      ...imgs.map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.base64 } })), // image parts
      { text: userPrompt },
    ];
    const contents = [...toGeminiHistory(history), { role: "user", parts }];

    // ---- 5. Save the user message (images go to persistent storage) --------
    const imagePaths = [];
    for (const img of imgs) {
      const p = `${user.id}/images/${crypto.randomUUID()}.${img.ext}`;
      await upload(p, img.buffer, img.mimeType);
      imagePaths.push(p);
    }
    await insertMessage({ conversationId: convo.id, userId: user.id, role: "user", content: text, imagePaths });
    if (convo.title === "New chat") {
      const title = (text || "Image question").replace(/\s+/g, " ").slice(0, 60);
      await query("UPDATE conversations SET title=$3 WHERE id=$1 AND user_id=$2", [convo.id, user.id, title]);
    }

    // ---- 6. Stream the answer over Server-Sent Events ----------------------
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    streaming = true;
    const send = (obj) => !res.writableEnded && res.write(`data: ${JSON.stringify(obj)}\n\n`);
    send({ type: "meta", conversationId: convo.id, sources });

    const abort = new AbortController();
    let clientGone = false;
    res.on("close", () => {
      if (!res.writableFinished) {
        clientGone = true;
        abort.abort(); // stop paying for tokens nobody will read
      }
    });

    let full = "";
    let usage = null;
    try {
      for await (const piece of streamChat({ contents, systemInstruction: SYSTEM_PROMPT, abortSignal: abort.signal })) {
        if (piece.text) {
          full += piece.text;
          send({ type: "text", text: piece.text });
        } else if (piece.usage !== undefined) usage = piece.usage;
      }
    } catch (e) {
      if (!clientGone) {
        send({ type: "error", message: normalize(e).message });
        if (full) await insertMessage({ conversationId: convo.id, userId: user.id, role: "assistant", content: full, sources });
        console.error("[stream error]", e);
        return res.end();
      }
    }

    if (!full && !clientGone) {
      send({ type: "error", message: "Gemini returned no text (the response may have been blocked). Try rephrasing." });
      return res.end();
    }
    if (full) {
      const id = await insertMessage({ conversationId: convo.id, userId: user.id, role: "assistant", content: full, sources });
      send({ type: "done", messageId: id });
    }
    await logUsage(
      user.id,
      imgs.length ? "image_chat" : "chat",
      appConfig.geminiModel,
      (usage && usage.promptTokenCount) || estimateTokens(userPrompt),
      (usage && usage.candidatesTokenCount) || estimateTokens(full)
    );
    res.end();
  } catch (e) {
    if (streaming) {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ type: "error", message: normalize(e).message })}\n\n`);
        res.end();
      }
      console.error("[chat error after stream start]", e);
    } else sendError(res, e);
  }
}
