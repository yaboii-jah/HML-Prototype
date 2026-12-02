import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readdir } from 'node:fs/promises';

let current = null;
let unavailable = false;
globalThis.__migrationSession = async () => { if (unavailable) throw Error('Database offline'); return current; };
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier === './session' && context.parentURL?.endsWith('/src/server/auth/unavailable.ts')) return { url: 'data:text/javascript,export const readSession=()=>globalThis.__migrationSession()', shortCircuit: true };
  if (specifier.includes('/server/drive') || specifier.includes('structured-extraction')) throw Error('Disabled route imported a provider');
  if (specifier.startsWith('@/')) return nextResolve(new URL('../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  return nextResolve(specifier, context);
} });
async function routes(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = directory + '/' + entry.name;
    if (entry.isDirectory()) files.push(...await routes(path));
    else if (entry.name === 'route.ts') files.push(path);
  }
  return files;
}
test('every disabled endpoint denies forged snapshots without reading bodies or importing providers', async () => {
  let bodyReads = 0;
  const request = { json() { bodyReads++; throw Error('Read forged snapshot'); }, formData() { bodyReads++; throw Error('Read upload'); } };
  for (const file of await routes('app/api')) {
    // These migrated endpoints have their own real-session authorization coverage.
    if (['app/api/foundation/view/route.ts', 'app/api/realtime/session/route.ts', 'app/api/mrf-documents/route.ts',
      'app/api/projects/[projectId]/drive-folder/route.ts', 'app/api/mrf-extraction/route.ts', 'app/api/mrf-browser-pdf/route.ts',
      'app/api/quotation-extraction/route.ts',
      'app/api/quotation-intake/route.ts', 'app/api/quotation-intake/uploads/[id]/route.ts',
      'app/api/monitoring/view/route.ts', 'app/api/monitoring/consumption.csv/route.ts',
      'app/api/mrf-documents/files/[id]/route.ts', 'app/api/mrf-documents/uploads/[id]/route.ts',
      'app/api/mrf-documents/[id]/preview/route.ts', // Covered by mrf-form-preview.test.mjs.
      'app/api/quotation-files/route.ts', 'app/api/quotation-files/[id]/route.ts',
      'app/api/quotation-files/uploads/[id]/route.ts', 'app/api/quotation-revisions/[id]/review/route.ts',
      'app/api/comparison-artifacts/[id]/route.ts', 'app/api/purchase-order-drafts/[id]/preview/route.ts',
      'app/api/approved-purchase-orders/[id]/route.ts'].includes(file)) continue;
    if (file.startsWith('app/api/payment-files/')) continue; // Covered by payment-file-routes and real-session payment acceptance.
    if (file.startsWith('app/api/delivery-files/')) continue; // Covered by delivery file route and real-session receiving checks.
    if (file.startsWith('app/api/transfer-files/')) continue; // Covered by real-session transfer receipt and evidence checks.
    const handlers = await import(new URL('../' + file, import.meta.url));
    for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
      if (typeof handlers[method] !== 'function') continue;
      current = null;
      assert.equal((await handlers[method](request)).status, 401, file + ' anonymous');
      current = { context: { roles: ['Administrator'] }, activeRole: 'Administrator' };
      assert.equal((await handlers[method](request)).status, 503, file + ' authenticated unavailable');
      unavailable = true;
      assert.equal((await handlers[method](request)).status, 503, file + ' failed authorization');
      unavailable = false;
    }
  }
  assert.equal(bodyReads, 0);
});
