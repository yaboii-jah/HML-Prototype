import { parseIntakeStatus } from "@/src/domain/quotations/intake";
import { responseJson } from "./original-upload";

const endpoint = "/api/quotation-intake";

export async function quotationIntakeAction(mrfId: string, command?: Record<string, unknown>) {
  const response = command ? await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...command, mrfId }), signal: AbortSignal.timeout(25_000) })
    : await fetch(`${endpoint}?${new URLSearchParams({ mrfId })}`, { cache: "no-store", signal: AbortSignal.timeout(25_000) });
  const status = parseIntakeStatus(await responseJson(response));
  if (!status) throw Error("Quotation upload status could not be read.");
  return status;
}
