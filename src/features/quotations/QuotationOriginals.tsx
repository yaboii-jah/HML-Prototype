"use client";

import { useEffect, useRef, useState } from "react";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { Field, InlineError } from "@/src/components/ui/Primitives";
import {
  parseQuotationsView,
  QUOTE_FILE_LIMIT,
  QUOTE_GROUP_LIMIT,
  QUOTE_MIMES,
  type QuotationDraft,
  type QuoteFile,
  type QuoteLine,
} from "@/src/domain/quotations/drafts";
import { fingerprint, responseJson, uploadQuotationFiles } from "./original-upload";

type FileEdit = { kind: "add" } | { kind: "replace" | "remove"; fileId: string };

export function QuotationOriginals({
  quote,
  lines,
  editable,
  canRetry,
}: {
  quote: QuotationDraft;
  lines: QuoteLine[];
  editable: boolean;
  canRetry: boolean;
}) {
  const { refresh } = useFoundationRealtime();
  const [selected, setSelected] = useState<File[]>([]);
  const [edit, setEdit] = useState<FileEdit | null>(null);
  const [submitted, setSubmitted] = useState<{ version: string; files: string[] } | null>(null);
  const [reviewedFiles, setReviewedFiles] = useState(quote.fileVersion);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const retry = useRef<{ key: string; id: string } | null>(null);
  const editTrigger = useRef<HTMLElement | null>(null);
  const running = useRef(false),
    editPanel = useRef<HTMLElement>(null);
  const pending = quote.groups.find(
    (g) => g.state === "uploading" || g.state === "conflict",
  );
  const changed = reviewedFiles !== quote.fileVersion;
  const ownChange = !!submitted && quote.fileVersion === submitted.version &&
    quote.files.length === submitted.files.length &&
    quote.files.every((file) => submitted.files.includes(file.id));
  if (changed && ownChange) {
    setReviewedFiles(quote.fileVersion);
    setSubmitted(null);
  }
  const stale = changed && !ownChange;
  const target = edit && "fileId" in edit ? quote.files.find((file) => file.id === edit.fileId) : undefined;
  const currentIds = new Set([...quote.files.map((file) => file.id), ...quote.groups.flatMap((group) => group.files)]);
  const missing = lines.flatMap((line, index) => line.sourceFileId && !currentIds.has(line.sourceFileId) ? [index + 1] : []);
  const affected = target ? lines.flatMap((line, index) => line.sourceFileId === target.id ? [index + 1] : []) : [];
  useEffect(() => {
    if (edit) editPanel.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [edit]);
  useEffect(() => {
    if (!quote.groups.length && !quote.jobs.length) return;
    const timer = setInterval(refresh, 2500);
    return () => clearInterval(timer);
  }, [quote.groups.length, quote.jobs.length, refresh]);
  const startEdit = (next: FileEdit, trigger: HTMLElement) => {
    editTrigger.current = trigger;
    setSelected([]);
    setEdit(next);
    setError("");
  };
  const cancelEdit = () => {
    setEdit(null);
    setSelected([]);
    setError("");
    editTrigger.current?.focus();
  };
  const readSaved = async () => {
    const response = await responseJson(
      await fetch(`/api/foundation/view?view=quotations&mrfId=${quote.mrfId}`, {
        cache: "no-store",
      }),
    );
    const view = parseQuotationsView(response.view?.data);
    const current = view?.quotes.find((q) => q.id === quote.id);
    if (!current) throw Error("Quotation is no longer available.");
    return current;
  };
  const action = async (command: Record<string, unknown>) => {
    const key = JSON.stringify(command);
    if (retry.current?.key !== key)
      retry.current = { key, id: crypto.randomUUID() };
    const result = await responseJson(
      await fetch("/api/quotation-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...command,
          quoteId: quote.id,
          requestId: retry.current.id,
        }),
      }),
    );
    retry.current = null;
    return result;
  };
  const transfer = async (files: File[], group: NonNullable<typeof pending>) => {
    const hashes = await Promise.all(
      files.map(async (file) => ({ file, sha256: await fingerprint(file) })),
    );
    await uploadQuotationFiles(hashes, group.uploads.filter(file => file.state === "uploading"), "/api/quotation-files/uploads", setProgress);
    setProgress(
      "Uploads transferred. Verifying the complete group before saving it.",
    );
  };
  const perform = async (run: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "File work was interrupted. Retry to recover its saved state.",
      );
    } finally {
      running.current = false;
      setBusy(false);
      refresh();
    }
  };
  const upload = () =>
    perform(async () => {
      if (stale)
        throw Error(
          "Review the latest saved originals before changing the group.",
        );
      if (pending) {
        const group = (await readSaved()).groups.find((group) => group.id === pending.id && group.state === "uploading");
        if (!group) throw Error("The upload group changed. Review the current originals.");
        await transfer(selected, group);
        setEdit(null);
        setSelected([]);
        return;
      }
      if (!edit || (edit.kind !== "add" && !target)) return;
      if (edit.kind === "replace" && selected.length !== 1) return;
      if (edit.kind === "add" && !selected.length) return;
      const keep = quote.files.filter((file) => file.id !== target?.id).map((file) => file.id);
      const descriptors: Omit<QuoteFile, "id">[] = [];
      for (const file of selected) {
        if (
          !QUOTE_MIMES.some((mime) => mime === file.type) ||
          file.size < 5 ||
          file.size > QUOTE_FILE_LIMIT
        )
          throw Error("Choose PDF/JPEG/PNG/WebP files within 20 MiB each.");
        descriptors.push({
          name: file.name,
          size: file.size,
          mime: file.type,
          sha256: await fingerprint(file),
        });
      }
      if (
        keep.length + descriptors.length > 12 ||
        descriptors.reduce((total, f) => total + f.size, 0) +
          quote.files
            .filter((f) => keep.includes(f.id))
            .reduce((total, f) => total + f.size, 0) >
          QUOTE_GROUP_LIMIT
      )
        throw Error("Use up to 12 originals and 45 MiB total.");
      const result = await action({
        type: "beginGroup",
        expectedFiles: reviewedFiles,
        keep,
        uploads: descriptors,
      });
      const saved = await readSaved();
      const group = saved.groups.find((group) => group.id === result.groupId);
      const nextVersion = (BigInt(reviewedFiles) + BigInt(1)).toString();
      if (group?.state === "uploading") {
        setSubmitted({ version: nextVersion, files: group.files });
        await transfer(selected, group);
      } else {
        const added = saved.files.filter((file) => !keep.includes(file.id));
        const applied = !group && saved.fileVersion === nextVersion &&
          saved.files.length === keep.length + descriptors.length &&
          keep.every((id) => saved.files.some((file) => file.id === id)) &&
          descriptors.every((descriptor) => added.some((file) =>
            file.name === descriptor.name && file.sha256 === descriptor.sha256));
        if (!applied) throw Error("The originals changed. Review the current list before continuing.");
        setSubmitted({ version: nextVersion, files: saved.files.map((file) => file.id) });
      }
      setEdit(null);
      setSelected([]);
    });
  return (
    <section className="quotation-originals" aria-label="Supplier originals">
      <div className="quote-originals-heading">
        <h3>Supplier originals</h3>
        {editable && !pending && (
          <button type="button" className="button secondary" disabled={busy || stale}
            onClick={(event) => startEdit({ kind: "add" }, event.currentTarget)}>Add files</button>
        )}
      </div>
      {quote.files.length ? (
        <ul className="quote-original-list">
          {quote.files.map((file) => (
            <li className="quote-original-row" key={file.id}>
              <div className="quote-original-name">
                <strong>{file.name}</strong>
                <small className="muted">{(file.size / 1024 / 1024).toFixed(2)} MiB</small>
              </div>
              <div className="quote-original-actions">
                <a className="button primary" href={`/api/quotation-files/${file.id}`} target="_blank" rel="noreferrer"
                  aria-label={`Open ${file.name} in a new tab`}>Open</a>
                <a className="button secondary" href={`/api/quotation-files/${file.id}?download=1`}
                  aria-label={`Download ${file.name}`}>Download</a>
                {editable && !pending && (
                  <>
                    <button type="button" className="button secondary" disabled={busy || stale}
                      aria-label={`Replace ${file.name}`}
                      onClick={(event) => startEdit({ kind: "replace", fileId: file.id }, event.currentTarget)}>Replace</button>
                    <button type="button" className="text-link" disabled={busy || stale}
                      aria-label={`Remove ${file.name}`}
                      onClick={(event) => startEdit({ kind: "remove", fileId: file.id }, event.currentTarget)}>Remove</button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="quote-original-empty muted">No supplier originals attached.</p>}
      {!!missing.length && editable && (
        <p className="quote-original-notice" role="status">
          Open Line details to update the source file for offered {missing.length === 1 ? "line" : "lines"} {missing.join(", ")}.
        </p>
      )}
      {pending && (
        <div className="quote-original-notice" role="status">
          <strong>{pending.state === "conflict" ? "Originals changed during upload" : "Originals update in progress"}</strong>
          <ul>
            {pending.uploads.map((file) => (
              <li key={file.id}>
                {file.name} · {file.state} · {file.offset.toLocaleString()} / {file.size.toLocaleString()} bytes
              </li>
            ))}
          </ul>
          <p>The saved originals stay available until the new files verify.</p>
        </div>
      )}
      {editable && stale && (
        <div className="quote-original-notice" role="status">
          <p>The saved originals changed. Review the current list before continuing.</p>
          <button type="button" className="button secondary" disabled={busy} onClick={() => {
            setReviewedFiles(quote.fileVersion);
            setSubmitted(null);
            if (edit && edit.kind !== "add" && !target) cancelEdit();
          }}>I reviewed the latest original group</button>
        </div>
      )}
      {editable && (pending || edit) && (
        <section className="quote-original-edit" ref={editPanel} aria-label="Update supplier originals">
          <h4>{pending ? "Resume or cancel upload" : edit?.kind === "add" ? "Add originals" : edit?.kind === "replace" ? "Replace original" : "Remove original"}</h4>
          {!pending && target && <p><strong>Current file</strong> {target.name}</p>}
          {!pending && edit?.kind === "replace" && selected[0] && <p><strong>Replacement</strong> {selected[0].name}</p>}
          {!pending && !!affected.length && (
            <p className="muted">Update the source file in Line details for offered {affected.length === 1 ? "line" : "lines"} {affected.join(", ")} after saving this change.</p>
          )}
          {(pending || edit?.kind !== "remove") && pending?.state !== "conflict" && (
            <Field label={pending ? "Reselect matching files to resume" : edit?.kind === "replace" ? "Choose replacement file" : "Choose files"}>
              <input
                key={pending?.id ?? (edit && "fileId" in edit ? edit.fileId : "add")}
                type="file"
                multiple={!!pending || edit?.kind === "add"}
                accept="application/pdf,image/jpeg,image/png,image/webp"
                disabled={busy || stale}
                onChange={(event) => {
                  setSelected(Array.from(event.target.files ?? []));
                  setError("");
                }}
              />
            </Field>
          )}
          {!pending && edit?.kind !== "remove" && (
            <p className="muted">PDF, JPEG, PNG or WebP. Up to 12 originals, 20 MiB each and 45 MiB total. Images must be single images within 40 megapixels.</p>
          )}
          <div className="form-actions">
            <button type="button" className="button secondary" disabled={busy} onClick={pending
              ? () => void perform(async () => {
                  await action({ type: "cancelGroup", groupId: pending.id });
                  setSubmitted(null);
                  setProgress("");
                  cancelEdit();
                })
              : cancelEdit}>{pending ? "Cancel unfinished group" : "Cancel"}</button>
            {pending?.state !== "conflict" && (
              <button type="button" className="button primary"
                disabled={busy || stale || (!pending && edit?.kind !== "add" && !target) ||
                  (!selected.length && (pending ? pending.uploads.some((file) => file.state === "uploading") : edit?.kind !== "remove"))}
                onClick={() => void upload()}>
                {busy ? "Processing…" : pending ? "Resume uploads" : edit?.kind === "replace" ? "Save replacement" : edit?.kind === "remove" ? "Save removal" : "Save files"}
              </button>
            )}
          </div>
        </section>
      )}
      {quote.jobs.map((job) => (
        <div key={job.id} role="status">
          <p>
            {job.kind === "validate"
              ? "Checking original"
              : "Removing obsolete file"}
            : {job.state}
            {job.message ? ` — ${job.message}` : ""}
          </p>
          {canRetry &&
            (editable || job.kind === "cleanup") &&
            ["failed", "paused"].includes(job.state) && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await action({ type: "retryJob", jobId: job.id });
                  })
                }
              >
                Retry file job
              </button>
            )}
        </div>
      ))}
      {progress && (busy || pending) && <p role="status">{progress}</p>}
      <InlineError message={error} />
    </section>
  );
}
