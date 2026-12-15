import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { signOut, useSession } from "next-auth/react";
import { createClient } from "@supabase/supabase-js";
import ChatMessage from "../components/ChatMessage";
import DocumentCard from "../components/DocumentCard";
import PdfUploader from "../components/PdfUploader";
import { prepareImage } from "../lib/clientImage";

// Small fetch helper: throws an Error with the server's friendly message.
async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export default function Home() {
  const router = useRouter();
  const { data: session } = useSession();
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [docs, setDocs] = useState([]);
  const [input, setInput] = useState("");
  const [images, setImages] = useState([]); // [{mimeType,data,preview}]
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sidebar, setSidebar] = useState(false);
  const bottomRef = useRef();
  const imageInput = useRef();

  const loadList = useCallback(async () => {
    const d = await api("/api/conversations");
    setConversations(d.conversations);
  }, []);

  const openConversation = useCallback(async (id) => {
    setError("");
    setActiveId(id);
    setSidebar(false);
    if (!id) { setMessages([]); setDocs([]); return; }
    try {
      const d = await api(`/api/conversations/${id}`);
      setMessages(d.messages);
      setDocs(d.documents);
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { loadList().catch((e) => setError(e.message)); }, [loadList]);
  // Restore the open conversation after a refresh via ?c=<id>
  useEffect(() => { if (router.isReady && router.query.c) openConversation(router.query.c); }, [router.isReady]); // eslint-disable-line
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  async function ensureConversation() {
    if (activeId) return activeId;
    const d = await api("/api/conversations", { method: "POST" });
    setActiveId(d.conversation.id);
    router.replace({ pathname: "/", query: { c: d.conversation.id } }, undefined, { shallow: true });
    return d.conversation.id;
  }

  function newChat() {
    setActiveId(null); setMessages([]); setDocs([]); setError(""); setSidebar(false);
    router.replace("/", undefined, { shallow: true });
  }

  async function deleteConversation(id, e) {
    e.stopPropagation();
    if (!confirm("Delete this conversation and its files?")) return;
    try {
      await api(`/api/conversations/${id}`, { method: "DELETE" });
      if (id === activeId) newChat();
      loadList();
    } catch (err) { setError(err.message); }
  }

  // ---- PDF upload: register -> upload straight to storage -> process ----------
  async function processDoc(documentId) {
    setDocs((d) => d.map((x) => (x.id === documentId ? { ...x, status: "processing", error: null } : x)));
    try {
      await api("/api/process", { method: "POST", body: JSON.stringify({ documentId }) });
    } catch (e) { setError(e.message); }
    // Reload so the card shows the real final status (ready / failed + reason).
    const d = await api(`/api/conversations/${activeIdRef.current}`).catch(() => null);
    if (d) setDocs(d.documents);
  }
  const activeIdRef = useRef(null);
  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);

  async function uploadPdf(file) {
    setError("");
    try {
      const cid = await ensureConversation();
      activeIdRef.current = cid;
      const reg = await api("/api/upload", {
        method: "POST",
        body: JSON.stringify({ conversationId: cid, filename: file.name, size: file.size, contentType: file.type }),
      });
      setDocs((d) => [...d, { id: reg.documentId, filename: file.name, status: "uploading" }]);
      // The anon key is public by design; it can only use the one-time signed token below.
      const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
      const { error: upErr } = await sb.storage.from(reg.bucket).uploadToSignedUrl(reg.path, reg.token, file, { contentType: "application/pdf" });
      if (upErr) throw new Error("Upload failed: " + upErr.message);
      await processDoc(reg.documentId);
      loadList();
    } catch (e) { setError(e.message); }
  }

  async function onPickImages(e) {
    setError("");
    try {
      const picked = [];
      for (const f of Array.from(e.target.files).slice(0, 3 - images.length)) picked.push(await prepareImage(f));
      setImages((cur) => [...cur, ...picked].slice(0, 3));
    } catch (err) { setError(err.message); }
    e.target.value = "";
  }

  // ---- Send a message and read the SSE stream ---------------------------------
  async function send() {
    const text = input.trim();
    if (busy || (!text && images.length === 0)) return;
    if (docs.some((d) => d.status === "processing" || d.status === "uploading")) { setError("Wait for the PDF to finish processing."); return; }
    setBusy(true); setError("");
    const sentImages = images;
    setInput(""); setImages([]);
    let cid;
    try { cid = await ensureConversation(); } catch (e) { setError(e.message); setBusy(false); return; }

    setMessages((m) => [
      ...m,
      { id: "u" + Date.now(), role: "user", content: text, images: sentImages.map((i) => i.preview) },
      { id: "a" + Date.now(), role: "assistant", content: "", sources: [], streaming: true },
    ]);
    const patchLast = (fn) => setMessages((m) => m.map((x, i) => (i === m.length - 1 ? fn(x) : x)));

    let finished = false;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: cid, message: text, images: sentImages.map(({ mimeType, data }) => ({ mimeType, data })) }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `Request failed (${res.status})`);
      }
      // fetch + ReadableStream (EventSource can't send a POST body)
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const events = buf.split("\n\n");
        buf = events.pop(); // keep the incomplete tail for the next read
        for (const ev of events) {
          if (!ev.startsWith("data: ")) continue;
          const p = JSON.parse(ev.slice(6));
          if (p.type === "meta") patchLast((x) => ({ ...x, sources: p.sources }));
          else if (p.type === "text") patchLast((x) => ({ ...x, content: x.content + p.text }));
          else if (p.type === "done") finished = true;
          else if (p.type === "error") throw new Error(p.message);
        }
      }
      if (!finished) throw new Error("The connection was interrupted before the answer finished.");
    } catch (e) {
      setError(e.message);
    } finally {
      patchLast((x) => ({ ...x, streaming: false }));
      setBusy(false);
      loadList();
    }
  }

  const user = session?.user;
  return (
    <div className="app">
      <aside className={`sidebar ${sidebar ? "open" : ""}`}>
        <button className="btn primary full" onClick={newChat}>+ New chat</button>
        <div className="convos">
          {conversations.map((c) => (
            <div key={c.id} className={`convo ${c.id === activeId ? "active" : ""}`} onClick={() => { openConversation(c.id); router.replace({ pathname: "/", query: { c: c.id } }, undefined, { shallow: true }); }}>
              <span>{c.title}</span>
              <button className="link" title="Delete" onClick={(e) => deleteConversation(c.id, e)}>✕</button>
            </div>
          ))}
        </div>
        <div className="profile">
          {user?.image && /* eslint-disable-next-line @next/next/no-img-element */ <img src={user.image} alt="" referrerPolicy="no-referrer" />}
          <div className="who"><b>{user?.name}</b><span className="muted">{user?.email}</span></div>
          <button className="link" onClick={() => signOut({ callbackUrl: "/login" })}>Sign out</button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu" onClick={() => setSidebar((s) => !s)}>☰</button>
          <span>{conversations.find((c) => c.id === activeId)?.title || "New chat"}</span>
          <a className="link" href="/documents">My documents</a>
        </header>

        <div className="messages">
          {messages.length === 0 && (
            <div className="empty">
              <h2>How can I help?</h2>
              <p>Ask anything, attach an image 🖼️, or upload a PDF 📄 and ask questions about it.</p>
            </div>
          )}
          {messages.map((m) => <ChatMessage key={m.id} {...m} />)}
          <div ref={bottomRef} />
        </div>

        <div className="composer">
          {docs.length > 0 && <div className="docs">{docs.map((d) => <DocumentCard key={d.id} doc={d} onRetry={(x) => processDoc(x.id)} />)}</div>}
          {images.length > 0 && (
            <div className="previews">
              {images.map((im, i) => (
                <div key={i} className="preview">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={im.preview} alt="to send" />
                  <button onClick={() => setImages((c) => c.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
            </div>
          )}
          {error && <div className="error" onClick={() => setError("")}>{error}</div>}
          <div className="row">
            <PdfUploader onUpload={uploadPdf} disabled={busy} />
            <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={onPickImages} />
            <button type="button" className="icon-btn" disabled={busy || images.length >= 3} title="Attach an image" onClick={() => imageInput.current.click()}>🖼️</button>
            <textarea
              value={input}
              rows={1}
              placeholder="Message…"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            />
            <button className="btn primary" disabled={busy} onClick={send}>{busy ? "…" : "Send"}</button>
          </div>
        </div>
      </main>
    </div>
  );
}
