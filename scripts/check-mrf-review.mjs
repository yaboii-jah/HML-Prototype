import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Actual application actions -> checked Postgres -> Workflow -> fake Drive. */
export async function checkMrfReview({ browser, second, client, login, logout, sql, base, drive, staff, manager, bytes }) {
  const ok = result => { assert.equal(result.error, null); return result.data; };
  const actor = async b => {
    const data = await b.run("return await (await fetch('/api/realtime/session')).json()");
    return { userId: data.session.userId, revision: data.session.revision, activeRole: data.session.activeRole, sessionId: data.sessionId };
  };
  const until = async (check, label) => {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) { if (await check()) return; await delay(150); }
    throw Error('MRF review timed out: ' + label);
  };
  const click = async (b, label) => {
    await b.wait(`return [...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`);
    return b.run(`const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!button||button.disabled)throw Error('Unavailable action: '+${JSON.stringify(label)});button.click();`);
  };
  const fill = async (b, selector, value) => {
    await b.wait(`return !!document.querySelector(${JSON.stringify(selector)})&&!document.querySelector(${JSON.stringify(selector)}).matches(':disabled')`);
    await b.fill(selector, value);
  };
  const current = id => sql(`select private.request_snapshot('${id}');`).then(result => JSON.parse(result.output.trim()));
  const managerActor = await actor(second), operation = randomUUID();
  const project = ok(await client.rpc('project_command', { actor: managerActor, command: { type: 'createProject', requestId: operation, name: 'Review runtime ' + operation, location: 'Frozen review location', code: 'R-' + operation.slice(0,8).toUpperCase(), budget: '100' } })).projectId;
  const scope = randomUUID();
  await sql(`insert into public.scopes(id,project_id,name) values('${scope}','${project}','Structural Works');insert into public.scope_budgets values('${scope}',100);`);
  for (const account of staff) ok(await client.from('project_assignments').insert({ user_id: account.id, project_id: project }));
  await second.navigate('/projects/' + project);
  await second.wait("return document.body.innerText.includes('Current destination:')");
  const mapping = JSON.parse((await sql(`select to_jsonb(f) from private.project_document_folders f where project_id='${project}' and current;`)).output.trim());
  await logout(second); await login(second, staff[1]); await login(browser, staff[0]);
  const siteActor = await actor(second);
  const form = { scopeId: scope, requestDate: '2026-11-03', sourceRef: '', requestedBy: 'Printed requester', approvedBy: 'Printed approver', purchaser: 'Printed buyer', financeOfficer: 'Printed finance', specialInstructions: '',
    items: [{ id: randomUUID(), name: 'Exact material', quantity: '12.125', unit: 'pc', neededDate: '2026-11-04', location: 'Site', purpose: 'Fixture installation', remarks: 'Keep dry on site' }] };
  const mrf = ok(await client.rpc('request_command', { actor: siteActor, command: { type: 'createDraft', requestId: randomUUID(), projectId: project, draft: form } })).record.id;
  await browser.navigate(`/requests/${mrf}/edit`); await second.navigate(`/requests/${mrf}/edit`);
  await fill(browser, 'input[name=sourceRef]', 'Preserved across submission');
  await second.wait("return document.querySelector('.mrf-documents input[type=file]')?.checkVisibility()");
  await second.run(`const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob('${bytes.toString('base64')}'),c=>c.charCodeAt(0))],'review.pdf',{type:'application/pdf'}));const input=document.querySelector('.mrf-documents input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));`);
  await click(second, 'Next');
  await second.wait("return document.querySelector('[aria-current=step]')?.textContent.includes('Materials')");
  await second.click('.request-wizard-actions button.primary');
  await second.wait("return [...document.querySelectorAll('button')].some(b=>b.textContent==='Save and submit'&&!b.disabled)");
  await click(second, 'Save and submit');
  await browser.wait("return document.querySelector('input[name=sourceRef]')?.closest('fieldset').disabled&&document.body.innerText.includes('This request is locked')");
  assert.equal(await browser.run("return document.querySelector('input[name=sourceRef]').value"), 'Preserved across submission');
  await logout(second); await login(second, manager); await second.navigate('/requests');
  await second.wait(`return !!document.querySelector('.mrf-register-page a[href="/requests/${mrf}"]')`);
  assert.deepEqual(await second.run("return [...document.querySelectorAll('.mrf-register-page th')].map(cell=>cell.textContent)"), ['MRF / material', 'Project', 'Earliest needed', 'Status', 'Updated']);
  assert.equal(await second.run(`return !!document.querySelector('.mrf-register-page a[href="/requests/${mrf}"]').closest('tr').querySelector('.badge')&&!document.querySelector('.mrf-register-page a[href="/requests/new"]')`), true);
  await second.navigate(`/requests/${mrf}`);
  await second.wait("return !!document.querySelector('.mrf-supporting-gallery')");
  await fill(second, '.mrf-review-panel .field textarea', 'Clarify the request');
  await click(second, 'Return for changes');
  await browser.wait("return document.body.innerText.includes('Returned')&&!document.querySelector('input[name=sourceRef]').closest('fieldset').disabled");
  await click(browser, 'I reviewed the latest MRF; keep my draft');
  await browser.click('.request-wizard-actions button.primary');
  await browser.click('.request-wizard-actions button.primary');
  await click(browser, 'I reviewed the current request');
  await click(browser, 'Save and submit');
  await browser.wait(`return location.pathname==='/requests/${mrf}'`);
  await second.wait("return document.body.innerText.includes('The request changed.')");
  await click(second, 'I reviewed the current request');
  // A genuine provider failure keeps approval committed and offers PM retry.
  drive.files.get(mapping.folder_id).trashed = true;
  const filePrefix = '/api/mrf-documents/files/';
  const reads = browser.watchRequests(filePrefix);
  await click(second, 'Approve MRF');
  await until(async () => (await current(mrf)).status === 'approved', 'approval committed');
  await second.wait("return document.body.innerText.includes('Retry approved archive')");
  assert.equal((await current(mrf)).procurementReady, false);
  await second.navigate(`/requests/${mrf}`);
  const preview = await second.run(`const response=await fetch('/api/mrf-documents/${mrf}/preview?version=${(await current(mrf)).version}');return {status:response.status,type:response.headers.get('content-type'),result:response.ok?new TextDecoder().decode((await response.arrayBuffer()).slice(0,5)):await response.text()};`);
  assert.deepEqual(preview, { status: 200, type: 'application/pdf', result: '%PDF-' });
  const previewCanvas = 'dialog[open] .pdfViewer canvas';
  const previewError = '.mrf-general-heading dialog[open] [role=alert]';
  for (let attempt = 0; attempt < 3; attempt++) {
    await click(second, 'Preview MRF form');
    await second.wait(`return !!document.querySelector('${previewCanvas}, ${previewError}')`);
    if (await second.run(`return !!document.querySelector('${previewCanvas}')`)) break;
    const stale = await second.run("return [...document.querySelectorAll('.mrf-general-heading dialog[open] button')].some(button=>button.textContent==='Refresh request')");
    if (!stale || attempt === 2) break;
    await click(second, 'Refresh request');
    await second.wait("return !document.querySelector('.mrf-general-heading dialog[open]')");
    // The dialog closes immediately, while the refreshed snapshot may still be in flight.
    await second.navigate(`/requests/${mrf}`);
  }
  assert.equal(await second.run(`return document.querySelector('${previewError}')?.textContent || null`), null);
  assert.equal(await second.run(`return !!document.querySelector('${previewCanvas}')`), true);
  await second.click('dialog[open] .record-modal-close');
  drive.files.get(mapping.folder_id).trashed = false;
  await click(second, 'Retry approved archive');
  await until(async () => (await current(mrf)).procurementReady, 'verified archive completion');
  const galleryVersion = '.mrf-document-version select';
  await browser.wait("return [...document.querySelectorAll('.mrf-document-version option')].some(option=>option.textContent==='Approved version 1')");
  const cookie = (await browser.call('Network.getAllCookies')).cookies.filter(c => c.domain === '127.0.0.1').map(c => `${c.name}=${c.value}`).join('; ');
  const files = JSON.parse((await sql(`select jsonb_agg(to_jsonb(f)||jsonb_build_object('providerId',case f.kind when 'form' then a.form_file_id else a.supporting_file_id end))
    from private.mrf_archive_files f join private.mrf_archive_snapshots s on s.id=f.snapshot_id
    join private.mrf_archives a on a.snapshot_id=s.id where s.request_id='${mrf}';`)).output.trim());
  assert.ok(files.every(file => !reads.includes(filePrefix + file.id)), 'Archive refresh does not open archived PDF bytes');
  await browser.run(`const select=document.querySelector(${JSON.stringify(galleryVersion)});select.value=[...select.options].find(option=>option.textContent==='Approved version 1').value;select.dispatchEvent(new Event('change',{bubbles:true}));`);
  await browser.wait("return document.querySelector('.mrf-document-version-meta')?.textContent.includes('Archive complete')");
  for (const file of files.toSorted((a, b) => Number(a.kind === 'supporting') - Number(b.kind === 'supporting'))) {
    const label = file.kind === 'form' ? 'Approved MRF' : 'Approved supporting PDF';
    await browser.wait(`return document.querySelector('.mrf-document-slide-caption strong')?.textContent===${JSON.stringify(label)}`);
    const download = await browser.run("return document.querySelector('.mrf-document-gallery-actions a[download]').getAttribute('href')");
    assert.equal(download, filePrefix + file.id + '?download=1');
    await browser.click('.mrf-supporting-open-desktop');
    await browser.wait("return Array.from(document.querySelectorAll('.mrf-documents dialog[open] [aria-busy=false] .pdfViewer canvas')).some(canvas=>canvas.checkVisibility()&&canvas.width>0)");
    assert.ok(reads.includes(filePrefix + file.id));
    await browser.click('.mrf-documents dialog[open] .record-modal-close');
    if (file.kind === 'form') await browser.click('.mrf-document-gallery-actions button:last-child');
    const provider = drive.files.get(file.providerId);
    const category = drive.files.get(provider.parents[0]);
    const requestFolder = drive.files.get(category.parents[0]);
    assert.equal(category.name, file.kind === 'form' ? 'MRF Form' : 'Supporting Documents');
    assert.equal(requestFolder.appProperties.hmlRequestId, mrf);
    assert.deepEqual(requestFolder.parents, [mapping.folder_id]);
    const response = await fetch(base + '/api/mrf-documents/files/' + file.id, { headers: { Cookie: cookie, Origin: base } });
    assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /private.*no-store/);
    const body = Buffer.from(await response.arrayBuffer()); assert.equal(body.length, file.size);
    const downloaded = await fetch(base + download, { headers: { Cookie: cookie, Origin: base } });
    assert.equal(downloaded.status, 200);
    assert.match(downloaded.headers.get('content-disposition'), /^attachment;/);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), body);
    if (file.kind === 'supporting') assert.equal(createHash('sha256').update(body).digest('hex'), createHash('sha256').update(bytes).digest('hex'));
    const range = await fetch(base + '/api/mrf-documents/files/' + file.id, { headers: { Cookie: cookie, Origin: base, Range: 'bytes=0-4' } });
    assert.equal(range.status, 206); assert.equal(await range.text(), '%PDF-');
  }
  await browser.run("const previous=document.querySelector('.mrf-document-gallery-actions button');previous.focus();previous.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));");
  await browser.wait("return document.querySelector('.mrf-document-slide-caption span')?.textContent==='1 of 2'");
  await browser.call('Emulation.setDeviceMetricsOverride', { width: 375, height: 1000, deviceScaleFactor: 1, mobile: true });
  try {
    await browser.run("const slide=document.querySelector('.mrf-document-swipe');for(const [type,x] of [['touchstart',230],['touchend',130]]){const touch=new Touch({identifier:1,target:slide,clientX:x,clientY:100});slide.dispatchEvent(new TouchEvent(type,{bubbles:true,touches:type==='touchstart'?[touch]:[],changedTouches:[touch]}));}");
    await browser.wait("return document.querySelector('.mrf-document-slide-caption span')?.textContent==='2 of 2'");
    assert.equal(await browser.run("const link=document.querySelector('.mrf-supporting-open-mobile');return link.checkVisibility()&&link.target==='_blank'"),true);
  } finally {
    await browser.call('Emulation.clearDeviceMetricsOverride');
  }
  assert.ok(reads.every(url => !url.includes('download=1')), 'Archived PDF previews do not download');
  browser.stopWatchingRequests(filePrefix);
  const procurement = { email: randomUUID()+'@example.invalid', password: randomUUID() };
  procurement.id = ok(await client.auth.admin.createUser({ ...procurement, email_confirm: true })).user.id;
  ok(await client.from('profiles').insert({ user_id: procurement.id, display_name: 'Review Procurement', is_active: true }));
  ok(await client.from('role_grants').insert({ user_id: procurement.id, role: 'Procurement' }));
  await logout(second); await login(second, procurement); await second.navigate(`/requests/${mrf}`);
  await second.wait("return !!document.querySelector('.mrf-supporting-gallery')");
  await second.wait("const table=document.querySelector('[aria-label=\"Material lifecycle table\"]');return table?.querySelector('thead th:nth-child(3)')?.textContent==='Remaining demand'&&table.querySelector('tbody td:nth-child(3)')?.textContent==='12.125';");
  assert.equal(await second.run("return !document.querySelector('.mrf-procurement table')"), true, 'Procurement actions do not repeat the materials table');
  for (const page of [browser, second]) {
    assert.equal(await page.run("const goods=document.querySelector('.mrf-detail-materials');return goods?.textContent.includes('Keep dry on site')&&goods.textContent.includes('Fixture installation')&&!goods.querySelector('tbody button');"), true, 'Goods shows purpose and remarks without a material dialog');
  }
  assert.equal(await browser.run("return !!document.querySelector('.mrf-procurement')"), false, 'Site Personnel do not see Procurement sourcing actions');
  const sourcingLinks = [
    "stock", "review", "compare", "po",
  ].map(step => [`/requests/${mrf}/procurement?step=${step}`, `[data-procurement-panel="${step}"]:not([hidden])`]);
  for (const [href, destination] of sourcingLinks) {
    await second.click(`.mrf-procurement a[href="${href}"]`);
    await second.wait(`return location.pathname+location.search===${JSON.stringify(href)}&&!!document.querySelector(${JSON.stringify(destination)})`);
    await second.navigate(`/requests/${mrf}`);
    await second.wait("return !!document.querySelector('.mrf-supporting-gallery')");
  }
  await fill(second, '.mrf-review-panel .field textarea', 'Correct the requirement');
  await click(second, 'Open correction');
  await browser.wait("return document.body.innerText.includes('Full correction')");
  await second.wait("return document.querySelector('.mrf-procurement [role=status]')?.textContent.includes('paused until the correction')");
  assert.equal((await current(mrf)).procurementReady, false);
  await browser.navigate(`/requests/${mrf}/edit`);
  await fill(browser, 'input[name=sourceRef]', 'Corrected requirement');
  await browser.click('.request-wizard-actions button.primary');
  await browser.click('.request-wizard-actions button.primary');
  await click(browser, 'Save and submit');
  await browser.wait(`return location.pathname==='/requests/${mrf}'`);
  await logout(second); await login(second, manager); await second.navigate(`/requests/${mrf}`);
  await second.wait("return !!document.querySelector('.mrf-supporting-gallery')");
  assert.equal(await second.run("return [...document.querySelectorAll('button')].some(b=>b.textContent==='Reject MRF')"), false);
  await click(second, 'Approve MRF');
  await until(async () => (await current(mrf)).procurementReady, 'corrected archive completion');
  await browser.wait("return ['Approved version 2','Approved version 1'].every(label=>[...document.querySelectorAll('.mrf-document-version option')].some(option=>option.textContent===label))");
  assert.equal((await sql(`select count(*) from private.mrf_archive_files f join private.mrf_archive_snapshots s on s.id=f.snapshot_id where s.request_id='${mrf}';`)).output.trim(), '4');
  for (const width of [1440,375]) {
    await browser.call('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width===375 });
    await browser.run("document.querySelector('.mobile-scrim')?.click();document.querySelector('#mrf-review-heading').scrollIntoView()");
    if(width===375)await browser.wait("return !document.querySelector('.mobile-scrim')&&document.querySelector('.side-nav').getBoundingClientRect().right<=1");
    assert.equal(await browser.run('return document.documentElement.scrollWidth<=innerWidth'),true);
    const shot=await browser.call('Page.captureScreenshot',{format:'png'});await writeFile(`.verification/request-review-${width}.png`,Buffer.from(shot.data,'base64'));
  }
  await browser.call('Emulation.clearDeviceMetricsOverride');
  await logout(browser);
  console.log('Real submission/review actions, dirty collaborator locks, PM archive failure/retry, private approved PDFs and corrected versions passed.');
  return { mrf, project, staff, manager, bytes };
}
