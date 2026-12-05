"use client";

import { useEffect, useRef, useState } from "react";
import { QUOTE_FILE_LIMIT, QUOTE_GROUP_LIMIT, QUOTE_MIMES } from "@/src/domain/quotations/drafts";
import { QUOTE_EXTRACTION_FILES } from "@/src/domain/quotations/extraction";
import { parseIntakeStatus, type IntakeFile, type QuotationIntakeStatus } from "@/src/domain/quotations/intake";
import { SupplierQuotationUploads, type UploadGroup } from "@/src/features/requests/SupplierQuotationUploads";
import { fingerprint, responseJson, uploadQuotationFiles } from "./original-upload";
import { quotationIntakeAction } from "./quotation-intake-client";

type Group = { id: string; files: File[]; submitted?: boolean };
type IntakeGroup = UploadGroup<Pick<File, "name" | "size" | "type">>;
const active = (status?: QuotationIntakeStatus) => status?.state === "pending" || status?.state === "running";
const matchesFile = (local: File, saved: IntakeFile) =>
  local.name === saved.name && local.size === saved.size && local.type === saved.mime;
const groupStatus = (status?: QuotationIntakeStatus): IntakeGroup["status"] => {
  if (active(status)) return "processing";
  if (status?.state === "failed") return "failed";
  if (status?.state === "ready" || status?.state === "unusable") return "review";
  if (status?.state === "stale") return "stale";
  if (status?.state === "open" && status.files.some(file => !file.uploaded)) return "resumable";
  return "ready";
};

function useQuotationIntakeQueue(mrfId: string) {
  const [statuses, setStatuses] = useState<QuotationIntakeStatus[]>([]);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [unavailableReason, setUnavailableReason] = useState("");
  const [error, setError] = useState("");
  const lifetime = useRef<AbortController | null>(null);
  const operation = useRef({ running: false, revision: 0 });
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    let loading = false;
    const load = async () => {
      if (loading || operation.current.running) return;
      const revision = operation.current.revision;
      loading = true;
      try {
        const query = new URLSearchParams({ mrfId, list: "1" });
        const result = await responseJson(await fetch(`/api/quotation-intake?${query}`, { cache: "no-store", signal: AbortSignal.timeout(25000) }));
        if (controller.signal.aborted || operation.current.revision !== revision) return;
        const parsed = result.groups.map(parseIntakeStatus) as (QuotationIntakeStatus | null)[];
        if (parsed.some(status => !status?.id)) throw Error("Could not read quotation upload groups.");
        setEnabled(result.enabled === true);
        setUnavailableReason(typeof result.reason === "string" ? result.reason : "");
        setStatuses(parsed.filter((status): status is QuotationIntakeStatus => !!status?.id));
        setError("");
      } catch (problem) {
        if (!controller.signal.aborted && operation.current.revision === revision) {
          setError(problem instanceof Error ? problem.message : "Could not load quotation upload groups.");
        }
      } finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 4000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [mrfId]);
  function beginOperation() {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || operation.current.running) return null;
    operation.current.running = true;
    operation.current.revision++;
    return signal;
  }
  function endOperation() {
    operation.current.running = false;
  }
  return { statuses, setStatuses, enabled, unavailableReason, error, beginOperation, endOperation };
}

