import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { QUOTATION_INTAKE_CHUNK_SIZE } from "@/src/domain/quotations/intake";

function secret() {
  return Buffer.from(process.env.GOOGLE_DRIVE_UPLOAD_TOKEN_KEY || "", "base64");
}

export function quotationIntakeEncryptionAvailable() {
  return secret().length === 32;
}

function key() {
  const material = secret();
  if (material.length !== 32) throw Error("Quotation intake encryption is unavailable.");
  return Buffer.from(hkdfSync("sha256", material, "", "constructsync:quotation-intake-chunks:v1", 32));
}

export function encryptQuotationChunk(fileId: string, offset: number, bytes: Uint8Array) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(`${fileId}:${offset}`));
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

export function decryptQuotationChunk(fileId: string, offset: number, encoded: string, size: number) {
  const input = Buffer.from(encoded, "base64");
  if (input.length !== size + 28 || size < 1 || size > QUOTATION_INTAKE_CHUNK_SIZE) throw Error("Invalid quotation chunk.");
  const decipher = createDecipheriv("aes-256-gcm", key(), input.subarray(0, 12));
  decipher.setAAD(Buffer.from(`${fileId}:${offset}`));
  decipher.setAuthTag(input.subarray(12, 28));
  return Buffer.concat([decipher.update(input.subarray(28)), decipher.final()]);
}
