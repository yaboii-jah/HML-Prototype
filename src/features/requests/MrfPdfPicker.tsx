"use client";

import { createContext, useContext, useEffect, useId, useState, type ReactNode, type Ref } from "react";
import { RecordModal } from "@/src/components/ui/RecordModal";
import { PdfDocumentViewer } from "@/src/components/PdfDocumentViewer";
import { InlineError } from "@/src/components/ui/Primitives";
import { MAX_SUPPORTING_PDF } from "@/src/domain/requests/documents";
import type { MrfUploadStatus } from "./MrfDocuments";

export type MrfPdfFeedback = {
  status: MrfUploadStatus | { phase: "submitting" } | null;
  error: string;
  retryable: boolean;
};

export function MrfPdfIcon({ upload = false }: { upload?: boolean }) {
  return <span className="mrf-pdf-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    {upload ? <path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
      : <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8m-8 4h6" />}
  </svg></span>;
}

export function MrfPdfRow({ name, size, status, actions, feedback, retry, previous = false, detail, failed = false }: {
  name: string; size?: string; status: ReactNode; actions?: ReactNode; feedback?: MrfPdfFeedback;
  retry?: () => void; previous?: boolean; detail?: ReactNode; failed?: boolean;
}) {
  const phase = feedback?.status;
  return <div className="mrf-file-row" data-previous={previous} data-failed={failed || Boolean(feedback?.error)}>
    <MrfPdfIcon />
    <div className="mrf-file-meta"><strong>{name}</strong><div>{size && <span>{size}</span>}<span>{status}</span></div></div>
    {actions && <div className="mrf-file-actions">{actions}</div>}
    {phase && <div className="mrf-file-feedback">
      <p role="status">{phase.phase === "uploading" ? `Uploading PDF (${phase.percent}%)`
        : phase.phase === "verifying" ? "Verifying PDF…" : phase.phase === "submitting" ? "Submitting request…" : "Preparing PDF…"}</p>
      {phase.phase === "uploading" ? <progress aria-label="Supporting PDF upload progress" max={100} value={phase.percent} />
        : <div className="mrf-progress-wait" aria-hidden="true"><span /></div>}
    </div>}
    {feedback?.error && <div className="mrf-file-feedback">
      <InlineError message={feedback.error} />
      {feedback.retryable && retry && <button type="button" className="button secondary" onClick={retry}>Retry submission</button>}
    </div>}
    {detail && <div className="mrf-file-feedback">{detail}</div>}
  </div>;
}

export function DocumentDropzone({ accept, help, browse, drop, onFiles, instruction = "Drag and drop or ", disabled = false,
  inputRef, multiple = false, hidden = false }: {
  accept:string; help:string; browse:string; drop:string; instruction?:string; onFiles:(files:FileList)=>void;
  disabled?:boolean; inputRef?:Ref<HTMLInputElement>; multiple?:boolean; hidden?:boolean;
}) {
  const [dragging,setDragging]=useState(false);
  const hint=useId();
  const choose=(files:FileList|null)=>{ if (!disabled&&files?.length) onFiles(files); };
  return <div className="mrf-dropzone" hidden={hidden} data-dragging={dragging} data-disabled={disabled}
    onDragOver={event=>{event.preventDefault();event.dataTransfer.dropEffect=disabled?"none":"copy";if(!disabled)setDragging(true);}}
    onDragLeave={()=>setDragging(false)}
    onDrop={event=>{event.preventDefault();setDragging(false);choose(event.dataTransfer.files);}}>
    <label>
      <input ref={inputRef} type="file" accept={accept} multiple={multiple} aria-describedby={hint} disabled={disabled}
        onChange={event=>{choose(event.currentTarget.files);event.currentTarget.value="";}} />
      <MrfPdfIcon upload />
      <span>{dragging?drop:<>{instruction}<strong>{browse}</strong></>}</span>
    </label>
    <p id={hint}>{help}</p>
  </div>;
}

const Tabs = createContext<{
  files: Record<string, File | undefined>;
  select: (key: string, file: File | null) => void;
  numberDraft: (id: string) => void;
} | null>(null);

export function MrfTabFiles({ children }: { children: ReactNode }) {
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  return <Tabs.Provider value={{
    files,
    select: (key, file) => setFiles(current => ({ ...current, [key]: file ?? undefined })),
    numberDraft: id => setFiles(current => ({ ...current, new: undefined, [id]: current.new })),
  }}>{children}</Tabs.Provider>;
}

export function useMrfTabFiles() {
  const tab = useContext(Tabs);
  if (!tab) throw Error("The MRF editor requires a request layout.");
  return tab;
}

export function MrfPdfPicker({ file, onSelect, disabled = false, feedback, retry, inputRef, showDropzone = true, allowClear = showDropzone, changeAction }: {
  file: File | null; onSelect?: (file: File | null) => void; disabled?: boolean; feedback?: MrfPdfFeedback; retry?: () => void;
  inputRef?: Ref<HTMLInputElement>; showDropzone?: boolean; allowClear?: boolean; changeAction?: ReactNode;
}) {
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  const choose = (files: FileList | null) => {
    if (disabled || !onSelect || !files?.length) return;
    const candidate = files[0];
    if (files.length !== 1 || !/\.pdf$/i.test(candidate.name) || candidate.size < 5 || candidate.size > MAX_SUPPORTING_PDF) {
      setError("Choose one PDF up to 50 MiB.");
      return;
    }
    setError("");
    setPreview(null);
    onSelect(candidate);
  };
  return <>
    {onSelect && !feedback?.status && <DocumentDropzone hidden={!showDropzone} disabled={disabled} inputRef={inputRef}
      accept="application/pdf,.pdf" help="One PDF up to 50 MiB" browse="Browse PDF" drop="Drop PDF here"
      instruction={file ? "Drop a replacement or " : undefined} onFiles={choose} />}
    <InlineError message={error} />
    {file && <MrfPdfRow name={file.name} size={file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KiB`
      : `${(file.size / 1024 / 1024).toFixed(1)} MiB`} status={feedback?.status ? "Supporting PDF" : "Selected in this tab"}
      feedback={feedback} retry={retry} actions={<>
        <button type="button" className="button secondary" onClick={() => setPreview({ file, url: URL.createObjectURL(file) })}>Preview PDF</button>
        {changeAction}
        {onSelect && allowClear && <button type="button" className="button secondary" disabled={disabled} onClick={() => { setError(""); onSelect(null); }}>Clear selection</button>}
      </>} />}
    <RecordModal iconOnlyClose open={!!preview && preview.file === file} title={preview?.file.name ?? "PDF preview"} onClose={() => setPreview(null)}>
      {preview && preview.file === file && <div className="mrf-pdf-preview"><PdfDocumentViewer blob={preview.file} fileName={preview.file.name} sourceUrl={preview.url} /></div>}
    </RecordModal>
  </>;
}
