# AI Chatbot: Gemini + PDF RAG + Images + Google Login

A full-stack JavaScript app (Next.js, Pages Router) with:

- **Normal chat** with memory (last 10 messages from the database)
- **PDF question answering (RAG)** with page-level source citations
- **Image understanding** (attach pictures to a message)
- **Streaming** answers (Server-Sent Events)
- **Google sign-in** (NextAuth) and **strict per-user data isolation**
- Built for **Vercel** (Supabase Postgres + pgvector + Storage)

All AI uses **one Gemini API key** (`@google/genai`). No OpenAI/Anthropic. New to the code? Read **TUTORIAL.md**.

## Stack

| Piece | Choice |
|---|---|
| Framework | Next.js 16, Pages Router, JavaScript |
| Auth | NextAuth v4, Google provider, JWT sessions |
| Chat model | `gemini-3.8-flash` (env `GEMINI_MODEL`) |
| Embeddings | `gemini-embedding-001`, 768 dimensions |
| Database | Supabase Postgres + pgvector (raw SQL via `pg`) |
| Files | Supabase Storage (private bucket) |
| PDF parsing | `pdf-parse` (per page) |

## 1. Get your keys

### Gemini
1. Open https://aistudio.google.com/apikey, create a key.
2. Put it in `GEMINI_API_KEY`. If the default model isn't available to your key, set `GEMINI_MODEL` to another current Flash model listed at https://ai.google.dev/gemini-api/docs/models.

### Supabase (database + storage)
1. Create a free project at https://supabase.com.
2. **SQL Editor** -> paste all of `sql/schema.sql` -> Run. (It also enables pgvector.)
3. **Storage** -> New bucket -> name `uploads`, **Private**, file size limit `10 MB`.
4. **Project Settings -> Database -> Connection string -> Transaction pooler** (port 6543). Copy it into `DATABASE_URL` (replace the password).
5. **Project Settings -> API**: copy the Project URL into `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL`; the `anon`/publishable key into `NEXT_PUBLIC_SUPABASE_ANON_KEY`; the `service_role`/secret key into `SUPABASE_SERVICE_ROLE_KEY`. **The service-role key is a secret: server only.**

### Google OAuth (login)
1. https://console.cloud.google.com -> create/select a project.
2. **APIs & Services -> OAuth consent screen**: User type External, fill the app name and your email. While the app is in *Testing*, only listed **test users** can sign in; add your Google accounts (add two for the isolation test). Click **Publish app** when you want anyone to be able to sign in (basic profile/email scopes need no verification).
3. **Credentials -> Create credentials -> OAuth client ID -> Web application**.
   - Authorized JavaScript origins: `http://localhost:3000` and `https://YOUR-APP.vercel.app`
   - Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google` and `https://YOUR-APP.vercel.app/api/auth/callback/google`
4. Copy the Client ID and Secret into `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. (These are for login only, not AI keys.)

### NextAuth secret
`openssl rand -base64 32` -> `NEXTAUTH_SECRET`.

## 2. Run locally

```bash
npm install
cp .env.example .env.local     # fill in every value
npm run dev                    # http://localhost:3000
```

## 3. Tests

```bash
npm test                       # unit tests (chunker, validation, prompt safety) - no setup needed
DATABASE_URL=postgresql://... npm run test:integration   # real Postgres + pgvector: isolation, search, ingestion
```
Integration tests need a Postgres with `sql/schema.sql` applied. They use synthetic vectors and a stubbed embedding call, so they need no Gemini key.

### Manual checklist (needs your real keys)
1. Sign in with Google; refresh: still signed in; sign out works.
2. Send a normal message; watch it stream. Refresh: history is still there. Create a second chat; they stay separate.
3. Upload a PDF (status goes Processing -> Ready), ask something it contains: answer cites `[1]` and a "Sources retrieved" list shows file + page. Ask something it does **not** contain: it says it can't find it.
4. Attach an image + a question; the image shows in the history after refresh.
5. **Isolation:** sign in with a second Google account (another browser profile). It must see none of the first account's chats/documents, and `GET /api/conversations/<first account's id>` must return 404.
6. While signed out, `curl https://YOUR-APP/api/conversations` returns 401.

## 4. Deploy to Vercel

1. Push this folder to a new GitHub repo (`.env*` files are git-ignored).
2. https://vercel.com/new -> import the repo (framework: Next.js).
3. **Environment Variables**: add everything from `.env.example` (`NEXTAUTH_URL` = your Vercel URL, e.g. `https://my-app.vercel.app`). If you don't know the URL yet, deploy once, then set it and redeploy.
4. Add the production URLs to the Google OAuth client (step above) and redeploy.
5. Re-run the manual checklist **on the live URL**. A successful build is not proof it works.

## Project structure

```
pages/
  index.js              unified chat UI (sidebar, messages, composer)
  login.js              Google sign-in page
  documents.js          list/delete your PDFs
  chat/[docId].js       opens the conversation that holds a document
  api/auth/[...nextauth].js   NextAuth (Google)
  api/chat.js           unified chat: memory + RAG + images + SSE streaming
  api/upload.js         register a PDF, return a signed upload URL
  api/process.js        extract -> chunk -> embed -> store
  api/conversations/    list/create, open/delete
  api/documents.js      list/delete documents
  api/usage.js          token usage + estimated cost
lib/
  config.js errors.js db.js validation.js storage.js usage.js
  auth.js session.js    NextAuth options + requireUser()
  history.js            conversation memory
  chunker.js pdf.js embedder.js vectorSearch.js ingest.js   the RAG pipeline
  gemini.js prompts.js  Gemini streaming + prompt text
  clientImage.js        browser-side image resize
components/             ChatMessage, ChunkSourceList, DocumentCard, PdfUploader
proxy.js                redirects signed-out visitors away from pages
sql/schema.sql          the database
tests/                  unit + integration tests
```

## Key decisions

- **Next.js only, no Express.** The starter had no backend server; Next API routes run as Vercel functions.
- **Next 16, not 14.** Next 14 is end-of-life with known security advisories (`npm audit` is clean on 16). The Pages Router is unchanged.
- **PDFs upload straight to Supabase Storage** using a signed URL, because Vercel rejects request bodies over ~4.5 MB.
- **Raw SQL instead of Prisma**, because pgvector's `<=>` operator is not supported by Prisma's query builder, and plain SQL makes the user-id filter visible.
- **JWT sessions + our own `users` table** instead of a NextAuth adapter: fewer moving parts. The user's database id is placed in the session on sign-in.
- **768-dim embeddings** (the model supports up to 3072): smaller and faster, and within HNSW's 2000-dimension limit.
- Token counts are **estimated** (about 4 characters per token) in the chunker. Costs are computed only from prices you set (`PRICE_PER_M_*`), never invented.

## Known limitations

- **No OCR.** Scanned/image-only PDFs are rejected with a clear message.
- **Older images aren't re-sent.** Gemini sees images only in the message they were attached to; history is text-only (to control cost).
- **One-request PDF processing** (max 60 s on Vercel). Very long PDFs (over about 600 chunks) are rejected.
- Combined inputs: an image plus a question in a conversation with PDFs uses **both** (excerpts + image), but retrieval is based on your text only.
- Supabase's pgvector must be recent (0.8+) for best filtered-search recall; older versions still return correct, user-filtered results.
- Not verified here: Google login, Gemini calls, Supabase Storage, streaming in a browser, and the Vercel deployment itself. These need your credentials.
