"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { Field, InlineError, PageHeader } from "@/src/components/ui/Primitives";
import { RecordModal } from "@/src/components/ui/RecordModal";
import { Register } from "@/src/components/ui/Register";
import {
  ADJUSTMENT_FIELDS,
  HEADER_FIELDS,
  LINE_FIELDS,
  emptyQuoteBody,
  emptyQuoteLine,
  parseQuoteBody,
  type QuoteBody,
  type QuoteHistory,
  type QuoteInput,
  type QuoteLine,
  type QuotationDraft,
  type QuotationsView,
} from "@/src/domain/quotations/drafts";
import { record } from "@/src/domain/projects/projects";
import { QuotationOriginals } from "./QuotationOriginals";
import { QuotationExtraction, QuotationExtractionNotes } from "./QuotationExtraction";
import { QuotationIntake, quotationIntakeAction } from "./QuotationIntake";
import { quotedSupplierFields, type QuotationIntakeStatus, type QuotedSupplier } from "@/src/domain/quotations/intake";
import { fillQuotation, undoQuotationFill, type QuoteExtractionProposal } from "@/src/domain/quotations/extraction";
import { QuotationFinancialReview, quotationReviewIssues } from "./QuotationFinancialReview";
import { QuotationBatchIntake } from "./QuotationBatchIntake";
import { useQuoteOperation } from "./use-quotation-operation";

const subscribe = () => () => {};
type HeaderKey = keyof typeof HEADER_FIELDS;
type LineKey = keyof typeof LINE_FIELDS;
const supplierFields: HeaderKey[] = [...quotedSupplierFields];
const intakeFillKey = (quoteId: string) => `quotation-intake-fill:${quoteId}`;
type IntakeSave = { command: Extract<QuoteInput, { type: "create" }>; autoFill: boolean };
const quoteOnly = "quote-only";
const normalizeSupplierName = (name: string) =>
  name.trim().toLowerCase().replace(/\s+/g, " ");
const financialFields: HeaderKey[] = [
  "currency",
  "taxStatus",
  "priceBasis",
  "vatRate",
  "printedSubtotal",
  "printedTax",
  "printedTotal",
  "financialNotes",
];
const headerFields = (Object.keys(HEADER_FIELDS) as HeaderKey[]).filter(
  (key) => !supplierFields.includes(key) && !financialFields.includes(key),
);

