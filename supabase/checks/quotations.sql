-- Rollback-only checked-command fixture. Actual decoding/provider work is tested separately.
begin;
set local statement_timeout='45s';
do $$
declare
  site_id uuid:=gen_random_uuid(); pm_id uuid:=gen_random_uuid(); buyer_id uuid:=gen_random_uuid(); reader_id uuid:=gen_random_uuid();
  uid uuid; sid uuid; proof jsonb; actors jsonb:='{}'; site jsonb; manager jsonb; buyer jsonb; reader jsonb;
  project uuid:=gen_random_uuid(); scope uuid:=gen_random_uuid(); mapping uuid:=gen_random_uuid(); document uuid:=gen_random_uuid();
  mrf uuid; supplier uuid; quote uuid; other_quote uuid; archive uuid; job uuid; lease uuid; target_group uuid; fid uuid; retained_file uuid;
  form jsonb; body jsonb:='{}'; line jsonb:='{}'; saved jsonb; command jsonb; result jsonb; receipt jsonb; part jsonb; k text; v text; fv text; reader_role text;
  extraction_context jsonb; extraction_command jsonb; extraction_job uuid; extraction_lease uuid; extracted jsonb; source_ids uuid[];
  intake uuid; intake_quote uuid; intake_command jsonb; intake_files jsonb; intake_proposal jsonb;
