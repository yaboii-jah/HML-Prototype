"use client";
import { QuotationDisclosure } from "./QuotationDisclosure";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { procurementHref } from "@/src/domain/purchasing/procurement";
import { useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Field, InlineError } from "@/src/components/ui/Primitives";
import { RecordModal } from "@/src/components/ui/RecordModal";
import {
  ADJUSTMENT_FIELDS,
  HEADER_FIELDS,
  LINE_FIELDS,
  normalizeQuotationUnit,
  type QuoteBody,
  type QuotationDraft,
  type QuotationsView,
} from "@/src/domain/quotations/drafts";
import {
  calculateFinancialInputs,
  calculateQuotation,
  emptyFinancialReview,
  isQuotationService,
  hasPendingWithholding,
  hasSupplierTax,
  isOptionalQuotationLine,
  prefillFinancialReview,
  quotationHeaderIssues,
  reconcileFinancialRows,
  type FinancialReview,
  type FinancialRow,
  type FinancialAdjustment,
  type QuotationCalculation,
  type SummaryBasis,
} from "@/src/domain/quotations/financial";
import { add, decimal, money, php, subtract } from "@/src/domain/quotations/decimal";
import { useQuoteOperation } from "./use-quotation-operation";

const roleLabels = {
  "": "Choose classification",
  material: "Material",
  shipping: "Delivery / freight",
  other: "Other service / charge",
  discount: "Discount",
  summary: "Source summary (count once)",
  reference: "Reference-only alternative",
};

export function initialFinancialReview(quote: QuotationDraft) {
  return quote.financial?.review ?? prefillFinancialReview(quote.body);
}
const basisLabels = {
  "": "Choose calculation basis",
  materials: "Materials after line discounts",
  subtotal: "Subtotal before added VAT",
  vat: "VAT",
  gross: "Gross before EWT",
  net: "Net after EWT",
};

function BasisSelect({
  value,
  change,
  disabled,
}: {
  value: SummaryBasis;
  change: (value: SummaryBasis) => void;
  disabled: boolean;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(event) => change(event.target.value as SummaryBasis)}
    >
      {Object.entries(basisLabels).map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </select>
  );
}
function TaxSelect({
  value,
  change,
  disabled,
}: {
  value: boolean | null;
  change: (value: boolean | null) => void;
  disabled: boolean;
}) {
  return (
    <select
      value={value === null ? "" : String(value)}
      disabled={disabled}
      onChange={(event) =>
        change(event.target.value === "" ? null : event.target.value === "true")
      }
    >
      <option value="">Choose treatment</option>
      <option value="true">Taxable</option>
      <option value="false">Non-taxable (no added VAT or services EWT)</option>
    </select>
  );
}

