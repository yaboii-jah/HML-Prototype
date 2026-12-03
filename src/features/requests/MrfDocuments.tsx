"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { InlineError } from "@/src/components/ui/Primitives";
import { RecordModal } from "@/src/components/ui/RecordModal";
import { PdfDocumentViewer } from "@/src/components/PdfDocumentViewer";
import { MrfPdfPicker, MrfPdfRow, type MrfPdfFeedback } from "./MrfPdfPicker";
import { MrfSupportingGallery } from "./MrfSupportingGallery";
import { MrfDisclosureChevron } from "./MrfDisclosureChevron";
import { DOCUMENT_CHUNK_SIZE, MAX_SUPPORTING_PDF, parseDocumentsView, type DocumentsView } from "@/src/domain/requests/documents";
import { record } from "@/src/domain/projects/projects";

async function responseBody(response: Response) {
  const value: unknown = await response.json();
  if (!response.ok) throw Error(String(record(value)?.error ?? "The document action was interrupted. Refresh its status, then retry."));
  return value;
}
export function useDocuments(query: string) {
  const { view, refresh } = useFoundationRealtime();
  const [data, setData] = useState<DocumentsView | null>(null), [error, setError] = useState("");
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const attempt = ++sequence.current;
    try {
      const response = await fetch(`/api/mrf-documents?${query}`, { cache: "no-store", signal: AbortSignal.timeout(20000) });
      if ([401, 403, 404].includes(response.status) && attempt === sequence.current) {
        setData(null);
        if (response.status !== 404) refresh();
      }
      const parsed = parseDocumentsView(await responseBody(response));
      if (!parsed) throw Error("Document status could not be read. Retry shortly.");
      if (attempt === sequence.current) { setData(parsed); setError(""); }
      return parsed;
    } catch (error) { if (attempt === sequence.current) setError(error instanceof Error ? error.message : "Document status is unavailable."); }
  }, [query, refresh]);
  useEffect(() => {
    queueMicrotask(() => void load());
    return () => { sequence.current++; };
  }, [load, view]);
  // Progress is authoritative but does not change the attachment or draft revision.
  useEffect(() => {
    if (!data?.jobs.some(job => ["pending", "running"].includes(job.state)) && !data?.uploads.some(upload => upload.state === "validating")) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 4000);
    return () => clearInterval(timer);
  }, [data, load]);
  return { data, error, load, refresh };
}
export async function sendDocumentAction(command: Record<string, unknown>) {
  return responseBody(await fetch("/api/mrf-documents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command), signal: AbortSignal.timeout(30000) }));
}
const sizeLabel = (size: number) => size < 1024 ? `${size} bytes` : size < 1024 * 1024 ? `${(size / 1024).toLocaleString("en-PH", { maximumFractionDigits: 1 })} KiB` : `${(size / (1024 * 1024)).toLocaleString("en-PH", { maximumFractionDigits: 2 })} MiB`;

export type MrfUploadStatus = { phase: "preparing" | "verifying" } | { phase: "uploading"; percent: number };
export type MrfSubmissionPdf = { prepare: (report: (status: MrfUploadStatus) => void) => Promise<DocumentsView> };

type MrfDocumentsProps = {
  mrfId: string; editable: boolean; archiveManager?: boolean; onPendingFile?: (pending: boolean) => void; extraction?: (revision: string) => ReactNode;
  deferredUpload?: boolean; submissionPdf?: Ref<MrfSubmissionPdf>; onFileSelected?: (file: File | null) => void;
  selectedFileControls?: ReactNode; onUploadStarted?: () => void; localFile?: File | null; allowSelection?: boolean; selectionDisabled?: boolean;
  feedback?: MrfPdfFeedback; retrySubmission?: () => void; localFileHash?: string;
  pickerRef?: Ref<HTMLInputElement>; onChangePdf?: () => void;
};

export function MrfDocuments(props: MrfDocumentsProps) {
  const documents = useDocuments(`mrfId=${encodeURIComponent(props.mrfId)}`);
  return <MrfDocumentPanel {...props} documents={documents} />;
}

export function MrfDocumentPanel({ mrfId, editable: permitted, archiveManager = false, onPendingFile, extraction,
  deferredUpload, submissionPdf, onFileSelected, selectedFileControls, onUploadStarted, localFile, localFileHash,
  allowSelection, selectionDisabled, feedback, retrySubmission, pickerRef, onChangePdf, heading = "Supporting PDF", gallery = false, children,
  documents: { data, error: readError, load, refresh },
}: MrfDocumentsProps & { documents: ReturnType<typeof useDocuments>; heading?: string; gallery?: boolean; children?: ReactNode }) {
  const editable = permitted && data?.editable === true;
  const current = data?.current;
  const file = localFile ?? null;
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [preview, setPreview] = useState<{ mrfId: string; id: string; title: string } | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const closePreview = useCallback(() => setPreview(null), []);
  const [unavailableFiles, setUnavailableFiles] = useState<ReadonlySet<string>>(() => new Set());
  const galleryUnavailable = useCallback((id: string) => {
    setUnavailableFiles(previous => new Set([...previous, id]));
    setPreview(null);
    void load();
  }, [load]);
  const openGalleryFile = useCallback((id: string, title: string) => setPreview({ mrfId, id, title }), [mrfId]);
  const previewId = preview?.id;
  const galleryPreviewUnavailable = useCallback(() => {
    if (previewId) galleryUnavailable(previewId);
  }, [galleryUnavailable, previewId]);
  const previewAvailable = preview?.mrfId === mrfId && (data?.current?.id === preview.id
    || data?.archives.some(archive => archive.files.some(file => file.id === preview.id)));
  if (preview && !previewAvailable) setPreview(null);
  const command = useRef<Record<string, unknown> | null>(null), locked = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [selectionRevision, setSelectionRevision] = useState<string | null>(null);
  const supportingPdfHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const heading = supportingPdfHeading.current;
    if (heading && window.location.hash === `#${heading.id}`) {
      heading.focus({ preventScroll: true });
    }
  }, [mrfId]);
  useEffect(() => { onPendingFile?.(busy); }, [busy, onPendingFile]);
  const selectionStale = !!file && !!data && selectionRevision !== null && selectionRevision !== data.revision;
  const run = async (input: Record<string, unknown>) => {
    command.current ??= { ...input, operationId: crypto.randomUUID(), mrfId };
    try { const result = await sendDocumentAction(command.current); command.current = null; setUncertain(false); return result; }
    catch (error) { setUncertain(true); throw error; }
  };
  const upload = async (report: (status: MrfUploadStatus) => void): Promise<DocumentsView> => {
    if (locked.current || !file || !data || !editable) throw Error("Review the current file and select the supporting PDF again.");
    if (!data.folder) throw Error("Set up the project document folder before submitting.");
    locked.current = true; setBusy(true); setError("");
    try {
      if (file.size < 5 || file.size > MAX_SUPPORTING_PDF || !/\.pdf$/i.test(file.name)) throw Error("Choose one PDF up to 50 MiB.");
      const buffer = await file.arrayBuffer();
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)), byte => byte.toString(16).padStart(2, "0")).join("");
      if (data.current?.sha256 === sha256 && data.uploads.length === 0) {
        command.current = null;
        setUncertain(false);
        return data;
      }
      if (selectionStale) throw Error("Review the current attachment before replacing it.");
      const selected = data.uploads.find(upload => upload.sha256 === sha256 && upload.size === file.size
        && (upload.state === "uploading" || upload.state === "validating"));
      const result = selected?.state === "validating" ? { uploadId: selected.id }
        : record(await run(selected ? { type: "resumeUpload", uploadId: selected.id, size: String(file.size), sha256 }
          : { type: "startUpload", expectedRevision: selectionRevision ?? data.revision, name: file.name, size: file.size, sha256 }));
      if (!result || typeof result.uploadId !== "string") throw Error("Upload identity unavailable. Refresh its status.");
      onUploadStarted?.();
      const url = `/api/mrf-documents/uploads/${result.uploadId}`;
      let status = selected?.state === "validating" ? { offset: file.size, validating: true }
        : record(await responseBody(await fetch(url, { method: "POST", signal: AbortSignal.timeout(110000) })));
      if (!status || typeof status.offset !== "number") throw Error("Upload offset unavailable. Reselect this PDF to resume.");
      let offset = status.offset;
      report({ phase: "uploading", percent: Math.floor(offset / file.size * 100) });
      while (offset < file.size && !status.validating && !status.complete) {
        const chunk = buffer.slice(offset, offset + DOCUMENT_CHUNK_SIZE);
        status = record(await responseBody(await fetch(url, { method: "PUT", headers: { "Content-Type": "application/pdf", "X-Upload-Offset": String(offset) }, body: chunk, signal: AbortSignal.timeout(110000) })));
        if (!status || typeof status.offset !== "number" || status.offset <= offset || status.offset > file.size) throw Error("Upload was interrupted. Check status and reselect the same PDF to resume.");
        offset = status.offset;
        report({ phase: "uploading", percent: Math.floor(offset / file.size * 100) });
      }
      report({ phase: "verifying" });
      for (let attempt = 0; attempt < 30; attempt++) {
        const current = await load();
        if (current?.current?.id === result.uploadId && current.current.sha256 === sha256 && !current.uploads.length) {
          command.current = null;
          setUncertain(false);
          setSelectionRevision(current.revision);
          return current;
        }
        if (current?.uploads.some(upload => upload.id === result.uploadId && ["failed", "expired", "conflict"].includes(upload.state))) {
          throw Error("The PDF could not be verified. Review the file status before retrying submission.");
        }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw Error("PDF verification is still running. Retry submission after it finishes.");
    } finally { locked.current = false; setBusy(false); await load(); refresh(); }
  };
  useImperativeHandle(submissionPdf, () => ({
    prepare: upload,
  }));
  const action = async (input: Record<string, unknown>) => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      await run(input);
    }
    catch (error) { setError(error instanceof Error ? error.message : "The action was interrupted."); }
    finally { locked.current = false; setBusy(false); await load(); refresh(); }
  };
  const renderJobs = (jobs: DocumentsView["jobs"]) => jobs.map(job => <div key={job.id} className="mrf-document-job">
      <div className="mrf-document-job-copy" role="status">
        <div className="mrf-document-job-title">
          <strong>{job.kind === "folder" ? "Project folder" : job.kind === "cleanup" ? "Old file cleanup" : job.kind === "archive" ? "Approved archive" : "PDF verification"}</strong>
          <span className={`badge ${job.state === "failed" ? "bad" : job.state === "paused" ? "warn" : ""}`}>{job.state}</span>
        </div>
        {job.message && <p>{job.message}</p>}
      </div>
      {editable && ["validate", "cleanup"].includes(job.kind) && ["failed", "paused"].includes(job.state) && !job.message?.includes("corrupt") && <button type="button" className="button secondary" disabled={busy || uncertain} onClick={() => void action({ type: "retryFile", jobId: job.id })}>Retry {job.kind === "cleanup" ? "cleanup" : "verification"}</button>}
      {archiveManager && job.kind === "archive" && ["failed", "paused"].includes(job.state) && <div className="form-actions"><button type="button" className="button secondary" disabled={busy || uncertain} onClick={() => void action({ type: "retryArchive", jobId: job.id })}>Retry approved archive</button><button type="button" className="button secondary" disabled={busy || uncertain || !data?.folder} onClick={() => { if (window.confirm("Retry against the current project folder? The previous attempt’s destination and file identities remain recorded.")) void action({ type: "retryArchive", jobId: job.id, useCurrentMapping: true }); }}>Retry using current project folder</button></div>}
    </div>);
  const issues = data?.jobs.filter(job => job.kind !== "archive") ?? [];
  const issueCount = issues.filter(job => job.state === "failed" || job.state === "paused").length;
  const changeAction = editable && onChangePdf && <button type="button" className="button secondary"
    disabled={busy || uncertain || selectionDisabled} onClick={onChangePdf}>Change PDF</button>;
  return <section className="panel mrf-documents mrf-uploader" aria-labelledby="supporting-pdf-heading">
    <header className="mrf-uploader-header">
      <h2 id="supporting-pdf-heading" ref={supportingPdfHeading} tabIndex={-1}>{heading}</h2>
      {heading === "Supporting PDF" && <p>Combine the source MRF, key plan and work scope in one PDF.</p>}
    </header>
    {!data && !readError && <p role="status">Loading document status…</p>}
    {(file || editable && (allowSelection || onChangePdf)) && <MrfPdfPicker file={file} feedback={feedback} retry={retrySubmission}
      inputRef={pickerRef} showDropzone={allowSelection} allowClear={allowSelection || !!onChangePdf} changeAction={changeAction}
      onSelect={editable && (allowSelection || onChangePdf) && onFileSelected ? selected => {
        setSelectionRevision(data?.revision ?? null);
        setError("");
        onFileSelected(selected);
      } : undefined} disabled={busy || uncertain || selectionDisabled} />}
    {gallery && data && (current || data.archives.length > 0) && <MrfSupportingGallery current={data.current} archives={data.archives}
      unavailable={unavailableFiles} onOpen={openGalleryFile} onUnavailable={galleryUnavailable} />}
    {!gallery && current && (!file || current.sha256 !== localFileHash) && <div className="document-current">
      <MrfPdfRow name={current.name} size={sizeLabel(current.size)} status={file ? "Current verified attachment" : "Verified attachment"}
        previous={!!file} feedback={file ? undefined : feedback} retry={retrySubmission} actions={<>
          <button type="button" className="button secondary" onClick={() => setPreview({ mrfId, id: current.id, title: current.name })}>Preview PDF</button>
          <a className="button secondary" download href={`/api/mrf-documents/files/${current.id}?download=1`}>Download PDF</a>
          {!file && changeAction}
        </>} />
    </div>}
    {data && !file && !current && !allowSelection && changeAction && <div>
      <button type="button" className="button secondary" disabled={busy || uncertain || selectionDisabled} onClick={onChangePdf}>Choose PDF</button>
    </div>}
    {data && !file && !current && !allowSelection && !onChangePdf && (!gallery || !data.archives.length) && <p>No supporting PDF selected.</p>}
    {editable && !data?.folder && <p role="status">Set up the project document folder before submitting.</p>}
    {editable && file && allowSelection && !feedback?.status && <p className="mrf-file-note">Selected files stay in this tab until submission.</p>}
    {deferredUpload && selectedFileControls}
    {editable && !file && current && data && extraction?.(data.revision)}
    {selectionStale && !busy && <div role="status"><p>The shared attachment changed. Review it before submitting your selected PDF.</p>
      <button type="button" className="button secondary" disabled={uncertain || selectionDisabled} onClick={() => setSelectionRevision(data.revision)}>I reviewed the current attachment; keep my selected PDF</button></div>}
    {data?.uploads.filter(upload => !feedback?.status || upload.sha256 !== localFileHash).map(upload => <div key={upload.id} className="document-upload"><p><strong>{upload.name}</strong> · {upload.state === "uploading" ? `${Math.floor(upload.offset / upload.size * 100)}% uploaded` : upload.state === "validating" ? "Verifying PDF…" : upload.state === "conflict" ? "Attachment changed; this upload was not selected" : upload.state}</p>
      {editable && <div className="form-actions">{upload.state === "uploading" && <p>Reselect the same PDF and submit to resume.</p>}
        <button type="button" className="button secondary" disabled={busy || uncertain || selectionDisabled} onClick={() => void action({ type: "cancelUpload", uploadId: upload.id })}>Cancel upload</button></div>}
    </div>)}
    {issues.length > 0 && <details className="mrf-document-issues">
      <summary>
        <MrfDisclosureChevron />
        <span>{issueCount ? "Document issues" : "Document activity"}</span>
        {issueCount > 0 && <span className="badge warn">{issueCount} {issueCount === 1 ? "needs" : "need"} attention</span>}
      </summary>
      <div className="mrf-document-jobs">{renderJobs(issues)}</div>
    </details>}
    {renderJobs(data?.jobs.filter(job => job.kind === "archive") ?? [])}
    {!gallery && !!data?.archives.length && <>
      <h3>Approved document versions</h3>
      {data.archives.map(archive => <div key={archive.id}>
        <p><strong>Version {archive.version}</strong> · Approved by {archive.approvedBy} · <time dateTime={archive.approvedAt}>{new Date(archive.approvedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</time> · {archive.complete ? "Archive complete" : "Archive pending"}</p>
        <div className="form-actions">{archive.files.map(file => {
          const label = file.kind === "form" ? "approved MRF" : "approved supporting PDF";
          return <span key={file.id}>
            <button type="button" className="button secondary" onClick={() => setPreview({ mrfId, id: file.id, title: `${label} · Version ${archive.version}` })}>Preview {label}</button>{" "}
            <a download href={`/api/mrf-documents/files/${file.id}?download=1`}>Download</a>
          </span>;
        })}</div>
      </div>)}
    </>}
    <InlineError message={error || readError} />
    {uncertain && <button type="button" className="button secondary" disabled={busy} onClick={() => void action(command.current ?? {})}>Retry same file action</button>}
    {(error || readError) && <button type="button" className="button secondary" disabled={busy} onClick={() => { command.current = null; setUncertain(false); void load(); }}>Review current file status</button>}
    {children}
    <RecordModal iconOnlyClose open={Boolean(preview && previewAvailable)} title={preview?.title ?? "PDF preview"} onClose={closePreview}>
      {preview && previewAvailable && <>
        <div className="mrf-pdf-preview">
          <PdfDocumentViewer key={`${preview.id}:${previewAttempt}`} compact fileName={preview.title}
            sourceUrl={`/api/mrf-documents/files/${preview.id}`}
            onUnavailable={gallery ? galleryPreviewUnavailable : closePreview}
            onRetry={() => setPreviewAttempt(attempt => attempt + 1)}/>
        </div>
        <div className="mrf-dialog-footer">
          <a className="button secondary" download href={`/api/mrf-documents/files/${preview.id}?download=1`}>Download this PDF</a>
        </div>
      </>}
    </RecordModal>
  </section>;
}
