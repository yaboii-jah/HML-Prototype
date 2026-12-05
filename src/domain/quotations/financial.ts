import { record } from "../projects/projects.ts";
import type { QuoteBody } from "./drafts.ts";
import {
  absolute,
  add,
  compare,
  decimal,
  divide,
  HUNDRED,
  money,
  multiply,
  ONE,
  rounded,
  subtract,
  sum,
  ZERO,
  type Decimal,
} from "./decimal.ts";

export const QUOTATION_RULE_VERSION = "hml-quotation-2026-11-05-v1";
export const ROW_ROLES = [
  "",
  "material",
  "shipping",
  "other",
  "discount",
  "summary",
  "reference",
] as const;
export const SUMMARY_BASES = [
  "",
  "materials",
  "subtotal",
  "vat",
  "gross",
  "net",
] as const;
export type SummaryBasis = (typeof SUMMARY_BASES)[number];
export type FinancialRow = {
  id: string;
  role: (typeof ROW_ROLES)[number];
  discountType: "none" | "percentage" | "fixed";
  taxable: boolean | null;
  free: boolean;
  reason: string;
  printedBasis: "input" | "contribution";
  summaryBasis: SummaryBasis;
  amountField: "printedTotal" | "unitPrice";
};
export type FinancialAdjustment = {
  id: string;
  kind: "" | "discount" | "shipping" | "other" | "summary" | "reference" | "supplier_tax";
  calculation: "" | "fixed" | "percentage";
  taxable: boolean | null;
  reason: string;
  summaryBasis: SummaryBasis;
};
export type FinancialReview = {
  vatStatus: "" | "VAT" | "NON-VAT";
  priceBasis: "" | "inclusive" | "exclusive";
  vatRate: string;
  subtotalBasis: "materials" | "subtotal";
  totalBasis: "gross" | "net";
  rows: FinancialRow[];
  adjustments: FinancialAdjustment[];
};
export type CalculatedRow = {
  id: string;
  label: string;
  role: string;
  input: string;
  contribution: string;
  taxable: boolean;
  excluded: boolean;
  reason: string;
};
export type PrintedComparison = {
  label: string;
  basis: string;
  printed: string;
  calculated: string;
  matches: boolean;
};
export type QuotationCalculation = {
  ruleVersion: string;
  materials: string;
  subtotal: string;
  vat: string;
  gross: string;
  ewtGoods: string;
  ewtServices: string;
  net: string;
  withholding?: { amount: string; reason: string };
  rows: CalculatedRow[];
  adjustments: CalculatedRow[];
  comparisons: PrintedComparison[];
  issues: string[];
};
export function hasSupplierTax(review: FinancialReview | null | undefined) {
  return review?.adjustments.some(row => row.kind === "supplier_tax") ?? false;
}
export function hasPendingWithholding(calculation: QuotationCalculation | null | undefined) {
  return !!calculation?.adjustments.some(row => row.role === "supplier_tax") && !calculation.withholding;
}
export function isOptionalQuotationLine(description: string) {
  return /^\s*optional\b/i.test(description);
}
export type FinancialState = {
  version: string;
  review: FinancialReview | null;
  sourceVersion: string;
  filesVersion: string;
  checked: boolean;
  calculation: QuotationCalculation | null;
};

const uuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 2000;
function choice<T extends string>(v: unknown, choices: readonly T[]): v is T {
  return typeof v === "string" && choices.some((value) => value === v);
}
export function parseFinancialReview(value: unknown): FinancialReview | null {
  const v = record(value);
  if (
    !v ||
    JSON.stringify(v).length > 500000 ||
    !choice(v.vatStatus, ["", "VAT", "NON-VAT"]) ||
    !choice(v.priceBasis, ["", "inclusive", "exclusive"]) ||
    typeof v.vatRate !== "string" ||
    v.vatRate.length > 80 ||
    (v.vatRate !== "" && !/^-?\d+(?:\.\d+)?$/.test(v.vatRate)) ||
    !choice(v.subtotalBasis, ["materials", "subtotal"]) ||
    !choice(v.totalBasis, ["gross", "net"]) ||
    !Array.isArray(v.rows) ||
    v.rows.length > 1000 ||
    !Array.isArray(v.adjustments) ||
    v.adjustments.length > 100
  )
    return null;
  const rows: FinancialRow[] = [],
    adjustments: FinancialAdjustment[] = [];
  for (const raw of v.rows) {
    const r = record(raw);
    if (
      !r ||
      !uuid(r.id) ||
      rows.some((row) => row.id === r.id) ||
      !choice(r.role, ROW_ROLES) ||
      !choice(r.discountType, ["none", "fixed", "percentage"]) ||
      !(r.taxable === null || typeof r.taxable === "boolean") ||
      typeof r.free !== "boolean" ||
      !text(r.reason) ||
      !choice(r.printedBasis, ["input", "contribution"]) ||
      !choice(r.summaryBasis, SUMMARY_BASES) ||
      !choice(r.amountField, ["printedTotal", "unitPrice"])
    )
      return null;
    rows.push({
      id: r.id,
      role: r.role,
      discountType: r.discountType,
      taxable: r.taxable,
      free: r.free,
      reason: r.reason.trim(),
      printedBasis: r.printedBasis,
      summaryBasis: r.summaryBasis,
      amountField: r.amountField,
    });
  }
  for (const raw of v.adjustments) {
    const r = record(raw);
    if (
      !r ||
      !uuid(r.id) ||
      adjustments.some((row) => row.id === r.id) ||
      !choice(r.kind, [
        "",
        "discount",
        "shipping",
        "other",
        "summary",
        "reference",
        "supplier_tax",
      ]) ||
      !choice(r.calculation, ["", "fixed", "percentage"]) ||
      !(r.taxable === null || typeof r.taxable === "boolean") ||
      !text(r.reason) ||
      !choice(r.summaryBasis, SUMMARY_BASES)
    )
      return null;
    adjustments.push({
      id: r.id,
      kind: r.kind,
      calculation: r.calculation,
      taxable: r.taxable,
      reason: r.reason.trim(),
      summaryBasis: r.summaryBasis,
    });
  }
  return {
    vatStatus: v.vatStatus,
    priceBasis: v.priceBasis,
    vatRate: v.vatRate,
    subtotalBasis: v.subtotalBasis,
    totalBasis: v.totalBasis,
    rows,
    adjustments,
  };
}

export function emptyFinancialReview(body: QuoteBody): FinancialReview {
  return {
    vatStatus: "",
    priceBasis: "",
    vatRate: "",
    subtotalBasis: "materials",
    totalBasis: "gross",
    rows: body.lines.map((line) => ({
      id: line.id,
      role: "",
      discountType: "none",
      taxable: null,
      free: false,
      reason: "",
      printedBasis: "input",
      summaryBasis: "",
      amountField: "printedTotal",
    })),
    adjustments: body.adjustments.map((row) => ({
      id: row.id,
      kind: "",
      calculation: "",
      taxable: null,
      reason: "",
      summaryBasis: "",
    })),
  };
}

/** Retain deliberate classifications, but newly captured source rows start unclassified. */
export function reconcileFinancialRows(
  review: FinancialReview,
  body: QuoteBody,
): FinancialReview {
  const empty = emptyFinancialReview(body);
  return {
    ...review,
    rows: empty.rows.map(
      (row) => review.rows.find((saved) => saved.id === row.id) ?? row,
    ),
    adjustments: empty.adjustments.map(
      (row) => review.adjustments.find((saved) => saved.id === row.id) ?? row,
    ),
  };
}

/** Suggest review inputs from supplier-stated values in the saved source. */
export function isQuotationService(kind: string) {
  return kind === "shipping" || kind === "other";
}

