import { sleep } from "workflow";

export async function mrfPdfExtractionWorkflow(id: string) {
  "use workflow";
  await extract(id);
}

export async function mrfPdfCleanupWorkflow(id: string) {
  "use workflow";
  let next = await cleanup(id);
  while (next) {
    await sleep(new Date(next));
    next = await cleanup(id);
  }
}

async function extract(id: string) {
  "use step";
  const { extractBrowserPdf } = await import("../requests/browser-pdf");
  await extractBrowserPdf(id);
}

async function cleanup(id: string) {
  "use step";
  const { cleanupBrowserPdf } = await import("../requests/browser-pdf");
  return cleanupBrowserPdf(id);
}
