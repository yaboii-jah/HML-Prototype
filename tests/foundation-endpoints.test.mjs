import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';

const userId = randomUUID(), sessionId = randomUUID();
const procurementRequest = randomUUID();
let current = null, down = false, renewals = 0;
const token = { access_token: 'test-token', expires_at: Math.floor(Date.now() / 1000) + 300 };
globalThis.__foundation = {
  readSession: async () => { if (down) throw Error('Unavailable'); return current; },
  cookieAuthClient: async () => ({ auth: {
    getSession: async () => ({ data: { session: token }, error: null }),
    refreshSession: async () => { renewals++; return { data: { session: { ...token, expires_at: Math.floor(Date.now()/1000)+300 } }, error: null }; },
    getClaims: async () => ({ data: { claims: { sub: userId, session_id: sessionId } }, error: null }),
  } }),
  projectDirectory: async () => ({ projects: [], history: [], role: current.activeRole }),
  quotationsView: async () => ({ request: null, suppliers: [], quotes: [], history: [], role: current.activeRole }),
  quotationActor: async () => ({ userId, sessionId, revision: '2', activeRole: current.activeRole }),
  purchasingView: async () => ({ quotations: { request: null }, role: current.activeRole }),
  purchasingDirectory: async () => [],
  procurementView: async id => id === procurementRequest ? {
    purchasing: { quotations: { request: { id } }, role: current.activeRole },
    transfers: null, lifecycle: null,
  } : null,
  paymentsView: async () => ({ role: current.activeRole, actorId: userId, records: [] }),
  transferView: async () => ({ records: [], sourcing: null }),
  inventoryView: async ({ mode, target }) => ({ mode, target: target ?? null, role: current.activeRole, found: false,
    projects: [], scopes: [], accounts: [], usage: [], movements: [] }),
  serviceRpc: async () => randomUUID(),
  supplierView: async () => ({ suppliers: [], history: [], role: current.activeRole }),
  requestView: async () => ({ requests: [], projects: [], role: current.activeRole }),
  projectDetail: async () => ({ project: null, history: [], role: current.activeRole }),
  accountDirectory: async () => ({ users: [], projects: [], pending: [], history: [], actorId: userId, emailEnabled: false }),
};
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  const exports = {
    '@/src/server/auth/session': ['readSession'],
    '@/src/server/auth/clients': ['cookieAuthClient'],
    '@/src/server/projects/projects': ['projectDirectory', 'projectDetail'],
    '@/src/server/quotations/drafts': ['quotationsView', 'quotationActor'],
    '@/src/server/purchasing/purchasing': ['purchasingView', 'purchasingDirectory'],
    '@/src/server/purchasing/procurement': ['procurementView'],
    '@/src/server/payments/payments': ['paymentsView'],
    '@/src/server/deliveries/deliveries': ['deliveriesView'],
    '@/src/server/transfers/transfers': ['transferView'],
    '@/src/server/inventory/inventory': ['inventoryView'],
    '@/src/server/auth/service-rpc': ['serviceRpc'],
    '@/src/server/suppliers/suppliers': ['supplierView'],
    '@/src/server/requests/drafts': ['requestView'],
    '@/src/server/accounts/accounts': ['accountDirectory'],
  }[specifier];
  if (exports) return { url: 'data:text/javascript,' + exports.map(name => `export const ${name}=(...args)=>globalThis.__foundation.${name}(...args);`).join(''), shortCircuit: true };
  if (specifier.startsWith('@/src/domain/')) return nextResolve(new URL('../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  return nextResolve(specifier, context);
} });
const { foundationResponse } = await import('../src/server/realtime/foundation.ts');
const request = (query = 'view=projects', headers = {}) => new Request('http://127.0.0.1:3000/api/foundation/view?' + query, { headers });
const signedIn = role => ({ sessionId, activeRole: role, context: { userId, displayName: 'Fixture', email: 'fixture@example.invalid', revision: '2', roles: [role], projectIds: [] } });
test('foundation reads distinguish missing sessions, temporary failures, roles and invalid targets', async () => {
  current = null;
  assert.equal((await foundationResponse(request())).status, 401);
  down = true;
  assert.equal((await foundationResponse(request())).status, 503);
  down = false; current = signedIn('Site Personnel');
  assert.equal((await foundationResponse(request('view=accounts'))).status, 403);
  assert.equal((await foundationResponse(request('view=suppliers'))).status, 403);
  assert.equal((await foundationResponse(request('view=purchasing&mrfId='+randomUUID()))).status, 403);
  assert.equal((await foundationResponse(request('view=purchaseOrders'))).status, 403);
  assert.equal((await foundationResponse(request('view=quotations&mrfId='+randomUUID()))).status, 403);
  const readOnly = await foundationResponse(request('view=procurement&mrfId='+procurementRequest));
  assert.equal(readOnly.status, 403);
  current = signedIn('Accounting');
  assert.equal((await foundationResponse(request('view=purchasing&mrfId=bad'))).status, 400);
  assert.equal((await foundationResponse(request('view=purchasing&mrfId='+randomUUID()))).status, 200);
  assert.equal((await foundationResponse(request('view=purchaseOrders'))).status, 200);
  const staffProcurement = await foundationResponse(request('view=procurement&mrfId='+procurementRequest));
  assert.equal(staffProcurement.status, 200);
  assert.deepEqual((await staffProcurement.json()).view.data, {
    purchasing: { quotations: { request: { id: procurementRequest } }, role: 'Accounting' },
    transfers: null, lifecycle: null,
  });
  assert.equal((await foundationResponse(request('view=quotations&mrfId=bad'))).status, 400);
  assert.equal((await foundationResponse(request('view=quotations&mrfId='+randomUUID()))).status, 200);
  assert.equal((await foundationResponse(request('view=suppliers&supplierId=invalid'))).status, 400);
  const suppliers = await foundationResponse(request('view=suppliers'));
  assert.equal(suppliers.status, 200);
  assert.match(suppliers.headers.get('cache-control'), /private, no-store/);
  current = signedIn('Procurement');
  assert.equal((await foundationResponse(request('view=procurement&mrfId=invalid'))).status, 400);
  assert.equal((await foundationResponse(request('view=procurement&mrfId='+randomUUID()))).status, 404);
  const procurement = await foundationResponse(request('view=procurement&mrfId='+procurementRequest));
  assert.match(procurement.headers.get('cache-control'), /private, no-store/);
  assert.equal((await procurement.json()).view.data.purchasing.quotations.request.id, procurementRequest);
  current = signedIn('Site Personnel');
  assert.equal((await foundationResponse(request('view=project&projectId=invalid'))).status, 400);
  assert.equal((await foundationResponse(request('view=unknown'))).status, 400);
  assert.equal((await foundationResponse(request('view=requests&requestId=invalid'))).status, 400);
  assert.equal((await foundationResponse(request('view=requests'))).status, 200);
  assert.equal((await foundationResponse(request('view=transfers&transferId=invalid'))).status, 400);
  assert.equal((await foundationResponse(request('view=transfers&transferId='+randomUUID()+'&mrfId='+randomUUID()))).status, 400);
  const transfers = await foundationResponse(request('view=transfers'));
  assert.equal(transfers.status, 200);
  assert.deepEqual((await transfers.json()).view.data, { records: [], sourcing: null });
  assert.equal((await foundationResponse(request('view=inventory&mode=material&projectId=invalid'))).status, 400);
  const inventory = await foundationResponse(request('view=inventory&mode=stock'));
  assert.equal(inventory.status, 200);
  assert.match(inventory.headers.get('cache-control'), /private, no-store/);
  assert.equal((await inventory.json()).view.kind, 'inventory');
  const missing = await foundationResponse(request('view=project&projectId=' + randomUUID()));
  assert.equal((await missing.json()).view.data.project, null);
  assert.equal((await foundationResponse(request('view=projects', { 'sec-fetch-site': 'cross-site' }))).status, 403);
  assert.equal((await foundationResponse(request('view=projects', { origin: 'https://attacker.invalid' }))).status, 403);
});
test('credential bootstrap is uncached, exact-session scoped and never returns renewal credentials', async () => {
  current = signedIn('Administrator');
  const response = await foundationResponse(request(), true);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  assert.equal(response.headers.get('vary'), 'Cookie');
  const body = await response.json();
  assert.equal(body.topic, `foundation:${userId}:2:${sessionId}`);
  assert.equal(body.accessToken, token.access_token);
  assert.equal(JSON.stringify(body).includes('refresh_token'), false);
  token.expires_at = Math.floor(Date.now()/1000) + 20;
  assert.equal((await foundationResponse(request(), true)).status, 200);
  assert.equal(renewals, 1, 'Near-expiry renewal stays on the server');
});
