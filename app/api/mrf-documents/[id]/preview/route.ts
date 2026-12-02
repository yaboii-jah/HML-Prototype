import { readMrfFormPreview } from "@/src/server/documents/read-mrf-preview";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return readMrfFormPreview(request, (await params).id);
}
