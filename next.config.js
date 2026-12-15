/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  // Next compresses responses by default; compression buffers small writes,
  // which would make Server-Sent Events arrive in lumps instead of live.
  compress: false,
  // These packages use Node-only features; keep them out of the webpack bundle.
  serverExternalPackages: ["pdf-parse", "pg"],
};
