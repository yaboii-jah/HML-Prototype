do $check$
declare
  person uuid:=gen_random_uuid();
  session_id uuid:=gen_random_uuid();
  source_project uuid:=gen_random_uuid();
  destination uuid:=gen_random_uuid();
  other_project uuid:=gen_random_uuid();
  source_scope uuid:=gen_random_uuid();
  destination_scope uuid:=gen_random_uuid();
  mapping uuid:=gen_random_uuid();
  source_file uuid:=gen_random_uuid();
  intake uuid:=gen_random_uuid();
  target uuid;
  actor jsonb;
  draft jsonb;
  changed jsonb;
  command jsonb;
  result jsonb;
  proof jsonb;
  fingerprint text:=repeat('a',64);
begin
  insert into auth.users(id,email,is_anonymous,email_confirmed_at,encrypted_password)
    values(person,person::text||'@example.invalid',false,now(),'fixture');
  insert into public.profiles(user_id,display_name,is_active) values(person,'Draft PDF QA',true);
  insert into public.role_grants values(person,'Site Personnel');
  insert into public.projects(id,name,document_code) values
    (source_project,'Draft source','DRAFT-SRC'),(destination,'Draft destination','DRAFT-DST'),(other_project,'Unavailable','DRAFT-OTHER');
  insert into public.project_budgets values(destination,100);
  insert into public.scopes(id,project_id,name) values(source_scope,source_project,'Source'),(destination_scope,destination,'Destination');
  insert into public.scope_budgets values(destination_scope,100);
  insert into public.project_assignments values(person,source_project),(person,destination);
  insert into auth.sessions(id,user_id,created_at,updated_at) values(session_id,person,now(),now());
  perform private.bind_session(person,session_id,private.login_preflight(person::text||'@example.invalid')->>'revision',
    private.login_preflight(person::text||'@example.invalid')->>'credential');
  select jsonb_build_object('userId',person,'sessionId',session_id,'revision',access_revision::text,'activeRole','Site Personnel')
    into actor from public.profiles where user_id=person;
  draft:=jsonb_build_object('scopeId',source_scope,'requestDate','2026-11-29','sourceRef','Draft PDF',
    'requestedBy','Site','approvedBy','PM','purchaser','Buyer','financeOfficer','Finance','specialInstructions','',
    'items',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','Cement','quantity','10','unit','bag',
      'neededDate','2026-11-30','location','Site','purpose','','remarks','')));
  result:=public.request_command(actor,jsonb_build_object('type','createDraft','requestId',gen_random_uuid(),'projectId',source_project,'draft',draft));
  target:=(result->'record'->>'id')::uuid;
  command:=jsonb_build_object('type','changeDraftProject','requestId',gen_random_uuid(),'mrfId',target,
    'expectedVersion',result->'record'->>'version','projectId',other_project,'draft',draft);
  begin
    perform public.request_command(actor,command);
    raise exception 'Unassigned destination was accepted';
  exception when sqlstate '42501' then null; end;
  command:=command||jsonb_build_object('projectId',destination);
  changed:=public.request_command(actor,command);
  if changed->'record'->>'ref' is distinct from 'DRAFT-DST-MRF-0001'
    or changed->'record'->'draft'->'scopeId' is distinct from 'null'::jsonb
    or changed->'record'->'draft'->'items' is distinct from draft->'items'
    or public.request_command(actor,command) is distinct from changed then raise exception 'Project correction did not preserve draft or retry'; end if;

  result:=public.mrf_pdf_intake(actor,jsonb_build_object('type','begin','id',intake,'mrfId',target,
    'version',changed->'record'->>'version','name','synthetic.pdf','size',10,'sha256',fingerprint));
  if result->>'state' is distinct from 'idle' then raise exception 'Intake not admitted'; end if;
  perform public.mrf_pdf_intake_worker(intake,'schedule');
  command:=jsonb_build_object('type','append','id',intake,'offset',0,'encrypted',encode(decode(repeat('ff',38),'hex'),'base64'));
  result:=public.mrf_pdf_intake(actor,command);
  if result->>'complete' is distinct from 'true' or public.mrf_pdf_intake(actor,command) is distinct from result then
    raise exception 'Intake chunk did not complete idempotently'; end if;
  result:=public.mrf_pdf_intake_worker(intake,'claim');
  if public.mrf_pdf_intake_worker(intake,'read',(result->>'lease')::uuid,'{"offset":0}') is null then
    raise exception 'Worker could not read admitted chunk'; end if;
  perform public.mrf_pdf_intake_worker(intake,'complete',(result->>'lease')::uuid,'{"details":{},"rows":[]}'::jsonb);
  if exists(select 1 from private.mrf_pdf_intake_chunks where intake_id=intake) then raise exception 'Extracted bytes were retained'; end if;
  proof:=jsonb_build_object('id',intake,'fields','{}'::jsonb,'rowIds','[]'::jsonb,'rows','[]'::jsonb);
  draft:=draft||jsonb_build_object('scopeId',destination_scope);
  command:=jsonb_build_object('type','saveDraft','requestId',gen_random_uuid(),'mrfId',target,
    'expectedVersion',changed->'record'->>'version','draft',draft,'browserAutofill',proof);
  changed:=public.request_command(actor,command);
  if changed->'record'->'browserAutofill'->>'sha256' is distinct from fingerprint
    or public.request_command(actor,command) is distinct from changed then raise exception 'Saved autofill was not recoverable'; end if;

  insert into private.project_document_folders(id,project_id,folder_id,root_id,name)
    values(mapping,destination,'fixture-project-folder','fixture-root','Fixture');
  insert into private.document_uploads(id,request_id,folder_mapping_id,base_revision,name,size,sha256,actor,original_actor,uploader_id,uploader_name)
    values(source_file,target,mapping,1,'synthetic.pdf',10,repeat('b',64),actor,actor,person,'Draft PDF QA');
  begin
    perform public.request_command(actor,jsonb_build_object('type','changeDraftProject','requestId',gen_random_uuid(),
      'mrfId',target,'expectedVersion',changed->'record'->>'version','projectId',source_project,'draft',draft,'browserAutofill',null));
    raise exception 'Project changed after an official PDF upload started';
  exception when sqlstate 'P4381' then null; end;
  update private.document_uploads set state='complete' where id=source_file;
  insert into private.request_documents(id,request_id,folder_mapping_id,drive_file_id,name,size,sha256,uploader_id,uploader_name)
    values(source_file,target,mapping,'fixture-supporting-file','synthetic.pdf',10,repeat('b',64),person,'Draft PDF QA');
  insert into private.request_document_state(request_id,current_document) values(target,source_file);
  command:=jsonb_build_object('type','submitMrf','requestId',gen_random_uuid(),'mrfId',target,
    'expectedVersion',changed->'record'->>'version','attachmentRevision','1','draft',draft);
  begin
    perform public.request_command(actor,command);
    raise exception 'Autofill was accepted against a different PDF';
  exception when sqlstate 'P4350' then null; end;
  -- Replace the fixture with a verified matching attachment without altering immutable document history.
  source_file:=gen_random_uuid();
  insert into private.request_documents(id,request_id,folder_mapping_id,drive_file_id,name,size,sha256,uploader_id,uploader_name)
    values(source_file,target,mapping,'fixture-matching-file','synthetic.pdf',10,fingerprint,person,'Draft PDF QA');
  update private.request_document_state set current_document=source_file,revision=2 where request_id=target;
  command:=command||'{"attachmentRevision":"2"}'::jsonb;
  result:=public.request_command(actor,command);
  if result->'record'->>'status' is distinct from 'submitted' or public.request_command(actor,command) is distinct from result then
    raise exception 'The verified matching PDF did not submit exactly once';
  end if;
end;
$check$;
