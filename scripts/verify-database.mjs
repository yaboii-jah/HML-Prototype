import { checkSupplierRaces } from './check-supplier-races.mjs';
import { checkQuotationRaces } from './check-quotation-races.mjs';
import { checkQuotationFinalizationRaces } from './check-quotation-finalization-races.mjs';
import { checkRequestRaces } from './check-request-races.mjs';
import { checkDemandRaces } from './check-demand-races.mjs';
import { checkStockRaces } from './check-stock-races.mjs';
import { checkPurchasingRaces } from './check-purchasing-races.mjs';
import { accountingCheckSql } from './helpers/accounting-check.mjs';
import { checkAccountingRaces } from './check-accounting-races.mjs';
import { issuanceCheckSql } from './helpers/issuance-check.mjs';
import { checkIssuanceRaces } from './check-issuance-races.mjs';
import { checkPaymentRaces } from './check-payment-races.mjs';
import { checkDeliveryRaces } from './check-delivery-races.mjs';
import { checkTransferRaces } from './check-transfer-races.mjs';
import { transferCheckSql } from './helpers/transfer-check.mjs';
import { transferTripCheckSql } from './helpers/transfer-trip-check.mjs';
import { checkTransferTripRaces } from './check-transfer-trip-races.mjs';
import { transferReceivingCheckSql } from './helpers/transfer-receiving-check.mjs';
import { checkTransferReceivingRaces } from './check-transfer-receiving-races.mjs';
import { inventoryCheckSql } from './helpers/inventory-check.mjs';
import { monitoringCheckSql } from './helpers/monitoring-check.mjs';
import { operationalAcceptanceSql } from './helpers/operational-acceptance-check.mjs';
import { checkOperationalAcceptanceRaces } from './check-operational-acceptance-races.mjs';
import { checkInventoryRaces } from './check-inventory-races.mjs';
import { retainedStateQuery } from './helpers/staging-snapshot.mjs';
import { checkDocumentRaces } from './check-document-races.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile, cp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { supabase } from './helpers/supabase-cli.mjs';
import { requireLoopback } from './helpers/supabase-target.mjs';
import { migrationHash } from './helpers/database-migrations.mjs';
import { generateDatabaseTypes, normalizeDatabaseTypes } from './helpers/database-types.mjs';
import { configureDisposableAuth } from './helpers/disposable-auth-config.mjs';
import { configureDisposableRealtime } from './helpers/disposable-realtime-config.mjs';
import { checkAuthFoundation } from './check-auth-foundation.mjs';
import { checkAccountRaces } from './check-account-races.mjs';
import { checkProjectRaces } from './check-project-races.mjs';
import { checkRealtimeFoundation } from './check-realtime-foundation.mjs';
import { checkRealtimeRaces } from './check-realtime-races.mjs';
import { verificationSource } from './helpers/verification-evidence.mjs';

if (process.env.GITHUB_ACTIONS !== 'true' || !/^\d+$/.test(process.env.GITHUB_RUN_ID ?? '') || process.platform !== 'linux') {
  throw new Error('verify:db runs on disposable GitHub Linux runners. Use db:staging:check for scoped hosted checks.');
}

