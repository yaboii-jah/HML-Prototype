"use client";

import { useEffect, useRef, useState } from "react";
import { Field, InlineError } from "@/src/components/ui/Primitives";
import { QUOTE_MIMES } from "@/src/domain/quotations/drafts";
import { parseIntakeStatus, type QuotationIntakeStatus } from "@/src/domain/quotations/intake";
import { fingerprint, responseJson, uploadQuotationFiles } from "./original-upload";
import { quotationIntakeAction } from "./quotation-intake-client";

type Group = { id: string; files: File[] };
const active = (status?: QuotationIntakeStatus) => status?.state === "pending" || status?.state === "running";
const canReview = (status: QuotationIntakeStatus) => status.verified && ["ready", "failed", "unusable"].includes(status.state);
const label = (status?: QuotationIntakeStatus) => {
  if (!status) return "Selected in browser";
  if (active(status)) return "Extracting";
  if (status.state === "ready") return "Ready for supplier review";
  if (status.state === "failed") return "Extraction failed";
  if (status.state === "unusable") return status.reason === "multiple-offers" ? "Multiple offers in these files" : "Manual review needed";
  if (status.state === "stale") return "MRF approval or access changed";
  return status.files.every(file => file.uploaded) ? "Uploaded, awaiting extraction" : "Reselect matching originals to resume";
};

