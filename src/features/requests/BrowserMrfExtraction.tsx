"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { InlineError } from "@/src/components/ui/Primitives";
import { record } from "@/src/domain/projects/projects";
import { MAX_EXTRACTION_BYTES, MRF_INTAKE_CHUNK_SIZE, parseExtractionStatus, type MrfProposal } from "@/src/domain/requests/extraction";

const endpoint = "/api/mrf-browser-pdf";

async function responseObject(response: Response) {
  const value = record(await response.json());
  if (!response.ok || !value) throw Error(typeof value?.error === "string" ? value.error : "Extraction is unavailable. Try again or enter the form manually.");
  return value;
}

export async function browserPdfAction(command: Record<string, unknown>, signal?: AbortSignal) {
  return responseObject(await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) }));
}

export async function fingerprintPdf(file: File) {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

const messages: Record<string, string> = {
  limit: "Extraction supports one PDF up to 10 MB and 100 pages.",
  source: "This PDF could not be verified or read.",
  "no-mrf": "No MRF form was found in this PDF.",
  "multiple-mrfs": "Choose a PDF for just one MRF.",
  empty: "No readable MRF values were found in the PDF.",
};

export function BrowserMrfExtraction({ file, sha256, mrfId, version, projectName, disabled, onPending, onFill }: {
  file: File; sha256: string; mrfId: string; version: string; projectName: string; disabled: boolean;
  onPending: (pending: boolean) => void; onFill: (proposal: MrfProposal, id: string) => void;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [ready, setReady] = useState<{ proposal: MrfProposal; id: string } | null>(null);
  const [projectMismatch, setProjectMismatch] = useState(false);
  const controller = useRef<AbortController | null>(null), attempt = useRef<string | null>(null);
  const applyResult = useEffectEvent((result: NonNullable<typeof ready>) => onFill(result.proposal, result.id));
  useEffect(() => { if (ready && !projectMismatch) applyResult(ready); }, [ready, projectMismatch]);
  useEffect(() => () => { controller.current?.abort(); onPending(false); }, [onPending]);

  const run = async () => {
    if (controller.current || disabled) return;
    if (file.size < 5 || file.size > MAX_EXTRACTION_BYTES || !/\.pdf$/i.test(file.name)) { setError(messages.limit); return; }
    const operation = new AbortController(), { signal } = operation;
    const id = attempt.current ??= crypto.randomUUID();
    controller.current = operation;
    setBusy(true); onPending(true); setError("");
    try {
      const begin = await browserPdfAction({ type: "begin", id, mrfId, version, name: file.name, size: file.size, sha256 }, signal);
      if (["disabled", "stale", "expired"].includes(String(begin.state))) {
        attempt.current = null;
        throw Error("Extraction is unavailable for this draft. Reopen the current draft and try again.");
      }
      if (begin.state === "idle") {
        let progress = await browserPdfAction({ type: "resume", id }, signal);
        while (progress.complete !== true) {
          const offset = progress.offset;
          if (typeof offset !== "number" || offset < 0 || offset >= file.size) throw Error("The PDF upload could not resume.");
          progress = await responseObject(await fetch(`${endpoint}?id=${id}`, { method: "PUT",
            headers: { "Content-Type": "application/pdf", "X-Upload-Offset": String(offset) },
            body: file.slice(offset, offset + MRF_INTAKE_CHUNK_SIZE), signal: AbortSignal.any([signal, AbortSignal.timeout(110000)]) }));
          if (typeof progress.offset !== "number" || progress.offset <= offset) throw Error("The PDF upload was interrupted. Retry extraction to resume.");
        }
      }
      for (let poll = 0; poll < 70; poll++) {
        const status = parseExtractionStatus(await browserPdfAction({ type: "status", id }, signal));
        if (status?.state === "ready" && status.id && status.proposal) {
          const printed = status.proposal.details.projectName.value;
          setProjectMismatch(!!printed && printed.toLowerCase() !== projectName.toLowerCase());
          setReady({ id: status.id, proposal: status.proposal });
          return;
        }
        if (!status || !["pending", "running"].includes(status.state)) {
          attempt.current = null;
          throw Error(messages[status?.reason ?? ""] ?? "Extraction could not finish. Retry or enter the form manually.");
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
        signal.throwIfAborted();
      }
      throw Error("Extraction is still running. Try again to recover the result.");
    } catch (error) {
      if (!signal.aborted) setError(error instanceof Error ? error.message : "Extraction was interrupted. Try again.");
    } finally {
      controller.current = null;
      if (!signal.aborted) { setBusy(false); onPending(false); }
    }
  };

  return <section className="mrf-extraction" aria-label="Fill from selected PDF">
    {!ready && <button type="button" className="button secondary" disabled={busy || disabled} onClick={() => void run()}>Extract and fill</button>}
    {busy && <p role="status">Reading the selected PDF. You can keep editing the form.</p>}
    {ready && projectMismatch && <div role="status">
      <p>The PDF names {ready.proposal.details.projectName.value}. The draft is for {projectName}.</p>
      <button type="button" className="button secondary" disabled={disabled} onClick={() => setProjectMismatch(false)}>Continue filling</button>
    </div>}
    {ready && !projectMismatch && <p role="status">No blank fields or new materials to fill.</p>}
    <InlineError message={error} />
  </section>;
}
