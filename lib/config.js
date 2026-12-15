// One place for every setting, so nothing is "magic" elsewhere.
const num = (v, d) => (v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : d);

module.exports = {
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001",
  // gemini-embedding-001 can output 3072 numbers; we ask for 768. The database
  // column is vector(768), so these two MUST stay in sync (see sql/schema.sql).
  embeddingDims: 768,

  chunkSizeTokens: num(process.env.CHUNK_SIZE_TOKENS, 500),
  chunkOverlapTokens: num(process.env.CHUNK_OVERLAP_TOKENS, 50),
  topK: num(process.env.RAG_TOP_K, 5),
  minSimilarity: num(process.env.RAG_MIN_SIMILARITY, 0.4),
  historyLimit: num(process.env.HISTORY_MESSAGES, 10),
  maxContextChars: 24000,

  maxPdfBytes: num(process.env.MAX_PDF_MB, 10) * 1024 * 1024,
  maxDocsPerConversation: 5,
  maxChunksPerDoc: 600,
  maxImages: 3,
  maxImageBytes: 3 * 1024 * 1024,
  maxMessageChars: 8000,

  bucket: process.env.SUPABASE_BUCKET || "uploads",

  // Optional, user-supplied price assumptions (USD per 1M tokens).
  price: {
    input: num(process.env.PRICE_PER_M_INPUT_TOKENS, 0),
    output: num(process.env.PRICE_PER_M_OUTPUT_TOKENS, 0),
    embedding: num(process.env.PRICE_PER_M_EMBEDDING_TOKENS, 0),
  },
};
