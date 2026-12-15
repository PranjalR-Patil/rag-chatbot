// REAL vector search done by Postgres/pgvector.
//   <=> is pgvector's cosine DISTANCE operator (0 = identical direction).
//   similarity = 1 - distance.
// SECURITY: the WHERE clause filters by the authenticated user's id INSIDE the SQL.
// Another user's chunks can never be returned, however similar they are.
const { getPool } = require("./db");
const config = require("./config");

const toVectorLiteral = (v) => `[${v.join(",")}]`;

async function searchChunks({ userId, conversationId, queryEmbedding, topK = config.topK, minSimilarity = config.minSimilarity }) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    // With a filter (user/conversation), the HNSW index could return too few rows;
    // iterative scan (pgvector >= 0.8) keeps scanning until LIMIT is satisfied.
    // Older pgvector rejects the setting, so try it inside a SAVEPOINT and carry on if refused.
    await client.query("SAVEPOINT iter");
    try {
      await client.query("SET LOCAL hnsw.iterative_scan = relaxed_order");
    } catch {
      await client.query("ROLLBACK TO SAVEPOINT iter");
    }
    const { rows } = await client.query(
      `SELECT c.id, c.content, c.page_number, c.chunk_index,
              d.id AS document_id, d.filename,
              1 - (c.embedding <=> $1::vector) AS similarity
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
        WHERE c.user_id = $2
          AND d.user_id = $2
          AND d.conversation_id = $3
          AND d.status = 'ready'
        ORDER BY c.embedding <=> $1::vector
        LIMIT $4`,
      [toVectorLiteral(queryEmbedding), userId, conversationId, topK]
    );
    await client.query("COMMIT");
    // Apply the similarity threshold after the ranked search.
    return rows
      .map((r) => ({ ...r, similarity: Number(r.similarity) }))
      .filter((r) => r.similarity >= minSimilarity);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { searchChunks, toVectorLiteral };
