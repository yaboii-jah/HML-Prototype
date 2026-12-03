import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

/** Real accounts and ordinary browser saves; disposable CI only. */
export async function checkRequestDrafts({ browser, second, client, login, logout, sql }) {
  const staff = [];
  for (let index = 0; index < 2; index++) {
    const email = `${randomUUID()}@example.invalid`, password = randomUUID();
    const created = await client.auth.admin.createUser({ email, password, email_confirm: true });
    assert.equal(created.error, null);
    const id = created.data.user.id;
    assert.equal((await client.from('profiles').insert({ user_id: id, display_name: `MRF Site ${index}`, is_active: true })).error, null);
    assert.equal((await client.from('role_grants').insert({ user_id: id, role: 'Site Personnel' })).error, null);
    staff.push({ id, email, password });
  }
  const project = randomUUID(), code = 'MRF-' + randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
  const scope = randomUUID();
  await sql(`insert into public.projects(id,name,location,document_code) values('${project}','MRF browser ${project}','CI','${code}');
    insert into public.project_budgets values('${project}',100);
    insert into public.scopes(id,project_id,name) values('${scope}','${project}','Structural Works');
    insert into public.scope_budgets values('${scope}',100);
    insert into public.project_assignments values('${staff[0].id}','${project}'),('${staff[1].id}','${project}');`);
  await login(browser, staff[0]);
  await browser.navigate('/requests/new');
  await browser.wait("return !!document.querySelector('select[name=projectId]')");
  await browser.run(`const el=document.querySelector('select[name=projectId]');el.value='${project}';el.dispatchEvent(new Event('change',{bubbles:true}));`);
  const save = 'button[form=mrf-draft-form]';
  const next = '.request-wizard-actions button.primary';
  await browser.wait("return !!document.querySelector('button[form=mrf-draft-form]:not(:disabled)')");
  const checkLayout = async (view, selector) => {
    try {
      for (const [width, height] of [[320, 640], [375, 812], [414, 896], [667, 375], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]]) {
        await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });
        const fits = await browser.run(`const page=document.querySelector(${JSON.stringify(selector)});
          return !!page?.checkVisibility() && page.getBoundingClientRect().right<=innerWidth+1
            && document.documentElement.scrollWidth<=innerWidth+1
            && [...document.querySelectorAll('.request-steps button')].every(button=>button.scrollWidth<=button.clientWidth+1);`);
        assert.equal(fits, true, `${view} fits a ${width} × ${height} viewport`);
      }
    } finally { await browser.call('Emulation.clearDeviceMetricsOverride'); }
  };
  await browser.click(next);
  await browser.wait("return document.activeElement?.id==='mrf-field-scopeId'");
  await browser.click(save);
  await browser.wait(`return location.pathname.endsWith('/edit') && new URLSearchParams(location.search).get('step')==='details' && document.querySelector('h1')?.textContent==='Edit ${code}-MRF-0001'`);
  await checkLayout('Request details', '.mrf-wizard-page');
  const id = await browser.run("return location.pathname.split('/').at(-2)");
  const intakeRequest = `credentials=>fetch('/api/mrf-browser-pdf',{method:'POST',credentials,headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'available',mrfId:'${id}'})})`;
  assert.equal(await browser.run(`return (await (await (${intakeRequest})('same-origin')).json()).available`), true);
  assert.equal(await browser.run(`return (await (${intakeRequest})('omit')).status`), 401);
  await browser.run(`const el=document.querySelector('#mrf-field-scopeId');el.value='${scope}';el.dispatchEvent(new Event('change',{bubbles:true}));`);
  await browser.fill('#mrf-field-requestDate', '2026-11-03');
  for (const key of ['requestedBy', 'approvedBy', 'purchaser', 'financeOfficer']) await browser.fill(`input[name=${key}]`, 'Printed ' + key);
  await browser.click(next);
  await browser.wait("return document.querySelector('#mrf-add-material')?.checkVisibility()");
  await checkLayout('Materials', '.mrf-wizard-page');
  await browser.click(next);
  await browser.wait("return document.activeElement?.id==='mrf-add-material'");
  await browser.run("[...document.querySelectorAll('button')].find(el=>el.textContent==='Add material').click()");
  await browser.wait("return !!document.querySelector('.record-dialog[open] .mrf-add-dialog input')");
  await checkLayout('Material editor', '.record-dialog[open]');
  await browser.fill('.record-dialog[open] input[name=material-name]', 'Cement');
  await browser.fill('.record-dialog[open] input[name=material-unit]', 'bag');
  await browser.run(`const submit = [...document.querySelectorAll('.record-dialog[open] button')]
    .find(button => button.textContent.trim() === 'Add material' && !button.disabled && button.checkVisibility());
    if (!submit) throw Error('Add material button unavailable in the open dialog');
    submit.click();`);
  await browser.click(save);
  await browser.wait(`const view=await (await fetch('/api/foundation/view?view=requests')).json();return JSON.stringify(view).includes('Cement') && document.querySelector('.request-steps [aria-current=step]')?.textContent.includes('Materials')`);
  await login(second, staff[1]);
  await second.navigate(`/requests/${id}/edit`);
  const editorReady = "return !!document.querySelector('button[form=mrf-draft-form]:not(:disabled)')";
  await second.wait(editorReady);
  await second.fill('input[name=sourceRef]', 'My preserved input');
  await browser.navigate(`/requests/${id}/edit`);
  await browser.wait(editorReady);
  await browser.fill('input[name=sourceRef]', 'Other saved input');
  await browser.click(save);
  await second.wait("return document.body.innerText.includes('Review saved changes')");
  assert.equal(await second.run("return document.querySelector('input[name=sourceRef]').value"), 'My preserved input');
  assert.match(await second.run('return document.body.innerText'), /Other saved input/);
  await second.run("[...document.querySelectorAll('button')].find(el=>el.textContent.includes('I reviewed the latest MRF')).click()");
  await second.click(save);
  await second.wait(`return location.pathname==='/requests/${id}/edit' && document.querySelector('button[form=mrf-draft-form]:not(:disabled)')?.textContent==='Save draft'`);
  await browser.navigate(`/requests/${id}`);
  await browser.wait("return document.body.innerText.includes('My preserved input')");
  assert.match(await browser.run('return document.body.innerText'), /My preserved input/);
  await checkLayout('Request detail', '.mrf-detail-page');
  for (const width of [1440, 375]) {
    await browser.call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 375 });
    await browser.run("document.querySelector('.mobile-scrim')?.click()");
    if (width === 375) await browser.wait("return !document.querySelector('.mobile-scrim') && document.querySelector('.side-nav').getBoundingClientRect().right<=1");
    const screenshot = await browser.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(`.verification/request-detail-${width}.png`, Buffer.from(screenshot.data, 'base64'));
  }
  await browser.call('Emulation.clearDeviceMetricsOverride');
  await browser.navigate(`/requests/${id}/edit?step=review`);
  await checkLayout('Review and submit', '.mrf-review-summary');
  await browser.navigate('/requests');
  await checkLayout('Material request register', '.mrf-register-page');
  await sql(`delete from public.project_assignments where user_id='${staff[1].id}' and project_id='${project}';`);
  assert.equal(await second.run("return (await fetch('/api/foundation/view?view=requests')).status"), 401);
  await logout(browser);
  // The second session is now invalid. Its browser is reclaimed by the caller.
  console.log('Shared MRF creation, two-person editing, conflict preservation and immediate revocation denial passed.');
}