const project = `constructsync-ci-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`;
const network = `${project}-network`;
const workdir = resolve('.verification/database-workdir');
const database = `supabase_db_${project}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SUPABASE_|NEXT_PUBLIC_SUPABASE_)/.test(key)));
const cli = (args, options = {}) => supabase([...args, '--workdir', workdir], { environment, ...options });

function command(binary, args, input) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(binary, args, { windowsHide: true, env: environment, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    let diagnostics = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { diagnostics += chunk; });
    child.on('error', reject);
    child.on('close', code => resolveResult({ code, output, diagnostics }));
    child.stdin.end(input);
  });
}
async function sql(query, { allowFailure = false, user = 'postgres' } = {}) {
  const result = await command('docker', ['exec', '-i', database, 'psql', '-U', user, '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], query);
  if (!allowFailure && result.code !== 0) throw new Error(`Database verification failed: ${result.diagnostics}`);
  return result;
}

const migrationNames = (await readdir('supabase/migrations')).filter(name => name.endsWith('.sql')).sort();
const files = [];
for (const name of migrationNames) files.push({ name, sql: await readFile(`supabase/migrations/${name}`, 'utf8') });
const verifiedMigrationHash = migrationHash(files);
let networkCreated = false;
let passed = false;
let typeMatch = false;
const source = await verificationSource();
const checks = [];
await mkdir('.verification', { recursive: true });
await writeFile('.verification/database-ci.json', JSON.stringify({ ...source, passed: false, complete: false, checks }));
await mkdir(`${workdir}/supabase`, { recursive: true });
await writeFile(`${workdir}/supabase/config.toml`, (await readFile('supabase/config.toml', 'utf8'))
  .replace('project_id = "constructsync-ci"', `project_id = "${project}"`)
  .replaceAll('http://127.0.0.1:3000', 'http://127.0.0.1:3198')
  .replace('email_sent = 2', 'email_sent = 200')
  .replace('sign_in_sign_ups = 30', 'sign_in_sign_ups = 200'));
await cp('supabase/migrations', `${workdir}/supabase/migrations`, { recursive: true });
await cp('supabase/templates', `${workdir}/supabase/templates`, { recursive: true });

try {
  const networkResult = await command('docker', ['network', 'create', '--driver', 'bridge', '--opt', 'com.docker.network.bridge.host_binding_ipv4=127.0.0.1', network]);
  assert.equal(networkResult.code, 0, 'Create isolated loopback Docker network');
  networkCreated = true;
  console.log('Starting disposable Supabase and replaying foundation migrations.');
  await cli(['start', '--network-id', network, '--exclude', 'storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor'], { capture: true });
  await configureDisposableAuth(project, network);
  // Only the named disposable tenant is changed, through its cache-aware API.
  const tenants = (await sql("select external_id from _realtime.tenants;", { user: 'supabase_admin' })).output.trim().split('\n');
  assert.equal(tenants.length, 1, 'One owned disposable Realtime tenant');
  await configureDisposableRealtime(project, network, tenants[0]);
  assert.equal((await sql("select bool_and(private_only) from _realtime.tenants;", { user: 'supabase_admin' })).output.trim(), 't');
  console.log('Checking SQL constraints, permissions and session revocation.');
  const retained = JSON.parse((await sql(retainedStateQuery())).output.trim());
  assert.ok(Object.keys(retained.records).length > 50, 'Full snapshot crosses the former function-argument limit');
  for (const name of ['stockAccounts', 'stockMovements', 'stockReservations', 'stockOperations', 'stockEvents']) {
    assert.equal(retained.records[name].count, 0, 'Snapshot includes empty new stock table: ' + name);
  }
  for (const name of ['poSendPreparations', 'poSendCancellations', 'poIssuances', 'poIssuanceCorrections', 'issuanceOperations']) {
    assert.equal(retained.records[name].count, 0, 'Snapshot includes empty new issuance table: ' + name);
  }
  for (const name of ['transferReceipts','transferReceiptVersions','transferReceiptFiles']) {
    assert.equal(retained.records[name].count,0,'Snapshot includes empty new transfer receipt table: '+name);
  }
  checks.push('retained-snapshot-sql');
  await sql(await readFile('supabase/checks/staging.sql', 'utf8'));
  await sql(await readFile('supabase/checks/sessions.sql', 'utf8'));
  await sql(await readFile('supabase/checks/accounts.sql', 'utf8'));
  await sql(await readFile('supabase/checks/projects.sql', 'utf8'));
  await sql(await readFile('supabase/checks/realtime.sql', 'utf8'));
  await sql(await readFile('supabase/checks/requests.sql', 'utf8'));
  await sql(await readFile('supabase/checks/documents.sql', 'utf8'));
  await sql(await readFile('supabase/checks/mrf-review.sql', 'utf8'));
  await sql(await readFile('supabase/checks/mrf-extraction.sql', 'utf8'));
  checks.push('mrf-extraction-sql');
  await sql(await readFile('supabase/checks/suppliers.sql', 'utf8'));
  await sql(await readFile('supabase/checks/quotations.sql', 'utf8'));
  await sql(await readFile('supabase/checks/quotation-finalization.sql', 'utf8'));
  await sql(await readFile('supabase/checks/demand.sql', 'utf8'));
  checks.push('demand-sql');
  await sql(await readFile('supabase/checks/stock.sql', 'utf8'));
  await sql(await readFile('supabase/checks/purchasing.sql', 'utf8'));
  await sql(await accountingCheckSql());
  checks.push('accounting-sql');
  await sql(await issuanceCheckSql());
  checks.push('issuance-sql');
  const { paymentCheckSql } = await import('./helpers/payment-check.mjs');
  await sql(await paymentCheckSql());
  checks.push('payment-sql');
  const { deliveryCheckSql } = await import('./helpers/delivery-check.mjs');
  await sql(await deliveryCheckSql());
  checks.push('delivery-sql');
  await sql(await transferCheckSql());
  checks.push('transfer-approval-sql');
  await sql(await transferTripCheckSql());
  checks.push('transfer-trip-sql');
  await sql(await transferReceivingCheckSql());
  checks.push('transfer-receiving-sql');
  await sql(await inventoryCheckSql());
  checks.push('inventory-usage-sql');
  await sql(await monitoringCheckSql());
  checks.push('operational-monitoring-sql');
  await sql(await operationalAcceptanceSql());
  checks.push('operational-acceptance-sql');
  checks.push('purchasing-sql');
  checks.push('stock-sql');
  checks.push('quotation-finalization-sql');
  checks.push('quotation-sql');
  checks.push('supplier-sql');
  checks.push('rollback-sql', 'request-sql', 'document-sql', 'mrf-review-sql');

  // Hold the parent lock in one connection; the second must observe committed allocation.
  const projectId = randomUUID();
  const scopeA = randomUUID();
  const scopeB = randomUUID();
  await sql(`insert into public.projects(id,name) values ('${projectId}','Concurrency ${projectId}');
    insert into public.project_budgets values ('${projectId}',100);
    insert into public.scopes(id,project_id,name) values ('${scopeA}','${projectId}','A'),('${scopeB}','${projectId}','B');`);
  try {
    for (const isolation of ['read committed', 'repeatable read']) {
      const connection = spawn('docker', ['exec', '-i', database, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], {
        env: environment, stdio: ['pipe', 'pipe', 'pipe'],
      });
      let firstOutput = '';
      let firstError = '';
      connection.stdout.on('data', chunk => { firstOutput += chunk; });
      connection.stderr.on('data', chunk => { firstError += chunk; });
      const first = new Promise((resolveFirst, reject) => {
        connection.on('error', reject);
        connection.on('close', code => resolveFirst({ code, diagnostics: firstError }));
      });
      connection.stdin.write(`begin isolation level ${isolation}; insert into public.scope_budgets values ('${scopeA}',70); select 'parent-ready';\n`);
      const secondName = `allocation-${randomUUID()}`;
      let second;
      try {
        for (let attempt = 0; attempt < 200 && !firstOutput.includes('parent-ready'); attempt++) {
          await new Promise(resolveDelay => setTimeout(resolveDelay, 25));
        }
        assert.ok(firstOutput.includes('parent-ready'), 'First transaction inserted while holding parent lock');
        second = sql(`set application_name='${secondName}'; begin isolation level ${isolation}; insert into public.scope_budgets values ('${scopeB}',70); commit;`, { allowFailure: true });
        let blocked = false;
        for (let attempt = 0; attempt < 60 && !blocked; attempt++) {
          const probe = await sql(`select exists(select 1 from pg_stat_activity where application_name='${secondName}' and wait_event_type='Lock');`);
          blocked = probe.output.trim() === 't';
          if (!blocked) await new Promise(resolveDelay => setTimeout(resolveDelay, 25));
        }
        assert.ok(blocked, 'Second allocation demonstrably waits for the first transaction');
        connection.stdin.end('commit;\n');
      } catch (error) {
        connection.stdin.end('rollback;\n');
        await Promise.allSettled([first, second]);
        throw error;
      }
      const [one, two] = await Promise.all([first, second]);
      assert.equal(one.code, 0);
      assert.notEqual(two.code, 0, `Competing ${isolation} allocations cannot both succeed`);
      assert.match(two.diagnostics, /exceed project budget|could not serialize/);
      assert.equal((await sql(`select sum(amount) from public.scope_budgets where scope_id in ('${scopeA}','${scopeB}');`)).output.trim(), '70');
      await sql(`delete from public.scope_budgets where scope_id in ('${scopeA}','${scopeB}');`);
    }
  } finally {
    await sql(`delete from public.projects where id='${projectId}';`);
  }

  // Exercise real Auth JWTs and direct PostgREST requests, beyond SQL role simulation.
  const status = JSON.parse((await cli(['status', '--output', 'json'], { capture: true })).output);
  const api = requireLoopback(status.API_URL ?? status.api_url).origin;
  requireLoopback(status.DB_URL ?? status.db_url);
  const anon = status.ANON_KEY ?? status.anon_key;
  const secret = status.SERVICE_ROLE_KEY ?? status.service_role_key;
  assert.ok(anon && secret, 'Disposable API credentials available');
  let authReady = false;
  for (let attempt = 0; attempt < 100 && !authReady; attempt++) {
    try { authReady = (await fetch(api + '/auth/v1/health', { signal: AbortSignal.timeout(2000) })).ok; } catch {}
    if (!authReady) await new Promise(done => setTimeout(done, 100));
  }
  assert.ok(authReady, 'Reconfigured disposable Auth is ready');
  const created = [];
  const testProject = randomUUID();
  const request = (path, { token = anon, ...options } = {}) => fetch(`${api}${path}`, {
    signal: AbortSignal.timeout(15000), ...options, headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers },
  });
  const admin = (path, options = {}) => request(path, { ...options, token: secret, headers: { apikey: secret } });
  try {
    await sql(`insert into public.projects(id,name) values ('${testProject}','HTTP ${testProject}'); insert into public.project_budgets values ('${testProject}',100);`);
    const signup = await request('/auth/v1/signup', { method: 'POST', body: JSON.stringify({ email: `${randomUUID()}@example.com`, password: randomUUID() }) });
    assert.ok(signup.status >= 400, 'Public signup is disabled');
    assert.equal((await signup.json()).error_code, 'signup_disabled', 'Signup fails because registration is disabled');
    const anonymousSignup = await request('/auth/v1/signup', { method: 'POST', body: '{}' });
    assert.ok(anonymousSignup.status >= 400, 'Anonymous signup is disabled');
    for (const role of ['Project Manager', 'Site Personnel']) {
      const email = `${randomUUID()}@example.com`;
      const password = randomUUID();
      const response = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { role: 'Administrator' } }) });
      assert.equal(response.status, 200, 'Create synthetic Auth identity');
      const user = await response.json();
      assert.match(user.id, /^[\da-f-]{36}$/i);
      created.push(user.id);
      const login = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) });
      if (login.status !== 200) {
        const failure = await login.json();
        throw new Error(`Synthetic Auth sign-in failed (${login.status}, ${failure.error_code ?? failure.code ?? 'unknown'}).`);
      }
      const session = await login.json();
      const claims = JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url').toString());
      assert.match(claims.session_id, /^[\da-f-]{36}$/i);
      const before = await request(`/rest/v1/projects?id=eq.${testProject}`, { token: session.access_token });
      assert.equal(before.status, 200);
      assert.deepEqual(await before.json(), [], 'Auth identity without app grants has no access');
      await sql(`insert into public.profiles(user_id,display_name,is_active) values ('${user.id}','HTTP fixture',true);
        insert into public.role_grants values ('${user.id}','${role}');
        ${role === 'Site Personnel' ? `insert into public.project_assignments values ('${user.id}','${testProject}');` : ''}
        insert into private.session_bindings(session_id,user_id,access_revision)
        select '${claims.session_id}',user_id,access_revision from public.profiles where user_id='${user.id}';`);
      const records = await request(`/rest/v1/projects?id=eq.${testProject}`, { token: session.access_token });
      assert.equal(records.status, 200);
      assert.equal((await records.json()).length, 1, 'Current grants and bound session permit project metadata');
      const budgets = await request(`/rest/v1/project_budgets?project_id=eq.${testProject}`, { token: session.access_token });
      assert.equal(budgets.status, 200);
      assert.equal((await budgets.json()).length, role === 'Site Personnel' ? 0 : 1, 'Budget confidentiality via direct API');
      if (role === 'Site Personnel') {
        const embedded = await request(`/rest/v1/projects?select=id,project_budgets(amount)&id=eq.${testProject}`, { token: session.access_token });
        assert.equal(embedded.status, 200);
        const [row] = await embedded.json();
        assert.ok(row);
        assert.ok(row.project_budgets === null || (Array.isArray(row.project_budgets) && row.project_budgets.length === 0), 'Embedded API relation preserves budget confidentiality');
      }
      const forgedWrite = await request('/rest/v1/projects', { token: session.access_token, method: 'POST', body: JSON.stringify({ name: 'Forged browser project' }) });
      assert.ok(forgedWrite.status >= 400);
      await sql(`update public.profiles set is_active=false where user_id='${user.id}';`);
      const revoked = await request(`/rest/v1/projects?id=eq.${testProject}`, { token: session.access_token });
      assert.equal(revoked.status, 200);
      assert.deepEqual(await revoked.json(), [], 'Deactivation rejects an existing signed JWT');
      const refreshed = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: session.refresh_token }) });
      assert.equal(refreshed.status, 200);
      const refreshedSession = await refreshed.json();
      const afterRefresh = await request(`/rest/v1/projects?id=eq.${testProject}`, { token: refreshedSession.access_token });
      assert.deepEqual(await afterRefresh.json(), [], 'JWT refresh cannot renew invalidated access');
    }
    const anonymous = await request(`/rest/v1/projects?id=eq.${testProject}`);
    assert.ok(anonymous.status >= 400, 'Anonymous API read rejected');
  } finally {
    for (const id of created) {
      await sql(`delete from public.profiles where user_id='${id}';`);
      const response = await admin(`/auth/v1/admin/users/${id}`, { method: 'DELETE' });
      assert.ok(response.ok, 'Remove only run-owned Auth users');
    }
    await sql(`delete from public.projects where id='${testProject}';`);
  }
  console.log('SQL, concurrent allocation and real Auth/Data API checks passed.');
  checks.push('constraints-auth-data-api');
  const generated = await generateDatabaseTypes(async query => {
    const statement = query.trim().replace(/;$/, '');
    const result = await sql(`select coalesce(json_agg(row_to_json(typegen_rows)), '[]'::json) from (${statement}) typegen_rows;`);
    return JSON.parse(result.output.trim());
  });
  assert.ok(generated.includes('export type Database ='), 'Generated database types returned');
  await writeFile('.verification/database.types.ts', generated);
  let expected = '';
  try { expected = await readFile('src/server/database/database.types.ts', 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  typeMatch = generated === normalizeDatabaseTypes(expected);
  if (typeMatch) checks.push('types');
  const quotationFixture = await checkAuthFoundation({ api, anon, secret,
    mailpit: requireLoopback(status.INBUCKET_URL ?? status.MAILPIT_URL ?? status.inbucket_url).origin,
    sql, environment });
  checks.push('auth-browser-email');
  await checkDemandRaces({ sql, database, environment });
  checks.push('demand-races');
  await checkStockRaces({ sql, database, environment });
  checks.push('stock-races');
  await checkPurchasingRaces({ sql, database, environment });
  checks.push('purchasing-races');
  await checkAccountingRaces({ sql, database, environment });
  checks.push('accounting-races');
  await checkIssuanceRaces({ sql, database, environment });
  checks.push('issuance-races');
  await checkPaymentRaces({ sql, database, environment });
  checks.push('payment-races');
  await checkDeliveryRaces({ sql, database, environment });
  checks.push('delivery-races');
  await checkTransferRaces({ sql, database, environment });
  checks.push('transfer-approval-races');
  await checkOperationalAcceptanceRaces({ sql, database, environment });
  checks.push('operational-acceptance-races');
  await checkTransferTripRaces({ sql, database, environment });
  checks.push('transfer-trip-races');
  await checkTransferReceivingRaces({ sql, database, environment });
  checks.push('transfer-receiving-races');
  await checkInventoryRaces({ sql,database,environment });
  checks.push('inventory-usage-races');
  await checkQuotationFinalizationRaces({ sql, database, environment, fixture: quotationFixture.financial });
  checks.push('quotation-finalization-races');
  await checkQuotationRaces({ sql, database, environment, fixture: quotationFixture });
  checks.push('quotation-races');
  await checkSupplierRaces({ sql, database, environment });
  checks.push('supplier-races');
  await checkProjectRaces({ sql, database, environment });
  checks.push('project-races');
  await checkRequestRaces({ sql, database, environment });
  await sql(`begin; ${await readFile('scripts/helpers/mrf-draft-pdf-check.sql', 'utf8')} rollback;`);
  checks.push('request-races');
  await checkDocumentRaces({ sql, database, environment });
  checks.push('document-races');
  await checkAccountRaces({ sql, database, environment });
  checks.push('account-races');
  await checkRealtimeFoundation({ api, anon, secret, sql });
  checks.push('realtime-protocol');
  await checkRealtimeRaces({ sql, database, environment });
  checks.push('realtime-races');
  passed = typeMatch;
} finally {
  try {
    // Keep the owned Realtime service's own view of a failed run for diagnosis.
    const service = await command('docker', ['logs', '--tail', '300', `supabase_realtime_${project}`]);
    await writeFile('.verification/realtime-service.log', (service.output ?? '') + (service.diagnostics ?? ''));
  } catch (error) { console.log('Realtime service log unavailable: ' + error.message); }
  try { await cli(['stop', '--project-id', project, '--no-backup'], { capture: true }); }
  finally {
    if (networkCreated) assert.equal((await command('docker', ['network', 'rm', network])).code, 0, 'Remove only run-owned Docker network');
  }
  await writeFile('.verification/database-ci.json', JSON.stringify({ ...source, at: new Date().toISOString(),
    passed, complete: passed, cleaned: true, checks, typeMatch, migrationHash: verifiedMigrationHash,
    runUrl: `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` }, null, 2));
}
assert.ok(typeMatch, 'Commit the generated database.types.ts artifact, then rerun CI to verify type consistency.');
console.log('Database verification and generated type consistency passed.');