export function CalculationSummary({
  calculation,
  review,
}: {
  calculation: QuotationCalculation;
  review: FinancialReview;
}) {
  const pending = hasPendingWithholding(calculation);
  const withholding = calculation.withholding?.amount ?? money(add(decimal(calculation.ewtGoods), decimal(calculation.ewtServices)));
  return (
    <>
      <dl className="quotation-receipt">
        <div className="quotation-receipt-total"><dt>Quoted total</dt><dd>{php(calculation.gross)}</dd></div>
        {calculation.vat !== "0.00" && <div>
          <dt>{review.priceBasis === "inclusive" ? "Included VAT" : "VAT added in total"}</dt><dd>{php(calculation.vat)}</dd>
        </div>}
        {[...calculation.rows, ...calculation.adjustments].filter(row =>
          !row.excluded && row.role !== "material" && row.contribution !== "0.00"
        ).map(row => <div key={row.id}><dt>{row.label}</dt><dd>{php(row.contribution)}</dd></div>)}
        {!pending && !calculation.issues.length && withholding !== "0.00" &&
          <div><dt>{calculation.withholding ? "Confirmed withholding" : "Estimated EWT"}</dt><dd>−{php(withholding)}</dd></div>}
        <div className="quotation-receipt-payable">
          <dt>{pending ? "Withholding" : calculation.withholding ? "Supplier payable" : "Estimated supplier payable"}</dt>
          <dd>{pending ? "Pending Accounting review" : calculation.issues.length ? "Pending quotation review" : php(calculation.net)}</dd>
        </div>
      </dl>
      <details>
        <QuotationDisclosure>Calculation details</QuotationDisclosure>
        <div className="quotation-source-table">
          <table>
            <caption>
              Source rows and their contribution to the quotation
            </caption>
            <thead>
              <tr>
                <th>Source row</th>
                <th>Classification</th>
                <th>Before added VAT</th>
                <th>Contribution</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {[...calculation.rows, ...calculation.adjustments].map((row) => (
                <tr key={row.id}>
                  <td>{row.label}</td>
                  <td>{row.role}</td>
                  <td>{row.excluded ? "Excluded" : php(row.input)}</td>
                  <td>{row.excluded ? "Excluded" : php(row.contribution)}</td>
                  <td>
                    {row.reason ||
                      (row.taxable
                        ? "Uses quotation tax basis"
                        : "Non-taxable adjustment")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      {!!calculation.comparisons.length && (
        <>
          <h4>Printed amount reconciliation</h4>
          <div className="quotation-source-table">
          <table>
            <caption>Printed amounts and their reviewed basis</caption>
            <thead>
              <tr>
                <th>Source amount</th>
                <th>Basis</th>
                <th>Printed</th>
                <th>Calculated</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {calculation.comparisons.map((row, index) => (
                <tr key={`${row.label}-${index}`}>
                  <td>{row.label}</td>
                  <td>{row.basis}</td>
                  <td>{php(row.printed)}</td>
                  <td>{php(row.calculated)}</td>
                  <td>{row.matches ? "Exact match" : "Resolve difference"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </>
      )}
        <h4>Calculation bases and rounding</h4>
        <p>
          Amounts use exact decimal arithmetic and half-up cents at the recorded
          stages. Document percentages independently use the material subtotal
          after line discounts. Document discounts leave goods and services EWT
          bases unchanged.
        </p>
        <p>
          Taxable service charges receive services EWT. Non-taxable services
          receive neither added VAT nor services EWT. A separate VAT summary is
          counted once.
        </p>
      </details>
    </>
  );
}

function SavedClassifications({
  review,
  quote,
}: {
  review: FinancialReview | null;
  quote: QuotationDraft;
}) {
  if (!review) return <p>No financial settings have been saved.</p>;
  return (
    <>
      <p>
        PHP · {review.vatStatus || "VAT status unrecorded"} ·{" "}
        {review.priceBasis || "Price basis unrecorded"} · VAT rate{" "}
        {review.vatRate || "unrecorded"}.
      </p>
      <ul>
        {review.rows.map((row) => (
          <li key={row.id}>
            {quote.body.lines.find((line) => line.id === row.id)?.description ||
              "Removed source row"}
            : {roleLabels[row.role]};{" "}
            {row.role === "summary"
              ? `reconciled against ${basisLabels[row.summaryBasis] || "unrecorded summary basis"}; excluded from totals; `
              : row.role === "reference"
                ? "excluded from totals; "
                : `line discount ${row.discountType}; ${row.free ? "free item confirmed; " : ""}`}
            {row.reason}
          </li>
        ))}
      </ul>
      <ul>
        {review.adjustments.map((row) => (
          <li key={row.id}>
            {quote.body.adjustments.find((source) => source.id === row.id)
              ?.label || "Removed source adjustment"}
            : {row.kind || "unclassified"};{" "}
            {row.kind === "summary"
              ? `reconciled against ${basisLabels[row.summaryBasis] || "unrecorded summary basis"}; excluded from totals`
              : row.kind === "reference"
                ? "excluded from totals"
                : `${row.calculation || "basis unrecorded"}; ${row.taxable === null ? "tax treatment unrecorded" : row.taxable ? "taxable" : "non-taxable"}`}
            . {row.reason}
          </li>
        ))}
      </ul>
    </>
  );
}

function SourceDifferences({
  before,
  after,
}: {
  before: QuotationDraft;
  after: QuotationDraft;
}) {
  const changes: { label: string; before: string; after: string }[] = [];
  for (const key of Object.keys(
    HEADER_FIELDS,
  ) as (keyof typeof HEADER_FIELDS)[])
    if (before.body[key] !== after.body[key])
      changes.push({
        label: HEADER_FIELDS[key],
        before: before.body[key],
        after: after.body[key],
      });
  for (const line of after.body.lines) {
    const previous = before.body.lines.find((row) => row.id === line.id);
    if (!previous)
      changes.push({
        label: `Added source row: ${line.description || "Untitled"}`,
        before: "Not present",
        after: `${line.quantity} ${line.unit} at ${line.unitPrice}`,
      });
    else
      for (const key of Object.keys(
        LINE_FIELDS,
      ) as (keyof typeof LINE_FIELDS)[])
        if (previous[key] !== line[key])
          changes.push({
            label: `${line.description || "Source row"}: ${LINE_FIELDS[key]}`,
            before: previous[key],
            after: line[key],
          });
  }
  for (const line of before.body.lines)
    if (!after.body.lines.some((row) => row.id === line.id))
      changes.push({
        label: "Removed source row",
        before: line.description,
        after: "Removed",
      });
  if (
    JSON.stringify(before.body.adjustments) !==
    JSON.stringify(after.body.adjustments)
  )
    changes.push({
      label: "Source adjustments",
      before: before.body.adjustments
        .map(
          (row) => `${row.label}: ${row.value} (${row.basis}; ${row.taxable})`,
        )
        .join("; "),
      after: after.body.adjustments
        .map(
          (row) => `${row.label}: ${row.value} (${row.basis}; ${row.taxable})`,
        )
        .join("; "),
    });
  if (before.fileVersion !== after.fileVersion)
    changes.push({
      label: "Supplier originals",
      before: before.files.map((file) => file.name).join(", "),
      after: after.files.map((file) => file.name).join(", "),
    });
  return changes.length ? (
    <ul>
      {changes.map((change, index) => (
        <li key={index}>
          <strong>{change.label}</strong>: {change.before || "Not recorded"} →{" "}
          {change.after || "Not recorded"}
        </li>
      ))}
    </ul>
  ) : (
    <p>
      The source amounts are unchanged. Review saved classifications and renewed
      confirmations below.
    </p>
  );
}

export function RevisionActions({
  quote,
  view,
  openQuote,
}: {
  quote: QuotationDraft;
  view: QuotationsView;
  openQuote?: (id: string) => void;
}) {
  const operation = useQuoteOperation(),
    router = useRouter();
  const [action, setAction] = useState<
    "startRevision" | "withdraw" | "reconfirmMrf" | "activateRevision" | null
  >(null);
  const [reason, setReason] = useState("");
  const [actionBasis, setActionBasis] = useState(quote);
  const revision = quote.revision,
    family = quote.family;
  if (!revision || !family) return null;
  const actionStale =
    actionBasis.version !== quote.version ||
    actionBasis.family?.version !== family.version ||
    actionBasis.family?.currentMrfArchiveId !== family.currentMrfArchiveId;
  const openAction = (next: NonNullable<typeof action>) => {
    setActionBasis(quote);
    setAction(next);
    setReason("");
    operation.reviewed();
  };
  const writer = view.role === "Procurement";
  const labels = {
    startRevision: "Start quotation revision",
    withdraw: "Withdraw this revision",
    reconfirmMrf: "Reconfirm current MRF",
    activateRevision: "Recheck and activate revision",
  };
  return (
    <section
      className="panel quotation-revision"
      aria-labelledby="quotation-revision-heading"
    >
      <h2 id="quotation-revision-heading">
        Finalized revision {revision.number}
      </h2>
      <p>
        {revision.finalizedBy} / Procurement ·{" "}
        {new Date(revision.finalizedAt).toLocaleString("en-PH", {
          timeZone: "Asia/Manila",
        })}
      </p>
      <p>
        <strong>
          {revision.withdrawn
            ? "Withdrawn permanently"
            : revision.eligible
              ? "Current and eligible"
              : revision.current
                ? "Current revision — use paused"
                : family.pendingQuoteId === quote.id
                  ? "Replacement awaiting archive or eligibility"
                  : "Retained historical revision"}
        </strong>
      </p>
      {!!revision.blockers.length && (
        <ul>
          {revision.blockers.map((blocker) => (
            <li key={blocker}>{blocker}</li>
          ))}
        </ul>
      )}
      <p>
        Archive: {revision.archiveState}
        {revision.archiveMessage ? `. ${revision.archiveMessage}` : ""}
      </p>
      {revision.pdfAvailable && (
        <div className="form-actions">
          <a
            className="button secondary"
            href={`/api/quotation-revisions/${revision.id}/review`}
            target="_blank"
            rel="noreferrer"
          >
            Preview internal review PDF
          </a>
          <a
            className="button secondary"
            href={`/api/quotation-revisions/${revision.id}/review?download=1`}
          >
            Download internal review PDF
          </a>
        </div>
      )}
      {writer && (
        <div className="form-actions">
          {!family.pendingQuoteId && view.request?.procurementReady && (
            <button
              className="button secondary"
              disabled={operation.busy}
              onClick={() => openAction("startRevision")}
            >
              Start revision
            </button>
          )}
          {!revision.withdrawn && (
            <button
              className="button secondary"
              disabled={operation.busy}
              onClick={() => openAction("withdraw")}
            >
              Withdraw revision
            </button>
          )}
          {!revision.withdrawn &&
            family.currentMrfArchiveId &&
            revision.blockers.some((blocker) =>
              blocker.includes("reconfirm applicability"),
            ) && (
              <button
                className="button secondary"
                disabled={operation.busy}
                onClick={() => openAction("reconfirmMrf")}
              >
                Review corrected MRF
              </button>
            )}
          {!revision.withdrawn &&
            revision.pdfAvailable &&
            family.pendingQuoteId === quote.id &&
            family.currentMrfArchiveId && (
              <button
                className="button primary"
                disabled={operation.busy}
                onClick={() => openAction("activateRevision")}
              >
                Recheck and activate
              </button>
            )}
          {["failed", "paused"].includes(revision.archiveState) && (
            <button
              className="button secondary"
              disabled={operation.busy}
              onClick={() =>
                operation.run({
                  type: "retryArchive",
                  quoteId: quote.id,
                  expectedVersion: quote.version,
                  expectedFamily: family.version,
                })
              }
            >
              Retry quotation archive
            </button>
          )}
        </div>
      )}
      {family.pendingQuoteId && family.pendingQuoteId !== quote.id && (
        <p>
          {openQuote ? <button type="button" className="text-link" onClick={() => openQuote(family.pendingQuoteId!)}>
            Open the unfinished replacement
          </button> : <Link
            href={procurementHref(quote.mrfId, "review", { quote: family.pendingQuoteId })}
          >
            Open the unfinished replacement
          </Link>}
          . The current offer remains available while eligible.
        </p>
      )}
      <InlineError message={operation.error} />
      {operation.notice && <p role="status">{operation.notice}</p>}
      {action && (
        <RecordModal
          open
          title={labels[action]}
          onClose={() => {
            if (!operation.busy) setAction(null);
          }}
        >
          <form
            className="form-stack"
            onSubmit={async (event) => {
              event.preventDefault();
              if (actionStale) return;
              const base = {
                quoteId: quote.id,
                expectedVersion: actionBasis.version,
                expectedFamily: actionBasis.family!.version,
                reason,
              };
              const result = await operation.run(
                action === "reconfirmMrf" || action === "activateRevision"
                  ? {
                      ...base,
                      type: action,
                      expectedMrf:
                        actionBasis.family?.currentMrfArchiveId || "",
                    }
                  : { ...base, type: action },
              );
              if (result?.ok) {
                setAction(null);
                if (action === "startRevision" && result.quoteId) {
                  if (openQuote) openQuote(result.quoteId);
                  else router.push(procurementHref(quote.mrfId, "review", { quote: result.quoteId }));
                }
              }
            }}
          >
            {action === "withdraw" ? (
              <p>
                Withdrawal is permanent for this revision. It retains all files
                and history, releases an unfinished replacement slot and never
                restores an older offer automatically. Restoring an offer
                requires a new revision.
              </p>
            ) : action === "startRevision" ? (
              <p>
                Copy the captured offer and retained originals into one
                replacement draft. Source, match and financial confirmations
                must be renewed. The current eligible offer remains available
                until its replacement is archived and eligible.
              </p>
            ) : (
              <p>
                Review the exact current MRF and supplier offer before
                confirming continued applicability. This records your review
                without changing the frozen financial snapshot. A changed offer
                requires a new revision.
              </p>
            )}
            {(action === "reconfirmMrf" || action === "activateRevision") && (
              <Link href={`/requests/${quote.mrfId}`} target="_blank">
                Open current MRF and approved documents
              </Link>
            )}
            {(actionStale || operation.conflict) && (
              <div className="quotation-conflict" role="status">
                <p>
                  Saved revision information changed while this review was open.
                  Review the latest quotation status and current approved MRF
                  before continuing. Your reason is preserved.
                </p>
                <p>
                  Latest status:{" "}
                  {revision.withdrawn
                    ? "Withdrawn permanently"
                    : revision.eligible
                      ? "Current and eligible"
                      : "Use paused or replacement pending"}
                  .
                </p>
                {revision.blockers.length > 0 && (
                  <ul>
                    {revision.blockers.map((blocker) => (
                      <li key={blocker}>{blocker}</li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  className="button secondary"
                  disabled={operation.busy}
                  onClick={() => {
                    setActionBasis(quote);
                    operation.reviewed();
                  }}
                >
                  I reviewed the latest revision and MRF
                </button>
              </div>
            )}
            <Field
              label={
                action === "reconfirmMrf" || action === "activateRevision"
                  ? "Review conclusion and reason"
                  : "Reason"
              }
            >
              <textarea
                name="revisionReason"
                required
                minLength={5}
                maxLength={2000}
                value={reason}
                disabled={operation.busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
            <InlineError message={operation.error} />
            <button
              className="button primary"
              disabled={operation.busy || actionStale || operation.conflict}
            >
              {operation.busy ? "Saving…" : labels[action]}
            </button>
          </form>
        </RecordModal>
      )}
    </section>
  );
}

export function quotationReviewIssues(
  quote: QuotationDraft,
  review = quote.financial?.review ?? emptyFinancialReview(quote.body),
  issues = calculateQuotation(quote.body, reconcileFinancialRows(review, quote.body)).issues,
) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const readiness = [
    ...quotationHeaderIssues(quote.body, today),
    ...issues,
  ];
  if (!quote.checked)
    readiness.push(
      "Save and check the source data against verified originals.",
    );
  if (quote.groups.length)
    readiness.push("Complete or explicitly cancel original-file changes.");
  if (quote.family?.supplierActive === false) readiness.push("The supplier is inactive.");
  const included = review.rows.filter((row) => row.role === "material");
  const linked = included.filter(
    (row) => quote.body.lines.find((line) => line.id === row.id)?.requestItemId,
  );
  if (!linked.length)
    readiness.push("Match and confirm at least one material from the MRF.");
  if (linked.some((row) => !quote.matches.includes(row.id)))
    readiness.push(
      "Confirm each linked material match for the current source and originals.",
    );
  if (!quote.financial?.checked)
    readiness.push(
      "Confirm the current saved financial review, including PHP treatment.",
    );
  return readiness;
}

export function QuotationLineReview({ source, index, row, fieldsDisabled, printedMismatch, onChange }: {
  source: QuoteBody["lines"][number];
  index: number;
  row: FinancialRow;
  fieldsDisabled: boolean;
  printedMismatch: boolean;
  onChange: (patch: Partial<FinancialRow>) => void;
}) {
  const excluded =
    row.role === "summary" || row.role === "reference";
  const showClassification = row.role !== "material";
  const showDiscount = !excluded && (!!source.discountValue.trim() || row.discountType !== "none");
  const showPrintedBasis = !excluded && !!source.printedTotal && (printedMismatch || row.printedBasis !== "input");
  const showFree = row.role === "material" && /^-?0+(?:\.0+)?$/.test(source.unitPrice.trim());
  const showNote = excluded || !!row.reason || showDiscount || showPrintedBasis || showFree;
  if (!showClassification && !showNote) return null;
  return (
    <details
      key={row.id}
      className="quotation-financial-row"
      data-financial-row={row.id}
      open={index === 0}
    >
      <QuotationDisclosure>
        Line {index + 1}:{" "}
        {source.description || "Description not recorded"} ·{" "}
        {roleLabels[row.role]}
      </QuotationDisclosure>
      <p>
        Source: {source.quantity || "quantity unrecorded"}{" "}
        {source.unit} at {source.unitPrice || "price unrecorded"}.{" "}
        {isQuotationService(row.role)
          ? "Service charge."
          : source.requestItemId
          ? "Linked to an MRF material."
          : "Unmatched extra / alternative."}
      </p>
      <div className="quotation-financial-fields">
        {showClassification && <Field label={`Line ${index + 1} classification`}>
          <select
            value={row.role}
            disabled={fieldsDisabled}
            onChange={(event) =>
              onChange({
                role: event.target.value as FinancialRow["role"],
              })
            }
          >
            {Object.entries(roleLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>}
        {showDiscount && (
          <Field label={`Line ${index + 1} discount basis`}>
            <select
              value={row.discountType}
              disabled={fieldsDisabled}
              onChange={(event) =>
                onChange({
                  discountType: event.target
                    .value as FinancialRow["discountType"],
                })
              }
            >
              <option value="none">No line discount</option>
              <option value="percentage">
                Percentage of rounded line base
              </option>
              <option value="fixed">Fixed amount</option>
            </select>
          </Field>
        )}
        {!excluded && row.role !== "material" && (
          <Field label={`Line ${index + 1} tax treatment`}>
            <TaxSelect
              value={row.taxable}
              disabled={fieldsDisabled}
              change={(taxable) => onChange({ taxable })}
            />
          </Field>
        )}
        {showPrintedBasis && (
          <Field label={`Line ${index + 1} printed amount basis`}>
            <select
              value={row.printedBasis}
              disabled={fieldsDisabled}
              onChange={(event) =>
                onChange({
                  printedBasis: event.target
                    .value as FinancialRow["printedBasis"],
                })
              }
            >
              <option value="input">
                Amount before added VAT
              </option>
              <option value="contribution">
                Contribution including added VAT
              </option>
            </select>
          </Field>
        )}
        {row.role === "summary" && (
          <>
            <Field label={`Line ${index + 1} summary basis`}>
              <BasisSelect
                value={row.summaryBasis}
                disabled={fieldsDisabled}
                change={(summaryBasis) =>
                  onChange({ summaryBasis })
                }
              />
            </Field>
            <Field label="Source summary amount field">
              <select
                value={row.amountField}
                disabled={fieldsDisabled}
                onChange={(event) =>
                  onChange({
                    amountField: event.target
                      .value as FinancialRow["amountField"],
                  })
                }
              >
                <option value="printedTotal">
                  Printed line total
                </option>
                <option value="unitPrice">
                  Captured unit price field
                </option>
              </select>
            </Field>
          </>
        )}
        {showFree && (
          <label className="quotation-free-confirmation">
            <input
              type="checkbox"
              checked={row.free}
              disabled={fieldsDisabled}
              onChange={(event) =>
                onChange({ free: event.target.checked })
              }
            />
            This source item is explicitly free
          </label>
        )}
        {showNote && <Field
          label={
            excluded
              ? `Line ${index + 1} exclusion reason`
              : `Line ${index + 1} review note`
          }
        >
          <textarea
            value={row.reason}
            maxLength={2000}
            disabled={fieldsDisabled}
            onChange={(event) =>
              onChange({ reason: event.target.value })
            }
          />
        </Field>}
      </div>
    </details>
  );
}

export function QuotationAdjustmentReview({ source, index, row, fieldsDisabled, onChange }: {
  source: QuoteBody["adjustments"][number];
  index: number;
  row: FinancialAdjustment;
  fieldsDisabled: boolean;
  onChange: (patch: Partial<FinancialAdjustment>) => void;
}) {
  const excluded =
    row.kind === "summary" || row.kind === "reference";
  return (
    <details
      key={row.id}
      className="quotation-financial-row"
      data-financial-adjustment={row.id}
      open={index === 0}
    >
      <QuotationDisclosure>
        {source.label || `Adjustment ${index + 1}`} ·{" "}
        {row.kind || "Choose classification"}
      </QuotationDisclosure>
      <p>
        Captured source value: {source.value || "Not recorded"};
        basis: {source.basis || "Not recorded"}; tax treatment:{" "}
        {source.taxable || "Not recorded"}.
      </p>
      <div className="quotation-financial-fields">
        <Field label={`Adjustment ${index + 1} classification`}>
          <select
            value={row.kind}
            disabled={fieldsDisabled}
            onChange={(event) => {
              const kind = event.target.value as FinancialAdjustment["kind"];
              onChange(kind === "supplier_tax" ? { kind, calculation: "fixed", taxable: false } : { kind });
            }}
          >
            {Object.entries(roleLabels)
              .filter(([key]) => key !== "material")
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            <option value="supplier_tax">Supplier-stated tax charge</option>
          </select>
        </Field>
        {!excluded && row.kind !== "supplier_tax" && (
          <>
            <Field label={`Adjustment ${index + 1} calculation`}>
              <select
                value={row.calculation}
                disabled={fieldsDisabled}
                onChange={(event) =>
                  onChange({
                    calculation: event.target
                      .value as FinancialAdjustment["calculation"],
                  })
                }
              >
                <option value="">Choose calculation</option>
                <option value="fixed">Fixed amount</option>
                <option value="percentage">
                  Percentage of material subtotal
                </option>
              </select>
            </Field>
            <Field
              label={`Adjustment ${index + 1} tax treatment`}
            >
              <TaxSelect
                value={row.taxable}
                disabled={fieldsDisabled}
                change={(taxable) =>
                  onChange({ taxable })
                }
              />
            </Field>
          </>
        )}
        {row.kind === "summary" && (
          <Field label={`Adjustment ${index + 1} summary basis`}>
            <BasisSelect
              value={row.summaryBasis}
              disabled={fieldsDisabled}
              change={(summaryBasis) =>
                onChange({ summaryBasis })
              }
            />
          </Field>
        )}
        <Field
          label={
            excluded
              ? `Adjustment ${index + 1} exclusion reason`
              : `Adjustment ${index + 1} review note`
          }
        >
          <textarea
            value={row.reason}
            maxLength={2000}
            disabled={fieldsDisabled}
            onChange={(event) =>
              onChange({
                reason: event.target.value,
              })
            }
          />
        </Field>
      </div>
    </details>
  );
}

export function QuotationFinancialReview({
  quote,
  view,
  body,
  setBody,
  review,
  calculation,
  onReviewChange: setReview,
  basis,
  dirty,
  stale,
  onReviewLatest,
  busy,
  conflict,
  error,
  notice,
  retryType,
  submit,
  latestSource,
}: {
  quote: QuotationDraft;
  view: QuotationsView;
  body: QuoteBody;
  setBody: (body: QuoteBody) => void;
  review: FinancialReview;
  calculation: QuotationCalculation;
  onReviewChange: Dispatch<SetStateAction<FinancialReview>>;
  basis: QuotationDraft;
  dirty: boolean;
  stale: boolean;
  onReviewLatest: (keepEdits: boolean) => void;
  busy: boolean;
  conflict: boolean;
  error: string;
  notice: string;
  retryType?: "saveDraftReview" | "confirmAndFinalize";
  submit: (type: "saveDraftReview" | "confirmAndFinalize") => Promise<boolean>;
  latestSource: ReactNode;
}) {
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const printedTotals = useRef<HTMLDetailsElement>(null);
  const financial = quote.financial,
    family = quote.family;
  const editable =
    view.role === "Procurement" &&
    quote.state === "draft" &&
    !!view.request?.procurementReady;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const readiness = [...quotationHeaderIssues(body, today), ...calculation.issues];
  const materials = new Set(review.rows.filter((row) => row.role === "material").map((row) => row.id));
  const linked = body.lines.flatMap((line, index) => {
    if (!line.requestItemId || !materials.has(line.id)) return [];
    const item = view.request?.items.find((item) => item.id === line.requestItemId);
    if (!item?.unit.trim() || !line.description.trim() || !line.unit.trim() || !line.conversionFactor.trim()) {
      readiness.push(`Complete the MRF link, unit and conversion factor on offered line ${index + 1}.`);
    } else if (normalizeQuotationUnit(line.unit) !== normalizeQuotationUnit(item.unit) && !line.varianceReason.trim()) {
      readiness.push(`Verify the conversion from ${line.unit} to ${item.unit} and explain it on offered line ${index + 1}.`);
    }
    return [line];
  });
  if (!linked.length) readiness.push("Link at least one offered material to an MRF item.");
  if (!quote.files.length || quote.groups.length) readiness.push("Finish uploading and verifying the supplier originals.");
  if (family?.supplierActive === false) readiness.push("The supplier is inactive.");
  const files = new Set(quote.files.map((file) => file.id));
  const missingOriginal = body.lines.some((line) => line.sourceFileId && !files.has(line.sourceFileId));
  if (missingOriginal) readiness.push("Choose a current verified original for each line linked to a file.");
  const blocked = !editable || !family?.currentMrfArchiveId || busy || !!retryType || stale || conflict || missingOriginal;
  const fieldsDisabled = !editable || busy || !!retryType;
  const supplierTax = hasSupplierTax(review);
  const quoteAdjustments = body.adjustments.flatMap((source, index) => {
    const row = review.adjustments.find(value => value.id === source.id);
    return row && !isQuotationService(row.kind) ? [{ source, index, row }] : [];
  });
  const optionalIds = new Set(body.lines.filter(line => isOptionalQuotationLine(line.description)).map(line => line.id));
  const optionalIncluded = calculation.rows.some(row => optionalIds.has(row.id) && !row.excluded);
  const optionalReview = review.priceBasis === "inclusive" && !review.vatRate && !body.vatRate
    ? { ...review, vatRate: "0" }
    : review;
  const withoutOptions = optionalIncluded ? calculateFinancialInputs(
    { ...body, printedSubtotal: "", printedTax: "", printedTotal: "", lines: body.lines.filter(line => !optionalIds.has(line.id)) },
    { ...optionalReview, rows: optionalReview.rows.filter(row => !optionalIds.has(row.id)) },
    { reconcile: false, allowZero: true, ruleVersion: calculation.ruleVersion },
  ) : null;
  if (!financial || !family) return null;
  const changeSourceAdjustment = (id: string, patch: Partial<QuoteBody["adjustments"][number]>) =>
    setBody({ ...body, adjustments: body.adjustments.map(row => row.id === id ? { ...row, ...patch } : row) });
  const updateAdjustment = (id: string, patch: Partial<FinancialAdjustment>) => {
    setReview((current) => ({
      ...current,
      ...(patch.kind === "supplier_tax" ? { vatStatus: "" as const, priceBasis: "" as const, vatRate: "" } : {}),
      adjustments: current.adjustments.map((row) =>
        row.id === id ? { ...row, ...patch } : row,
      ),
    }));
  };
  return (
    <>
      <section
        className="panel quotation-financial-review"
        aria-labelledby="financial-review-heading"
      >
        <h2 id="financial-review-heading">Financial review</h2>
        <p>Review the amounts and VAT treatment against the supplier original. The quotation uses PHP.</p>
        <p>Offer validity {body.validUntil || "unrecorded"}.</p>
        <div className="live-quote-financial-layout">
        <div className="live-quote-financial-fields">
        {quote.state === "draft" && view.role === "Procurement" ? (
          <>
            {(stale || conflict) && !retryType && (
              <section
                className="quotation-conflict"
                aria-label="Quotation draft conflict"
              >
                <h3>Review newer saved information</h3>
                <p>
                  Your edits are preserved. Review the latest saved quotation
                  before continuing.
                </p>
                <details>
                  <QuotationDisclosure>Compare saved changes</QuotationDisclosure>
                  <SourceDifferences before={basis} after={quote} />
                  {latestSource}
                  <h4>Latest saved financial settings</h4>
                  <SavedClassifications
                    review={financial.review}
                    quote={quote}
                  />
                  <h4>Your current classifications</h4>
                  <SavedClassifications review={review} quote={{ ...quote, body }} />
                </details>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy || !stale}
                  onClick={() => onReviewLatest(true)}
                >
                  Keep my draft edits
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy || !stale}
                  onClick={() => onReviewLatest(false)}
                >
                  Use latest saved draft
                </button>
              </section>
            )}
            <div className="form-stack">
              <fieldset className="live-quote-vat" disabled={fieldsDisabled}>
                <legend>VAT treatment</legend>
                {supplierTax ? <p>Supplier-stated tax charge. Accounting confirms any additional withholding at PO approval.</p> :
                <div className="live-quote-vat-options">
                  <fieldset className="quote-radio-group">
                    <legend>VAT status</legend>
                    <div>{(["VAT", "NON-VAT"] as const).map(value => (
                      <label key={value}><input type="radio" name="reviewVatStatus" value={value}
                        checked={review.vatStatus === value}
                        onChange={() => setReview({ ...review, vatStatus: value })} />{value}</label>
                    ))}</div>
                  </fieldset>
                  {review.vatStatus === "VAT" && <>
                    <Field label="VAT rate (%)">
                      <input name="reviewVatRate" inputMode="decimal" value={review.vatRate}
                        onChange={event => setReview({ ...review, vatRate: event.target.value })} />
                    </Field>
                    <fieldset className="quote-radio-group quote-price-basis">
                      <legend>Quoted price basis</legend>
                      <div>{(["inclusive", "exclusive"] as const).map(value => (
                        <label key={value}><input type="radio" name="reviewPriceBasis" value={value}
                          checked={review.priceBasis === value}
                          onChange={() => setReview({ ...review, priceBasis: value })} />VAT-{value}</label>
                      ))}</div>
                      {review.priceBasis && <p className="helper-note">{review.priceBasis === "inclusive"
                        ? "VAT is already included in the supplier’s prices."
                        : "VAT is added to the supplier’s prices."}</p>}
                    </fieldset>
                  </>}
                </div>}
                <details className="live-quote-printed-bases" ref={printedTotals}>
                  <QuotationDisclosure>Printed totals</QuotationDisclosure>
                  <p className="helper-note">Change the subtotal basis if it includes quote-wide adjustments. Choose Net after EWT only when the supplier shows withholding in the printed total.</p>
                  <div className="quotation-financial-fields">
                  <Field label="Printed subtotal represents">
                    <select
                      name="reviewSubtotalBasis"
                      value={review.subtotalBasis}
                      onChange={(event) =>
                        setReview({
                          ...review,
                          subtotalBasis: event.target
                            .value as FinancialReview["subtotalBasis"],
                        })
                      }
                    >
                      <option value="materials">
                        Materials after line discounts
                      </option>
                      <option value="subtotal">
                        Subtotal including adjustments before added VAT
                      </option>
                    </select>
                  </Field>
                  <Field label="Printed total represents">
                    <select
                      name="reviewTotalBasis"
                      value={review.totalBasis}
                      onChange={(event) =>
                        setReview({
                          ...review,
                          totalBasis: event.target
                            .value as FinancialReview["totalBasis"],
                        })
                      }
                    >
                      <option value="gross">Gross before EWT</option>
                      <option value="net">Net after EWT</option>
                    </select>
                  </Field>
                  </div>
                </details>
              </fieldset>
              <details className="live-quote-financial-panel quote-adjustments">
                <QuotationDisclosure>Quote adjustments · {quoteAdjustments.length}</QuotationDisclosure>
                {quoteAdjustments.map(({ source, row, index }) => (
                  <div className="quote-adjustment-editor" key={row.id}>
                    <div className="quotation-financial-fields">
                      {(["label", "value", "sourceDetails"] as const).map(key =>
                        <Field key={key} label={ADJUSTMENT_FIELDS[key]}>
                          <input value={source[key]} disabled={fieldsDisabled}
                            onChange={event => changeSourceAdjustment(source.id, { [key]: event.target.value })} />
                        </Field>)}
                    </div>
                    <QuotationAdjustmentReview source={source} index={index} row={row}
                      fieldsDisabled={fieldsDisabled} onChange={patch => updateAdjustment(row.id, patch)} />
                    <button type="button" className="text-link" disabled={fieldsDisabled}
                      onClick={() => setBody({ ...body, adjustments: body.adjustments.filter(entry => entry.id !== source.id) })}>
                      Remove adjustment
                    </button>
                  </div>
                ))}
                <button type="button" className="button secondary" disabled={fieldsDisabled}
                  onClick={() => setBody({ ...body, adjustments: [...body.adjustments, {
                    id: crypto.randomUUID(), label: "", value: "", kind: "", basis: "", taxable: "", sourceDetails: "",
                  }] })}>Add adjustment</button>
              </details>
            </div>
            {!!readiness.length && (
              <div className="quotation-readiness" role="status">
                <h3>Before finalizing</h3>
                <ul>
                  {[...new Set(readiness)].map((issue) => (
                    <li key={issue}>{issue}{calculation.comparisons.filter(row => !row.matches &&
                      (row.label === "Printed subtotal" || row.label === "Printed total") &&
                      issue.startsWith(row.label + " does not match")).map(row =>
                      <div key={row.label}>
                        Printed {php(row.printed)} · Calculated {php(row.calculated)} · Difference {php(money(subtract(decimal(row.printed), decimal(row.calculated))))}{" "}
                        <button type="button" className="text-link" onClick={() => {
                          const panel = printedTotals.current;
                          if (!panel) return;
                          panel.open = true;
                          const field = row.label === "Printed subtotal" ? "reviewSubtotalBasis" : "reviewTotalBasis";
                          panel.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
                        }}>Review printed totals</button>
                      </div>)}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <>
            <section className="live-quote-financial-panel">
              <h3>VAT treatment</h3>
              <dl className="live-quote-vat-summary">
                <div><dt>Tax treatment</dt><dd>{hasSupplierTax(financial.review) ? "Supplier-stated tax" : financial.review?.vatStatus || "Unrecorded"}</dd></div>
                {financial.review?.vatStatus === "VAT" && <>
                  <div><dt>VAT rate (%)</dt><dd>{financial.review.vatRate || "—"}</dd></div>
                  <div><dt>Quoted price basis</dt><dd>{financial.review.priceBasis === "inclusive" ? "VAT-inclusive" : financial.review.priceBasis === "exclusive" ? "VAT-exclusive" : "Unrecorded"}</dd></div>
                </>}
              </dl>
            </section>
            <section className="live-quote-financial-panel">
              <h3>Quote-level adjustments</h3>
              {body.adjustments.length > 0 ? <ul>{body.adjustments.map(row => {
                const classified = financial.review?.adjustments.find(adjustment => adjustment.id === row.id);
                return <li key={row.id}><strong>{row.label || "Source adjustment"}</strong> · {row.value || "Value unrecorded"}{classified?.kind ? " · " + classified.kind : ""}{classified?.reason ? " · " + classified.reason : ""}</li>;
              })}</ul> : <p className="muted">No quotation discounts or extra charges.</p>}
              {financial.review && <details>
                <QuotationDisclosure>Saved financial classifications</QuotationDisclosure>
                <SavedClassifications review={financial.review} quote={quote} />
              </details>}
            </section>
          </>
        )}
        </div>
        <aside className="live-quote-computations" aria-label="Quotation summary">
          <h3>Quotation summary</h3>
          {body.printedTotal && calculation.comparisons.some(row => row.label === "Printed total" && !row.matches) &&
            <p className="muted">Supplier’s printed total <strong>{php(body.printedTotal)}</strong></p>}
          {withoutOptions && !withoutOptions.issues.length &&
            <p className="muted">Without optional items {php(withoutOptions.gross)}. Select items during Compare &amp; Award.</p>}
          {quote.state === "draft" && view.role === "Procurement" ? <>
            <p className="muted">{dirty || !financial.review ? "Unsaved calculation preview" : "Saved draft calculation"}</p>
            <CalculationSummary calculation={calculation} review={review} />
          </> : financial.calculation && financial.review ? <>
            <p className="muted">{financial.checked ? "Financial review confirmed" : "Saved calculation"}</p>
            <CalculationSummary calculation={financial.calculation} review={financial.review} />
          </> : <p>No financial calculation has been saved.</p>}
        </aside>
        </div>
        {!finalizeOpen && <InlineError message={error} />}
        {notice && <p role="status">{notice}</p>}
        {quote.state === "draft" && view.role === "Procurement" && (
          <div className="form-actions live-quote-financial-actions">
            <button type="button" className="button secondary" disabled={blocked}
              onClick={() => void submit("saveDraftReview")}>Save draft</button>
            <button type="button" className="button primary" disabled={blocked || readiness.length > 0}
              onClick={() => setFinalizeOpen(true)}>Confirm and finalize</button>
          </div>
        )}
        {!!retryType && !finalizeOpen && (
          <button type="button" className="button secondary" disabled={busy}
            onClick={() => void submit(retryType)}>Retry last action</button>
        )}
      </section>
      {finalizeOpen && (quote.state === "draft" || !!retryType) && (
        <RecordModal
          open
          title="Confirm quotation review"
          onClose={() => {
            if (!busy) setFinalizeOpen(false);
          }}
        >
          <div className="form-stack">
            <p>
              Confirm that the quotation details, material links and amounts agree
              with the supplier originals. This saves your edits and creates a
              final revision. Purchasing can use it once its archive is ready.
            </p>
            <dl className="quotation-calculation-totals">
              <div><dt>Supplier</dt><dd>{body.supplierName || view.suppliers.find((supplier) => supplier.id === quote.supplierId)?.name || body.ref}</dd></div>
              <div><dt>Quotation reference</dt><dd>{body.ref}</dd></div>
              <div><dt>Offered lines linked to the MRF</dt><dd>{linked.length}</dd></div>
              <div><dt>Supplier originals</dt><dd>{basis.files.length}</dd></div>
              <div><dt>Quotation total (PHP)</dt><dd>{php(calculation.gross)}</dd></div>
            </dl>
            <InlineError message={error || (stale && !retryType ? "The saved quotation changed. Close this review and compare the latest draft." : "")} />
            <button
              type="button"
              className="button primary"
              disabled={busy || (!retryType && (blocked || readiness.length > 0))}
              onClick={async () => {
                if (await submit("confirmAndFinalize")) setFinalizeOpen(false);
              }}
            >
              {busy ? "Finalizing…" : retryType ? "Retry confirmation" : "Confirm and archive"}
            </button>
          </div>
        </RecordModal>
      )}
    </>
  );
}