export function QuotationBatchIntake({ mrfId, editable, review, savedIds }: {
  mrfId: string;
  editable: boolean;
  review: (status: QuotationIntakeStatus) => void;
  savedIds: string[];
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [statuses, setStatuses] = useState<QuotationIntakeStatus[]>([]);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [unavailableReason, setUnavailableReason] = useState("");
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const running = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const query = new URLSearchParams({ mrfId, list: "1" });
        const result = await responseJson(await fetch(`/api/quotation-intake?${query}`, { cache: "no-store", signal: AbortSignal.timeout(25000) }));
        if (controller.signal.aborted) return;
        const parsed = result.groups.map(parseIntakeStatus) as (QuotationIntakeStatus | null)[];
        if (parsed.some(status => !status?.id)) throw Error("Could not read quotation upload groups.");
        setEnabled(result.enabled === true);
        setUnavailableReason(typeof result.reason === "string" ? result.reason : "");
        setStatuses(parsed.filter((status): status is QuotationIntakeStatus => !!status?.id));
        setError("");
      } catch (problem) {
        if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "Could not load quotation upload groups.");
      } finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 4000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [mrfId]);

  const process = async (ids: string[], cancel = false) => {
    if (running.current || !editable) return;
    const signal = lifetime.current?.signal;
    const current = () => !signal?.aborted;
    running.current = true;
    setBusy(true);
    try {
      const uploaded: string[] = [];
      const update = (id: string, status: QuotationIntakeStatus) => {
        if (!current()) return;
        setStatuses(list => status.id ? [...list.filter(item => item.id !== id), status] : list.filter(item => item.id !== id));
      };
      const attempt = async (id: string, action: () => Promise<void>) => {
        setErrors(list => ({ ...list, [id]: "" }));
        try { await action(); }
        catch (problem) {
          if (current()) setErrors(list => ({ ...list, [id]: problem instanceof Error ? problem.message : "Retry this quotation." }));
        }
      };
      for (const id of ids) {
        if (!current()) return;
        await attempt(id, async () => {
          let status = statuses.find(group => group.id === id);
          const files = groups.find(group => group.id === id)?.files ?? [];
          if (cancel) {
            if (status) await quotationIntakeAction(mrfId, { type: "cancel", intakeId: id });
            setDismissed(list => [...list, id]);
            setGroups(list => list.filter(group => group.id !== id));
            return;
          }
          if (!status || status.state === "open") {
            const local = await Promise.all(files.map(async file => ({ file, sha256: await fingerprint(file) })));
            if (!status) {
              status = await quotationIntakeAction(mrfId, { type: "begin", batch: true, operationId: id,
                files: local.map(({ file, sha256 }) => ({ name: file.name, mime: file.type, size: file.size, sha256 })) });
              if (status.id !== id) throw Error("Quotation extraction is unavailable.");
              update(id, status);
            }
            if (!current()) return;
            await uploadQuotationFiles(local, status.files.filter(file => !file.uploaded), "/api/quotation-intake/uploads", setProgress);
            if (!current()) return;
            update(id, await quotationIntakeAction(mrfId, { type: "status", intakeId: id }));
          }
          uploaded.push(id);
          if (current()) setGroups(list => list.filter(group => group.id !== id));
        });
      }
      for (const id of uploaded) {
        if (!current()) return;
        await attempt(id, async () => {
          let status = await quotationIntakeAction(mrfId, { type: "start", intakeId: id });
          setProgress("Extracting quotation originals…");
          while (current() && active(status)) {
            update(id, status);
            await new Promise(resolve => setTimeout(resolve, 3000));
            if (current()) status = await quotationIntakeAction(mrfId, { type: "status", intakeId: id });
          }
          update(id, status);
        });
      }
    } finally {
      running.current = false;
      if (current()) {
        setBusy(false);
        setProgress("");
      }
    }
  };

  const ids = Array.from(new Set([...groups.map(group => group.id), ...statuses.flatMap(status => status.id ? [status.id] : [])]))
    .filter(id => !savedIds.includes(id) && !dismissed.includes(id));
  const extracting = statuses.some(active);
  const ready = ids.filter(id => {
    const status = statuses.find(group => group.id === id);
    const files = groups.find(group => group.id === id)?.files;
    return !status ? !!files?.length : status.state === "open" && (!!files?.length || status.files.every(file => file.uploaded));
  });
  const accept = QUOTE_MIMES.join(",");
  return (
    <section className="panel" aria-labelledby="batch-originals">
      <h2 id="batch-originals">Quotation originals</h2>
      <p>{unavailableReason || "Keep each offer in its own group. Add continuation pages to the same group."}</p>
      <InlineError message={error} />
      {editable && enabled && <>
        <Field label="Select separate offers">
          <input type="file" accept={accept} multiple disabled={busy} onChange={event => {
            const files = Array.from(event.target.files ?? []);
            setGroups(list => [...list, ...files.map(file => ({ id: crypto.randomUUID(), files: [file] }))]);
            event.target.value = "";
          }} />
        </Field>
        <button type="button" className="button secondary" disabled={busy}
          onClick={() => setGroups(list => [...list, { id: crypto.randomUUID(), files: [] }])}>Add offer group</button>
      </>}
      {ids.length > 0 && <ul>
        {ids.map(id => {
          const status = statuses.find(group => group.id === id);
          const group = groups.find(group => group.id === id);
          const name = status?.supplier?.supplierName || (status ?? group)?.files.map(file => file.name).join(", ") || "New offer group";
          return <li key={id}>
            <strong>{name}</strong> · {label(status)}
            <InlineError message={errors[id] ?? ""} />
            {editable && enabled && (!status || (status.state === "open" && status.files.some(file => !file.uploaded))) &&
              <Field label={status ? "Reselect matching originals" : "Choose files for this offer"}>
                <input name="offer-originals" type="file" accept={accept} multiple disabled={busy} onChange={event => {
                  const files = Array.from(event.target.files ?? []);
                  setGroups(list => [...list.filter(item => item.id !== id), { id, files }]);
                }} />
              </Field>}
            <div className="button-row">
              {editable && status && canReview(status) &&
                <button type="button" className="button secondary" onClick={() => review(status)}>Review quotation</button>}
              {editable && enabled && status?.state === "failed" &&
                <button type="button" className="button secondary" disabled={busy || extracting} onClick={() => void process([id])}>Retry extraction</button>}
              {editable && <button type="button" className="button secondary" disabled={busy || active(status)}
                onClick={() => void process([id], true)}>Remove group</button>}
            </div>
          </li>;
        })}
      </ul>}
      {progress && <p role="status">{progress}</p>}
      {editable && enabled && <button type="button" className="button primary" disabled={busy || extracting || !ready.length}
        onClick={() => void process(ready)}>Extract all</button>}
    </section>
  );
}
