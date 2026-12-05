import { parseIntakeStatus } from "@/src/domain/quotations/intake";
import { responseJson } from "./original-upload";

const endpoint = "/api/quotation-intake";

export async function quotationIntakeAction(mrfId: string, command?: Record<string, unknown>, lifetime?: AbortSignal) {
  const timeout = AbortSignal.timeout(25_000);
  const signal = lifetime ? AbortSignal.any([lifetime, timeout]) : timeout;
  const response = command ? await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...command, mrfId }), signal })
    : await fetch(`${endpoint}?${new URLSearchParams({ mrfId })}`, { cache: "no-store", signal });
  const status = parseIntakeStatus(await responseJson(response));
  if (!status) throw Error("Quotation upload status could not be read.");
  return status;
}
