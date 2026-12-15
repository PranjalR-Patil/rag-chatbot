// Gemini embeddings. The SAME model + dimensions are used for document chunks and
// for user questions - vectors from different models are not comparable.
const config = require("./config");
const { getAI } = require("./gemini");
const { HttpError } = require("./errors");

const BATCH_SIZE = 100; // Gemini's limit per batch request
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reduced-size embeddings are not unit length; normalising makes cosine maths clean.
function normalize(v) {
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

async function embedBatchWithRetry(texts, taskType) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await getAI().models.embedContent({
        model: config.embeddingModel,
        contents: texts, // array => one embedding per string, in the same order
        config: { taskType, outputDimensionality: config.embeddingDims },
      });
      const vectors = (res.embeddings || []).map((e) => e.values);
      if (vectors.length !== texts.length) throw new Error("Embedding count mismatch");
      for (const v of vectors) {
        if (!v || v.length !== config.embeddingDims)
          throw new Error(`Embedding has ${v ? v.length : 0} dimensions, expected ${config.embeddingDims}`);
      }
      return vectors.map(normalize);
    } catch (e) {
      lastErr = e;
      const retryable = e.status === 429 || e.status >= 500 || /fetch failed|ETIMEDOUT/i.test(String(e.message));
      if (!retryable || attempt === 3) break;
      await sleep(1000 * 2 ** attempt); // 1s, 2s, 4s
    }
  }
  throw lastErr;
}

/** Embed many texts in batches. Returns vectors in the same order as `texts`. */
async function embedTexts(texts, taskType = "RETRIEVAL_DOCUMENT") {
  const out = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    out.push(...(await embedBatchWithRetry(texts.slice(i, i + BATCH_SIZE), taskType)));
  }
  return out;
}

async function embedQuery(text) {
  const [v] = await embedTexts([text], "RETRIEVAL_QUERY");
  if (!v) throw new HttpError(502, "Failed to embed the question.");
  return v;
}

module.exports = { embedTexts, embedQuery };
