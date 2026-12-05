export type ProcurementStep = "stock" | "review" | "compare" | "po";

export function procurementHref(
  mrfId: string,
  step: ProcurementStep,
  selection?: { quote?: string; materialId?: string },
) {
  return `/requests/${encodeURIComponent(mrfId)}/procurement?${new URLSearchParams({ step, ...selection })}`;
}
