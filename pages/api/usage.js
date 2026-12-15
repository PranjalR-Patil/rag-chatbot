import { requireUser } from "../../lib/session";
import { query } from "../../lib/db";
import { sendError } from "../../lib/errors";
import { estimateCost } from "../../lib/usage";

// Token usage for the signed-in user. Cost is an ESTIMATE from prices you set in env.
export default async function handler(req, res) {
  try {
    const user = await requireUser(req, res);
    const { rows } = await query(
      `SELECT kind, count(*)::int AS requests, sum(input_tokens)::bigint AS input_tokens, sum(output_tokens)::bigint AS output_tokens
         FROM usage_log WHERE user_id=$1 GROUP BY kind`,
      [user.id]
    );
    const t = { input: 0, output: 0, embedding: 0 };
    for (const r of rows) {
      if (r.kind === "embedding") t.embedding += Number(r.input_tokens);
      else { t.input += Number(r.input_tokens); t.output += Number(r.output_tokens); }
    }
    res.json({ byKind: rows, estimatedCostUsd: estimateCost(t), note: "Estimate using PRICE_PER_M_* env values (0 if unset)." });
  } catch (e) {
    sendError(res, e);
  }
}
