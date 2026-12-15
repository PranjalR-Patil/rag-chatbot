import React, { useRef } from "react";

// A button that opens the file picker and hands the chosen PDF to the parent.
const PdfUploader = ({ onUpload, disabled }) => {
  const fileInput = useRef();
  return (
    <>
      <input
        type="file"
        accept="application/pdf,.pdf"
        ref={fileInput}
        hidden
        onChange={(e) => {
          const f = e.target.files[0];
          e.target.value = ""; // allow re-selecting the same file
          if (f) onUpload(f);
        }}
      />
      <button type="button" className="icon-btn" disabled={disabled} title="Upload a PDF" onClick={() => fileInput.current.click()}>
        📄
      </button>
    </>
  );
};

export default PdfUploader;
