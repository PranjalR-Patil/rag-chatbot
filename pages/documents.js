import React, { useEffect, useState } from "react";

export default function DocumentsPage() {
  const [docs, setDocs] = useState(null);
  const [error, setError] = useState("");

  const load = () =>
    fetch("/api/documents").then(async (r) => {
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setDocs(d.documents);
    }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function del(id) {
    if (!confirm("Delete this document and its embeddings?")) return;
    const r = await fetch(`/api/documents?id=${id}`, { method: "DELETE" });
    if (!r.ok) setError((await r.json()).error); else load();
  }

  return (
    <main className="page">
      <p><a className="link" href="/">← Back to chat</a></p>
      <h1>My documents</h1>
      {error && <p className="error">{error}</p>}
      {docs && docs.length === 0 && <p className="muted">No documents yet. Upload a PDF from the chat.</p>}
      {docs && docs.map((d) => (
        <div key={d.id} className="doc-row">
          <div>
            <b>📄 {d.filename}</b> <span className="muted">· {d.status}{d.page_count ? ` · ${d.page_count} pages` : ""}</span>
            <div className="muted">In chat: <a className="link" href={`/?c=${d.conversation_id}`}>{d.conversation_title}</a></div>
          </div>
          <button className="link" onClick={() => del(d.id)}>Delete</button>
        </div>
      ))}
    </main>
  );
}
