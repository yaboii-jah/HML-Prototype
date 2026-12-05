"use client";

import { useContext, useState } from "react";
import { PdfDocumentViewer } from "@/src/components/PdfDocumentViewer";
import { LoadingImage } from "@/src/components/ui/LoadingImage";
import { RecordModal, RecordModalVisibility } from "@/src/components/ui/RecordModal";
import type { QuoteFile } from "@/src/domain/quotations/drafts";
import { useWideQuotationSource } from "@/src/features/requests/QuoteSourcePreview";

function Preview({ file, compact = false }: { file: QuoteFile; compact?: boolean }) {
  const url = `/api/quotation-files/${file.id}`;
  return <div className="quote-source-file">
    <a className="text-link quote-source-original" href={url} target="_blank" rel="noreferrer">Open document ↗</a>
    {file.mime === "application/pdf"
      ? <PdfDocumentViewer sourceUrl={url} fileName={file.name} compact={compact} />
      : <div className="quote-source-image-scroll"><LoadingImage src={url} alt={file.name} /></div>}
  </div>;
}

export function QuotationSupplierSource({ files, children }: { files: QuoteFile[]; children: React.ReactNode }) {
  const wide = useWideQuotationSource();
  const visible = useContext(RecordModalVisibility);
  const [hidden, setHidden] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [fileId, setFileId] = useState("");
  const file = files.find(candidate => candidate.id === fileId) ?? files[0];
  const inline = wide && !hidden;
  const controls = <div className="quote-source-picker">
    <select aria-label="Source document" disabled={!file} value={file?.id ?? ""} onChange={event => setFileId(event.target.value)}>
      {files.length ? files.map((original, index) => <option key={original.id} value={original.id}>{index + 1}. {original.name}</option>)
        : <option value="">No source attached</option>}
    </select>
  </div>;
  return <div className={`quote-material-workspace${inline ? " has-source" : ""}`}>
    <div className="live-quote-materials">
      {!inline && files.length > 0 && <button className="button secondary live-quote-show-source" type="button" onClick={() => {
        if (wide) setHidden(false);
        else setExpanded(true);
      }}>{wide ? "Show source" : "Supplier source"}</button>}
      {children}
    </div>
    {inline && <aside className="quote-source-panel live-quote-source" aria-label="Supplier quotation source">
      <header><strong>Supplier source</strong><button type="button" className="text-link" onClick={() => setHidden(true)}>Hide source</button></header>
      {controls}
      {file && <button type="button" className="button secondary live-quote-expand" onClick={() => setExpanded(true)}>Expand source</button>}
      <div className="quote-source-preview">
        {file && visible && !expanded ? <Preview key={file.id} file={file} compact />
          : !file && <p className="quote-source-empty">Attach a supplier original to preview it here.</p>}
      </div>
    </aside>}
    {expanded && <RecordModal open title="Supplier source" onClose={() => setExpanded(false)}>
      {controls}
      {file && visible && <div className="live-quote-expanded-preview"><Preview key={file.id} file={file} /></div>}
    </RecordModal>}
  </div>;
}
