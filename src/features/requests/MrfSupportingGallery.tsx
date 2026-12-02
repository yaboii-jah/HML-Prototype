"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { DocumentLoading } from "@/src/components/ui/Skeleton";
import type { DocumentsView } from "@/src/domain/requests/documents";

export function MrfSupportingGallery({ current, archives, unavailable, onOpen, onUnavailable }: {
  current: DocumentsView["current"];
  archives: DocumentsView["archives"];
  unavailable: ReadonlySet<string>;
  onOpen: (id: string, title: string) => void;
  onUnavailable: (id: string) => void;
}) {
  const pickerId = useId();
  const [version, setVersion] = useState<string>();
  const [fileId, setFileId] = useState<string>();
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const archive = archives.find(entry => entry.id === version) ?? (current ? undefined : archives[0]);
  const files = archive ? archive.files.toSorted((a, b) => Number(a.kind === "supporting") - Number(b.kind === "supporting"))
    .map(file => ({ id: file.id, name: file.kind === "form" ? "Approved MRF" : "Approved supporting PDF" }))
    : current ? [current] : [];
  const index = Math.max(0, files.findIndex(file => file.id === fileId));
  const selected = files[index];
  const move = (offset: number) => {
    const next = files[index + offset];
    if (next) setFileId(next.id);
  };

  return <div className="mrf-document-gallery">
    {archives.length > 0 && <div className="mrf-document-version">
      <label htmlFor={pickerId}>Document version</label>
      <select id={pickerId} value={archive?.id ?? "current"} onChange={event => {
        setVersion(event.target.value);
        setFileId(undefined);
      }}>
        {current && <option value="current">Current supporting PDF</option>}
        {archives.map(entry => <option key={entry.id} value={entry.id}>Approved version {entry.version}</option>)}
      </select>
    </div>}
    {archive && <p className="mrf-document-version-meta">
      Approved by {archive.approvedBy} · <time dateTime={archive.approvedAt}>{new Date(archive.approvedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</time> · {archive.complete ? "Archive complete" : "Archive pending"}
    </p>}
    {selected ? <div className="mrf-document-slides" onKeyDown={event => {
      if (files.length < 2 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      move(event.key === "ArrowLeft" ? -1 : 1);
    }}>
      <div className="mrf-document-swipe" onTouchStart={event => {
        const touch = event.touches[0];
        touchStart.current = files.length > 1 && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
      }} onTouchCancel={() => { touchStart.current = null; }} onTouchEnd={event => {
        const start = touchStart.current;
        touchStart.current = null;
        const touch = event.changedTouches[0];
        if (!start || !touch) return;
        const horizontal = touch.clientX - start.x;
        if (Math.abs(horizontal) > 45 && Math.abs(horizontal) > Math.abs(touch.clientY - start.y) * 1.5) move(horizontal < 0 ? 1 : -1);
      }}>
        <MrfGalleryPreview key={selected.id} id={selected.id} name={selected.name}
          unavailable={unavailable.has(selected.id)} onOpen={onOpen} onUnavailable={onUnavailable} />
      </div>
      <div className="mrf-document-gallery-controls">
        <div className="mrf-document-slide-caption" aria-live="polite" aria-atomic="true">
          <strong>{selected.name}</strong><span>{index + 1} of {files.length}</span>
        </div>
        <div className="mrf-document-gallery-actions">
          {files.length > 1 && <div role="group" aria-label="Browse approved PDFs">
            <button type="button" className="button secondary" aria-disabled={index === 0} onClick={() => move(-1)}>Previous</button>
            <button type="button" className="button secondary" aria-disabled={index === files.length - 1} onClick={() => move(1)}>Next</button>
          </div>}
          {!unavailable.has(selected.id) && <a className="button secondary" download href={`/api/mrf-documents/files/${selected.id}?download=1`}>Download PDF</a>}
        </div>
      </div>
    </div> : archive && <div className="mrf-document-gallery-empty" role="status">{archive.complete ? "No archived PDFs are available." : "Archive pending"}</div>}
  </div>;
}

function MrfGalleryPreview({ id, name, unavailable, onOpen, onUnavailable }: {
  id: string; name: string; unavailable: boolean;
  onOpen: (id: string, title: string) => void; onUnavailable: (id: string) => void;
}) {
  const href = `/api/mrf-documents/files/${id}`;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    if (unavailable) return;
    let disposed = false;
    let loading: PDFDocumentLoadingTask | undefined;
    let rendering: RenderTask | undefined;
    const draw = async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        if (disposed) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        loading = pdfjs.getDocument({ url: href, disableStream: true, disableAutoFetch: true });
        const pdf = await loading.promise;
        if (disposed) return;
        const page = await pdf.getPage(1);
        const target = canvas.current;
        if (disposed || !target) return;
        const original = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2, 1400 / Math.max(original.width, original.height)) });
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        rendering = page.render({ canvas: target, viewport });
        await rendering.promise;
        if (!disposed) setStatus("ready");
      } catch (error) {
        if (disposed) return;
        if (error && typeof error === "object" && "status" in error && [401, 403, 404].some(code => error.status === code)) {
          onUnavailable(id);
        } else {
          setStatus("failed");
        }
      }
    };
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void draw();
      }
    }, { rootMargin: "160px" });
    if (frame.current) observer.observe(frame.current);
    return () => {
      disposed = true;
      observer.disconnect();
      rendering?.cancel();
      void loading?.destroy().catch(() => {});
    };
  }, [href, id, onUnavailable, unavailable]);

  return <div className="document-gallery mrf-supporting-gallery">
    <div ref={frame} className="document-gallery-card mrf-supporting-frame" data-preview={unavailable ? "unavailable" : status}>
      <div className="mrf-supporting-page" aria-busy={!unavailable && status === "loading"}>
        {unavailable ? <p className="document-gallery-placeholder" role="status">This PDF is no longer available.</p> : <>
          {status === "loading" && <DocumentLoading inline />}
          {status === "failed" && <p className="document-gallery-placeholder" role="status">Preview unavailable. Open the document to view it.</p>}
          <canvas ref={canvas} className="document-gallery-page" hidden={status !== "ready"}
            role="img" aria-label={`First page of ${name}`} />
        </>}
      </div>
      {!unavailable && <><button type="button" className="document-gallery-open mrf-supporting-open-desktop" onClick={() => onOpen(id, name)}>Open document</button>
      <a className="document-gallery-open mrf-supporting-open-mobile" href={href} target="_blank" rel="noopener noreferrer"
        aria-label="Open document in a new tab">Open document <span aria-hidden="true">↗</span></a></>}
    </div>
  </div>;
}
