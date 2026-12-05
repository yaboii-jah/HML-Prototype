import "server-only";
import { readSession } from "@/src/server/auth/session";
import { serviceRpc, ServiceCommandError } from "@/src/server/auth/service-rpc";
import { record } from "@/src/domain/projects/projects";
import {
  parseQuoteCommand,
  parseQuotationsView,
  type QuoteResult,
} from "@/src/domain/quotations/drafts";
import { dispatchQuotationJobs } from "./files";
import { dispatchQuotationArchives } from "./revision-archives";
import {
  FINANCIAL_COMMANDS,
  type FinancialCommand,
} from "@/src/domain/quotations/revisions";
import { runFinancialCommand } from "./financial-commands";
import { calculateQuotation } from "@/src/domain/quotations/financial";

const commandMessages: Record<string, string> = {
  finalize: "Revision finalized. Its archive must complete before use.",
  confirmAndFinalize: "Quotation finalized. Its archive must complete before use.",
  saveDraftReview: "Quotation draft saved.",
  startRevision:
    "Revision draft created. Review all copied information and originals again.",
  withdraw: "Revision withdrawn permanently.",
  checkFinancial: "Saved financial inputs confirmed.",
  saveFinancial: "Financial review saved.",
  reconfirmMrf: "Applicability to the corrected MRF confirmed.",
  activateRevision: "Archived revision is now current.",
  retryArchive: "Quotation archive queued for retry.",
};

export async function quotationActor() {
  const session = await readSession();
  if (!session?.activeRole || session.activeRole === "Site Personnel")
    return null;
  return {
    userId: session.context.userId,
    sessionId: session.sessionId,
    revision: session.context.revision,
    activeRole: session.activeRole,
  };
}
export async function quotationsView(mrfId: string) {
  const actor = await quotationActor();
  if (!actor) return null;
  const raw = record(
    await serviceRpc("quotations_read", { actor, target_request: mrfId }),
  );
  const view = parseQuotationsView({ ...raw, role: actor.activeRole });
  if (!view) throw Error("Quotation data could not be loaded.");
  await dispatchQuotationJobs().catch(() => {});
  await dispatchQuotationArchives().catch(() => {});
  return view;
}
export async function runQuotationCommand(
  input: unknown,
): Promise<QuoteResult> {
  const command = parseQuoteCommand(input);
  try {
    const actor = await quotationActor();
    if (!actor || actor.activeRole !== "Procurement")
      return {
        ok: false,
        message: "Use your Procurement role to maintain quotations.",
      };
    if (!command)
      return {
        ok: false,
        message:
          "Check the entered source fields, exact decimals and selected action.",
      };
    const combined = command.type === "saveDraftReview" || command.type === "confirmAndFinalize";
    const result = record(
      combined
        ? await serviceRpc("quotation_financial_command", {
            actor,
            command,
            calculation: calculateQuotation(command.body, command.review),
          })
        : FINANCIAL_COMMANDS.includes(command.type)
        ? await runFinancialCommand(actor, command as FinancialCommand)
        : await serviceRpc("quotation_command", { actor, command }),
    );
    if (typeof result?.error === "string")
      return { ok: false, message: result.error };
    if (
      !result ||
      typeof result.quoteId !== "string" ||
      typeof result.changed !== "boolean"
    )
      throw Error("Invalid quotation result");
    const checked = parseQuotationsView({
      role: actor.activeRole,
      request: null,
      suppliers: [],
      quotes: [result.quote],
      history: [],
    });
    if (!checked) throw Error("Invalid saved quotation");
    await dispatchQuotationJobs().catch(() => {});
    await dispatchQuotationArchives().catch(() => {});
    return {
      ok: true,
      quote: checked.quotes[0],
      quoteId: result.quoteId,
      existingQuote: command.type === "create" && !!command.intakeId && !result.changed,
      message: result.changed
        ? commandMessages[command.type] || "Quotation saved."
        : "No changes to save.",
    };
  } catch (error) {
    if (error instanceof ServiceCommandError) {
      const messages: Record<string, string> = {
        "40001":
          "The quotation or originals changed. Your input is preserved. Review the latest saved version.",
        "42501": "Your access changed. Refresh and sign in again if needed.",
        "23514":
          "Check the source values, financial classifications, material links and verified originals.",
        "23505":
          "An active draft or unfinished file group already exists for this MRF and supplier.",
        P4501: "Quotation not found.",
        P4508: "Enter the supplier name as printed on the quotation.",
        P4550: "The extracted values expired or the originals changed. Undo the fill before saving or extracting again.",
        P4551: "The quotation upload or MRF approval changed. Review the current originals before saving.",
        P4502:
          "A current fully archived MRF and active quotation draft are required. Existing input is preserved.",
        P4503:
          "This retry identity was used for different input. Reopen and review your changes.",
        P4504:
          command?.type === "retryArchive"
            ? "The archive is already processing or complete. Refresh its status before retrying."
            : "Resolve the issues shown under Before finalizing and review the current originals and MRF.",
        P4201:
          "Set up or repair the project document folder before archiving this revision.",
      };
      if (messages[error.code])
        return {
          ok: false,
          message: messages[error.code],
          conflict: error.code === "40001",
          extractionStale: error.code === "P4550",
        };
    }
    return {
      ok: false,
      uncertain: true,
      message:
        "The response was interrupted. Retry the same request to check its saved outcome.",
    };
  }
}
