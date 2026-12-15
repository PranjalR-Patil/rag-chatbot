const config = require("./config");
const { HttpError } = require("./errors");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);
function requireUuid(v, name) {
  if (!isUuid(v)) throw new HttpError(400, `Invalid or missing ${name}.`);
  return v;
}

// Never trust a client-declared MIME type: check the file's first bytes ("magic numbers").
const SIGNATURES = {
  "image/png": (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/jpeg": (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) => b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP",
};
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function validateImages(images) {
  if (images === undefined || images === null) return [];
  if (!Array.isArray(images)) throw new HttpError(400, "images must be an array.");
  if (images.length > config.maxImages) throw new HttpError(400, `At most ${config.maxImages} images per message.`);
  return images.map((img, i) => {
    const mimeType = img && img.mimeType;
    if (!SIGNATURES[mimeType]) throw new HttpError(400, `Image ${i + 1}: unsupported type. Use PNG, JPEG or WebP.`);
    if (typeof img.data !== "string" || !img.data) throw new HttpError(400, `Image ${i + 1}: missing image data.`);
    const buffer = Buffer.from(img.data, "base64");
    if (buffer.length === 0) throw new HttpError(400, `Image ${i + 1}: invalid image data.`);
    if (buffer.length > config.maxImageBytes)
      throw new HttpError(413, `Image ${i + 1} is too large (max ${config.maxImageBytes / 1024 / 1024} MB).`);
    if (!SIGNATURES[mimeType](buffer)) throw new HttpError(400, `Image ${i + 1}: file contents do not match ${mimeType}.`);
    return { mimeType, buffer, base64: img.data, ext: EXT[mimeType] };
  });
}

const isPdfBuffer = (b) => b.length > 5 && b.toString("ascii", 0, 5) === "%PDF-";

function validatePdfMeta({ filename, size, contentType }) {
  if (typeof filename !== "string" || !/\.pdf$/i.test(filename)) throw new HttpError(400, "Only .pdf files are accepted.");
  if (contentType !== "application/pdf") throw new HttpError(400, "File type must be application/pdf.");
  if (!Number.isFinite(size) || size <= 0) throw new HttpError(400, "Empty file.");
  if (size > config.maxPdfBytes) throw new HttpError(413, `PDF too large (max ${config.maxPdfBytes / 1024 / 1024} MB).`);
  // Keep only a safe display name (storage path uses the document id, not this).
  return filename.replace(/[^\w.\- ()]/g, "_").slice(0, 150);
}

module.exports = { isUuid, requireUuid, validateImages, isPdfBuffer, validatePdfMeta };
