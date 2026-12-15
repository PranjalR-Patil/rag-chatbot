// Extract text PAGE BY PAGE (pdf-parse normally returns one big string, which would
// lose page numbers). Its `pagerender` hook lets us capture each page separately.
// We import the inner file because pdf-parse's index.js runs a debug routine that
// tries to read a test PDF from disk, which crashes in serverless bundles.
const pdfParse = require("pdf-parse/lib/pdf-parse.js");
const { HttpError } = require("./errors");

async function extractPages(buffer) {
  const pages = [];
  const pagerender = async (pageData) => {
    const tc = await pageData.getTextContent({ normalizeWhitespace: true });
    let lastY;
    let text = "";
    for (const item of tc.items) {
      // a change in vertical position = a new line
      text += lastY === undefined || lastY === item.transform[5] ? item.str : "\n" + item.str;
      lastY = item.transform[5];
    }
    pages.push(text);
    return text;
  };

  try {
    await pdfParse(Buffer.from(buffer), { pagerender }); // copy: pdf.js may consume the buffer it is given
  } catch (e) {
    throw new HttpError(422, "This PDF could not be read. It may be corrupted or password-protected.");
  }

  const result = pages.map((text, i) => ({ page: i + 1, text: text.trim() }));
  const totalChars = result.reduce((n, p) => n + p.text.length, 0);
  if (result.length === 0 || totalChars < 50) {
    throw new HttpError(
      422,
      "No text could be extracted. This looks like a scanned/image-only PDF; OCR is not supported yet."
    );
  }
  return result.filter((p) => p.text.length > 0);
}

module.exports = { extractPages };
