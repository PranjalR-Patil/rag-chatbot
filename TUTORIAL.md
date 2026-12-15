# How this app works (for learners)

Read this top to bottom once, then open the files it mentions.

## The big picture

```
Browser (pages/index.js)  --fetch-->  API routes (pages/api/*)  -->  Gemini
                                              |
                                              +--> Postgres (+pgvector)   +--> Supabase Storage (files)
```
The browser never talks to Gemini or the database. It only calls our API routes, and the routes hold the secrets.

## 1. Who are you? (login and security)

- `pages/api/auth/[...nextauth].js` + `lib/auth.js`: NextAuth sends you to Google. When you come back, the `jwt` callback saves you in our `users` table and puts **our database id** into a signed cookie.
- `lib/session.js` -> `requireUser()` is called first in every API route. It verifies the cookie and returns the user. **We never read a user id from the request body**, because anyone could fake that.
- `proxy.js` redirects signed-out visitors away from pages. That's only a convenience; the real protection is `requireUser()` on every API.

## 2. Normal chat and memory (`pages/api/chat.js`, `lib/history.js`)

1. Check the user and that the conversation belongs to them (`getOwnedConversation`).
2. Load the last 10 messages **from the database** (so a refresh doesn't lose them).
3. Save your message, send history + your message to Gemini, save the answer.

## 3. Streaming (SSE)

Gemini yields text a few words at a time (`lib/gemini.js`, `generateContentStream`). The route writes each piece to the response as `data: {...}\n\n`. In the browser (`pages/index.js`, `send()`), `fetch` gives a `reader` that we read in a loop and append to the message. Why not `EventSource`? It can only do GET requests; we need POST.

## 4. RAG: asking questions about a PDF

**Ingestion** (`api/upload.js` -> browser uploads file -> `api/process.js` -> `lib/ingest.js`):
1. *Upload:* the PDF goes directly to Supabase Storage (Vercel limits request size).
2. *Extract* (`lib/pdf.js`): text page by page, so we know page numbers.
3. *Chunk* (`lib/chunker.js`): ~500-token pieces with 50 tokens of overlap, never crossing a page.
4. *Embed* (`lib/embedder.js`): Gemini turns each chunk into 768 numbers (a vector) that capture its *meaning*. Similar meaning = vectors pointing the same way.
5. *Store*: chunks + vectors go into `document_chunks` in one transaction. Only then is the document marked `ready`.

**Asking** (inside `api/chat.js`):
1. Embed your question with the same model.
2. `lib/vectorSearch.js` asks Postgres for the 5 chunks whose vectors are closest (cosine distance `<=>`), **filtered by your user id in the SQL**.
3. Chunks scoring below the similarity threshold are dropped.
4. `lib/prompts.js` wraps the chunks in `<excerpt>` tags and tells Gemini: answer only from these, cite `[1]`, and say so if the answer isn't there.
5. The citation list shown in the UI is built from the **database rows**, not from what the model wrote, so it can't be invented.

## 5. Images

The browser shrinks the picture (`lib/clientImage.js`) and sends it as base64. The server checks the real file bytes (not just the claimed type), stores it in Storage, and passes it to Gemini as an `inlineData` part next to the text.

## 6. Keeping users' data separate

Three layers:
1. **Every query has `WHERE user_id = <from session>`**, including the vector search.
2. **The database enforces it too:** composite foreign keys make it impossible to store a chunk or message under a different user than its parent.
3. **Row Level Security is on with no policies**, so Supabase's public API can read nothing even if someone found the keys.

`tests/isolation.integration.js` proves layer 1 and 2 against a real database.

## 7. Why it works on Vercel

- No local disk: files live in Supabase Storage.
- Tiny DB pool + Supabase's pooler, because each serverless instance has its own pool.
- Streaming uses plain `res.write`, and `compress: false` in `next.config.js` stops buffering.
- `vercel.json` raises the time limit for the two slow routes to 60 s.
