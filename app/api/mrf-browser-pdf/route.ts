import { MRF_INTAKE_CHUNK_SIZE } from "@/src/domain/requests/extraction";
import { uuid } from "@/src/domain/requests/drafts";
import { documentActor, documentError, DocumentHttpError, readDocumentBytes, sameOrigin } from "@/src/server/documents/access";
import { browserPdfCommand, transferBrowserPdf } from "@/src/server/requests/browser-pdf";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Origin" };

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const actor = await documentActor();
    const body = await readDocumentBytes(request, 4096);
    let command: unknown;
    try { command = JSON.parse(body.toString("utf8")); }
    catch { throw new DocumentHttpError(400, "Invalid PDF extraction action."); }
    return Response.json(await browserPdfCommand(command, actor), { headers });
  } catch (error) { return documentError(error); }
}

export async function PUT(request: Request) {
  try {
    sameOrigin(request);
    const actor = await documentActor();
    const id = new URL(request.url).searchParams.get("id"), offset = request.headers.get("x-upload-offset");
    if (!uuid(id) || !offset || !/^\d{1,8}$/.test(offset) || request.headers.get("content-type") !== "application/pdf") {
      throw new DocumentHttpError(400, "Invalid PDF chunk.");
    }
    const bytes = await readDocumentBytes(request, MRF_INTAKE_CHUNK_SIZE);
    return Response.json(await transferBrowserPdf(id, actor, bytes, Number(offset)), { headers });
  } catch (error) { return documentError(error); }
}
