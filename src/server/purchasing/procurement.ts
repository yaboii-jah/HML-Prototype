import "server-only";

import { UUID_PATTERN } from "@/src/domain/auth/session";
import { quotationActor } from "@/src/server/quotations/drafts";
import { dispatchQuotationJobs } from "@/src/server/quotations/files";
import { dispatchQuotationArchives } from "@/src/server/quotations/revision-archives";
import { initialMonitoringView } from "@/src/server/monitoring/monitoring";
import { transferView } from "@/src/server/transfers/transfers";
import { purchasingView } from "./purchasing";

export async function procurementView(mrfId: string) {
  if (!UUID_PATTERN.test(mrfId)) return null;
  const id = mrfId.toLowerCase();
  const actor = await quotationActor();
  if (!actor) return null;
  const sourcing = actor.activeRole === "Procurement";
  const [purchasing, transfers, lifecycle] = await Promise.all([
    purchasingView(id),
    sourcing ? transferView(id) : null,
    sourcing ? initialMonitoringView("lifecycle", { target: id }) : null,
  ]);
  if (purchasing?.role !== actor.activeRole || purchasing.quotations.request?.id !== id) return null;
  await Promise.all([dispatchQuotationJobs().catch(() => {}), dispatchQuotationArchives().catch(() => {})]);
  return { purchasing, transfers, lifecycle };
}
