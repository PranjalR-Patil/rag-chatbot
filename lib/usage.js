// Usage tracking. We store token COUNTS (from Gemini when it reports them, else an
// estimate) and compute dollars only from prices YOU configure - we never invent prices.
const { query } = require("./db");
const config = require("./config");

async function logUsage(userId, kind, model, inputTokens = 0, outputTokens = 0) {
  try {
    await query(
      "INSERT INTO usage_log (user_id, kind, model, input_tokens, output_tokens) VALUES ($1,$2,$3,$4,$5)",
      [userId, kind, model, Math.round(inputTokens), Math.round(outputTokens)]
    );
  } catch (e) {
    console.error("usage log failed", e.message); // never break a chat because of bookkeeping
  }
}

function estimateCost({ input, output, embedding }) {
  const p = config.price;
  return (input * p.input + output * p.output + embedding * p.embedding) / 1e6;
}

module.exports = { logUsage, estimateCost };
