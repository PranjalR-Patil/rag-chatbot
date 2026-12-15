import React from "react";

// Shows the REAL retrieved chunks (file + page) that were given to the model.
const ChunkSourceList = ({ sources }) => {
  if (!sources || sources.length === 0) return null;
  return (
    <div className="sources">
      <div className="sources-title">Sources retrieved</div>
      <ul>
        {sources.map((s) => (
          <li key={s.index} title={s.snippet}>
            <b>[{s.index}]</b> {s.filename}, page {s.page} <span className="muted">· match {Math.round(s.similarity * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ChunkSourceList;
