import React from "react";
import ChunkSourceList from "./ChunkSourceList";

// One chat bubble. `sources` (RAG citations) are shown separately from the answer text.
const ChatMessage = ({ role, content, images = [], sources = [], streaming }) => (
  <div className={`msg ${role}`}>
    <div className="bubble">
      {images.length > 0 && (
        <div className="msg-images">
          {images.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={src} alt="attachment" />
          ))}
        </div>
      )}
      {content ? <div className="text">{content}</div> : streaming ? <span className="typing"><i /><i /><i /></span> : null}
      {role === "assistant" && <ChunkSourceList sources={sources} />}
    </div>
  </div>
);

export default ChatMessage;
