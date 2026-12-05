"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { Badge, Field, InlineError } from "@/src/components/ui/Primitives";
import { RecordModal } from "@/src/components/ui/RecordModal";
import { procurementHref } from "@/src/domain/purchasing/procurement";
import { RecentHistory } from "@/src/components/ui/RecentHistory";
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
import { decimal, money, multiply, php } from "@/src/domain/quotations/decimal";
import { MrfDisclosureChevron } from "@/src/features/requests/MrfDisclosureChevron";
import { QuotationOriginals } from "./QuotationOriginals";
import { quotedSupplierFields, type QuotationIntakeStatus } from "@/src/domain/quotations/intake";
import { QuotationFinancialReview, RevisionActions, quotationReviewIssues } from "./QuotationFinancialReview";
import { QuotationSupplierSource } from "./QuotationSupplierSource";
import { QuotationBatchIntake } from "./QuotationBatchIntake";
import { useQuoteOperation } from "./use-quotation-operation";
import { QuotationReviewNavigation } from "@/src/features/requests/QuotationReviewNavigation";

const subscribe = () => () => {};
type HeaderKey = keyof typeof HEADER_FIELDS;
type LineKey = keyof typeof LINE_FIELDS;
const supplierFields: HeaderKey[] = [...quotedSupplierFields];
type IntakeSave = Extract<QuoteInput, { type: "create" }>;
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