export function QuotationBatchIntake({ mrfId, editable, review, savedIds, onManual }: {
  mrfId: string;
  editable: boolean;
  review: (status: QuotationIntakeStatus) => void;
  savedIds: string[];
  onManual: () => void;
}) {
  const { statuses, setStatuses, enabled, unavailableReason, error, beginOperation, endOperation } = useQuotationIntakeQueue(mrfId);
  const [groups, setGroups] = useState<Group[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploadProgress, setUploadProgress] = useState("");
  const [extractionProgress, setExtractionProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const process = async (ids: string[], cancel = false) => {
    if (!editable || !enabled || !ids.length) return;
    const signal = beginOperation();
    if (!signal) return;
    const current = () => !signal.aborted;
    setBusy(true);
    try {
      let extraction = Promise.resolve();
      let extractionUncertain = false;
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
      for (const [index, id] of ids.entries()) {
        if (!current()) break;
        await attempt(id, async () => {
          let status = statuses.find(group => group.id === id);
          const localGroup = groups.find(group => group.id === id);
          const files = localGroup?.files ?? [];
          if (cancel) {
            if (status || localGroup?.submitted) await quotationIntakeAction(mrfId, { type: "cancel", intakeId: id }, signal);
            if (!current()) return;
            setDismissed(list => [...list, id]);
            setGroups(list => list.filter(group => group.id !== id));
            return;
          }
          if (!status || status.state === "open") {
            const local = await Promise.all(files.map(async file => ({ file, sha256: await fingerprint(file) })));
            if (!status) {
              setGroups(list => list.map(group => group.id === id ? { ...group, submitted: true } : group));
              status = await quotationIntakeAction(mrfId, { type: "begin", batch: true, operationId: id,
                files: local.map(({ file, sha256 }) => ({ name: file.name, mime: file.type, size: file.size, sha256 })) }, signal);
              if (status.id !== id) throw Error("Quotation extraction is unavailable.");
              update(id, status);
            }
            if (!current()) return;
            setUploadProgress(`Uploading group ${index + 1} of ${ids.length}…`);
            await uploadQuotationFiles(local, status.files.filter(file => !file.uploaded), "/api/quotation-intake/uploads",
              message => { if (current()) setUploadProgress(`Uploading group ${index + 1} of ${ids.length} · ${message}`); }, signal);
            if (!current()) return;
            update(id, await quotationIntakeAction(mrfId, { type: "status", intakeId: id }, signal));
          }
          if (current()) setGroups(list => list.map(group => group.id === id ? { ...group, files: [], submitted: true } : group));
          extraction = extraction.then(async () => {
            if (!current() || extractionUncertain) return;
            await attempt(id, async () => {
              setExtractionProgress(`Extracting group ${index + 1} of ${ids.length}…`);
              const readStatus = () => quotationIntakeAction(mrfId, { type: "status", intakeId: id }, signal);
              try {
                let status = await quotationIntakeAction(mrfId, { type: "start", intakeId: id }, signal).catch(readStatus);
                while (current() && active(status)) {
                  update(id, status);
                  await new Promise(resolve => setTimeout(resolve, 3000));
                  if (current()) status = await readStatus().catch(readStatus);
                }
                update(id, status);
                if (current() && status.state === "open") {
                  setErrors(list => ({ ...list, [id]: "Extraction did not start. Retry this quotation." }));
                }
              } catch (error) {
                extractionUncertain = true;
                throw error;
              } finally {
                if (current()) setExtractionProgress("");
              }
            });
          });
        });
        if (current()) setUploadProgress("");
      }
      await extraction;
    } finally {
      endOperation();
      if (current()) {
        setBusy(false);
        setUploadProgress("");
        setExtractionProgress("");
      }
    }
  };


  const byId = new Map(statuses.flatMap(status => status.id ? [[status.id, status] as const] : []));
  const rows: IntakeGroup[] = [];
  for (const id of new Set([...groups.map(group => group.id), ...byId.keys()])) {
    if (savedIds.includes(id) || dismissed.includes(id)) continue;
    const status = byId.get(id);
    const group = groups.find(group => group.id === id);
    if (!status && group?.submitted && !group.files.length) continue;

    const localFiles = group?.files ?? [];
    const missing = status?.files.filter(file => !file.uploaded) ?? [];
    const canArrangeFiles = !status && !group?.submitted;
    const canExtract = !status ? localFiles.length > 0
      : (status.state === "open" && missing.every(file => localFiles.some(local => matchesFile(local, file))))
        || (status.state === "failed" && missing.length === 0);
    rows.push({
      id,
      name: status?.supplier?.supplierName,
      files: status?.files.map(file => ({ name: file.name, size: file.size, type: file.mime })) ?? localFiles,
      status: groupStatus(status),
      error: errors[id] ?? (status?.state === "unusable"
        ? status.reason === "multiple-offers" ? "This group contains multiple offers. Review the originals before entering the quotation." : "Review this quotation manually."
        : status?.state === "stale" ? "MRF approval or access changed." : undefined),
      canArrangeFiles,
      canAddFiles: canArrangeFiles || (status?.state === "open" && missing.length > 0),
      canReview: !!status?.verified && ["ready", "failed", "unusable"].includes(status.state),
      canExtract,
    });
  }

  function setFiles(id: string, files: File[], submitted = false) {
    setGroups(list => list.some(group => group.id === id)
      ? list.map(group => group.id === id ? { ...group, files } : group)
      : [...list, { id, files, submitted }]);
    setErrors(list => { const next = { ...list }; delete next[id]; return next; });
  }

  function addFiles(row: IntakeGroup, incoming: File[]) {
    if (!incoming.length) return;
    const status = byId.get(row.id);
    const prior = groups.find(group => group.id === row.id)?.files ?? [];
    if (status) {
      if (incoming.some(file => !status.files.some(saved => matchesFile(file, saved)))) {
        setErrors(list => ({ ...list, [row.id]: "Choose originals that match the files already listed in this group." }));
        return;
      }
      const expected = status.files.filter(file => !file.uploaded);
      const replaces = (file: File) => incoming.some(local =>
        local.name === file.name && local.size === file.size && local.type === file.type);
      const selected = [...prior.filter(file => !replaces(file)), ...incoming]
        .filter(file => expected.some(saved => matchesFile(file, saved)));
      setFiles(row.id, selected, true);
      return;
    }

    const files = [...prior, ...incoming];
    if (files.length > QUOTE_EXTRACTION_FILES || files.reduce((sum, file) => sum + file.size, 0) > QUOTE_GROUP_LIMIT
      || files.some(file => !QUOTE_MIMES.some(mime => mime === file.type) || !file.name.trim() || file.name.length > 240
        || file.size < 5 || file.size > QUOTE_FILE_LIMIT)) {
      setErrors(list => ({ ...list, [row.id]: "Choose up to 12 PDF, JPEG, PNG, or WebP files, up to 20 MB each and 45 MB together." }));
      return;
    }
    setFiles(row.id, files);
  }

  return <SupplierQuotationUploads
    groups={rows}
    locked={busy || statuses.some(active)}
    allowUploads={editable && enabled === true}
    allowManual={editable}
    notice={unavailableReason}
    error={error}
    progress={[uploadProgress, extractionProgress].filter(Boolean).join(" · ")}
    onAdd={() => {
      const id = crypto.randomUUID();
      setGroups(list => [...list, { id, files: [] }]);
      return id;
    }}
    onFiles={addFiles}
    onOrder={({ id }, ordered) => {
      const local = groups.find(group => group.id === id);
      if (local && !local.submitted) {
        const files = ordered.filter((file): file is File => file instanceof File);
        if (files.length === ordered.length) setFiles(id, files);
      }
    }}
    onRemoveFile={({ id }, index) => {
      const local = groups.find(group => group.id === id);
      if (local && !local.submitted) setFiles(id, local.files.filter((_, position) => position !== index));
    }}
    onRemove={({ id }) => process([id], true)}
    onManual={onManual}
    onReview={({ id }) => {
      const status = byId.get(id);
      if (status) review(status);
    }}
    onRetry={({ id }) => void process([id])}
    onExtract={() => process(rows.filter(row => row.canExtract).map(row => row.id))}
  />;
}