export function prefillFinancialReview(body: QuoteBody): FinancialReview {
  const review = emptyFinancialReview(body);
  const taxStatus = body.taxStatus.trim().toLowerCase();
  const priceBasis = body.priceBasis.trim().toLowerCase();
  const hasNegation = /\b(?:not|never|without)\b/.test(priceBasis);
  const nonVat = /\bnon[- ]?vat\b/.test(taxStatus) || /\bnon[- ]?vat\b/.test(priceBasis);
  const inclusive = /\b(?:include[sd]?|including)\s+(?:\d+(?:\.\d+)?\s*%\s*)?vat\b|\bvat[- ](?:inclusive|included|inc)\b|^inclusive$/.test(priceBasis);
  const exclusive = /\b(?:exclude[sd]?|excluding)\s+(?:\d+(?:\.\d+)?\s*%\s*)?vat\b|\bvat[- ](?:exclusive|excluded)\b|^exclusive$/.test(priceBasis);
  const statedVat = /^(?:vat|vat[- ]registered)$/.test(taxStatus);
  const printedRates = [body.vatRate.trim(), ...Array.from(
    priceBasis.matchAll(/\b(\d+(?:\.\d+)?)\s*%\s*vat\b/g),
    (match) => match[1],
  )].filter(Boolean);
  const rates = [...new Set(printedRates
    .filter((rate) => rate.length <= 80 && /^\d+(?:\.\d+)?$/.test(rate))
    .map((rate) => rate.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")))];
  const validRates = printedRates.every((rate) =>
    rate.length <= 80 && /^\d+(?:\.\d+)?$/.test(rate) && compare(decimal(rate), HUNDRED) <= 0,
  );

  if (nonVat) {
    if (validRates && !statedVat && !inclusive && !exclusive && rates.every((rate) => rate === "0")) {
      review.vatStatus = "NON-VAT";
    }
  } else if (validRates && !hasNegation && !(inclusive && exclusive) && rates.length <= 1) {
    if (inclusive || exclusive) review.priceBasis = inclusive ? "inclusive" : "exclusive";
    if (statedVat || (rates.length === 1 && Number(rates[0]) > 0) ||
      (review.priceBasis && /\bvat\b/.test(priceBasis))) {
      review.vatStatus = "VAT";
      if (rates[0]) review.vatRate = rates[0];
    }
  }

  review.rows.forEach((row, index) => {
    const source = body.lines[index];
    if (source.requestItemId || (isOptionalQuotationLine(source.description) && source.quantity && source.unitPrice)) {
      row.role = "material";
    } else if (!source.quantity && source.unitPrice && !source.printedTotal) {
      row.role = "reference";
      row.reason = "Supplier gave a unit price only.";
    }
    else if (/^(?:(?:delivery|freight|shipping)(?: fee| charge)?|(?:installation|labor|labour)(?: fee| charge| service)?)$/i.test(source.description.trim())) {
      row.role = /^(delivery|freight|shipping)/i.test(source.description.trim()) ? "shipping" : "other";
    }
    const discount = source.discountType.trim().toLowerCase();
    if (!source.discountValue) return;
    if (discount === "percentage" || discount === "percent") row.discountType = "percentage";
    if (discount === "fixed" || discount === "fixed amount") row.discountType = "fixed";
  });
  review.adjustments.forEach((row, index) => {
    const source = body.adjustments[index];
    const kind = (source.kind || source.label).trim().toLowerCase();
    const basis = source.basis.trim().toLowerCase();
    const taxable = source.taxable.trim().toLowerCase();
    if (kind === "discount") row.kind = "discount";
    if (/^(?:supplier[- ]stated tax|supplier tax)$/.test(kind) && source.value) {
      row.kind = "supplier_tax";
      row.calculation = "fixed";
      row.taxable = false;
    }
    if (/^(?:shipping|delivery|freight)(?: (?:fee|charge))?$/.test(kind)) row.kind = "shipping";
    if (/^(?:other|other charge|service charge)$/.test(kind)) row.kind = "other";
    if (!row.kind && /^(?:installation|labor|labour)(?: fee| charge| service)?$/i.test(source.label.trim())) row.kind = "other";
    if (basis === "fixed" || basis === "fixed amount") row.calculation = "fixed";
    if (basis === "percentage" || basis === "percent") row.calculation = "percentage";
    if (taxable === "taxable" || taxable === "vatable") row.taxable = true;
    if (/^(?:non[- ]taxable|tax[- ]exempt|vat[- ]exempt)$/.test(taxable)) row.taxable = false;
  });
  if (hasSupplierTax(review)) {
    review.vatStatus = "";
    review.priceBasis = "";
    review.vatRate = "";
  }
  return review;
}

function nonnegative(value: string, label: string): Decimal {
  const result = decimal(value);
  if (compare(result) < 0)
    throw Error(`${label} cannot be negative; classify a discount explicitly.`);
  return result;
}

/** This is the only quotation calculation engine; source values are never mutated. */
export function calculateQuotation(
  body: QuoteBody,
  review: FinancialReview,
): QuotationCalculation {
  return calculateFinancialInputs(body, review, {
    reconcile: true, allowZero: false, ruleVersion: QUOTATION_RULE_VERSION,
  });
}

/** Shared calculation stages; callers supply their own source/review adapter. */
export function calculateFinancialInputs(
  body: QuoteBody,
  review: FinancialReview,
  policy: { reconcile: boolean; allowZero: boolean; ruleVersion: string },
): QuotationCalculation {
  const issues: string[] = [];
  const rows: CalculatedRow[] = [],
    adjustments: CalculatedRow[] = [],
    comparisons: PrintedComparison[] = [];
  const materialInputs: Decimal[] = [],
    materialContributions: Decimal[] = [],
    adjustmentInputs: Decimal[] = [],
    adjustmentContributions: Decimal[] = [],
    serviceInputs: Decimal[] = [],
    taxableContributions: Decimal[] = [];
  const pendingSummaries: {
    label: string;
    basis: SummaryBasis;
    value: string;
  }[] = [];
  const supplierTax = hasSupplierTax(review);
  const supplierTaxInputs: Decimal[] = [];
  const vat = !supplierTax && review.vatStatus === "VAT";
  const statedStatus = body.taxStatus
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, "");
  if (
    (statedStatus === "VAT" && review.vatStatus === "NON-VAT") ||
    (statedStatus === "NONVAT" && review.vatStatus === "VAT")
  )
    issues.push(
      "The reviewed VAT classification contradicts the captured source classification.",
    );
  const statedBasis = body.priceBasis.trim().toLowerCase();
  if (
    (statedBasis === "inclusive" || statedBasis === "exclusive") &&
    review.priceBasis &&
    vat && statedBasis !== review.priceBasis
  )
    issues.push(
      "The reviewed price basis contradicts the captured source basis.",
    );
  let rate = ZERO;
  if (supplierTax && review.vatStatus) issues.push("Clear VAT treatment when using a supplier-stated tax charge.");
  if (supplierTax && review.totalBasis === "net") issues.push("Use the quoted gross total while withholding is pending Accounting review.");
  if (!supplierTax && !review.vatStatus) issues.push("Choose the VAT status.");
  else if (vat && !review.priceBasis) issues.push("Choose whether the prices include VAT.");
  try {
    if (vat) {
      if (!review.vatRate) throw Error("Review the VAT rate against the supplier original.");
      rate = nonnegative(review.vatRate, "VAT rate");
      if (compare(rate, HUNDRED) > 0)
        throw Error("VAT rate cannot exceed 100%.");
      if (body.vatRate && compare(decimal(body.vatRate), rate) !== 0)
        issues.push(
          "The reviewed VAT rate differs from the captured source rate.",
        );
    }
  } catch (error) {
    issues.push(
      error instanceof Error ? error.message : "Review the VAT rate.",
    );
  }
  const multiplier = add(ONE, divide(rate, HUNDRED));
  const exclusive = vat && review.priceBasis === "exclusive";
  const divisor = vat && review.priceBasis === "inclusive" ? multiplier : ONE;
  const contribution = (value: Decimal, taxable: boolean) =>
    rounded(exclusive && taxable ? multiply(value, multiplier) : value);
  if (
    review.rows.length !== body.lines.length ||
    review.rows.some((row) => !body.lines.some((line) => line.id === row.id)) ||
    review.adjustments.length !== body.adjustments.length ||
    review.adjustments.some(
      (row) => !body.adjustments.some((source) => source.id === row.id),
    )
  )
    issues.push("Review classifications for the current saved source rows.");
  const addComparison = (
    label: string,
    basis: string,
    printed: string,
    calculated: Decimal,
  ) => {
    if (!policy.reconcile || !printed) return;
    try {
      const printedMoney = money(decimal(printed)),
        calculatedMoney = money(calculated);
      comparisons.push({
        label,
        basis,
        printed: printedMoney,
        calculated: calculatedMoney,
        matches: printedMoney === calculatedMoney,
      });
      if (printedMoney !== calculatedMoney)
        issues.push(
          `${label} does not match ${basis}; reconcile the source and calculation.`,
        );
    } catch {
      issues.push(`${label}: review the captured printed amount.`);
    }
  };
  const serviceLines: {
    source: QuoteBody["lines"][number];
    config: FinancialRow;
    input: Decimal;
  }[] = [];
  for (const [index, source] of body.lines.entries()) {
    const label = `Line ${index + 1}`,
      config = review.rows.find((row) => row.id === source.id);
    try {
      if (!config?.role) throw Error("Classify this source row.");
      if (config.role === "summary" || config.role === "reference") {
        if (config.reason.trim().length < 5)
          throw Error(
            "Explain why this row is excluded (at least five characters).",
          );
        if (config.role === "summary") {
          if (!config.summaryBasis || !source[config.amountField])
            throw Error(
              "Select the summary basis and a captured amount field.",
            );
          pendingSummaries.push({
            label,
            basis: config.summaryBasis,
            value: source[config.amountField],
          });
        }
        rows.push({
          id: source.id,
          label: source.description || label,
          role: config.role,
          input: "0.00",
          contribution: "0.00",
          taxable: false,
          excluded: true,
          reason: config.reason,
        });
        continue;
      }
      if (!source.description || !source.unit)
        throw Error("Enter the description and offered unit.");
      const quantity = nonnegative(source.quantity, "Offered quantity");
      if (compare(quantity) <= 0)
        throw Error("Offered quantity must be positive.");
      const price =
        config.role === "discount"
          ? absolute(decimal(source.unitPrice))
          : nonnegative(source.unitPrice, "Unit price");
      if (compare(price) === 0 && (!config.free || config.role !== "material"))
        throw Error(
          "Confirm a zero-priced material as free; a blank price is incomplete.",
        );
      const base = rounded(multiply(quantity, price));
      let discount = ZERO;
      if (config.discountType !== "none") {
        const value = absolute(decimal(source.discountValue));
        if (config.discountType === "percentage" && compare(value, HUNDRED) > 0)
          throw Error("Line discount cannot exceed 100%.");
        discount =
          config.discountType === "percentage"
            ? rounded(divide(multiply(base, value), HUNDRED))
            : value;
        if (compare(discount, base) > 0)
          throw Error("Line discount cannot exceed the rounded line base.");
      } else if (
        source.discountValue &&
        compare(decimal(source.discountValue)) !== 0
      )
        throw Error("Classify the captured line discount.");
      const input = rounded(subtract(base, discount));
      if (config.role !== "material") {
        serviceLines.push({ source, config, input });
        continue;
      }
      const statedLineTax = source.taxLabel
        .trim()
        .toUpperCase()
        .replace(/[\s-]/g, "");
      if (
        (statedLineTax === "VAT" && !vat) ||
        (["NONVAT", "VATEXEMPT", "EXEMPT"].includes(statedLineTax) && vat) ||
        (["ZERORATED", "ZERORATE", "0%VAT"].includes(statedLineTax) &&
          vat &&
          compare(rate) > 0)
      )
        throw Error(
          "Mixed material tax classifications are unsupported; reconcile the source treatment.",
        );
      if (
        source.taxRate &&
        compare(decimal(source.taxRate), vat ? rate : ZERO) !== 0
      )
        throw Error(
          "Mixed material tax rates are unsupported; reconcile the source treatment.",
        );
      const total = contribution(input, true);
      materialInputs.push(input);
      materialContributions.push(total);
      taxableContributions.push(total);
      rows.push({
        id: source.id,
        label: source.description,
        role: config.role,
        input: money(input),
        contribution: money(total),
        taxable: true,
        excluded: false,
        reason: config.reason,
      });
      addComparison(
        `${label} printed total`,
        config.printedBasis,
        source.printedTotal,
        config.printedBasis === "input" ? input : total,
      );
    } catch (error) {
      issues.push(
        `${label}: ${error instanceof Error ? error.message : "Review this source row."}`,
      );
    }
  }
  const materials = sum(materialInputs);
  const applyAdjustment = (
    id: string,
    label: string,
    kind: string,
    value: Decimal,
    taxable: boolean,
    reason: string,
    target: CalculatedRow[],
  ) => {
    const sign = kind === "discount" ? decimal("-1") : ONE;
    const total = multiply(contribution(value, taxable), sign);
    adjustmentInputs.push(multiply(rounded(value), sign));
    adjustmentContributions.push(total);
    if (taxable) taxableContributions.push(total);
    if (taxable && (kind === "shipping" || kind === "other"))
      serviceInputs.push(value);
    target.push({
      id,
      label,
      role: kind,
      input: money(multiply(value, sign)),
      contribution: money(total),
      taxable,
      excluded: false,
      reason,
    });
    return total;
  };
  for (const { source, config, input } of serviceLines) {
    if (config.taxable === null) {
      issues.push(
        `${source.description}: explicitly choose the adjustment tax treatment.`,
      );
      continue;
    }
    const total = applyAdjustment(
      source.id,
      source.description,
      config.role,
      input,
      config.taxable,
      config.reason,
      rows,
    );
    addComparison(
      `${source.description} printed total`,
      config.printedBasis,
      source.printedTotal,
      config.printedBasis === "input" ? input : absolute(total),
    );
  }
  for (const [index, source] of body.adjustments.entries()) {
    const label = `Adjustment ${index + 1}`,
      config = review.adjustments.find((row) => row.id === source.id);
    try {
      if (!config?.kind) throw Error("Classify this source adjustment.");
      if (!source.label) throw Error("Enter the source label.");
      if (config.kind === "supplier_tax") {
        if (!source.value || config.calculation !== "fixed" || config.taxable !== false)
          throw Error("Record the supplier-stated tax as a fixed amount.");
        const amount = rounded(nonnegative(source.value, "Supplier-stated tax"));
        supplierTaxInputs.push(amount);
        adjustments.push({
          id: source.id, label: source.label, role: config.kind, input: money(amount),
          contribution: money(amount), taxable: false, excluded: false, reason: config.reason,
        });
        continue;
      }
      if (config.kind === "summary" || config.kind === "reference") {
        if (config.reason.trim().length < 5)
          throw Error("Explain the exclusion (at least five characters).");
        if (config.kind === "summary") {
          if (!config.summaryBasis || !source.value)
            throw Error(
              "Select the summary basis and record the source value.",
            );
          pendingSummaries.push({
            label,
            basis: config.summaryBasis,
            value: source.value,
          });
        }
        adjustments.push({
          id: source.id,
          label: source.label,
          role: config.kind,
          input: "0.00",
          contribution: "0.00",
          taxable: false,
          excluded: true,
          reason: config.reason,
        });
        continue;
      }
      if (!config.calculation || config.taxable === null)
        throw Error(
          "Choose fixed/percentage basis and tax treatment explicitly.",
        );
      const raw =
        config.kind === "discount"
          ? absolute(decimal(source.value))
          : nonnegative(source.value, "Adjustment value");
      if (config.calculation === "percentage" && compare(raw, HUNDRED) > 0)
        throw Error("Adjustment percentage cannot exceed 100%.");
      const value =
        config.calculation === "percentage"
          ? rounded(divide(multiply(materials, raw), HUNDRED))
          : raw;
      applyAdjustment(
        source.id,
        source.label,
        config.kind,
        value,
        config.taxable,
        config.reason,
        adjustments,
      );
    } catch (error) {
      issues.push(
        `${label}: ${error instanceof Error ? error.message : "Review this source adjustment."}`,
      );
    }
  }
  const subtotal = rounded(add(materials, sum(adjustmentInputs)));
  const gross = rounded(
    add(add(sum(materialContributions), sum(adjustmentContributions)), sum(supplierTaxInputs)),
  );
  const includedVat =
    vat && review.priceBasis === "inclusive"
      ? rounded(
          divide(multiply(sum(taxableContributions), rate), add(HUNDRED, rate)),
        )
      : exclusive
        ? rounded(subtract(gross, subtotal))
        : ZERO;
  const ewtGoods = vat
    ? rounded(divide(divide(materials, divisor), HUNDRED))
    : ZERO;
  const ewtServices = vat
    ? rounded(
        divide(
          multiply(divide(sum(serviceInputs), divisor), decimal("2")),
          HUNDRED,
        ),
      )
    : ZERO;
  const net = rounded(subtract(subtract(gross, ewtGoods), ewtServices));
  const bases = { materials, subtotal, vat: includedVat, gross, net };
  addComparison(
    "Printed subtotal",
    review.subtotalBasis,
    body.printedSubtotal,
    bases[review.subtotalBasis],
  );
  addComparison(supplierTax ? "Printed tax" : "Printed VAT", "vat", body.printedTax,
    supplierTax ? sum(supplierTaxInputs) : includedVat);
  addComparison(
    "Printed total",
    review.totalBasis,
    body.printedTotal,
    bases[review.totalBasis],
  );
  for (const summary of pendingSummaries)
    if (summary.basis)
      addComparison(
        summary.label,
        summary.basis,
        summary.value,
        bases[summary.basis],
      );
  if (compare(gross) < 0 || (!policy.allowZero && compare(gross) === 0))
    issues.push(policy.allowZero ? "The order gross total cannot be negative." : "The quotation gross total must be positive.");
  if (compare(net) < 0)
    issues.push(
      "EWT cannot exceed gross; reconcile the document discounts and source.",
    );
  return {
    ruleVersion: policy.ruleVersion,
    materials: money(materials),
    subtotal: money(subtotal),
    vat: money(includedVat),
    gross: money(gross),
    ewtGoods: money(ewtGoods),
    ewtServices: money(ewtServices),
    net: money(net),
    rows,
    adjustments,
    comparisons,
    issues,
  };
}

export function quotationHeaderIssues(
  body: QuoteBody,
  today: string,
): string[] {
  const issues: string[] = [];
  for (const [key, label] of [
    ["ref", "supplier reference"],
    ["date", "quotation date"],
    ["paymentTerms", "payment terms"],
    ["deliveryTerms", "delivery terms"],
  ] as const) {
    if (!body[key].trim())
      issues.push(`Record the ${label} from the supplier source.`);
  }
  if (
    body.currency &&
    ![
      "PHP",
      "₱",
      "PESO",
      "PESOS",
      "PHILIPPINE PESO",
      "PHILIPPINE PESOS",
    ].includes(body.currency.trim().toUpperCase())
  )
    issues.push(
      "Only PHP quotations can finalize. Obtain a corrected supplier source for an explicit foreign currency.",
    );
  if (body.validUntil && body.validUntil < today)
    issues.push("The supplier offer has expired; obtain a renewed offer.");
  if (body.validUntil && body.date && body.validUntil < body.date)
    issues.push("The validity date cannot precede the quotation date.");
  return issues;
}
