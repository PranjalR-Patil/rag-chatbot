// Pipeline test on a REAL PDF + REAL Postgres. Only the Gemini embedding call and the
// storage download are stubbed (they need your credentials); everything else is real.
// Run: DATABASE_URL=... node tests/ingest.integration.js
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const pdfBuffer = fs.readFileSync(path.join(__dirname, "fixtures/sample.pdf"));

// --- stubs (installed BEFORE ingest is loaded) ---
let embeddedTexts = 0;
const embPath = require.resolve("../lib/embedder");
require.cache[embPath] = { id: embPath, filename: embPath, loaded: true, exports: {
  embedTexts: async (texts) => { embeddedTexts += texts.length; return texts.map((t) => { // fake but deterministic 768-d unit vectors
    let s = [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7) || 1;
    const v = Array.from({ length: 768 }, () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5);
    const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)); return v.map((x) => x / n); }); },
  embedQuery: async () => { throw new Error("not used"); },
}};
const storage = require("../lib/storage");
storage.download = async () => pdfBuffer;

const { query, getPool } = require("../lib/db");
const { ingestDocument } = require("../lib/ingest");

(async () => {
  const u = (await query("INSERT INTO users (google_id) VALUES ($1) RETURNING id", ["ing" + Date.now()])).rows[0].id;
  const c = (await query("INSERT INTO conversations (user_id) VALUES ($1) RETURNING id", [u])).rows[0].id;
  const mk = async (name) => (await query("INSERT INTO documents (user_id,conversation_id,filename,storage_path,status) VALUES ($1,$2,$3,'x','processing') RETURNING *", [u, c, name])).rows[0];

  const d1 = await mk("sample.pdf");
  const r1 = await ingestDocument(d1, u);
  console.log("ingest #1:", r1);
  assert.strictEqual(r1.pages, 3);
  const rows = (await query("SELECT page_number, chunk_index, content FROM document_chunks WHERE document_id=$1 ORDER BY chunk_index", [d1.id])).rows;
  assert.deepStrictEqual(rows.map((r) => r.page_number), [1, 2, 3]);
  assert.match(rows[0].content, /pgvector/); assert.match(rows[1].content, /Google OAuth/); assert.match(rows[2].content, /Vercel/);
  assert.strictEqual((await query("SELECT status, page_count FROM documents WHERE id=$1", [d1.id])).rows[0].status, "ready");
  console.log("PASS  real PDF -> 3 pages -> chunks with correct page numbers -> stored -> status ready");

  const dims = (await query("SELECT vector_dims(embedding) d FROM document_chunks WHERE document_id=$1 LIMIT 1", [d1.id])).rows[0].d;
  assert.strictEqual(dims, 768);
  console.log("PASS  stored embeddings are 768-dimensional");

  const before = embeddedTexts;
  const d2 = await mk("sample-copy.pdf");
  const r2 = await ingestDocument(d2, u);
  assert.strictEqual(r2.embedded, 0); assert.strictEqual(embeddedTexts, before);
  console.log("PASS  re-uploading identical content reuses stored embeddings (0 new embedding calls)");

  // failure path: corrupted file must not be marked ready and must leave no chunks
  storage.download = async () => Buffer.from("%PDF-1.4 this is garbage");
  const d3 = await mk("bad.pdf");
  await assert.rejects(ingestDocument(d3, u));
  assert.strictEqual((await query("SELECT count(*)::int n FROM document_chunks WHERE document_id=$1", [d3.id])).rows[0].n, 0);
  storage.download = async () => Buffer.from("hello, not a pdf");
  await assert.rejects(ingestDocument(await mk("fake.pdf"), u), /not a valid PDF/);
  console.log("PASS  corrupted / fake PDFs are rejected and leave no chunks");

  await query("DELETE FROM users WHERE id=$1", [u]);
  await getPool().end();
  console.log("\nIngestion checks passed.");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
