import "server-only";
import { parseMrfDraft, uuid } from "@/src/domain/requests/drafts";
import { record } from "@/src/domain/projects/projects";
import { serviceRpc, ServiceCommandError } from "@/src/server/auth/service-rpc";
import { generateMrfPdf } from "@/src/server/template-mrf-pdf";
import { documentActor, DocumentHttpError, privateDocumentRead } from "./access";

export async function readMrfFormPreview(request: Request, id: string) {
  const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    Vary: "Cookie, Origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
  try {
    privateDocumentRead(request);
    const actor = await documentActor();
    if (!uuid(id)) throw new DocumentHttpError(404, "MRF form unavailable.");
    const query = new URL(request.url).searchParams;
    const version = query.get("version");
    const attachmentRevision = query.get("attachmentRevision");
    if (!version || !/^[1-9]\d{0,18}$/.test(version)
      || attachmentRevision !== null && !/^[1-9]\d{0,18}$/.test(attachmentRevision)) {
      throw new DocumentHttpError(400, "Open the preview from the saved request.");
    }
    const form = record(await serviceRpc("mrf_form_preview", {
      actor, target_request: id, expected_version: version, expected_attachment_revision: attachmentRevision,
    }));
    if (!form) throw new DocumentHttpError(404, "MRF form unavailable.");
    if (form.stale === true) throw new DocumentHttpError(409, "The saved request or its documents changed. Refresh to open the current form.");
    const draft = parseMrfDraft(form.draft);
    if (!draft || typeof form.ref !== "string" || typeof form.projectName !== "string" || typeof form.projectLocation !== "string"
      || form.sourceName !== null && typeof form.sourceName !== "string") {
      console.error("MRF preview received an invalid saved form.");
      return Response.json({ error: "The MRF preview could not be generated. Try again." }, { status: 503, headers });
    }
    const items = draft.items.map(item => ({ ...item, quantity: item.quantity ?? "" }));
    const documents = form.sourceName ? [{ type: "Supporting PDF", name: form.sourceName }] : [];
    const bytes = await generateMrfPdf({ ...draft, ref: form.ref, items, documents }, form.projectName, form.projectLocation, undefined, undefined, true);
    return new Response(Buffer.from(bytes), { headers: {
      ...headers, "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=MRF-form-preview.pdf",
    } });
  } catch (error) {
    if (error instanceof DocumentHttpError) return Response.json({ error: error.message }, { status: error.status, headers });
    if (error instanceof ServiceCommandError && error.code === "42501") {
      return Response.json({ error: "MRF form unavailable." }, { status: 403, headers });
    }
    console.error("MRF preview failed.", error instanceof ServiceCommandError ? error.code : error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "The MRF preview could not be generated. Try again." }, { status: 503, headers });
  }
}
