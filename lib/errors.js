// Centralised error handling: every route throws HttpError (or any error) and
// calls sendError(). Internal details are logged on the server, never sent out.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Turn errors from Gemini / Postgres / Supabase into safe, friendly HttpErrors.
function normalize(err) {
  if (err instanceof HttpError) return err;
  const msg = String((err && err.message) || err || "");
  const status = err && (err.status || err.code);

  if (/API key|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg) || status === 401 || status === 403)
    return new HttpError(502, "The Gemini API key was rejected. Check GEMINI_API_KEY.");
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg))
    return new HttpError(429, "Gemini rate limit reached. Wait a moment and try again.");
  if (status === 404 && /model/i.test(msg))
    return new HttpError(502, "The configured Gemini model was not found. Check GEMINI_MODEL.");
  if (/exceeds the maximum number of tokens|context/i.test(msg) && /token/i.test(msg))
    return new HttpError(413, "That request is too large for the model's context window.");
  if (/timeout|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|connection terminated/i.test(msg))
    return new HttpError(503, "A backend service timed out. Please try again.");
  return new HttpError(500, "Something went wrong on the server.");
}

function sendError(res, err) {
  const e = normalize(err);
  if (e.status >= 500) console.error("[api error]", err);
  if (res.headersSent) return; // SSE already started: caller sends an error event instead
  res.status(e.status).json({ error: e.message });
}

module.exports = { HttpError, normalize, sendError };
