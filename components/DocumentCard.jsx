import React from "react";

const LABEL = { uploading: "Uploading…", processing: "Processing…", ready: "Ready", failed: "Failed" };

const DocumentCard = ({ doc, onRetry }) => (
  <div className={`doc ${doc.status}`}>
    <span className="doc-name">📄 {doc.filename}</span>
    <span className="doc-status">{LABEL[doc.status] || doc.status}</span>
    {doc.status === "failed" && (
      <span className="doc-error">
        {doc.error || "Processing failed."} {onRetry && <button className="link" onClick={() => onRetry(doc)}>Retry</button>}
      </span>
    )}
  </div>
);

export default DocumentCard;
