"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { DocumentLoading } from "@/src/components/ui/Skeleton";

export function MrfSupportingGallery({ name, href, onOpen, onUnavailable }: {
  name: string; href: string; onOpen: () => void; onUnavailable: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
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
          onUnavailable();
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
  }, [href, onUnavailable]);

  return <figure className="document-gallery mrf-supporting-gallery">
    <div ref={frame} className="document-gallery-card mrf-supporting-frame" data-preview={status}>
      <div className="mrf-supporting-page" aria-busy={status === "loading"}>
        {status === "loading" && <DocumentLoading inline />}
        {status === "failed" && <p className="document-gallery-placeholder" role="status">Preview unavailable. Open the document to view it.</p>}
        <canvas ref={canvas} className="document-gallery-page" hidden={status !== "ready"}
          role="img" aria-label="First page of the supporting PDF" />
      </div>
      <button type="button" className="document-gallery-open mrf-supporting-open-desktop" onClick={onOpen}>Open document</button>
      <a className="document-gallery-open mrf-supporting-open-mobile" href={href} target="_blank" rel="noopener noreferrer"
        aria-label="Open document in a new tab">Open document <span aria-hidden="true">↗</span></a>
    </div>
    <figcaption className="document-gallery-caption">
      <strong>{name}</strong>
      <span aria-label="Supporting document 1 of 1">1 of 1</span>
    </figcaption>
  </figure>;
}
