// The ingestion pipeline: download PDF -> extract pages -> chunk -> embed -> store.
const crypto = require("crypto");
const { query, withTransaction } = require("./db");
const config = require("./config");
const storage = require("./storage");
const { HttpError } = require("./errors");
const { isPdfBuffer } = require("./validation");
const { extractPages } = require("./pdf");
const { chunkPages, estimateTokens } = require("./chunker");
const { embedTexts } = require("./embedder");
const { toVectorLiteral } = require("./vectorSearch");
const { logUsage } = require("./usage");

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

async function ingestDocument(doc, userId) {
  const buffer = await storage.download(doc.storage_path);
  if (buffer.length > config.maxPdfBytes) throw new HttpError(413, "PDF too large.");
  if (!isPdfBuffer(buffer)) throw new HttpError(400, "This file is not a valid PDF.");

  const pages = await extractPages(buffer);
  const chunks = chunkPages(pages, { chunkSize: config.chunkSizeTokens, overlap: config.chunkOverlapTokens });
  if (chunks.length === 0) throw new HttpError(422, "The PDF contains no usable text.");
  if (chunks.length > config.maxChunksPerDoc)
    throw new HttpError(413, `This PDF is too long (${chunks.length} chunks; limit ${config.maxChunksPerDoc}).`);

  chunks.forEach((c) => (c.hash = sha256(c.content)));

  // Reuse embeddings we already paid for (same user, same text, same model).
  const { rows: existing } = await query(
    `SELECT DISTINCT ON (content_hash) content_hash, embedding::text AS emb
       FROM document_chunks WHERE user_id=$1 AND embedding_model=$2 AND content_hash = ANY($3)`,
    [userId, config.embeddingModel, chunks.map((c) => c.hash)]
  );
  const cache = new Map(existing.map((r) => [r.content_hash, r.emb]));

  // Embed only the missing ones (also dedupes identical chunks inside this PDF).
  const todo = [...new Set(chunks.filter((c) => !cache.has(c.hash)).map((c) => c.hash))];
  if (todo.length) {
    const byHash = new Map(chunks.map((c) => [c.hash, c.content]));
    const vectors = await embedTexts(todo.map((h) => byHash.get(h)), "RETRIEVAL_DOCUMENT");
    todo.forEach((h, i) => cache.set(h, toVectorLiteral(vectors[i])));
    await logUsage(userId, "embedding", config.embeddingModel, todo.reduce((n, h) => n + estimateTokens(byHash.get(h)), 0), 0);
  }

  // Insert ALL chunks in one transaction: either the whole document is stored or none of it.
  // unnest() turns parallel arrays into rows, so this is a single parameterised statement.
  await withTransaction(async (client) => {
    await client.query("DELETE FROM document_chunks WHERE document_id=$1 AND user_id=$2", [doc.id, userId]);
    await client.query(
      `INSERT INTO document_chunks
         (document_id, user_id, chunk_index, content, page_number, metadata, content_hash, embedding_model, embedding)
       SELECT $1::uuid, $2::uuid, t.idx, t.content, t.page, jsonb_build_object('tokens_estimate', t.tok), t.hash, $3::text, t.emb::vector
         FROM unnest($4::int[], $5::text[], $6::int[], $7::int[], $8::text[], $9::text[]) AS t(idx, content, page, tok, hash, emb)`,
      [
        doc.id, userId, config.embeddingModel,
        chunks.map((c) => c.chunkIndex), chunks.map((c) => c.content), chunks.map((c) => c.page),
        chunks.map((c) => c.tokens), chunks.map((c) => c.hash), chunks.map((c) => cache.get(c.hash)),
      ]
    );
    await client.query("UPDATE documents SET status='ready', error=NULL, page_count=$3 WHERE id=$1 AND user_id=$2", [
      doc.id, userId, pages.length,
    ]);
  });
  return { chunks: chunks.length, pages: pages.length, embedded: todo.length };
}

module.exports = { ingestDocument };
