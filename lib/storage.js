// Persistent file storage (Supabase Storage). Vercel functions have no durable disk,
// so PDFs and images live here. The bucket is PRIVATE; we hand out short-lived
// signed URLs only after the server has verified ownership.
const { createClient } = require("@supabase/supabase-js");
const config = require("./config");
const { HttpError } = require("./errors");

function admin() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    throw new HttpError(500, "Supabase storage is not configured on the server.");
  if (!global._sb) global._sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  return global._sb.storage.from(config.bucket);
}

async function createSignedUpload(path) {
  const { data, error } = await admin().createSignedUploadUrl(path);
  if (error) throw new Error("Storage: " + error.message);
  return data; // { path, token }
}
async function download(path) {
  const { data, error } = await admin().download(path);
  if (error || !data) throw new Error("Storage download failed: " + (error && error.message));
  return Buffer.from(await data.arrayBuffer());
}
async function upload(path, buffer, contentType) {
  const { error } = await admin().upload(path, buffer, { contentType, upsert: false });
  if (error) throw new Error("Storage upload failed: " + error.message);
}
async function signedUrls(paths, seconds = 3600) {
  if (!paths.length) return [];
  const { data, error } = await admin().createSignedUrls(paths, seconds);
  if (error) throw new Error("Storage: " + error.message);
  return data.map((d) => d.signedUrl);
}
async function remove(paths) {
  if (!paths.length) return;
  const { error } = await admin().remove(paths);
  if (error) console.error("Storage remove failed:", error.message); // best effort
}

module.exports = { createSignedUpload, download, upload, signedUrls, remove };