begin
  insert into public.projects(id,name,location,document_code) values(project,'Quotation fixture '||project,'Site','QT-'||upper(substr(project::text,1,8)));
  insert into public.project_budgets values(project,100);
  insert into public.scopes(id,project_id,name) values(scope,project,'Structural Works');
  insert into public.scope_budgets values(scope,100);
  for uid in select unnest(array[site_id,pm_id,buyer_id,reader_id]) loop
    sid:=gen_random_uuid();
    insert into auth.users(id,email,is_anonymous,email_confirmed_at,encrypted_password) values(uid,uid||'@example.invalid',false,now(),'fixture');
    insert into public.profiles(user_id,display_name,is_active) values(uid,'Quotation fixture',true);
    insert into public.role_grants values(uid,case uid when pm_id then 'Project Manager' when buyer_id then 'Procurement' when reader_id then 'Accounting' else 'Site Personnel' end);
    if uid=site_id then insert into public.project_assignments values(uid,project); end if;
    insert into auth.sessions(id,user_id,created_at,updated_at) values(sid,uid,now(),now());
    proof:=private.login_preflight(uid||'@example.invalid'); perform private.bind_session(uid,sid,proof->>'revision',proof->>'credential');
    actors:=actors||jsonb_build_object(uid::text,jsonb_build_object('userId',uid,'sessionId',sid,'revision',proof->>'revision','activeRole',
      case uid when pm_id then 'Project Manager' when buyer_id then 'Procurement' when reader_id then 'Accounting' else 'Site Personnel' end));
  end loop;
  site:=actors->site_id::text; manager:=actors->pm_id::text; buyer:=actors->buyer_id::text; reader:=actors->reader_id::text;
  form:=jsonb_build_object('scopeId',scope,'requestDate','2026-11-04','sourceRef','','requestedBy','Site','approvedBy','PM','purchaser','Buyer','financeOfficer','Finance','specialInstructions','',
    'items',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','Cement','unit','bag','quantity','12.125','neededDate','2026-11-05','purpose','','location','Site','remarks','')));
  saved:=public.request_command(site,jsonb_build_object('type','createDraft','requestId',gen_random_uuid(),'projectId',project,'draft',form))->'record';
  mrf:=(saved->>'id')::uuid;
  insert into private.project_document_folders(id,project_id,folder_id,root_id,name) values(mapping,project,'quote-folder-'||project,'fixture-root','Fixture');
  insert into private.request_documents(id,request_id,folder_mapping_id,drive_file_id,name,size,sha256,uploader_id,uploader_name)
    values(document,mrf,mapping,'fixture-support-'||document,'support.pdf',10,repeat('a',64),site_id,'Original uploader');
  insert into private.request_document_state values(mrf,2,document);
  supplier:=(public.supplier_command(buyer,jsonb_build_object('type','createSupplier','requestId',gen_random_uuid(),'profile',jsonb_build_object(
    'name','Quotation supplier '||project,'address','','tin','','contactName','','email','','phone','','accreditationNote','')))->>'supplierId')::uuid;
  foreach k in array array['supplierName','address','tin','contactName','email','phone','ref','date','validUntil','currency','paymentTerms','deliveryTerms','availability','leadDays','notes','taxStatus','priceBasis','financialNotes','vatRate','printedSubtotal','printedTax','printedTotal'] loop
    body:=body||jsonb_build_object(k,'');
  end loop;
  body:=body||'{"lines":[],"adjustments":[]}';
  command:=jsonb_build_object('type','create','requestId',gen_random_uuid(),'mrfId',mrf,'supplierId',supplier,'body',body);
  begin perform public.quotation_command(buyer,command); raise exception 'Unapproved MRF accepted'; exception when check_violation then null; end;
  saved:=public.request_command(site,jsonb_build_object('type','submitMrf','requestId',gen_random_uuid(),'mrfId',mrf,'expectedVersion',saved->>'version','draft',form,'attachmentRevision','2'))->'record';
  saved:=public.request_command(manager,jsonb_build_object('type','reviewMrf','requestId',gen_random_uuid(),'mrfId',mrf,'expectedVersion',saved->>'version','submissionId',saved->>'submissionId','decision','approve'))->'record';
  select id into archive from private.mrf_archive_snapshots where request_id=mrf;
  select id into job from private.document_jobs where resource_id=archive and kind='archive';
  part:=public.document_worker(job,'claim'); lease:=(part->>'lease')::uuid;
  perform public.document_worker(job,'checkpoint',lease,jsonb_build_object('formFileId','quote-fixture-form','supportingFileId','quote-fixture-support','formSha256',repeat('b',64),'supportingSha256',repeat('a',64),'formSize',20,'supportingSize',10,'verified',true));
  perform public.document_worker(job,'complete',lease);
  begin
    intake:=gen_random_uuid();
    intake_command:=jsonb_build_object('type','begin','mrfId',mrf,'operationId',intake,'folderId','fixture-private-intake','files',jsonb_build_array(
      jsonb_build_object('name','offer.pdf','mime','application/pdf','size',10,'sha256',repeat('a',64)),
      jsonb_build_object('name','continuation.png','mime','image/png','size',10,'sha256',repeat('c',64))));
    if has_table_privilege('authenticated','private.quotation_intakes','SELECT') or
      has_function_privilege('authenticated','public.quotation_intake_command(jsonb,jsonb)','EXECUTE') or
      has_function_privilege('anon','public.quotation_intake_transfer(jsonb,uuid,text,uuid,jsonb)','EXECUTE') then raise exception 'Intake exposed to a client'; end if;
    part:=public.quotation_intake_command(buyer,intake_command);
    intake_files:=part->'files';
    if part->>'id' is distinct from intake::text or jsonb_array_length(intake_files)<>2 then raise exception 'Intake admission failed'; end if;
    if public.quotation_intake_command(buyer,intake_command)->>'id' is distinct from intake::text then raise exception 'Intake admission retry changed'; end if;
    if exists(select 1 from private.mrf_downstream_references where request_id=mrf) then raise exception 'Intake linked before explicit save'; end if;
    fid:=(intake_files->0->>'id')::uuid;
    begin perform public.quotation_intake_transfer(buyer,fid,'claim',null,'{}'); raise exception 'Upload without cleanup schedule'; exception when insufficient_privilege then null; end;
    perform public.quotation_intake_worker(intake,'schedule',null,'{}');
    begin perform public.quotation_intake_transfer(reader,fid,'claim',null,'{}'); raise exception 'Reader could upload'; exception when insufficient_privilege then null; end;
    for fid in select (value->>'id')::uuid from jsonb_array_elements(intake_files) loop
      lease:=(public.quotation_intake_transfer(buyer,fid,'claim',null,'{}')->>'lease')::uuid;
      perform public.quotation_intake_transfer(buyer,fid,'checkpoint',lease,jsonb_build_object('driveFileId','intake-source-'||fid));
      perform public.quotation_intake_transfer(buyer,fid,'finish',lease,'{}');
    end loop;
    part:=public.quotation_intake_command(buyer,jsonb_build_object('type','start','mrfId',mrf,'intakeId',intake));
    if part->>'state' is distinct from 'pending' or part->>'dispatch' is distinct from 'true' then raise exception 'Intake did not queue'; end if;
    lease:=(public.quotation_intake_worker(intake,'claim',null,'{}')->>'lease')::uuid;
    if lease is null or public.quotation_intake_worker(intake,'claim',null,'{}') is not null then raise exception 'Intake lease not exclusive'; end if;
    begin
      delete from public.role_grants where user_id=buyer_id and role='Procurement';
      if public.quotation_intake_worker(intake,'verified',lease,'{}') is not null then raise exception 'Revoked worker verified an intake'; end if;
      raise exception 'Restore fixture grant' using errcode='P9499';
    exception when sqlstate 'P9499' then null; end;
    perform public.quotation_intake_worker(intake,'verified',lease,'{}');
    foreach k in array array['description','code','unit','quantity','unitPrice','brand','specification','conversionFactor','varianceReason','discountType','discountValue','taxLabel','taxRate','printedTotal','discrepancyNote','leadTime','notes','sourcePage'] loop
      line:=line||jsonb_build_object(k,'');
    end loop;
    intake_proposal:=jsonb_build_object('body',body||jsonb_build_object('supplierName','Supplier on source','ref','SOURCE-INTAKE',
      'priceBasis','Unit prices include 12% VAT','vatRate','12','printedTotal','112','lines',jsonb_build_array(
      line||jsonb_build_object('id',gen_random_uuid(),'description','Cement','quantity','1','unitPrice','112',
        'sourceFileId',intake_files->1->>'id','sourcePage','1','requestItemId',null))),'notes','[]'::jsonb);
    perform public.quotation_intake_worker(intake,'complete',lease,intake_proposal);
    part:=public.quotation_intake_command(buyer,jsonb_build_object('type','status','mrfId',mrf));
    if part->'supplier'->>'supplierName' is distinct from 'Supplier on source' or part ? 'proposal' then raise exception 'Intake exposed beyond supplier review'; end if;
    begin
      perform public.quotation_intake_command(buyer,jsonb_build_object('type','cancel','mrfId',mrf,'intakeId',intake));
      if exists(select 1 from private.mrf_downstream_references where request_id=mrf) or
        public.quotation_intake_command(buyer,jsonb_build_object('type','status','mrfId',mrf))->>'state' is distinct from 'idle' then
        raise exception 'Cancelled intake affected the MRF'; end if;
      if jsonb_array_length(public.quotation_intake_worker(intake,'cleanup',null,'{}')->'files') is distinct from 2 then raise exception 'Cancelled originals missing from cleanup'; end if;
      raise exception 'Restore cancelled fixture' using errcode='P9499';
    exception when sqlstate 'P9499' then null; end;
    intake_command:=jsonb_build_object('type','create','requestId',gen_random_uuid(),'mrfId',mrf,'supplierId',null,'intakeId',intake,
      'body',body||'{"supplierName":"Reviewed Supplier"}');
    begin
      update private.quotation_intakes set archive_id=gen_random_uuid() where id=intake;
      begin perform public.quotation_command(buyer,intake_command); raise exception 'Stale intake created a draft'; exception when sqlstate 'P4551' then null; end;
      raise exception 'Restore fixture archive' using errcode='P9499';
    exception when sqlstate 'P9499' then null; end;
    begin
      update private.quotation_intakes set proposal=jsonb_set(proposal,'{body,lines,0,sourceFileId}',to_jsonb(gen_random_uuid())) where id=intake;
      begin
        perform public.quotation_command(buyer,intake_command);
        raise exception 'Foreign original was accepted';
      exception when check_violation then null; end;
      if exists(select 1 from private.quotation_operations where id=(intake_command->>'requestId')::uuid) then
        raise exception 'Rejected draft left a partial first save'; end if;
      raise exception 'Restore fixture proposal' using errcode='P9499';
    exception when sqlstate 'P9499' then null; end;
    extracted:=public.quotation_command(buyer,intake_command);
    intake_quote:=(extracted->>'quoteId')::uuid;
    if not exists(select 1 from private.mrf_downstream_references where request_id=mrf and record_id=intake_quote)
      or public.quotation_command(buyer,intake_command) is distinct from extracted
      or extracted->'quote'->'body'->>'ref' is distinct from 'SOURCE-INTAKE'
      or extracted->'quote'->'body'->>'vatRate' is distinct from '12'
      or extracted->'quote'->'body'->>'supplierName' is distinct from 'Reviewed Supplier'
      or extracted->'quote'->'body'->'lines'->0->>'sourceFileId' is distinct from intake_files->1->>'id'
      or jsonb_array_length(extracted->'quote'->'files')<>0 then
      raise exception 'Intake first save failed to prefill the draft before originals were verified'; end if;
    for fid in select (value->>'id')::uuid from jsonb_array_elements(intake_files) loop
      select id into extraction_job from private.quotation_jobs where file_id=fid and kind='validate';
      part:=public.quotation_worker(extraction_job,'claim'); lease:=(part->>'lease')::uuid;
      if part->'intake'->>'driveId' is distinct from 'intake-source-'||fid then raise exception 'Worker lost private source identity'; end if;
      perform public.quotation_worker(extraction_job,'checkpoint',lease,jsonb_build_object('intakeDestination','intake-final-'||fid));
      perform public.quotation_worker(extraction_job,'checkpoint',lease,'{"verified":true}');
      perform public.quotation_worker(extraction_job,'complete',lease);
    end loop;
    part:=private.quotation_view(intake_quote);
    if jsonb_array_length(part->'files')<>2 or part->'body'->>'supplierName' is distinct from 'Reviewed Supplier' then raise exception 'Intake originals or reviewed name lost'; end if;
    if exists(select 1 from private.quotation_extraction_jobs j where j.attempt_id=intake)
      or part->'body' is distinct from extracted->'quote'->'body'
      or not exists(select 1 from private.quotation_intakes i where i.id=intake and i.prefilled and i.proposal is null) then
      raise exception 'Original verification changed or reapplied the prefilled draft'; end if;
    extracted:=public.quotation_intake_worker(intake,'cleanup',null,'{}');
    if jsonb_array_length(extracted->'files')<>2 or extracted->>'retryAt' is not null then
      raise exception 'Intake cleanup retained a consumed extraction'; end if;
    raise exception 'Restore intake fixture' using errcode='P9499';
  exception when sqlstate 'P9499' then null; end;
  begin perform public.quotation_command(reader,command); raise exception 'Reader wrote quote'; exception when insufficient_privilege then null; end;
  begin perform public.quotations_read(site,mrf); raise exception 'Site read quotes'; exception when insufficient_privilege then null; end;
  result:=public.quotation_command(buyer,command); quote:=(result->>'quoteId')::uuid;
  if public.quotation_command(buyer,command)<>result then raise exception 'Create retry changed'; end if;
  if not exists(select 1 from private.mrf_downstream_references where request_id=mrf and record_id=quote) then raise exception 'First save omitted permanent reference'; end if;
  begin perform public.quotation_command(buyer,command||jsonb_build_object('requestId',gen_random_uuid())); raise exception 'Duplicate active draft accepted'; exception when unique_violation then null; end;
  if jsonb_array_length(public.quotations_read(reader,mrf)->'quotes')<>1 then raise exception 'Reader cannot read quote'; end if;
  part:=public.quotations_read(reader,mrf)->'request';
  if jsonb_typeof(part->'items') is distinct from 'array' or part->'items'->0->>'id' is distinct from form->'items'->0->>'id' then raise exception 'Quotation MRF projection contract failed'; end if;
  -- Current supplier status only gates first selection, not existing work.
  update private.suppliers set is_active=false where id=supplier;
  foreach k in array array['description','code','unit','quantity','unitPrice','brand','specification','conversionFactor','varianceReason','discountType','discountValue','taxLabel','taxRate','printedTotal','discrepancyNote','leadTime','notes','sourcePage'] loop line:=line||jsonb_build_object(k,''); end loop;
  line:=line||jsonb_build_object('id',gen_random_uuid(),'requestItemId',form->'items'->0->'id','sourceFileId',null,'description','Cement','unit','bag','quantity','0','unitPrice','12345678901234567890.12345678901234567890','conversionFactor','1');
  body:=body||jsonb_build_object('lines',jsonb_build_array(line),'printedTax','0','printedTotal','-123.4500');
  command:=jsonb_build_object('type','save','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion','1','body',body);
  result:=public.quotation_command(buyer,command); saved:=result->'quote';
  if saved->'body'->'lines'->0->>'unitPrice'<>line->>'unitPrice' or saved->'body'->>'printedTax'<>'0' or saved->'body'->>'currency'<>'' then raise exception 'Source strings changed'; end if;
  begin perform public.quotation_command(buyer,command||jsonb_build_object('requestId',gen_random_uuid())); raise exception 'Stale save accepted'; exception when serialization_failure then null; end;
  receipt:=public.quotation_command(buyer,command||jsonb_build_object('requestId',gen_random_uuid(),'expectedVersion',saved->>'version'));
  if receipt->>'changed'<>'false' or receipt->'quote'->>'version'<>saved->>'version' then raise exception 'No-op save advanced version'; end if;
  begin perform public.quotation_command(buyer,jsonb_build_object('type','checkSource','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','expectedFiles','1')); raise exception 'Check without originals accepted'; exception when check_violation then null; end;
  -- A two-file group cannot replace current originals one file at a time.
  part:=public.quotation_files_command(buyer,jsonb_build_object('type','beginGroup','requestId',gen_random_uuid(),'quoteId',quote,'expectedFiles','1','keep','[]'::jsonb,'uploads',jsonb_build_array(
    jsonb_build_object('name','source.pdf','mime','application/pdf','size',10,'sha256',repeat('a',64)),jsonb_build_object('name','source.png','mime','image/png','size',10,'sha256',repeat('b',64)))));
  target_group:=(part->>'groupId')::uuid;
  for fid in select id from private.quotation_files where quotation_files.group_id=target_group order by id loop
    part:=public.quotation_transfer(buyer,fid,'claim'); lease:=(part->>'lease')::uuid;
    perform public.quotation_transfer(buyer,fid,'checkpoint',lease,jsonb_build_object('driveFileId','quote-original-'||fid));
    perform public.quotation_transfer(buyer,fid,'finish',lease);
    perform public.quotation_transfer(buyer,fid,'release',lease);
    select id into job from private.quotation_jobs where file_id=fid and kind='validate';
    part:=public.quotation_worker(job,'claim'); lease:=(part->>'lease')::uuid;
    begin perform public.quotation_worker(job,'complete',lease); raise exception 'Unverified worker completed'; exception when check_violation then null; end;
    if cardinality((select current_files from private.quotation_drafts where id=quote))<>0 then raise exception 'Partial group exposed'; end if;
    -- Ordinary logout removes the foreground session, not the durable job's authority.
    sid:=(buyer->>'sessionId')::uuid;
    delete from auth.sessions where id=sid;
    perform public.quotation_worker(job,'checkpoint',lease,'{"verified":true}');
    perform public.quotation_worker(job,'complete',lease);
    insert into auth.sessions(id,user_id,created_at,updated_at) values(sid,buyer_id,now(),now());
    proof:=private.login_preflight(buyer_id||'@example.invalid');
    perform private.bind_session(buyer_id,sid,proof->>'revision',proof->>'credential');
  end loop;
  saved:=private.quotation_view(quote);
  if jsonb_array_length(saved->'files')<>2 or saved->>'fileVersion'<>'2' or saved->>'version'<>result->'quote'->>'version' then raise exception 'Group commit changed text or lost files'; end if;
  begin
    if has_table_privilege('authenticated','private.quotation_extraction_jobs','SELECT')
      or has_function_privilege('authenticated','public.quotation_extraction_worker(uuid,text,uuid,jsonb)','EXECUTE')
      or has_function_privilege('anon','public.quotation_extraction_command(jsonb,jsonb)','EXECUTE') then
      raise exception 'Quotation extraction exposed to a client role';
    end if;
    extraction_context:=jsonb_build_object('quoteId',quote,'version',saved->>'version','fileVersion',saved->>'fileVersion');
    extraction_command:=extraction_context||jsonb_build_object('type','start','operationId',gen_random_uuid());
    begin perform public.quotation_extraction_command(reader,extraction_command); raise exception 'Reader started extraction'; exception when insufficient_privilege then null; end;
    extracted:=public.quotation_extraction_command(buyer,extraction_command);
    extraction_job:=(extracted->>'id')::uuid;
    if extracted->>'state' is distinct from 'pending' or extracted->>'dispatch' is distinct from 'true' then raise exception 'Missing quotation extraction admission'; end if;
    extracted:=public.quotation_extraction_command(buyer,extraction_command||jsonb_build_object('operationId',gen_random_uuid()));
    if extracted->>'id' is distinct from extraction_job::text or extracted->>'dispatch' is distinct from 'false' then raise exception 'Duplicate quotation extraction dispatch'; end if;
    extracted:=public.quotation_extraction_worker(extraction_job,'claim',null,'{}');
    extraction_lease:=(extracted->>'lease')::uuid;
    select current_files into source_ids from private.quotation_drafts where id=quote;
    if extraction_lease is null or extracted->>'archiveId' is distinct from archive::text or
      extracted->'files'->0->>'id' is distinct from source_ids[1]::text or
      extracted->'files'->1->>'id' is distinct from source_ids[2]::text or
      public.quotation_extraction_worker(extraction_job,'claim',null,'{}') is not null then raise exception 'Incorrect original order or worker lease'; end if;
    perform public.quotation_extraction_worker(extraction_job,'fail',extraction_lease,'{"reason":"provider"}');
    extraction_command:=extraction_context||jsonb_build_object('type','retry','proposalId',extraction_job,
      'attemptId',extraction_command->>'operationId','operationId',gen_random_uuid());
    if public.quotation_extraction_command(buyer,extraction_command)->>'attemptId' is distinct from extraction_command->>'operationId'
      or public.quotation_extraction_command(buyer,extraction_command)->>'attemptId' is distinct from extraction_command->>'operationId' then raise exception 'Quotation extraction retry was not idempotent'; end if;
    extraction_lease:=(public.quotation_extraction_worker(extraction_job,'claim',null,'{}')->>'lease')::uuid;
    begin
      delete from public.role_grants where user_id=buyer_id and role='Procurement';
      if public.quotation_extraction_worker(extraction_job,'complete',extraction_lease,'{}') is not null then raise exception 'Revoked worker published a quotation'; end if;
      raise exception 'Restore fixture grant' using errcode='P9499';
    exception when sqlstate 'P9499' then null; end;
    if public.quotation_extraction_worker(extraction_job,'complete',extraction_lease,'{"body":{"lines":[{"requestItemId":null,"sourceFileId":"fixture"}]}}')->>'expiresAt' is null then raise exception 'Quotation proposal did not complete'; end if;
    if public.quotation_extraction_command(buyer,extraction_context||'{"type":"status"}') ? 'proposal' then raise exception 'Polling returned an unchecked quotation payload'; end if;
    if public.quotation_extraction_command(buyer,extraction_context||jsonb_build_object('type','apply','proposalId',extraction_job))->'proposal' is distinct from '{"body":{"lines":[{"requestItemId":null,"sourceFileId":"fixture"}]}}'::jsonb then raise exception 'Owner cannot recover ready quotation with human mappings blank'; end if;
    extraction_command:=jsonb_build_object('type','save','requestId',gen_random_uuid(),'quoteId',quote,
      'expectedVersion',saved->>'version','body',body||'{"notes":"Autofill fixture"}','extractionProposalId',extraction_job);
    begin
      update private.quotation_groups set state='conflict' where id=target_group;
      if public.quotation_extraction_command(buyer,extraction_context||'{"type":"status"}')->>'state' is distinct from 'stale' then raise exception 'Pending group exposed a quotation proposal'; end if;
      begin perform public.quotation_command(buyer,extraction_command); raise exception 'Pending group accepted extracted save'; exception when sqlstate 'P4550' then null; end;
      raise exception 'Restore fixture group' using errcode='P9499';
    exception when sqlstate 'P9499' then null; end;
    begin
      update private.quotation_files set sha256=repeat('e',64) where id=(saved->'files'->0->>'id')::uuid;
      begin perform public.quotation_command(buyer,extraction_command); raise exception 'Changed original hash accepted extracted save'; exception when sqlstate 'P4550' then null; end;
      raise exception 'Restore fixture hash' using errcode='P9499';
    exception when sqlstate 'P9499' then null; end;
    extracted:=public.quotation_command(buyer,extraction_command);
    if extracted->'quote'->'body'->>'notes' is distinct from 'Autofill fixture' then raise exception 'Verified quotation proposal did not save'; end if;
    perform public.quotation_extraction_command(buyer,extraction_context||'{"type":"status"}');
    if public.quotation_command(buyer,extraction_command) is distinct from extracted then raise exception 'Extracted quotation receipt was lost after invalidation'; end if;
    if (select j.proposal is not null or j.state<>'expired' from private.quotation_extraction_jobs j where j.id=extraction_job) then raise exception 'Stale quotation proposal was retained'; end if;
    raise exception 'Restore verified quotation fixture' using errcode='P9499';
  exception when sqlstate 'P9499' then null; end;
  select details into part from private.audit_events where entity_id=quote and action='quotation.files' order by occurred_at desc limit 1;
  if jsonb_array_length(part->'afterFiles') is distinct from 2 or length(part->'afterFiles'->0->>'sha256') is distinct from 64 then raise exception 'Original filename/hash history missing'; end if;
  retained_file:=(saved->'files'->0->>'id')::uuid;
  foreach reader_role in array array['Administrator','Project Manager','Accounting','Finance','Logistics'] loop
    delete from public.role_grants where user_id=reader_id;
    insert into public.role_grants values(reader_id,reader_role);
    sid:=(reader->>'sessionId')::uuid;
    delete from private.session_bindings where session_id=sid;
    proof:=private.login_preflight(reader_id||'@example.invalid');
    perform private.bind_session(reader_id,sid,proof->>'revision',proof->>'credential');
    reader:=reader||jsonb_build_object('revision',proof->>'revision','activeRole',reader_role);
    perform public.quotation_file(reader,retained_file);
    if jsonb_array_length(public.quotations_read(reader,mrf)->'quotes')<>1 then raise exception 'Non-Site reader lost quotation'; end if;
    begin perform public.quotation_command(reader,command); raise exception 'Non-Procurement writer admitted'; exception when insufficient_privilege then null; end;
  end loop;
  command:=jsonb_build_object('type','confirmMatch','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','expectedFiles',saved->>'fileVersion','lineId',line->>'id');
  saved:=public.quotation_command(buyer,command)->'quote';
  saved:=public.quotation_command(buyer,jsonb_build_object('type','checkSource','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','expectedFiles',saved->>'fileVersion'))->'quote';
  if saved->>'checked'<>'true' or jsonb_array_length(saved->'matches')<>1 then raise exception 'Source review not bound'; end if;
  body:=body||'{"notes":"Header edit"}';
  saved:=public.quotation_command(buyer,jsonb_build_object('type','save','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','body',body))->'quote';
  if saved->>'checked'='true' or jsonb_array_length(saved->'matches')<>1 then raise exception 'Header edit stamps wrong'; end if;
  body:=jsonb_set(body,'{lines,0,quantity}','"1"');
  saved:=public.quotation_command(buyer,jsonb_build_object('type','save','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','body',body))->'quote';
  if jsonb_array_length(saved->'matches')<>0 then raise exception 'Changed line kept match'; end if;
  body:=jsonb_set(body,'{lines,0,quantity}','"0"');
  saved:=public.quotation_command(buyer,jsonb_build_object('type','save','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','body',body))->'quote';
  if jsonb_array_length(saved->'matches')<>0 then raise exception 'Restored source values revived an expired match'; end if;
  v:=saved->>'version'; fv:=saved->>'fileVersion';
  perform public.quotation_files_command(buyer,jsonb_build_object('type','beginGroup','requestId',gen_random_uuid(),'quoteId',quote,'expectedFiles',fv,'keep',jsonb_build_array(retained_file),'uploads','[]'::jsonb));
  saved:=private.quotation_view(quote);
  if saved->>'version'<>v or saved->>'fileVersion'=fv or jsonb_array_length(saved->'files')<>1 then raise exception 'Independent file version broken'; end if;
  perform public.quotation_file(reader,retained_file);
  part:=public.quotation_files_command(buyer,jsonb_build_object('type','beginGroup','requestId',gen_random_uuid(),'quoteId',quote,'expectedFiles',saved->>'fileVersion',
    'keep',jsonb_build_array(retained_file),'uploads',jsonb_build_array(jsonb_build_object('name','damaged.png','mime','image/png','size',10,'sha256',repeat('c',64)))));
  target_group:=(part->>'groupId')::uuid;
  select id into fid from private.quotation_files where group_id=target_group;
  part:=public.quotation_transfer(buyer,fid,'claim'); lease:=(part->>'lease')::uuid;
  perform public.quotation_transfer(buyer,fid,'checkpoint',lease,jsonb_build_object('driveFileId','damaged-original-'||fid));
  perform public.quotation_transfer(buyer,fid,'finish',lease);
  if (select lease_until is not null from private.quotation_files where id=fid) then raise exception 'Completed transfer retained an upload lease'; end if;
  select id into job from private.quotation_jobs where file_id=fid and kind='validate';
  part:=public.quotation_worker(job,'claim'); lease:=(part->>'lease')::uuid;
  perform public.quotation_worker(job,'fail',lease,'{"invalid":true}');
  perform public.quotation_files_command(buyer,jsonb_build_object('type','cancelGroup','requestId',gen_random_uuid(),'quoteId',quote,'groupId',target_group));
  if (select state<>'complete' or checkpoint->>'cancelled' is distinct from 'true' from private.quotation_jobs where id=job) then raise exception 'Cancelled validation stayed retryable'; end if;
  begin perform public.quotation_files_command(buyer,jsonb_build_object('type','retryJob','requestId',gen_random_uuid(),'quoteId',quote,'jobId',job)); raise exception 'Closed validation retried'; exception when check_violation then null; end;
  saved:=public.quotation_command(buyer,jsonb_build_object('type','status','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','state','cancelled','reason','Supplier withdrawn'))->'quote';
  perform public.quotation_file(reader,retained_file);
  if jsonb_array_length(saved->'files')<>1 then raise exception 'Cancellation discarded current originals'; end if;
  begin perform public.quotation_command(buyer,jsonb_build_object('type','create','requestId',gen_random_uuid(),'mrfId',mrf,'supplierId',supplier,'body',body)); raise exception 'Inactive supplier selected'; exception when check_violation then null; end;
  update private.suppliers set is_active=true where id=supplier;
  other_quote:=(public.quotation_command(buyer,jsonb_build_object('type','create','requestId',gen_random_uuid(),'mrfId',mrf,'supplierId',supplier,'body',body))->>'quoteId')::uuid;
  begin perform public.quotation_command(buyer,jsonb_build_object('type','status','requestId',gen_random_uuid(),'quoteId',quote,'expectedVersion',saved->>'version','state','draft','reason','Resume original offer')); raise exception 'Reopened duplicate active draft'; exception when unique_violation then null; end;
  saved:=public.request_command(buyer,jsonb_build_object('type','openCorrection','requestId',gen_random_uuid(),'mrfId',mrf,'expectedVersion',private.request_snapshot(mrf)->>'version','reason','Correct supporting original'))->'record';
  if saved->>'correctionKind'<>'documents' then raise exception 'Cancellation erased permanent downstream restriction'; end if;
  begin perform public.quotation_command(buyer,jsonb_build_object('type','save','requestId',gen_random_uuid(),'quoteId',other_quote,'expectedVersion','1','body',body)); raise exception 'Correction allowed quotation write'; exception when sqlstate 'P4502' then null; end;
  update public.profiles set access_revision=access_revision+1 where user_id=buyer_id;
  begin perform public.quotations_read(buyer,mrf); raise exception 'Revoked actor read quotes'; exception when insufficient_privilege then null; end;
  -- Service-only RPCs and private rows are never callable by browser database roles.
  if has_function_privilege('authenticated','public.quotation_command(jsonb,jsonb)','execute') or has_table_privilege('service_role','private.quotation_files','select') then raise exception 'Quotation boundary exposed'; end if;
end $$;
rollback;
