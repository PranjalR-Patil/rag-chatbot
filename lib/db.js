// PostgreSQL access. Serverless note: every Vercel function instance gets its own
// pool, so we keep it tiny (max 1) and rely on Supabase's pooler (port 6543)
// to multiplex many instances onto few real database connections.
const { Pool } = require("pg");

function buildPool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const local = /localhost|127\.0\.0\.1/.test(url);
  // Strip ?sslmode=... from the URL and set ssl explicitly (hosted certs are not
  // in Node's default trust store for the pooler).
  const clean = url.replace(/([?&])sslmode=[^&]*&?/, "$1").replace(/[?&]$/, "");
  return new Pool({
    connectionString: clean,
    max: process.env.VERCEL ? 1 : 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
    ssl: local ? false : { rejectUnauthorized: false },
  });
}

// Reuse the pool across hot reloads in dev.
function getPool() {
  if (!global._pgPool) global._pgPool = buildPool();
  return global._pgPool;
}

// Always parameterised: values go in `params`, never string-concatenated into SQL.
const query = (text, params) => getPool().query(text, params);

async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { query, withTransaction, getPool };