function SavedSource({
  body,
  view,
}: {
  body: QuoteBody;
  view: QuotationsView;
}) {
  return (
    <div className="quotation-saved-source">
      <dl>
        {(Object.keys(HEADER_FIELDS) as HeaderKey[]).map((key) => (
          <div key={key}>
            <dt>{HEADER_FIELDS[key]}</dt>
            <dd>{body[key] || "Not recorded"}</dd>
          </div>
        ))}
      </dl>
      <h3>Offered materials</h3>
      {!body.lines.length && <p>No offered lines recorded.</p>}
      {body.lines.map((line, index) => (
        <details key={line.id}>
          <summary>
            Line {index + 1}: {line.description || "Description not recorded"}
          </summary>
          <dl>
            {(Object.keys(LINE_FIELDS) as LineKey[]).map((key) => (
              <div key={key}>
                <dt>{LINE_FIELDS[key]}</dt>
                <dd>{line[key] || "Not recorded"}</dd>
              </div>
            ))}
            <div>
              <dt>Requested material</dt>
              <dd>
                {view.request?.items.find(
                  (item) => item.id === line.requestItemId,
                )?.name || "Unmatched / extra offer"}
              </dd>
            </div>
          </dl>
        </details>
      ))}
      <h3>Source adjustments</h3>
      {!body.adjustments.length && <p>No source adjustments recorded.</p>}
      {body.adjustments.map((row, index) => (
        <details key={row.id}>
          <summary>
            Adjustment {index + 1}: {row.label || "Label not recorded"}
          </summary>
          <dl>
            {(
              Object.keys(
                ADJUSTMENT_FIELDS,
              ) as (keyof typeof ADJUSTMENT_FIELDS)[]
            ).map((key) => (
              <div key={key}>
                <dt>{ADJUSTMENT_FIELDS[key]}</dt>
                <dd>{row[key] || "Not recorded"}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </div>
  );
}

const historyActions: Record<string, string> = {
  "quotation.create": "Created quotation draft",
  "quotation.save": "Saved source data",
  "quotation.status": "Changed quotation status",
  "quotation.checkSource": "Checked entered data against originals",
  "quotation.confirmMatch": "Confirmed a material match",
  "quotation.files": "Saved original-file group",
  "quotation.beginGroup": "Started original-file changes",
  "quotation.cancelGroup": "Cancelled original-file changes",
  "quotation.retryJob": "Retried file processing",
  "quotation.saveFinancial": "Saved financial review",
  "quotation.checkFinancial": "Confirmed financial inputs and PHP",
  "quotation.finalize": "Finalized quotation revision",
  "quotation.startRevision": "Started replacement revision",
  "quotation.withdraw": "Withdrew revision permanently",
  "quotation.reconfirmMrf": "Reconfirmed corrected MRF applicability",
  "quotation.activateRevision": "Activated archived revision",
  "quotation.retryArchive": "Retried quotation archive",
  "quotation.archiveComplete": "Verified quotation revision archive",
};
function OriginalHistory({ value, label }: { value: unknown; label: string }) {
  if (!Array.isArray(value)) return null;
  const files = value.flatMap((raw) => {
    const file = record(raw);
    return file &&
      typeof file.name === "string" &&
      typeof file.mime === "string" &&
      typeof file.size === "number" &&
      typeof file.sha256 === "string"
      ? [
          {
            name: file.name,
            mime: file.mime,
            size: file.size,
            sha256: file.sha256,
          },
        ]
      : [];
  });
  return (
    <details className="quotation-file-history">
      <summary>
        {label} ({files.length})
      </summary>
      <ul>
        {files.map((file, index) => (
          <li key={`${file.sha256}-${index}`}>
            <strong>{file.name}</strong> · {file.mime} ·{" "}
            {file.size.toLocaleString()} bytes
            <details>
              <summary>SHA-256 fingerprint</summary>
              <code>{file.sha256}</code>
            </details>
          </li>
        ))}
      </ul>
    </details>
  );
}
function HistoryDetails({
  event,
  view,
}: {
  event: QuoteHistory;
  view: QuotationsView;
}) {
  const before = record(event.details.before),
    after = record(event.details.after);
  const savedBody = parseQuoteBody(after?.body);
  return (
    <>
      {typeof event.details.reason === "string" && event.details.reason && (
        <p>Reason: {event.details.reason}</p>
      )}
      {before?.state !== after?.state && typeof after?.state === "string" && (
        <p>Status: {after.state === "draft" ? "Draft" : "Cancelled"}</p>
      )}
      {Array.isArray(event.details.after) && (
        <p>
          {event.details.after.length} originals saved. Earlier file identities
          and hashes remain in retained history.
        </p>
      )}
      <OriginalHistory
        value={event.details.beforeFiles}
        label="Previous originals"
      />
      <OriginalHistory
        value={event.details.afterFiles}
        label="Saved originals"
      />
      {savedBody && (
        <details>
          <summary>Saved source data at this change</summary>
          <SavedSource body={savedBody} view={view} />
        </details>
      )}
    </>
  );
}

function NewQuotation({
  view,
  close,
  initialIntake,
  onCreated,
}: {
  view: QuotationsView;
  close: () => void;
  initialIntake?: QuotationIntakeStatus;
  onCreated?: (quoteId: string, intakeId?: string) => void;
}) {
  const [supplierId, setSupplierId] = useState(initialIntake ? quoteOnly : "");
  const [typedDetails, setTypedDetails] = useState(() => ({ ...emptyQuoteBody(), ...initialIntake?.supplier }));
  const [useTypedDetails, setUseTypedDetails] = useState(false);
  const [intake, setIntake] = useState<QuotationIntakeStatus | null>(initialIntake ?? null);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [intakeError, setIntakeError] = useState("");
  const [existingQuote, setExistingQuote] = useState<string | null>(null);
  const [pendingIntakeSave, setPendingIntakeSave] = useState<IntakeSave | null>(null);
  const editedSupplier = useRef(new Set<HeaderKey>());
  const operation = useQuoteOperation(),
    router = useRouter();
  const manual = supplierId === quoteOnly;
  const intakeId = intake?.id;
  const reviewSupplier = manual || useTypedDetails || !!intakeId;
  const canSaveIntake = !intakeId || (intake.verified && ["ready", "unusable", "failed"].includes(intake.state));
  const busy = intakeBusy || operation.busy;
  const locked = busy || !!pendingIntakeSave;
  const typedName = normalizeSupplierName(typedDetails.supplierName);
  const changeSupplier = (key: HeaderKey, value: string) => {
    editedSupplier.current.add(key);
    setTypedDetails(current => ({ ...current, [key]: value }));
  };
  const fillSupplier = (values: QuotedSupplier) => {
    const fields = quotedSupplierFields.filter(key => !editedSupplier.current.has(key));
    setTypedDetails(current => {
      const next = { ...current };
      for (const field of fields) if (!current[field].trim()) next[field] = values[field];
      return next;
    });
  };
  const dismiss = async () => {
    if (locked) return;
    if (!initialIntake && intakeId && view.request) {
      setIntakeBusy(true);
      try { await quotationIntakeAction(view.request.id, { type: "cancel", intakeId }); }
      catch (error) {
        setIntakeError(error instanceof Error ? error.message : "Retry cancelling the quotation upload.");
        setIntakeBusy(false);
        return;
      }
    }
    close();
  };
  const matchesName = (name: string) => {
    const normalized = normalizeSupplierName(name);
    return !!typedName && !!normalized &&
      (normalized === typedName ||
        normalized.startsWith(typedName + " ") ||
        typedName.startsWith(normalized + " "));
  };
  const quoteMatches = view.quotes.filter((q) => {
    const current = q.family?.pendingQuoteId ?? q.family?.currentQuoteId;
    return matchesName(q.body.supplierName) && (!current || current === q.id);
  }).slice(0, 5);
  const directoryMatches = view.suppliers.filter((s) =>
    matchesName(s.name) && !quoteMatches.some((q) => q.supplierId === s.id),
  ).slice(0, 5);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    const supplier = view.suppliers.find((s) => s.id === supplierId);
    if (!view.request || busy || (!pendingIntakeSave && ((!supplier && !manual) || !canSaveIntake || (reviewSupplier && !typedName)))) return;
    const body = supplier && !reviewSupplier
      ? {
          ...emptyQuoteBody(),
          supplierName: supplier.name,
          address: supplier.address,
          tin: supplier.tin,
          contactName: supplier.contactName,
          email: supplier.email,
          phone: supplier.phone,
        }
      : typedDetails;
    const submitted: IntakeSave = pendingIntakeSave ?? {
      command: { type: "create", mrfId: view.request.id, supplierId: supplier?.id ?? null, body, ...(intakeId ? { intakeId } : {}) },
      autoFill: intake?.state === "ready",
    };
    const result = await operation.run(submitted.command);
    setPendingIntakeSave(submitted.command.intakeId && (!result || result.uncertain) ? submitted : null);
    if (result?.ok && result.quoteId) {
      if (result.existingQuote) {
        setExistingQuote(result.quoteId);
        return;
      }
      if (submitted.command.intakeId && submitted.autoFill) {
        try { sessionStorage.setItem(intakeFillKey(result.quoteId), submitted.command.intakeId); } catch { /* Recovery stays available in the editor. */ }
      }
      close();
      if (onCreated) onCreated(result.quoteId, intakeId);
      else router.push(`/requests/${view.request.id}/quotes/${result.quoteId}`);
    }
  };
  return (
    <RecordModal
      open
      title="Create quotation draft"
      onClose={() => void dismiss()}
    >
      <form className="form-stack" onSubmit={create}>
        <p>
          First save permanently links this MRF. Later MRF
          corrections can change supporting documents only, even if this
          quotation is cancelled.
        </p>
        <Field label="Supplier">
          <select
            name="supplierId"
            value={supplierId}
            required
            disabled={locked}
            onChange={(e) => {
              setSupplierId(e.target.value);
              setUseTypedDetails(!!intakeId);
              setExistingQuote(null);
            }}
          >
            <option value="">Choose supplier</option>
            <option value={quoteOnly}>Enter supplier details for this quote</option>
            {view.suppliers.map((s) => (
              <option
                key={s.id}
                value={s.id}
                disabled={view.quotes.some(
                  (q) =>
                    q.supplierId === s.id &&
                    (q.state === "draft" || q.state === "finalized"),
                )}
              >
                {s.name}
                {view.quotes.some(
                  (q) =>
                    q.supplierId === s.id &&
                    (q.state === "draft" || q.state === "finalized"),
                )
                  ? " — open the existing quotation to revise"
                  : ""}
              </option>
            ))}
          </select>
        </Field>
        {initialIntake && <p>Originals: {initialIntake.files.map(file => file.name).join(", ")}</p>}
        {!initialIntake && (manual || intakeId) && view.request?.procurementReady && (
          <QuotationIntake mrfId={view.request.id} status={intake} disabled={operation.busy || !!pendingIntakeSave}
            onStatus={setIntake} onBusy={setIntakeBusy} onFill={fillSupplier} />
        )}
        {reviewSupplier && (
          <>
            <Field label={HEADER_FIELDS.supplierName}>
              <input
                name="supplierName"
                value={typedDetails.supplierName}
                required
                maxLength={4000}
                disabled={operation.busy || !!pendingIntakeSave}
                onChange={(e) => changeSupplier("supplierName", e.target.value)}
              />
            </Field>
            {intake?.supplier?.supplierName && normalizeSupplierName(intake.supplier.supplierName) !== typedName && (
              <p role="status">The originals list {intake.supplier.supplierName}. Review the quoted name before saving.</p>
            )}
            {manual && (quoteMatches.length > 0 || directoryMatches.length > 0) && (
              <div role="region" aria-label="Possible supplier matches">
                <p>Possible supplier matches</p>
                <ul>
                  {quoteMatches.map((q) => (
                    <li key={q.id}>
                      <Link onClick={close} href={`/requests/${view.request?.id}/quotes/${q.id}`}>
                        Open {q.body.supplierName} on this request
                      </Link>
                    </li>
                  ))}
                  {directoryMatches.map((s) => {
                    const existing = view.quotes.find((q) => q.supplierId === s.id &&
                      (q.state === "draft" || q.state === "finalized"));
                    return (
                      <li key={s.id}>
                        {existing ? (
                          <Link onClick={close} href={`/requests/${view.request?.id}/quotes/${existing.id}`}>
                            Open {s.name} on this request
                          </Link>
                        ) : (
                          <button
                            type="button"
                            className="button secondary"
                            disabled={locked}
                            onClick={() => {
                              setSupplierId(s.id);
                              setUseTypedDetails(true);
                            }}
                          >
                            Select {s.name} from the directory
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <div className="form-grid">
              {supplierFields.filter((key) => key !== "supplierName").map((key) => (
                <Field key={key} label={HEADER_FIELDS[key]}>
                  <input
                    value={typedDetails[key]}
                    disabled={operation.busy || !!pendingIntakeSave}
                    maxLength={4000}
                    onChange={(e) => changeSupplier(key, e.target.value)}
                  />
                </Field>
              ))}
            </div>
          </>
        )}
        <a
          className="text-link"
          href="/suppliers"
          target="_blank"
          rel="noreferrer"
        >
          Add to supplier directory
        </a>
        <InlineError message={operation.error} />
        <InlineError message={intakeError} />
        {existingQuote && <p role="status">A quotation for this supplier already exists. {" "}
          <Link href={`/requests/${view.request?.id}/quotes/${existingQuote}`} onClick={close}>Open the existing quotation</Link>
        </p>}
        <div className="form-actions">
          <button
            type="button"
            className="button secondary"
            disabled={locked}
            onClick={() => void dismiss()}
          >
            Cancel
          </button>
          <button
            className="button primary"
            disabled={busy || (!pendingIntakeSave && (!canSaveIntake || !view.request?.procurementReady || (reviewSupplier && !typedName)))}
          >
            {operation.busy ? "Saving…" : pendingIntakeSave ? "Retry linking the draft" : "Save draft and link MRF"}
          </button>
        </div>
      </form>
    </RecordModal>
  );
}

function SourceEditor({
  quote,
  view,
  onDirtyChange,
}: {
  quote: QuotationDraft;
  view: QuotationsView;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [body, setBody] = useState<QuoteBody>(quote.body);
  const [basis, setBasis] = useState({
    body: quote.body,
    version: quote.version,
    contentVersion: quote.contentVersion,
    state: quote.state,
  });
  const [fill, setFill] = useState<{
    id: string;
    version: string;
    fileVersion: string;
    before: QuoteBody;
    after: QuoteBody;
    notes: QuoteExtractionProposal["notes"];
  } | null>(null);
  const [checkingFill, setCheckingFill] = useState(false);
  const [invalidFill, setInvalidFill] = useState(false);
  const [intakeAttempt, setIntakeAttempt] = useState<string | null>(null);
  const [pendingSave, setPendingSave] = useState<Extract<QuoteInput, { type: "save" }> | null>(null);
  const editedHeaders = useRef(new Set<HeaderKey>());
  const [lineId, setLineId] = useState<string | null>(null);
  const [statusOpen, setStatusOpen] = useState(false),
    [reason, setReason] = useState("");
  const operation = useQuoteOperation();
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const key = intakeFillKey(quote.id);
        const value = sessionStorage.getItem(key);
        if (value) {
          sessionStorage.removeItem(key);
          setIntakeAttempt(value);
        }
      } catch { /* A reopened draft can recover from the originals. */ }
    });
  }, [quote.id]);
  const dirty = JSON.stringify(body) !== JSON.stringify(basis.body);
  const stale =
    basis.contentVersion !== undefined
      ? basis.contentVersion !== quote.contentVersion ||
        basis.state !== quote.state
      : basis.version !== quote.version;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  const editable =
    view.role === "Procurement" &&
    quote.state === "draft" &&
    !!view.request?.procurementReady;
  const canStatus =
    view.role === "Procurement" &&
    quote.state !== "finalized" &&
    !!view.request?.procurementReady;
  const busy = operation.busy;
  const fillStale = !!fill && (invalidFill || fill.version !== quote.version || fill.fileVersion !== quote.fileVersion || !editable || quote.groups.length > 0);
  const selectedLine = body.lines.find((line) => line.id === lineId);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const adopt = (saved: QuotationDraft) => {
    setBody(saved.body);
    setFill(null);
    setInvalidFill(false);
    setPendingSave(null);
    editedHeaders.current.clear();
    setBasis({
      body: saved.body,
      version: saved.version,
      contentVersion: saved.contentVersion,
      state: saved.state,
    });
  };
  const run = async (command: QuoteInput) => {
    const result = await operation.run(command);
    if (result?.ok && result.quote) adopt(result.quote);
    return result;
  };
  const changeHeader = (key: HeaderKey, value: string) => {
    editedHeaders.current.add(key);
    setBody({ ...body, [key]: value });
  };
  const changeLine = (id: string, changes: Partial<QuoteLine>) =>
    setBody({
      ...body,
      lines: body.lines.map((line) =>
        line.id === id ? { ...line, ...changes } : line,
      ),
    });
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (checkingFill || (!pendingSave && (!editable || stale || fillStale || operation.conflict))) return;
    const command = pendingSave ?? {
      type: "save",
      quoteId: quote.id,
      expectedVersion: quote.version,
      body,
      ...(fill ? { extractionProposalId: fill.id } : {}),
    } as const;
    const result = await run(command);
    if (command.extractionProposalId) {
      setPendingSave(!result || result.uncertain ? command : null);
      if (result?.extractionStale) setInvalidFill(true);
    }
  };
  const applyFill = (proposal: QuoteExtractionProposal, id: string) => {
    const after = fillQuotation(body, basis.body, proposal.body, editedHeaders.current);
    if (JSON.stringify(body) === JSON.stringify(after)) return false;
    setFill({ id, version: quote.version, fileVersion: quote.fileVersion, before: body, after, notes: proposal.notes });
    setBody(after);
    return true;
  };
  const headerInputs = (keys: HeaderKey[]) => (
    <div className="form-grid">
      {keys.map((key) => (
        <Field key={key} label={HEADER_FIELDS[key]}>
          {key.endsWith("Notes") ||
          ["notes", "address", "paymentTerms", "deliveryTerms"].includes(
            key,
          ) ? (
            <textarea
              disabled={!editable}
              name={key}
              maxLength={4000}
              value={body[key]}
              onChange={(e) => changeHeader(key, e.target.value)}
            />
          ) : (
            <input
              disabled={!editable}
              name={key}
              type={key === "date" || key === "validUntil" ? "date" : "text"}
              maxLength={4000}
              value={body[key]}
              onChange={(e) => changeHeader(key, e.target.value)}
            />
          )}
        </Field>
      ))}
    </div>
  );
  const reviewBlocked =
    !editable ||
    dirty ||
    stale ||
    operation.conflict ||
    busy ||
    !quote.files.length ||
    quote.groups.length > 0;
  return (
    <>
      <div className="panel quotation-review-status">
        <strong>
          {quote.state === "cancelled"
            ? "Cancelled quotation"
            : quote.state === "finalized"
              ? "Finalized quotation source"
              : "Editable quotation draft"}
        </strong>
        <p>
          {quote.checked && !dirty
            ? "Entered data checked against the saved originals."
            : "Entered data has not been checked against the current saved originals."}{" "}
          This is source review, not financial approval.
        </p>
        <p>
          Created by {quote.creatorName}. Complete the financial review below
          before finalizing.
        </p>
        {quote.supplierId ? (
          <Link href={`/suppliers/${quote.supplierId}`}>
            View the linked supplier directory profile
          </Link>
        ) : (
          <p>Supplier details are saved with this quotation.</p>
        )}
        {quote.financial && (
          <p>
            <a className="text-link" href="#financial-review-heading">
              Review calculations and quotation revisions
            </a>
          </p>
        )}
        {canStatus && (
          <div className="form-actions">
            <button
              className="button secondary"
              disabled={busy || dirty || stale}
              onClick={() => {
                setReason("");
                setStatusOpen(true);
              }}
            >
              {quote.state === "draft"
                ? "Cancel quotation"
                : "Reopen quotation"}
            </button>
          </div>
        )}
        {dirty && (
          <p>
            Save or discard your text changes before checking source data or
            changing status.
          </p>
        )}
      </div>
      {(stale || operation.conflict) && (
        <section className="panel" role="status">
          <h2>Review latest saved quotation</h2>
          <p>
            Your input is preserved. The saved quotation changed; review all
            differences before replacing it.
          </p>
          <details>
            <summary>Latest saved fields and lines</summary>
            <SavedSource body={quote.body} view={view} />
          </details>
          <button
            className="button secondary"
            disabled={busy || !!pendingSave}
            onClick={() => {
              setBasis({
                body: quote.body,
                version: quote.version,
                contentVersion: quote.contentVersion,
                state: quote.state,
              });
              operation.reviewed();
            }}
          >
            I reviewed the latest quotation; keep my draft
          </button>
        </section>
      )}
      <QuotationOriginals quote={quote} editable={editable && !pendingSave} canRetry={canStatus && !pendingSave}>
        {editable && quote.files.length > 0 && (
          <QuotationExtraction
            key={`${quote.id}:${quote.version}:${quote.fileVersion}`}
            quote={quote}
            initialAttempt={intakeAttempt}
            disabled={busy || stale || operation.conflict || !!pendingSave}
            applied={!!fill}
            onChecking={setCheckingFill}
            onFill={applyFill}
          />
        )}
      </QuotationOriginals>
      {fill && <section className="panel quotation-extraction-result" aria-label="Quotation autofill">
        <p role="status">{fillStale
          ? "The extracted values expired or the quotation changed. Undo the fill before saving."
          : "Filled from the originals. Check the fields, offered lines and charges before saving."}</p>
        <QuotationExtractionNotes notes={fill.notes} files={quote.files} />
        <button type="button" className="button secondary" disabled={busy || !!pendingSave} onClick={() => {
          setBody(current => undoQuotationFill(current, fill));
          setFill(null);
          setInvalidFill(false);
          operation.reviewed();
        }}>Undo fill</button>
      </section>}
      <form className="quotation-capture form-stack" onSubmit={save}>
        <fieldset disabled={busy || !!pendingSave}>
          <details className="panel" open>
            <summary>Supplier details as quoted</summary>
            <p>
              These are quotation-specific source details. Changes do not update
              the supplier directory.
            </p>
            {headerInputs(supplierFields)}
          </details>
          <details className="panel" open>
            <summary>Reference and terms</summary>
            {headerInputs(headerFields)}
          </details>
          <details className="panel">
            <summary>Stated financial source values</summary>
            <p>
              Copy only what the supplier states. Blank means not recorded.
              Values are stored without calculations, rounding, conversion or
              default tax assumptions.
            </p>
            {headerInputs(financialFields)}
          </details>
          <section className="panel">
            <div className="panel-heading">
              <h2>Offered materials</h2>
              {editable && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    setBody({
                      ...body,
                      lines: [...body.lines, emptyQuoteLine()],
                    })
                  }
                >
                  Add offered line
                </button>
              )}
            </div>
            <div className="table-frame quotation-source-table">
              <table>
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Quantity</th>
                    <th>Unit</th>
                    <th>Unit price as quoted</th>
                    <th>Requested material</th>
                    <th>Source match</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {body.lines.map((line, index) => (
                    <tr key={line.id} data-quote-line={line.id}>
                      {(
                        [
                          "description",
                          "quantity",
                          "unit",
                          "unitPrice",
                        ] as const
                      ).map((key) => (
                        <td key={key}>
                          <input
                            disabled={!editable}
                            aria-label={`${LINE_FIELDS[key]} ${index + 1}`}
                            value={line[key]}
                            maxLength={
                              key === "quantity" || key === "unitPrice"
                                ? 80
                                : 4000
                            }
                            onChange={(e) =>
                              changeLine(line.id, { [key]: e.target.value })
                            }
                          />
                        </td>
                      ))}
                      <td>
                        <select
                          disabled={!editable}
                          aria-label={`Requested material ${index + 1}`}
                          value={line.requestItemId ?? ""}
                          onChange={(e) =>
                            changeLine(line.id, {
                              requestItemId: e.target.value || null,
                            })
                          }
                        >
                          <option value="">Unmatched / extra offer</option>
                          {view.request?.items.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name} · {item.unit}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {quote.matches.includes(line.id) && !dirty
                          ? "Confirmed"
                          : "Unconfirmed"}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="text-link"
                          onClick={() => setLineId(line.id)}
                        >
                          Line details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!body.lines.length && <p>No offered lines recorded.</p>}
          </section>
          <details className="panel">
            <summary>
              Stated discounts, charges, tax and source service rows
            </summary>
            {body.adjustments.map((row, index) => (
              <div className="quotation-adjustment" key={row.id}>
                <h3>Source adjustment {index + 1}</h3>
                <div className="form-grid">
                  {(
                    Object.keys(
                      ADJUSTMENT_FIELDS,
                    ) as (keyof typeof ADJUSTMENT_FIELDS)[]
                  ).map((key) => (
                    <Field key={key} label={ADJUSTMENT_FIELDS[key]}>
                      <input
                        disabled={!editable}
                        value={row[key]}
                        maxLength={key === "value" ? 80 : 4000}
                        onChange={(e) =>
                          setBody({
                            ...body,
                            adjustments: body.adjustments.map((r) =>
                              r.id === row.id
                                ? { ...r, [key]: e.target.value }
                                : r,
                            ),
                          })
                        }
                      />
                    </Field>
                  ))}
                </div>
                {editable && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() =>
                      setBody({
                        ...body,
                        adjustments: body.adjustments.filter(
                          (r) => r.id !== row.id,
                        ),
                      })
                    }
                  >
                    Remove source adjustment
                  </button>
                )}
              </div>
            ))}
            {editable && (
              <button
                type="button"
                className="button secondary"
                onClick={() =>
                  setBody({
                    ...body,
                    adjustments: [
                      ...body.adjustments,
                      {
                        id: crypto.randomUUID(),
                        label: "",
                        kind: "",
                        basis: "",
                        value: "",
                        taxable: "",
                        sourceDetails: "",
                      },
                    ],
                  })
                }
              >
                Add source adjustment
              </button>
            )}
          </details>
        </fieldset>
        <InlineError message={operation.error} />
        {operation.notice && <p role="status">{operation.notice}</p>}
        {view.role === "Procurement" && (
          <div className="form-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy || !dirty || !!pendingSave}
              onClick={() => {
                if (window.confirm("Discard unsaved quotation changes?")) {
                  adopt(quote);
                  operation.reviewed();
                }
              }}
            >
              Discard text changes
            </button>
            <button
              className="button primary"
              disabled={busy || checkingFill || (!pendingSave && (!editable || stale || fillStale || operation.conflict))}
            >
              {busy ? "Saving…" : pendingSave ? "Retry quotation save" : "Save quotation"}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={reviewBlocked}
              onClick={() =>
                void run({
                  type: "checkSource",
                  quoteId: quote.id,
                  expectedVersion: quote.version,
                  expectedFiles: quote.fileVersion,
                })
              }
            >
              Entered data checked against originals
            </button>
          </div>
        )}
      </form>
      {selectedLine && (
        <RecordModal
          open
          title="Offered line source details"
          onClose={() => setLineId(null)}
        >
          <fieldset disabled={!editable || busy || !!pendingSave}>
            <div className="form-grid">
              {(Object.keys(LINE_FIELDS) as LineKey[]).map((key) => (
                <Field key={key} label={LINE_FIELDS[key]}>
                  <input
                    name={`line-${key}`}
                    value={selectedLine[key]}
                    maxLength={4000}
                    onChange={(e) =>
                      changeLine(selectedLine.id, { [key]: e.target.value })
                    }
                  />
                </Field>
              ))}
              <Field label="Source original">
                <select
                  value={selectedLine.sourceFileId ?? ""}
                  onChange={(e) =>
                    changeLine(selectedLine.id, {
                      sourceFileId: e.target.value || null,
                    })
                  }
                >
                  <option value="">Not recorded</option>
                  {quote.files.map((file) => (
                    <option key={file.id} value={file.id}>
                      {file.name}
                    </option>
                  ))}
                  {selectedLine.sourceFileId &&
                    !quote.files.some(
                      (f) => f.id === selectedLine.sourceFileId,
                    ) && (
                      <option value={selectedLine.sourceFileId}>
                        Prior original no longer current
                      </option>
                    )}
                </select>
              </Field>
            </div>
          </fieldset>
          <p>
            Confirm only that this offer meets the requested specifications. A
            match does not change the MRF or reserve demand/stock. Enter a
            positive conversion factor, including 1 for the same units; explain
            unit differences.
          </p>
          <div className="form-actions">
            {editable && (
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setBody({
                    ...body,
                    lines: body.lines.filter(
                      (line) => line.id !== selectedLine.id,
                    ),
                  });
                  setLineId(null);
                }}
              >
                Remove offered line
              </button>
            )}
            {view.role === "Procurement" && (
              <button
                type="button"
                className="button secondary"
                disabled={
                  reviewBlocked ||
                  !selectedLine.requestItemId ||
                  !selectedLine.conversionFactor
                }
                onClick={() =>
                  void run({
                    type: "confirmMatch",
                    quoteId: quote.id,
                    expectedVersion: quote.version,
                    expectedFiles: quote.fileVersion,
                    lineId: selectedLine.id,
                  })
                }
              >
                Confirm material match
              </button>
            )}
            <button
              type="button"
              className="button secondary"
              onClick={() => setLineId(null)}
            >
              Close line details
            </button>
          </div>
        </RecordModal>
      )}
      {statusOpen && (
        <RecordModal
          open
          title={
            quote.state === "draft" ? "Cancel quotation" : "Reopen quotation"
          }
          onClose={() => {
            if (!busy) setStatusOpen(false);
          }}
        >
          <form
            className="form-stack"
            onSubmit={async (event) => {
              event.preventDefault();
              const result = await run({
                type: "status",
                quoteId: quote.id,
                expectedVersion: quote.version,
                state: quote.state === "draft" ? "cancelled" : "draft",
                reason,
              });
              if (result?.ok) setStatusOpen(false);
            }}
          >
            <p>
              History, current originals and the permanent MRF reference are
              retained.
            </p>
            <Field label="Reason">
              <textarea
                name="statusReason"
                minLength={5}
                maxLength={2000}
                required
                value={reason}
                disabled={busy}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <InlineError message={operation.error} />
            <button className="button primary" disabled={busy}>
              {quote.state === "draft"
                ? "Cancel quotation"
                : "Reopen quotation"}
            </button>
          </form>
        </RecordModal>
      )}
    </>
  );
}

export function QuotationDraftWorkspace({
  initial,
  quoteId,
}: {
  initial: QuotationsView;
  quoteId?: string;
}) {
  const { view } = useFoundationRealtime();
  const data = view?.kind === "quotations" ? view.data : initial;
  const [create, setCreate] = useState(false),
    [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string>();
  const [intake, setIntake] = useState<QuotationIntakeStatus>();
  const [savedIntakeIds, setSavedIntakeIds] = useState<string[]>([]);
  const [sourceDirty, setSourceDirty] = useState(false);
  const [financialDirty, setFinancialDirty] = useState(false);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [finalizeResults, setFinalizeResults] = useState<string[]>([]);
  const [chosenDrafts, setChosenDrafts] = useState<QuotationsView["quotes"]>([]);
  const finalizing = useRef(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const finalizeOperation = useQuoteOperation();
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const activeQuoteId = quoteId ?? selected;
  const quote = data.quotes.find(q => q.id === activeQuoteId);
  const procurement = data.role === "Procurement";
  const editable = procurement && !!data.request?.procurementReady;
  const dirty = sourceDirty || financialDirty;
  const select = (id: string) => {
    if (selected !== id && dirty && !window.confirm("Discard unsaved changes to this quotation?")) return;
    if (selected !== id) {
      setSourceDirty(false);
      setFinancialDirty(false);
    }
    setSelected(id);
  };
  const drafts = finalizeOpen || (editable && !quoteId) ? data.quotes.filter(q => q.state === "draft") : [];
  const readyDrafts = drafts.filter(q => q.financial && q.family && !quotationReviewIssues(q).length && !(dirty && q.id === selected));
  const finalizeReady = async () => {
    if (finalizing.current || !editable) return;
    finalizing.current = true;
    setBatchBusy(true);
    setFinalizeResults([]);
    try {
      for (const q of chosenDrafts) {
        if (!q.financial || !q.family) continue;
        const result = await finalizeOperation.run({
          type: "finalize", quoteId: q.id, expectedVersion: q.version,
          expectedFiles: q.fileVersion, expectedFinancial: q.financial.version, expectedFamily: q.family.version,
        });
        const name = q.body.supplierName || q.body.ref || "Quotation";
        setFinalizeResults(list => [...list, `${name}: ${result?.ok ? "Finalized. Archive started." : result?.message ?? "Outcome uncertain. Refresh to check the saved revision."}`]);
      }
    } finally {
      finalizing.current = false;
      setBatchBusy(false);
      setFinalizeOpen(false);
    }
  };
  const rows = data.quotes.filter((q) =>
    `${q.body.supplierName} ${q.body.ref} ${q.state}`
      .toLowerCase()
      .includes(search.toLowerCase().trim()),
  );
  return (
    <>
      <Link
        className="back-link"
        href={
          quoteId
            ? `/requests/${initial.request?.id}/quotes`
            : `/requests/${initial.request?.id}`
        }
      >
        ← {quoteId ? "Quotations" : "Material request"}
      </Link>
      <PageHeader
        title={
          quoteId ? quote?.body.ref || "Quotation draft" : "Supplier quotations"
        }
        description={`${data.request?.ref || "Material request"}. Capture supplier offers, review calculations and follow quotation revisions and archives.`}
        actions={
          data.role === "Procurement" &&
          !quoteId && (
            <button
              className="button primary"
              disabled={!hydrated || !data.request?.procurementReady}
              onClick={() => setCreate(true)}
            >
              Create quotation draft
            </button>
          )
        }
      />
      {!data.request?.procurementReady && (
        <p role="status" className="panel">
          MRF approval or required archives are pending. Saved quotations remain
          readable; changes are paused.
        </p>
      )}
      {!quoteId && procurement && data.request && <QuotationBatchIntake key={data.request.id} mrfId={data.request.id}
        editable={editable} savedIds={savedIntakeIds} review={value => { setIntake(value); setCreate(true); }} />}
      {!quoteId && editable && drafts.length > 0 && <div className="button-row">
        <button type="button" className="button secondary" disabled={!readyDrafts.length || batchBusy}
          onClick={() => { setChosenDrafts(readyDrafts); setFinalizeOpen(true); }}>Finalize ready quotations</button>
        <span>{readyDrafts.length} ready · {drafts.length - readyDrafts.length} need review</span>
      </div>}
      {finalizeResults.length > 0 && <ul aria-live="polite">{finalizeResults.map((result, index) => <li key={index}>{result}</li>)}</ul>}
      {!quoteId && (
        <Register
          rows={rows}
          unit="quotations"
          resetKey={search}
          filters={
            <Field label="Search quotations">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
          }
          headers={
            <>
              <th>Supplier as quoted</th>
              <th>Reference</th>
              <th>Status</th>
              <th>Source review</th>
              <th>Originals</th>
              <th>Action</th>
            </>
          }
          renderRow={(q) => (
            <tr key={q.id} data-quotation-id={q.id}>
              <td>{q.body.supplierName || "Name not recorded"}</td>
              <td>{q.body.ref || "Reference not recorded"}</td>
              <td>
                {q.revision
                  ? `Revision ${q.revision.number} · ${q.revision.withdrawn ? "Withdrawn" : q.revision.eligible ? "Current / eligible" : q.revision.current ? "Current / paused" : q.family?.pendingQuoteId === q.id ? "Replacement pending" : "Historical"}`
                  : q.state}
              </td>
              <td>{q.checked ? "Entered data checked" : "Unchecked"}</td>
              <td>
                {q.files.length} saved
                {q.groups.length ? " · changes pending" : ""}
              </td>
              <td>
                <Link href={`/requests/${q.mrfId}/quotes/${q.id}`} aria-current={selected === q.id ? "true" : undefined}
                  onClick={procurement ? event => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    select(q.id);
                  } : undefined}>
                  Open quotation
                </Link>
              </td>
            </tr>
          )}
        />
      )}
      {quote ? (
        <section aria-label={`Review ${quote.body.supplierName || "quotation"}`} data-active-quotation-id={quote.id} key={quote.id}>
          {!quoteId && <h2>{quote.body.supplierName || "Quotation review"}</h2>}
          <SourceEditor quote={quote} view={data} onDirtyChange={setSourceDirty} />
          <QuotationFinancialReview quote={quote} view={data} sourceDirty={sourceDirty} onDirtyChange={setFinancialDirty} />
        </section>
      ) : activeQuoteId && <p role="status">Quotation loading or unavailable.</p>}
      <section className="panel project-history">
        <h2>Recent quotation changes</h2>
        <p>Latest 30 events; full audit history is retained.</p>
        <ol>
          {data.history
            .filter((h) => !quoteId || h.quoteId === quoteId)
            .map((h) => (
              <li key={h.id}>
                <strong>
                  {historyActions[h.action] || "Quotation updated"}
                </strong>
                <small>
                  {h.actorName} / {h.actorRole} ·{" "}
                  {new Date(h.at).toLocaleString("en-PH", {
                    timeZone: "Asia/Manila",
                  })}
                </small>
                <HistoryDetails event={h} view={data} />
              </li>
            ))}
        </ol>
      </section>
      {create && <NewQuotation view={data} initialIntake={intake} close={() => { setCreate(false); setIntake(undefined); }}
        onCreated={procurement && !quoteId ? (id, uploadedId) => {
          if (uploadedId) setSavedIntakeIds(list => [...list, uploadedId]);
          select(id);
        } : undefined} />}
      {finalizeOpen && <RecordModal open title="Finalize ready quotations" onClose={() => { if (!batchBusy) setFinalizeOpen(false); }}>
        <p>Each saved revision is frozen and archived separately.</p>
        <ul>{drafts.map(q => <li key={q.id}>
          {q.body.supplierName || q.body.ref || "Quotation"} · {chosenDrafts.some(item => item.id === q.id) ? "Will finalize" : "Needs review"}
        </li>)}</ul>
        <button type="button" className="button primary" disabled={batchBusy || !editable} onClick={() => void finalizeReady()}>
          {batchBusy ? "Finalizing…" : `Finalize ${chosenDrafts.length} ready quotations`}
        </button>
      </RecordModal>}
    </>
  );
}
