const test = require("node:test");
const assert = require("node:assert");
const { chunkPages, estimateTokens } = require("../lib/chunker");

const sentence = (n) => `This is sentence number ${n} about databases and vectors.`; // ~14 tokens
const page = (from, count) => Array.from({ length: count }, (_, i) => sentence(from + i)).join(" ");

test("chunks respect the 500-token limit", () => {
  const chunks = chunkPages([{ page: 1, text: page(0, 300) }], { chunkSize: 500, overlap: 50 });
  assert.ok(chunks.length > 1);
  for (const c of chunks) assert.ok(c.tokens <= 500, `chunk too big: ${c.tokens}`);
});

test("consecutive chunks overlap by roughly 50 tokens", () => {
  const chunks = chunkPages([{ page: 1, text: page(0, 300) }], { chunkSize: 500, overlap: 50 });
  for (let i = 1; i < chunks.length; i++) {
    const prevSentences = chunks[i - 1].content.split(". ");
    const lastOfPrev = prevSentences[prevSentences.length - 1].replace(/\.$/, "");
    assert.ok(chunks[i].content.includes(lastOfPrev), "next chunk should start with the end of the previous one");
  }
  const second = chunks[1].content;
  const overlapText = chunks[0].content.slice(-400);
  assert.ok(overlapText.split(" ").some((w) => second.includes(w)));
});

test("page numbers are preserved and chunks never cross pages", () => {
  const chunks = chunkPages([{ page: 3, text: page(0, 5) }, { page: 4, text: page(100, 5) }]);
  assert.deepStrictEqual(chunks.map((c) => c.page), [3, 4]);
  assert.ok(!chunks[0].content.includes("number 100"));
});

test("chunk indexes are sequential across pages", () => {
  const chunks = chunkPages([{ page: 1, text: page(0, 120) }, { page: 2, text: page(500, 120) }]);
  chunks.forEach((c, i) => assert.strictEqual(c.chunkIndex, i));
});

test("a huge unbroken text is still split under the limit", () => {
  const chunks = chunkPages([{ page: 1, text: "word ".repeat(3000) }], { chunkSize: 500, overlap: 50 });
  for (const c of chunks) assert.ok(estimateTokens(c.content) <= 500);
});

test("settings are configurable, bad settings rejected", () => {
  const small = chunkPages([{ page: 1, text: page(0, 40) }], { chunkSize: 100, overlap: 10 });
  assert.ok(small.every((c) => c.tokens <= 100));
  assert.throws(() => chunkPages([{ page: 1, text: "x" }], { chunkSize: 50, overlap: 50 }));
});

test("empty pages produce no chunks", () => {
  assert.strictEqual(chunkPages([{ page: 1, text: "   " }]).length, 0);
});
