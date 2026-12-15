// Integration test against a REAL Postgres + pgvector (no mocks).
// Run:  DATABASE_URL=postgresql://... node tests/isolation.integration.js
// It uses synthetic vectors so it needs no Gemini key. It creates and removes its own rows.
const assert = require("node:assert");
const { query, getPool } = require("../lib/db");
const { searchChunks, toVectorLiteral } = require("../lib/vectorSearch");
const { getRecentMessages } = require("../lib/history");
const { insertMessage } = require("../lib/history");

const DIMS = 768;
const unit = (seed) => {
  // deterministic pseudo-random unit vector
  let s = seed;
  const v = Array.from({ length: DIMS }, () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5);
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
  return v.map((x) => x / n);
};
const blend = (a, b, w) => { // w of a, (1-w) of b, renormalised => controllable similarity
  const v = a.map((x, i) => w * x + (1 - w) * b[i]);
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
};

async function mkUser(tag) {
  const { rows } = await query("INSERT INTO users (google_id,name) VALUES ($1,$1) RETURNING id", [tag + Date.now() + Math.random()]);
  const u = rows[0].id;
  const c = (await query("INSERT INTO conversations (user_id) VALUES ($1) RETURNING id", [u])).rows[0].id;
  const d = (await query("INSERT INTO documents (user_id,conversation_id,filename,storage_path,status) VALUES ($1,$2,$3,'p','ready') RETURNING id", [u, c, tag + ".pdf"])).rows[0].id;
  return { u, c, d };
}
async function addChunk(user, idx, page, vec, text) {
  await query(
    `INSERT INTO document_chunks (document_id,user_id,chunk_index,content,page_number,content_hash,embedding_model,embedding)
     VALUES ($1,$2,$3,$4,$5,$6,'test',$7::vector)`,
    [user.d, user.u, idx, text, page, "h" + Math.random(), toVectorLiteral(vec)]
  );
}

(async () => {
  const A = await mkUser("alice");
  const B = await mkUser("bob");
  const secret = unit(42);

  // Bob owns a chunk IDENTICAL to the query vector (similarity = 1.0).
  await addChunk(B, 0, 1, secret, "BOB SECRET");
  // Alice owns 7 chunks with decreasing similarity to the query.
  const sims = [0.95, 0.9, 0.8, 0.7, 0.6, 0.5, 0.05];
  for (let i = 0; i < sims.length; i++) await addChunk(A, i, i + 1, blend(secret, unit(1000 + i), sims[i]), "alice chunk " + i);

  // 1. Isolation: Alice searches with Bob's exact vector and must NEVER see Bob's chunk.
  const hitsA = await searchChunks({ userId: A.u, conversationId: A.c, queryEmbedding: secret, minSimilarity: -1 });
  assert.ok(!hitsA.some((h) => h.content === "BOB SECRET"), "LEAK: Alice received Bob's chunk");
  assert.strictEqual(hitsA.length, 5, "top-5 limit");
  console.log("PASS  vector search never returns another user's chunks (Bob's perfect match excluded)");

  // 2. Even naming Bob's conversation id, Alice gets nothing.
  const cross = await searchChunks({ userId: A.u, conversationId: B.c, queryEmbedding: secret, minSimilarity: -1 });
  assert.strictEqual(cross.length, 0);
  console.log("PASS  using another user's conversation id returns nothing");

  // 3. Ranking is by cosine similarity, descending, and the values are sensible.
  for (let i = 1; i < hitsA.length; i++) assert.ok(hitsA[i - 1].similarity >= hitsA[i].similarity, "ordered");
  assert.ok(hitsA[0].content === "alice chunk 0");
  console.log("PASS  ordered by cosine similarity:", hitsA.map((h) => h.similarity.toFixed(3)).join(", "));

  // 4. Threshold filters weak matches.
  const strict = await searchChunks({ userId: A.u, conversationId: A.c, queryEmbedding: secret, minSimilarity: 0.85 });
  assert.strictEqual(strict.length, hitsA.filter((h) => h.similarity >= 0.85).length);
  assert.ok(strict.length > 0 && strict.length < hitsA.length && strict.every((h) => h.similarity >= 0.85));
  console.log("PASS  similarity threshold works (", strict.length, "chunks >= 0.85 )");

  // 5. Page + filename metadata come back for citations.
  assert.strictEqual(hitsA[0].filename, "alice.pdf");
  assert.strictEqual(hitsA[0].page_number, 1);
  console.log("PASS  filename and page_number returned for citations");

  // 6. Composite FKs: a chunk cannot claim a different owner than its document.
  await assert.rejects(
    query(`INSERT INTO document_chunks (document_id,user_id,chunk_index,content,page_number,content_hash,embedding_model,embedding)
           VALUES ($1,$2,99,'x',1,'h','t',$3::vector)`, [A.d, B.u, toVectorLiteral(secret)]),
    /foreign key/
  );
  await assert.rejects(query("INSERT INTO messages (conversation_id,user_id,role,content) VALUES ($1,$2,'user','x')", [A.c, B.u]), /foreign key/);
  console.log("PASS  database refuses chunks/messages whose owner differs from the parent row");

  // 7. Wrong vector size is rejected by the column type.
  await assert.rejects(query("INSERT INTO document_chunks (document_id,user_id,chunk_index,content,page_number,content_hash,embedding_model,embedding) VALUES ($1,$2,98,'x',1,'h','t','[1,2,3]')", [A.d, A.u]), /dimensions/);
  console.log("PASS  vectors with the wrong dimension are rejected");

  // 8. Conversation memory: last 10, chronological, isolated.
  for (let i = 1; i <= 14; i++) {
    await insertMessage({ conversationId: A.c, userId: A.u, role: i % 2 ? "user" : "assistant", content: "m" + i });
  }
  const h = await getRecentMessages(A.c, A.u, 10);
  assert.deepStrictEqual(h.map((m) => m.content), ["m5","m6","m7","m8","m9","m10","m11","m12","m13","m14"]);
  assert.strictEqual((await getRecentMessages(A.c, B.u, 10)).length, 0);
  console.log("PASS  memory returns the last 10 messages in order; other users get none");

  // 9. Cascade: deleting a conversation removes messages, documents and chunks.
  await query("DELETE FROM conversations WHERE id=$1 AND user_id=$2", [A.c, A.u]);
  const left = (await query("SELECT (SELECT count(*) FROM document_chunks WHERE user_id=$1)::int c, (SELECT count(*) FROM messages WHERE user_id=$1)::int m, (SELECT count(*) FROM documents WHERE user_id=$1)::int d", [A.u])).rows[0];
  assert.deepStrictEqual(left, { c: 0, m: 0, d: 0 });
  console.log("PASS  deleting a conversation cascades to messages, documents and chunks");

  await query("DELETE FROM users WHERE id = ANY($1)", [[A.u, B.u]]);
  await getPool().end();
  console.log("\nAll integration checks passed.");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
