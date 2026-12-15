// The ONLY place that talks to Gemini for text. Uses Google's official SDK.
const { GoogleGenAI } = require("@google/genai");
const config = require("./config");
const { HttpError } = require("./errors");

function getAI() {
  if (!process.env.GEMINI_API_KEY) throw new HttpError(500, "GEMINI_API_KEY is not configured on the server.");
  if (!global._genai) global._genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return global._genai;
}

/**
 * Real streaming: Gemini sends text pieces as it generates them and we yield
 * each one immediately. Nothing is "faked" by splitting a finished answer.
 * Yields {text} for each piece, then one {usage} at the end.
 */
async function* streamChat({ contents, systemInstruction, abortSignal }) {
  const stream = await getAI().models.generateContentStream({
    model: config.geminiModel,
    contents,
    config: { systemInstruction, temperature: 0.4, abortSignal },
  });
  let usage = null;
  for await (const chunk of stream) {
    if (chunk.usageMetadata) usage = chunk.usageMetadata;
    const text = chunk.text; // only visible text (thinking tokens are excluded)
    if (text) yield { text };
  }
  yield { usage };
}

module.exports = { getAI, streamChat };
