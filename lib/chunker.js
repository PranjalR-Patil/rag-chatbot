// WHY chunking matters:
//  - An embedding turns a piece of text into ONE vector. If a chunk is huge it
//    mixes many topics and matches nothing precisely; if it is tiny it lacks
//    context. ~500 tokens is a common sweet spot.
//  - WHY overlap: an answer can sit across a boundary. Repeating the last ~50
//    tokens of one chunk at the start of the next keeps that context together.
//
// We have no tokenizer dependency, so tokens are ESTIMATED as chars / 4
// (a standard rule of thumb for English). Chunks never cross a page boundary,
// so every chunk has one exact page number for citations.
const CHARS_PER_TOKEN = 4;
const estimateTokens = (t) => Math.ceil(t.length / CHARS_PER_TOKEN);

// Split into sentences, keeping paragraph breaks as boundaries.
function splitSentences(text) {
  const out = [];
  for (const para of text.split(/\n{2,}/)) {
    const flat = para.replace(/\s+/g, " ").trim();
    if (!flat) continue;
    for (const s of flat.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/)) if (s.trim()) out.push(s.trim());
  }
  return out;
}

// A single "sentence" bigger than a whole chunk (tables, code) is cut by words.
function splitLong(sentence, maxTokens) {
  if (estimateTokens(sentence) <= maxTokens) return [sentence];
  const parts = [];
  let cur = [];
  for (const w of sentence.split(" ")) {
    if (estimateTokens([...cur, w].join(" ")) > maxTokens && cur.length) {
      parts.push(cur.join(" "));
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) parts.push(cur.join(" "));
  return parts;
}

function chunkPage(text, { chunkSize, overlap }) {
  const sentences = splitSentences(text).flatMap((s) => splitLong(s, chunkSize));
  const chunks = [];
  let cur = [];
  let curTok = 0;
  let fresh = 0; // sentences in `cur` that are NOT just carried-over overlap

  const flush = () => {
    chunks.push(cur.join(" "));
    // carry the tail of this chunk into the next one as overlap
    const tail = [];
    let tailTok = 0;
    for (let i = cur.length - 1; i >= 0 && tailTok < overlap; i--) {
      tail.unshift(cur[i]);
      tailTok += estimateTokens(cur[i]);
    }
    cur = tail;
    curTok = tailTok;
    fresh = 0;
  };

  for (const s of sentences) {
    const t = estimateTokens(s);
    if (curTok + t > chunkSize && fresh > 0) {
      flush();
      if (curTok + t > chunkSize) {
        // overlap + this sentence would overflow: drop the overlap rather than overflow
        cur = [];
        curTok = 0;
      }
    }
    cur.push(s);
    curTok += t;
    fresh++;
  }
  if (fresh > 0) chunks.push(cur.join(" "));
  return chunks;
}

/**
 * @param {{page:number,text:string}[]} pages
 * @returns {{content:string,page:number,chunkIndex:number,tokens:number}[]}
 */
function chunkPages(pages, { chunkSize = 500, overlap = 50 } = {}) {
  if (overlap >= chunkSize) throw new Error("overlap must be smaller than chunkSize");
  const out = [];
  for (const { page, text } of pages) {
    for (const content of chunkPage(text || "", { chunkSize, overlap })) {
      out.push({ content, page, chunkIndex: out.length, tokens: estimateTokens(content) });
    }
  }
  return out;
}

module.exports = { chunkPages, estimateTokens };
