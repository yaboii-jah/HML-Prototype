import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { emptyMrfDraft } from "../src/domain/requests/drafts.ts";
import { generateMrfPdf } from "../src/server/template-mrf-pdf.ts";
import { pageText } from "./helpers/pdf-text.mjs";

const id = randomUUID();
const actor = { activeRole: "Site Personnel" };
const draft = {
  ...emptyMrfDraft(),
  items: Array.from({ length: 17 }, () => ({
    id: randomUUID(), name: "Material", quantity: null, unit: "pc", neededDate: "", purpose: "", location: "", remarks: "",
  })),
};
const form = { draft, ref: "QA-MRF-0001", projectName: "Frozen project", projectLocation: "Frozen address", sourceName: "source.pdf" };
let session = actor;
let projection = form;
const calls = [];
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
class RpcError extends Error {
  constructor(code) { super(code); this.code = code; }
}
globalThis.__mrfPreviewTest = {
  DocumentHttpError: HttpError,
  ServiceCommandError: RpcError,
  privateDocumentRead(request) {
    if (request.headers.has("Origin")) throw new HttpError(403, "Open from the application.");
  },
  async documentActor() {
    if (!session) throw new HttpError(401, "Sign in to preview the MRF.");
    return session;
  },
  async serviceRpc(name, args) {
    calls.push({ name, args });
    if (projection instanceof Error) throw projection;
    return projection;
  },
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
    const names = {
      "./access": ["DocumentHttpError", "privateDocumentRead", "documentActor"],
      "@/src/server/auth/service-rpc": ["ServiceCommandError", "serviceRpc"],
    }[specifier];
    if (names) {
      return { url: "data:text/javascript," + encodeURIComponent(`export const { ${names.join(", ")} } = globalThis.__mrfPreviewTest;`), shortCircuit: true };
    }
    if (specifier.startsWith("@/")) return nextResolve(new URL("../" + specifier.slice(2) + ".ts", import.meta.url).href, context);
    return nextResolve(specifier, context);
  },
});
const { GET } = await import("../app/api/mrf-documents/[id]/preview/route.ts");
hooks.deregister();

const open = (query = "version=3&attachmentRevision=9", target = id, headers = {}) =>
  GET(new Request(`http://localhost/api/mrf-documents/${target}/preview?${query}`, { headers }), { params: Promise.resolve({ id: target }) });

test("MRF form preview checks origin, active session and version before reading", async () => {
  assert.equal((await open(undefined, id, { Origin: "https://elsewhere.invalid" })).status, 403);
  session = null;
  assert.equal((await open()).status, 401);
  session = actor;
  assert.equal((await open(undefined, "invalid")).status, 404);
  assert.equal((await open("version=0")).status, 400);
  assert.equal((await open("version=3&attachmentRevision=bad")).status, 400);
  assert.equal(calls.length, 0);
});

test("MRF form preview maps unavailable, stale and temporary results without cache or data leaks", async () => {
  for (const [result, status] of [[null, 404], [new RpcError("42501"), 403], [{ stale: true }, 409], [new RpcError("private-error"), 503]]) {
    projection = result;
    const response = await open();
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    assert.doesNotMatch(await response.text(), /private-error|Frozen project/);
  }
});

test("MRF form preview renders marked pages from saved data, including incomplete drafts", async () => {
  projection = form;
  const response = await open();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition"), /^inline;/);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.deepEqual(calls.at(-1), { name: "mrf_form_preview", args: {
    actor, target_request: id, expected_version: "3", expected_attachment_revision: "9",
  } });
  const bytes = await response.arrayBuffer();
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() > 1);
  for (const page of pdf.getPages()) {
    const text = pageText(pdf, page).map(part => part.text).join(" ");
    assert.match(text, /PREVIEW — NOT FOR ISSUE/);
    assert.match(text, /FROZEN PROJECT/);
    assert.match(text, /source\.pdf/);
    assert.doesNotMatch(text, /NULL/);
  }
  const official = await PDFDocument.load(await generateMrfPdf({ ...draft, items: [], ref: form.ref, documents: [] }, form.projectName));
  assert.doesNotMatch(pageText(official, official.getPage(0)).map(part => part.text).join(" "), /PREVIEW/);
});
