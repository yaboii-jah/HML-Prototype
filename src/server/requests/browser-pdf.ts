import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { start } from "workflow/api";
import { record } from "@/src/domain/projects/projects";
import { uuid } from "@/src/domain/requests/drafts";
import { MAX_EXTRACTION_BYTES } from "@/src/domain/requests/extraction";
import { serviceRpc } from "@/src/server/auth/service-rpc";
import { documentActor, DocumentHttpError } from "@/src/server/documents/access";
import { InvalidSupportingPdf, validateSupportingPdf } from "@/src/server/documents/pdf-validation";
import { rowValue } from "@/src/server/documents/state";
import { MRF_INTAKE_CHUNK_SIZE } from "@/src/domain/requests/extraction";
import { mrfPdfCleanupWorkflow, mrfPdfExtractionWorkflow } from "@/src/server/workflows/mrf-browser-pdf";
import { mrfExtractionEnabled, mrfPdfSuggestions } from "./extraction";

type Actor = Awaited<ReturnType<typeof documentActor>>;
export const browserMrfExtractionConfigured = () => mrfExtractionEnabled()
  && Buffer.from(process.env.GOOGLE_DRIVE_UPLOAD_TOKEN_KEY || "", "base64").length === 32;
const worker = (target: string, action: string, leaseId?: string, patch?: unknown) =>
  serviceRpc("mrf_pdf_intake_worker", { target, action, lease_id: leaseId ?? null, patch: patch ?? null });

function chunkKey() {
  const key = Buffer.from(process.env.GOOGLE_DRIVE_UPLOAD_TOKEN_KEY || "", "base64");
  if (key.length !== 32) throw Error("PDF intake encryption is unavailable.");
  return Buffer.from(hkdfSync("sha256", key, "", "constructsync:mrf-pdf-chunks:v1", 32));
}

function encryptChunk(id: string, offset: number, bytes: Uint8Array) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", chunkKey(), iv);
  cipher.setAAD(Buffer.from(`${id}:${offset}`));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

function decryptChunk(id: string, offset: number, encoded: string) {
  const input = Buffer.from(encoded, "base64");
  if (input.length < 29 || input.length > MRF_INTAKE_CHUNK_SIZE + 28) throw Error("Invalid PDF chunk.");
  const decipher = createDecipheriv("aes-256-gcm", chunkKey(), input.subarray(0, 12));
  decipher.setAAD(Buffer.from(`${id}:${offset}`));
  decipher.setAuthTag(input.subarray(12, 28));
  return Buffer.concat([decipher.update(input.subarray(28)), decipher.final()]);
}

export async function browserPdfCommand(input: unknown, actor: Actor) {
  const raw = record(input);
  if (!raw || !["available", "begin", "status", "resume"].includes(String(raw.type))) throw new DocumentHttpError(400, "Invalid PDF extraction action.");
  const available = browserMrfExtractionConfigured();
  if (raw.type === "available" && !available) return { available: false };
  if (raw.type !== "available" && !uuid(raw.id)) throw new DocumentHttpError(400, "Select the supporting PDF again.");
  const command: Record<string, unknown> = { type: raw.type, id: raw.id, mrfId: raw.mrfId };
  if (raw.type === "begin") {
    if (!available) return { state: "disabled" };
    const { mrfId, version, name, size, sha256 } = raw;
    if (!uuid(mrfId) || typeof version !== "string" || !/^[1-9]\d{0,18}$/.test(version)
      || typeof name !== "string" || name.length < 5 || name.length > 240 || !/\.pdf$/i.test(name)
      || typeof size !== "number" || !Number.isInteger(size) || size < 5 || size > MAX_EXTRACTION_BYTES
      || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw new DocumentHttpError(400, "Choose one PDF up to 10 MB for extraction.");
    Object.assign(command, { version, name, size, sha256 });
  } else if (raw.type === "available" && !uuid(raw.mrfId)) throw new DocumentHttpError(400, "Open a saved MRF.");
  const response = rowValue(await serviceRpc("mrf_pdf_intake", { actor, command }));
  if (uuid(response.id) && response.schedule === true) {
    await start(mrfPdfCleanupWorkflow, [response.id]);
    await worker(response.id, "schedule");
  }
  if (uuid(response.id) && response.dispatch === true) await start(mrfPdfExtractionWorkflow, [response.id]).catch(() => {});
  return response;
}

export async function transferBrowserPdf(id: string, actor: Actor, bytes: Uint8Array, offset: number) {
  if (actor.activeRole !== "Site Personnel") throw new DocumentHttpError(403, "Assigned Site Personnel are required.");
  const result = rowValue(await serviceRpc("mrf_pdf_intake", {
    actor, command: { type: "append", id, offset, encrypted: encryptChunk(id, offset, bytes) },
  }));
  if (result.state === "stale") throw new DocumentHttpError(409, "The MRF changed. Select the current PDF again.");
  return result;
}

export async function extractBrowserPdf(id: string) {
  const job = record(await worker(id, "claim"));
  if (!job || !uuid(job.lease)) return;
  const lease = job.lease;
  const fail = (reason: string) => worker(id, "fail", lease, { reason });
  if (!mrfExtractionEnabled()) { await fail("provider"); return; }
  let bytes: Uint8Array, pages: number;
  try {
    const size = Number(job.size);
    if (!Number.isSafeInteger(size) || size < 5 || size > MAX_EXTRACTION_BYTES) { await fail("limit"); return; }
    const buffer = Buffer.alloc(size);
    for (let offset = 0; offset < size; offset += MRF_INTAKE_CHUNK_SIZE) {
      const chunk = record(await worker(id, "read", lease, { offset }));
      if (typeof chunk?.encrypted !== "string") { await fail("source"); return; }
      const plaintext = decryptChunk(id, offset, chunk.encrypted);
      if (plaintext.length !== Math.min(MRF_INTAKE_CHUNK_SIZE, size - offset)) { await fail("source"); return; }
      plaintext.copy(buffer, offset);
    }
    if (createHash("sha256").update(buffer).digest("hex") !== job.sha256) { await fail("source"); return; }
    bytes = buffer;
    pages = await validateSupportingPdf(bytes);
  } catch (error) {
    await fail(error instanceof InvalidSupportingPdf ? "source" : "provider");
    return;
  }
  if (!await worker(id, "check", lease)) return;
  const result = await mrfPdfSuggestions(bytes, pages);
  if ("reason" in result) { await fail(result.reason); return; }
  await worker(id, "complete", lease, result.proposal);
}

export async function cleanupBrowserPdf(id: string): Promise<string | null> {
  const job = record(await worker(id, "cleanup"));
  return typeof job?.retryAt === "string" ? job.retryAt : null;
}
