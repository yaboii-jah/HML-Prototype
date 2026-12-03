"use client";

import { useEffect, useState } from "react";
import { PdfDocumentViewer } from "@/src/components/PdfDocumentViewer";
import { InlineError } from "@/src/components/ui/Primitives";
import { RecordModal } from "@/src/components/ui/RecordModal";

type PreviewSource = { href: string; download?: string };
type PreviewResult = { blob: Blob } | { error: string; stale: boolean };

export function MrfFormPreview({ source, refresh }: { source?: PreviewSource; refresh: () => void }) {
  const [opened, setOpened] = useState<PreviewSource>();
  const [result, setResult] = useState<PreviewResult>();
  const [denied, setDenied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const active = opened && opened.href === source?.href ? opened : undefined;
  const href = active?.href;
  const archived = !!active?.download;

  useEffect(() => {
    if (!href) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(href, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
        });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setOpened(undefined);
          setResult(undefined);
          setDenied(true);
        } else if (response.status === 409) {
          setResult({ error: "The request or its documents changed. Refresh to open the current form.", stale: true });
        } else if (response.ok && response.headers.get("Content-Type")?.startsWith("application/pdf")) {
          const blob = await response.blob();
          if (!controller.signal.aborted) setResult({ blob });
        } else {
          throw Error("Preview unavailable");
        }
      } catch {
        if (!controller.signal.aborted) setResult({ error: "The MRF form could not be opened. Try again.", stale: false });
      }
    })();
    return () => controller.abort();
  }, [href, attempt]);

  const close = () => { setOpened(undefined); setResult(undefined); };
  const retry = () => { setResult(undefined); setAttempt(previous => previous + 1); };
  return <div>
    <button type="button" className="button secondary" disabled={!source} onClick={() => {
      setResult(undefined);
      setDenied(false);
      setOpened(source);
    }}>{source?.download ? "Preview approved MRF" : "Preview MRF form"}</button>
    {denied && <InlineError message="The MRF form is unavailable for your current access." />}
    <RecordModal iconOnlyClose open={!!opened} title={archived ? "Approved MRF" : "MRF form preview"} onClose={close}>
      {!active ? <>
        <InlineError message="The saved request or its documents changed. Refresh to open the current form." />
        <button type="button" className="button secondary" onClick={() => { close(); refresh(); }}>Refresh request</button>
      </> : !result ? <p role="status">Opening MRF form…</p>
        : "error" in result ? <>
          <InlineError message={result.error} />
          <button type="button" className="button secondary" onClick={result.stale ? () => { close(); refresh(); } : retry}>
            {result.stale ? "Refresh request" : "Retry preview"}
          </button>
        </> : <>
          <div className="mrf-pdf-preview">
            <PdfDocumentViewer key={attempt} compact blob={result.blob} sourceUrl={active.href}
              fileName={archived ? "Approved MRF" : "MRF form preview"} onRetry={retry} />
          </div>
          {active.download && <a className="button secondary" download href={active.download}>Download approved MRF</a>}
        </>}
    </RecordModal>
  </div>;
}