function quotedLineAmount(line: QuoteLine, currency: string) {
  try {
    const amount = money(line.printedTotal
      ? decimal(line.printedTotal)
      : multiply(decimal(line.quantity), decimal(line.unitPrice)));
    return currency.trim().toUpperCase() === "PHP" ? php(amount) : `${currency} ${amount}`.trim();
  } catch {
    return line.printedTotal || "—";
  }
}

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
  "quotation.prefill": "Filled draft from supplier originals",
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
  onCreated: (quoteId: string, intakeId?: string) => void;
}) {
  const [supplierId, setSupplierId] = useState(initialIntake ? quoteOnly : "");
  const [typedDetails, setTypedDetails] = useState(() => ({ ...emptyQuoteBody(), ...initialIntake?.supplier }));
  const [useTypedDetails, setUseTypedDetails] = useState(false);
  const intake = initialIntake;
  const [existingQuote, setExistingQuote] = useState<string | null>(null);
  const [pendingIntakeSave, setPendingIntakeSave] = useState<IntakeSave | null>(null);
  const operation = useQuoteOperation();
  const manual = supplierId === quoteOnly;
  const intakeId = intake?.id;
  const reviewSupplier = manual || useTypedDetails || !!intakeId;
  const canSaveIntake = !intakeId || (intake.verified && ["ready", "unusable", "failed"].includes(intake.state));
  const busy = operation.busy;
  const locked = busy || !!pendingIntakeSave;
  const typedName = normalizeSupplierName(typedDetails.supplierName);
  const changeSupplier = (key: HeaderKey, value: string) => {
    setTypedDetails(current => ({ ...current, [key]: value }));
  };
  const dismiss = () => { if (!locked) close(); };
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
      type: "create", mrfId: view.request.id, supplierId: supplier?.id ?? null, body, ...(intakeId ? { intakeId } : {}),
    };
    const result = await operation.run(submitted);
    setPendingIntakeSave(submitted.intakeId && (!result || result.uncertain) ? submitted : null);
    if (result?.ok && result.quoteId) {
      if (result.existingQuote) {
        setExistingQuote(result.quoteId);
        return;
      }
      close();
      onCreated(result.quoteId, intakeId);
    }
  };
  return (
    <RecordModal
      open
      title={initialIntake ? "Review quotation" : "Enter quotation manually"}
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
                      <Link onClick={close} href={procurementHref(q.mrfId, "review", { quote: q.id })}>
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
                          <Link onClick={close} href={procurementHref(existing.mrfId, "review", { quote: existing.id })}>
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
        {existingQuote && <p role="status">A quotation for this supplier already exists. {" "}
          {view.request && <Link href={procurementHref(view.request.id, "review", { quote: existingQuote })} onClick={close}>Open the existing quotation</Link>}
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
  openQuote,
  history,
}: {
  quote: QuotationDraft;
  view: QuotationsView;
  onDirtyChange: (dirty: boolean) => void;
  openQuote: (id: string) => void;
  history: ReactNode;
}) {
  const [draft, setBody] = useState<QuoteBody>(quote.body);
  const [basis, setBasis] = useState({
    body: quote.body,
    version: quote.version,
    contentVersion: quote.contentVersion,
    state: quote.state,
  });
  const [lineId, setLineId] = useState<string | null>(null);
  const [materialSearch, setMaterialSearch] = useState("");
  const [materialFilter, setMaterialFilter] = useState("all");
  const [dialog, setDialog] = useState<"documents" | "history" | "revision" | null>(null);
  const actionsId = useId();
  const actions = useRef<HTMLDivElement>(null);
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  const [statusOpen, setStatusOpen] = useState(false),
    [reason, setReason] = useState("");
  const operation = useQuoteOperation();
  const body = quote.state === "draft" && view.role === "Procurement" ? draft : quote.body;
  const pendingSourceIds = new Set(quote.groups.flatMap(group => group.files));
  const verifiedSourceIds = new Set(quote.files.map(file => file.id));
  const waitingForSource = body.lines.some(line => line.sourceFileId &&
    pendingSourceIds.has(line.sourceFileId) && !verifiedSourceIds.has(line.sourceFileId));
  const dirty = quote.state === "draft" && view.role === "Procurement" && JSON.stringify(draft) !== JSON.stringify(basis.body);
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
    if (!editable || stale || operation.conflict || waitingForSource) return;
    await run({ type: "save", quoteId: quote.id, expectedVersion: quote.version, body });
  };
  const headerInputs = (keys: HeaderKey[]) => (
    <div className="form-grid quote-core-details-grid">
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
  const query = materialSearch.trim().toLowerCase();
  const materialRows = body.lines.map((line, index) => ({
    line, index,
    item: view.request?.items.find(item => item.id === line.requestItemId),
    confirmed: quote.matches.includes(line.id) && !dirty,
  })).filter(({ line, item, confirmed }) =>
    (materialFilter === "all" || (materialFilter === "review" ? !confirmed : !item)) &&
    (!query || [line.description, line.code, line.brand, line.specification, item?.name].join(" ").toLowerCase().includes(query)),
  );
  const confirmMatch = (id: string) => run({
    type: "confirmMatch", quoteId: quote.id, expectedVersion: quote.version, expectedFiles: quote.fileVersion, lineId: id,
  });
  const openAction = (target: "history" | "revision" | "status") => {
    actions.current?.hidePopover();
    if (target === "status") {
      setReason("");
      setStatusOpen(true);
    } else setDialog(target);
  };
  return (
    <>
      <header className="quote-editor-header live-quote-header">
        <div className="quote-editor-title">
          <div><h2>{quote.body.supplierName || "Supplier not recorded"}</h2><Badge>{quote.state}</Badge></div>
          <p>{quote.files[0]?.name || "No supplier files attached"}{quote.files.length > 1 ? ` · +${quote.files.length - 1} files` : ""} · {quote.body.ref || "Reference needed"} · v{quote.revision?.number ?? quote.version}</p>
          <small>{editable ? dirty ? "Unsaved source changes" : "Source draft saved" : "Read-only quotation"}</small>
        </div>
        <div className="quote-editor-header-actions">
          <button type="button" className="button secondary" onClick={() => setDialog("documents")}>View documents</button>
          <button type="button" className="button secondary" ref={actionsTrigger} popoverTarget={actionsId}>More actions</button>
          <div id={actionsId} ref={actions} popover="auto" className="live-quote-actions" onBeforeToggle={event => {
            if (event.newState !== "open") return;
            const trigger = actionsTrigger.current?.getBoundingClientRect();
            if (trigger) {
              event.currentTarget.style.top = `${Math.min(trigger.bottom + 6, window.innerHeight - 160)}px`;
              event.currentTarget.style.right = `${Math.max(12, window.innerWidth - trigger.right)}px`;
            }
          }}>
            {canStatus && <button type="button" disabled={busy || dirty || stale} onClick={() => openAction("status")}>
              {quote.state === "draft" ? "Cancel quotation" : "Reopen quotation"}
            </button>}
            {quote.revision && <button type="button" onClick={() => openAction("revision")}>Revision and archive</button>}
            <button type="button" onClick={() => openAction("history")}>Change history</button>
          </div>
        </div>
      </header>
      <div className="panel quotation-review-status" hidden={quote.state === "finalized"}>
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
            : "Entered data has not been checked against the current saved originals."}
        </p>
        {quote.supplierId ? (
          <Link href={`/suppliers/${quote.supplierId}`}>
            View the linked supplier directory profile
          </Link>
        ) : (
          <p>Supplier details are saved with this quotation.</p>
        )}
        {quote.financial && editable && (
          <p>
            <a className="text-link" href="#financial-review-heading">
              Review calculations and quotation revisions
            </a>
          </p>
        )}
        {dirty && (
          <p>
            Save or discard your text changes before checking source data or
            changing status.
          </p>
        )}
      </div>
      {(editable && (stale || operation.conflict)) && (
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
            disabled={busy}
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
      <RecordModal open={dialog === "documents"} title="Quotation documents" onClose={() => setDialog(null)}>
        <QuotationOriginals quote={quote} editable={editable} canRetry={canStatus} />
      </RecordModal>
      <RecordModal open={dialog === "history"} title="Quotation change history" onClose={() => setDialog(null)}>
        <div className="project-history">{history}</div>
      </RecordModal>
      {quote.revision && <RecordModal open={dialog === "revision"} title="Revision and archive" onClose={() => setDialog(null)}>
        <RevisionActions quote={quote} view={view} openQuote={openQuote} />
      </RecordModal>}
      <form className="quotation-capture form-stack" onSubmit={save}>
        <fieldset disabled={busy}>
          <details className="panel quote-core-details">
            <summary><span>Supplier and quotation details</span><MrfDisclosureChevron /></summary>
            {headerInputs([...supplierFields, ...headerFields])}
            <details>
              <summary>Stated financial source values</summary>
              {headerInputs(financialFields)}
            </details>
          </details>
          <QuotationSupplierSource files={quote.files}>
            <div className="quote-editor-material-heading">
              <div><h3>Offered materials · {body.lines.length}</h3>
                <p className="helper-note">Check the supplier source, then confirm each item link. Review quantities and prices separately.</p></div>
              {editable && <button type="button" className="button secondary"
                onClick={() => setBody({ ...body, lines: [...body.lines, emptyQuoteLine()] })}>Add offered line</button>}
            </div>
            <div className="quote-editor-material-tools">
              <input type="search" aria-label="Search offered materials" placeholder="Search materials, codes or specifications"
                value={materialSearch} onChange={event => setMaterialSearch(event.target.value)} />
              <select aria-label="Filter offered materials" value={materialFilter} onChange={event => setMaterialFilter(event.target.value)}>
                <option value="all">All materials</option><option value="review">Needs review</option><option value="unmatched">Unmatched / extra</option>
              </select>
            </div>
            <div className="live-quote-table-frame">
              <div className="table-frame quotation-source-table live-quote-table-scroll" role="region" aria-label="Offered materials table" tabIndex={0}>
                <table>
                  <thead><tr>
                    <th scope="col">#</th><th scope="col">Material</th><th scope="col">Quantity</th><th scope="col">Unit</th>
                    <th scope="col">Unit price</th><th scope="col">Amount</th><th scope="col">Item match</th>
                  </tr></thead>
                  <tbody>
                    {materialRows.map(({ line, index, item, confirmed }) => (
                      <tr key={line.id} data-quote-line={line.id}>
                        <th scope="row">{index + 1}</th>
                        <td>
                          <textarea disabled={!editable} aria-label={`Supplier description ${index + 1}`}
                            value={line.description} maxLength={4000} rows={2}
                            onChange={event => changeLine(line.id, { description: event.target.value })} />
                          <Field label="Requested item">
                            <select disabled={!editable} aria-label={`Requested material ${index + 1}`} value={line.requestItemId ?? ""}
                              onChange={event => changeLine(line.id, { requestItemId: event.target.value || null })}>
                              <option value="">Unmatched / extra offer</option>
                              {line.requestItemId && !item && <option value={line.requestItemId}>Previously linked item unavailable</option>}
                              {view.request?.items.map(requested => <option key={requested.id} value={requested.id}>{requested.name} · {requested.unit}</option>)}
                            </select>
                          </Field>
                        </td>
                        {(["quantity", "unit", "unitPrice"] as const).map(key => <td key={key}>
                          <input disabled={!editable} aria-label={`${LINE_FIELDS[key]} ${index + 1}`} value={line[key]}
                            maxLength={key === "unit" ? 4000 : 80} inputMode={key === "unit" ? "text" : "decimal"}
                            onChange={event => changeLine(line.id, { [key]: event.target.value })} />
                        </td>)}
                        <td className="live-quote-line-amount" title={line.printedTotal ? "Printed line total" : "Quantity × unit price before discounts"}>
                          {quotedLineAmount(line, body.currency)}
                        </td>
                        <td><div className="live-quote-match">
                          <span className={confirmed ? "quote-check is-confirmed" : "muted"}>
                            {confirmed ? "Item confirmed" : item ? "Needs confirmation" : "Unmatched / extra"}
                          </span>
                          {editable && item && !confirmed && !!line.conversionFactor &&
                            <button type="button" className="text-link" disabled={reviewBlocked} onClick={() => void confirmMatch(line.id)}>Confirm match</button>}
                          <button type="button" className="text-link" onClick={() => setLineId(line.id)}>Line details</button>
                        </div></td>
                      </tr>
                    ))}
                    {!materialRows.length && <tr><td colSpan={7}>{body.lines.length ? "No materials match your search and filter." : "No offered lines recorded."}</td></tr>}
                  </tbody>
                </table>
              </div>
              {body.lines.length > 0 && <div className="live-quote-table-footer">
                {materialRows.length === body.lines.length ? `1–${body.lines.length} of ${body.lines.length}` : `${materialRows.length} of ${body.lines.length}`} materials
              </div>}
            </div>
          </QuotationSupplierSource>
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
        {editable && (
          <div className="form-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy || !dirty}
              onClick={() => {
                if (window.confirm("Discard unsaved quotation changes?")) {
                  adopt(quote);
                  operation.reviewed();
                }
              }}
            >
              Discard text changes
            </button>
            {dirty && waitingForSource && <p className="helper-note">Your edits can be saved after the linked originals finish processing.</p>}
            <button
              className="button primary"
              disabled={busy || !editable || stale || operation.conflict || waitingForSource}
            >
              {busy ? "Saving…" : "Save quotation"}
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
          <fieldset disabled={!editable || busy}>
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
                  void confirmMatch(selectedLine.id)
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
  initial: data,
  workspace,
}: {
  initial: QuotationsView;
  workspace: {
    quoteId: string | null; mode: "focused" | "all"; setMode: (mode: "focused" | "all") => void;
    openQuote: (id: string) => void; onDirtyChange: (dirty: boolean) => void;
  };
}) {
  const [create, setCreate] = useState(false);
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
  const activeQuoteId = workspace.quoteId ?? data.quotes[0]?.id;
  const quote = data.quotes.find(q => q.id === activeQuoteId);
  const procurement = data.role === "Procurement";
  const editable = procurement && !!data.request?.procurementReady;
  const dirty = sourceDirty || financialDirty;
  const onWorkspaceDirtyChange = workspace.onDirtyChange;
  useEffect(() => { onWorkspaceDirtyChange?.(dirty); }, [dirty, onWorkspaceDirtyChange]);
  const discardEdits = () => {
    if (dirty && !window.confirm("Discard unsaved changes to this quotation?")) return false;
    setSourceDirty(false);
    setFinancialDirty(false);
    return true;
  };
  const select = (id: string) => {
    if (activeQuoteId !== id && !discardEdits()) return false;
    workspace.openQuote(id);
    return true;
  };
  const drafts = finalizeOpen || editable ? data.quotes.filter(q => q.state === "draft") : [];
  const readyDrafts = drafts.filter(q => q.financial && q.family && !quotationReviewIssues(q).length && !(dirty && q.id === activeQuoteId));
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
  return (
    <>
      <div className="purchasing-section-heading">
        <h2>{procurement ? "Upload & review" : "Supplier quotations"}</h2>
        <div className="button-row">
          <Link className="button secondary" href="/suppliers">Suppliers</Link>
        </div>
      </div>
      {!data.request?.procurementReady && (
        <p role="status" className="panel">
          MRF approval or required archives are pending. Saved quotations remain
          readable; changes are paused.
        </p>
      )}
      {procurement && data.request && <QuotationBatchIntake key={data.request.id} mrfId={data.request.id}
        editable={editable} savedIds={savedIntakeIds} onManual={() => setCreate(true)}
        review={value => { setIntake(value); setCreate(true); }} />}
      {finalizeResults.length > 0 && <ul aria-live="polite">{finalizeResults.map((result, index) => <li key={index}>{result}</li>)}</ul>}
      <section className="live-quote-review" aria-label="Saved quotations">
        {editable && drafts.length > 0 && <div className="purchasing-section-heading live-quote-batch-actions">
          <div className="button-row">
            <span className="quotation-draft-count">{readyDrafts.length} ready · {drafts.length - readyDrafts.length} need review</span>
            <button type="button" className="button secondary" disabled={!readyDrafts.length || batchBusy}
              onClick={() => { setChosenDrafts(readyDrafts); setFinalizeOpen(true); }}>Finalize ready quotations</button>
          </div>
        </div>}
        {data.quotes.length ? <QuotationReviewNavigation
          entries={data.quotes.map(q => ({ id: q.id, name: q.body.supplierName || "Supplier not recorded", ref: q.body.ref, version: q.revision?.number ?? q.version,
            status: q.state }))}
          current={quote?.id ?? ""} mode={workspace.mode} disabled={!hydrated} onSelect={select} onMode={mode => {
            if (mode !== workspace.mode && (mode !== "all" || discardEdits())) workspace.setMode(mode);
          }} />
          : <><h2>Quotation review</h2><p className="muted">Saved supplier offers will appear here.</p></>}
      {workspace.mode === "all" ? (
        <div className="live-quote-overview">
          {data.quotes.map(saved => <article className="panel live-quote-overview-card" key={saved.id}>
            <div>
              <h3>{saved.body.supplierName || "Supplier not recorded"}</h3>
              <p>{saved.body.ref || "Reference needed"} · v{saved.revision?.number ?? saved.version} · {saved.body.lines.length} {saved.body.lines.length === 1 ? "material" : "materials"}</p>
              {saved.financial?.calculation && <p>Saved quotation total <strong>{php(saved.financial.calculation.gross)}</strong></p>}
            </div>
            <Badge>{saved.state}</Badge>
            <button type="button" className="button secondary" onClick={() => select(saved.id)}>Open quotation</button>
          </article>)}
        </div>
      ) : quote ? (
        <section className="panel quotation-review-section live-quote-card" id={`quote-panel-${quote.id}`}
          role="tabpanel" aria-label={`Review ${quote.body.supplierName || "quotation"}`} data-active-quotation-id={quote.id} key={quote.id}>
          <div id="quotation-source" className="purchasing-anchor"><SourceEditor quote={quote} view={data} onDirtyChange={setSourceDirty} openQuote={select}
            history={<QuotationHistory view={data} quoteId={quote.id} />} /></div>
          <div id="quotation-financial" className="purchasing-anchor"><QuotationFinancialReview quote={quote} view={data} sourceDirty={sourceDirty} onDirtyChange={setFinancialDirty} /></div>
        </section>
      ) : workspace.quoteId !== null && <p role="status">This quotation is unavailable for this material request.</p>}
      </section>
      {create && <NewQuotation view={data} initialIntake={intake} close={() => { setCreate(false); setIntake(undefined); }}
        onCreated={(id, uploadedId) => {
          if (uploadedId) setSavedIntakeIds(list => [...list, uploadedId]);
          select(id);
        }} />}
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

function QuotationHistory({ view, quoteId }: { view: QuotationsView; quoteId: string }) {
  return <RecentHistory events={view.history.filter(event => event.quoteId === quoteId)} date={event => event.at}>
    {events => events.length ? <ol className="live-quote-history">{events.map(event => <li key={event.id}>
      <strong>{historyActions[event.action] || "Quotation updated"}</strong>
      <small>{event.actorName} / {event.actorRole} · {new Date(event.at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</small>
      <HistoryDetails event={event} view={view} />
    </li>)}</ol> : <p>No quotation changes recorded.</p>}
  </RecentHistory>;
}
