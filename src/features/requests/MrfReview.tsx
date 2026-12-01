"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useRouter } from "next/navigation";
import { mrfWorkflowAction } from "@/app/(workspace)/requests/actions";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { Badge, Field, InlineError } from "@/src/components/ui/Primitives";
import { mrfEditable, mrfStatusLabel, mrfUnderReview } from "@/src/domain/requests/workflow";
import type { MrfDraft, SavedMrf } from "@/src/domain/requests/drafts";
import type { BrowserAutofill } from "@/src/domain/requests/extraction";
import type { DocumentsView } from "@/src/domain/requests/documents";
import { useDocuments, type MrfUploadStatus } from "./MrfDocuments";
import type { MrfPdfFeedback } from "./MrfPdfPicker";
import { MrfDisclosureChevron } from "./MrfDisclosureChevron";
import { MrfTimelineEntry } from "./MrfTimelineEntry";

const reviewEventLabels: Record<string, string> = {
  submitted: "Submitted for review",
  approve: "Approved",
  return: "Returned for changes",
  reject: "Rejected",
  correction_opened: "Correction opened",
};
const expandedHistoryLimit = 5;

export function MrfReview({ saved, role, draft = saved.draft, expectedVersion = saved.version, disabled = false, readOnly = false,
  extractionProposalId, browserAutofill, selectedPdfName, prepareAttachment, onExtractionStale, onSubmitted, onPendingChange,
  confirmAutofill = false, reviewedFile, beforeSubmit, onFileFeedback, submitRef, wizardActions }: {
  saved: SavedMrf; role: string; draft?: MrfDraft; expectedVersion?: string; disabled?: boolean; onSubmitted?: () => void; onPendingChange?: (pending: boolean) => void;
  extractionProposalId?: string; onExtractionStale?: () => void;
  readOnly?: boolean; confirmAutofill?: boolean; reviewedFile?: File | null; beforeSubmit?: () => boolean;
  browserAutofill?: BrowserAutofill | null; selectedPdfName?: string; prepareAttachment?: (report: (status: MrfUploadStatus) => void) => Promise<DocumentsView>;
  onFileFeedback?: (feedback: MrfPdfFeedback) => void; submitRef?: Ref<HTMLButtonElement>;
  wizardActions?: { leading: ReactNode; back: ReactNode; feedback: ReactNode };
}) {
  const { data, error: documentError } = useDocuments(`mrfId=${encodeURIComponent(saved.id)}`);
  const live = useFoundationRealtime(), router = useRouter();
  const [reason, setReason] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<MrfUploadStatus | null>(null);
  const [fileFailure, setFileFailure] = useState<{ file: File | null | undefined; message: string }>();
  const [uncertain, setUncertain] = useState(false), [reviewedVersion, setReviewedVersion] = useState(saved.version);
  const [confirmation, setConfirmation] = useState<{ draft: MrfDraft; revision?: string; file?: File | null; version: string }>();
  const operation = useRef<Record<string, unknown> | null>(null), pending = useRef(false);
  useEffect(() => { onPendingChange?.(busy || uncertain); }, [busy, uncertain, onPendingChange]);
  const stale = reviewedVersion !== saved.version;
  const editable = !readOnly && role === "Site Personnel" && mrfEditable(saved);
  const reviewing = role === "Project Manager" && mrfUnderReview(saved);
  const reopening = role === "Procurement" && saved.procurementReady;
  const run = async (type: string, decision?: string) => {
    if (pending.current) return;
    if (!operation.current && (disabled || stale || type === "submitMrf" && !data?.current && !prepareAttachment)) return;
    pending.current = true;
    setBusy(true); setError(""); setFileFailure(undefined);
    let preparingAttachment = false;
    try {
      if (!operation.current) {
        let documents = data;
        if (type === "submitMrf" && prepareAttachment) {
          preparingAttachment = true;
          setUploadStatus({ phase: "preparing" });
          documents = await prepareAttachment(setUploadStatus);
          preparingAttachment = false;
          setUploadStatus(null);
        }
        operation.current = { type, requestId: crypto.randomUUID(), mrfId: saved.id, expectedVersion,
          ...(type === "submitMrf" ? { draft, attachmentRevision: documents?.revision, ...(extractionProposalId ? { extractionProposalId } : {}),
            ...(browserAutofill !== undefined ? { browserAutofill } : {}) } : {}),
          ...(type === "reviewMrf" ? { decision, submissionId: saved.submissionId } : {}), reason };
      }
      const result = await mrfWorkflowAction(operation.current);
      if (result.ok) {
        operation.current = null; setUncertain(false); setReason("");
        setReviewedVersion(result.record.version);
        if (type === "submitMrf" && onSubmitted) onSubmitted();
        else router.refresh();
      } else {
        if (result.extractionStale && onExtractionStale) onExtractionStale();
        else setError(result.message);
        setUncertain(!!result.uncertain);
        if (!result.uncertain) operation.current = null;
      }
    } catch (error) {
      setUncertain(operation.current !== null);
      const message = operation.current ? "The response was interrupted. Retry the same action before changing input."
        : error instanceof Error ? error.message : "The supporting PDF could not be verified. Try again.";
      if (preparingAttachment && onFileFeedback) setFileFailure({ file: reviewedFile, message });
      else setError(message);
    } finally {
      pending.current = false; setBusy(false); setUploadStatus(null); live.refresh();
    }
  };
  const locked = busy || uncertain || disabled || stale;
  const confirmed = confirmation?.draft === draft && confirmation.revision === data?.revision
    && confirmation.file === reviewedFile && confirmation.version === expectedVersion;
  const submitDisabled = locked || confirmAutofill && !confirmed || !prepareAttachment && (!data?.current || !!data.uploads.length);
  const fileError = fileFailure && fileFailure.file === reviewedFile ? fileFailure.message : "";
  useEffect(() => {
    onFileFeedback?.({ status: busy && editable ? uploadStatus : null, error: fileError, retryable: !submitDisabled });
  }, [onFileFeedback, busy, editable, uploadStatus, fileError, submitDisabled]);
  const submit = editable && <button ref={submitRef} type="button" className="button primary" disabled={submitDisabled}
    onClick={() => { if (!beforeSubmit || beforeSubmit()) void run("submitMrf"); }}>Save and submit</button>;
  const confirmationRow = confirmAutofill && <label className="mrf-autofill-confirmation">
    <input type="checkbox" disabled={locked} checked={confirmed} onChange={event => setConfirmation(event.target.checked
      ? { draft, revision: data?.revision, file: reviewedFile, version: expectedVersion } : undefined)} />
    <span>I checked the AI-filled details and materials against the supporting PDF.</span>
  </label>;
  const recovery = <>
    {stale && !uncertain && <div role="status"><p>The request changed. Review its current form, PDF and history before continuing.</p><button type="button" className="button secondary" onClick={() => { setReviewedVersion(saved.version); setError(""); }}>I reviewed the current request</button></div>}
    <InlineError message={error || documentError} />
    {uncertain && <button type="button" className="button secondary" disabled={busy} onClick={() => void run(String(operation.current?.type))}>Retry same MRF action</button>}
  </>;
  const history = <ol className="mrf-review-timeline" role="list">{saved.history.toReversed().map(event => <MrfTimelineEntry key={event.id}
    title={reviewEventLabels[event.action] ?? event.action.replaceAll("_", " ")}
    date={event.createdAt} actor={`${event.actorName} · ${event.actorRole}`}>
    {event.reason && <p className="mrf-review-reason">{event.reason}</p>}
  </MrfTimelineEntry>)}</ol>;
  if (wizardActions) return <>
    <section className="panel mrf-submit-panel" aria-labelledby="mrf-review-heading">
      <div className="mrf-aligned-row">
        <h2 id="mrf-review-heading">Submit for review</h2>
        <Badge value={saved.status}>{mrfStatusLabel(saved)}</Badge>
      </div>
      {editable && <p>Check the supporting PDF, request details, and materials before submitting.</p>}
      {editable && confirmationRow}
      {!!data?.uploads.length && !prepareAttachment && <p role="status">Finish or cancel unfinished uploads before submitting.</p>}
      <div className="form-actions request-wizard-actions">
        <div>{wizardActions.leading}</div>
        <div>{wizardActions.back}{submit}</div>
      </div>
      {busy && !uploadStatus && <p role="status">Submitting request…</p>}
      {wizardActions.feedback}
      {recovery}
    </section>
    {saved.history.length > 0 && <details className="panel mrf-review-history">
      <summary><MrfDisclosureChevron />Review history</summary>
      {history}
    </details>}
  </>;
  return <section className="panel mrf-review-panel" aria-labelledby="mrf-review-heading">
    <div className="mrf-review-panel-heading">
      <h2 id="mrf-review-heading">Submission and review</h2>
      <span role="status"><Badge value={saved.status}>{mrfStatusLabel(saved)}</Badge></span>
    </div>
    {saved.submitted && <p className="mrf-submitted-project">{saved.submitted.projectName}{saved.submitted.projectLocation && ` · ${saved.submitted.projectLocation}`}</p>}
    {editable && <>
      <p>Submit a funded scope, complete material requirements and one verified supporting PDF. Printed names remain separate from the people submitting and reviewing.</p>
      {!onFileFeedback && <p>PDF for submission: {selectedPdfName ?? data?.current?.name ?? "No validated supporting PDF"}</p>}
      {!!data?.uploads.length && !prepareAttachment && <p role="status">Finish or cancel unfinished uploads before submitting.</p>}
      {confirmationRow}
      {submit}
    </>}
    {(reviewing || reopening) && <Field label={reopening ? "Correction reason" : "Reason for return or rejection"}>
      <textarea value={reason} minLength={5} maxLength={4000} disabled={busy || uncertain} onChange={event => setReason(event.target.value)} />
    </Field>}
    {reviewing && <div className="form-actions">
      <button type="button" className="button primary" disabled={locked} onClick={() => void run("reviewMrf", "approve")}>Approve MRF</button>
      <button type="button" className="button secondary" disabled={locked || reason.trim().length < 5} onClick={() => void run("reviewMrf", "return")}>Return for changes</button>
      {!saved.correctionKind && <button type="button" className="button secondary" disabled={locked || reason.trim().length < 5} onClick={() => void run("reviewMrf", "reject")}>Reject MRF</button>}
    </div>}
    {reopening && <button type="button" className="button secondary" disabled={locked || reason.trim().length < 5} onClick={() => void run("openCorrection")}>Open correction</button>}
    {saved.status === "approved" && <p>{saved.procurementReady ? "Current approved archive complete." : saved.correctionKind ? "Procurement is paused during correction." : "Approval recorded. Procurement waits for the approved PDF pair to finish archiving."}</p>}
    {busy && (!editable || !onFileFeedback) && <div className="mrf-submit-progress">
      {uploadStatus && selectedPdfName && <strong>{selectedPdfName}</strong>}
      <p role="status">{uploadStatus?.phase === "preparing" ? "Preparing PDF…"
        : uploadStatus?.phase === "uploading" ? `Uploading PDF… ${uploadStatus.percent}%`
        : uploadStatus?.phase === "verifying" ? "Verifying PDF…"
        : editable ? "Submitting request…" : "Recording action…"}</p>
      {uploadStatus?.phase === "uploading" && <progress aria-label="Supporting PDF upload progress" max={100} value={uploadStatus.percent} />}
      {editable && uploadStatus?.phase !== "uploading" && <div className="mrf-progress-wait" aria-hidden="true"><span /></div>}
    </div>}
    {recovery}
    {saved.history.length > expandedHistoryLimit ? <details className="mrf-detail-review-history mrf-long-review-history">
      <summary><MrfDisclosureChevron />Review history <span className="muted">{saved.history.length} events</span></summary>
      {history}
    </details> : <div className="mrf-detail-review-history">
      <h3>Review history</h3>
      {saved.history.length ? history : <p className="muted">No submissions or review decisions yet.</p>}
    </div>}
  </section>;
}
