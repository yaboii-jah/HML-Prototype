create function private.mrf_project_correctable(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.material_requests r
    where r.id=target and r.status='draft' and r.submission_id is null and r.correction_kind is null
      and not exists(select 1 from private.mrf_submissions s where s.request_id=r.id)
      and not exists(select 1 from private.document_uploads u where u.request_id=r.id)
      and not exists(select 1 from private.request_drive_admissions a where a.request_id=r.id)
      and not exists(select 1 from private.request_documents d where d.request_id=r.id)
      and not exists(select 1 from private.mrf_downstream_references d where d.request_id=r.id)
  );
$$;
revoke all on function private.mrf_project_correctable(uuid) from public,anon,authenticated,service_role;

create or replace function private.protect_request() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'MRF deletion is unavailable' using errcode='23514'; end if;
  if row(new.id,new.creator_id,new.creator_name,new.created_at) is distinct from row(old.id,old.creator_id,old.creator_name,old.created_at) then
    raise exception 'MRF identity and creator are immutable' using errcode='23514';
  end if;
  if row(new.project_id,new.ref,new.sequence) is distinct from row(old.project_id,old.ref,old.sequence) then
    if new.project_id=old.project_id or new.scope_id is not null or new.status<>'draft' or new.submission_id is not null
      or not private.mrf_project_correctable(old.id) or not exists (
        select 1 from public.projects p join private.document_counters c on c.project_id=p.id and c.series='MRF'
        where p.id=new.project_id and new.sequence=c.last_value
          and new.ref=p.document_code||'-MRF-'||lpad(new.sequence::text,greatest(4,length(new.sequence::text)),'0')
      ) then
      raise exception 'MRF ownership and numbering are immutable' using errcode='23514';
    end if;
  end if;
  new.version:=old.version+1;
  new.updated_at:=clock_timestamp();
  return new;
end;
$$;

create function private.change_mrf_project(actor jsonb,command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  caller uuid:=private.project_actor(actor,false);
  target uuid:=(command->>'mrfId')::uuid;
  operation uuid:=(command->>'requestId')::uuid;
  destination uuid:=(command->>'projectId')::uuid;
  request_row public.material_requests;
  project_row public.projects;
  receipt private.request_operations;
  form jsonb;
  previous jsonb;
  saved jsonb;
  answer jsonb;
  next_number bigint;
  actor_name text;
begin
  select * into request_row from public.material_requests where id=target;
  if actor->>'activeRole' is distinct from 'Site Personnel' or request_row.id is null
    or not private.request_project_allowed(actor,request_row.project_id)
    or not private.request_project_allowed(actor,destination) then
    raise exception 'Current access to both projects is required' using errcode='42501';
  end if;
  insert into private.request_operations(id,actor_id,request_id,payload)
    values(operation,caller,target,command) on conflict do nothing;
  select * into receipt from private.request_operations where id=operation for update;
  if receipt.actor_id<>caller or receipt.payload<>command then raise exception 'Operation identity reused' using errcode='P3406'; end if;
  if receipt.result is not null then
    if request_row.project_id is distinct from destination then raise exception 'The project changed again' using errcode='40001'; end if;
    return receipt.result;
  end if;
  perform 1 from public.projects where id in(request_row.project_id,destination) order by id for update;
  select * into project_row from public.projects where id=destination;
  select * into request_row from public.material_requests where id=target for update;
  if request_row.version::text is distinct from command->>'expectedVersion' then raise exception 'MRF changed' using errcode='40001'; end if;
  if not private.mrf_project_correctable(target) then raise exception 'MRF project is locked' using errcode='P4381'; end if;
  if destination=request_row.project_id or project_row.document_code is null then raise exception 'Choose a different numbered project' using errcode='23514'; end if;
  form:=private.request_draft(command->'draft');
  previous:=private.request_snapshot(target);
  select display_name into strict actor_name from public.profiles where user_id=caller;
  insert into private.document_counters(project_id,series,last_value) values(destination,'MRF',1)
    on conflict on constraint document_counters_pkey do update set last_value=private.document_counters.last_value+1
    returning last_value into next_number;
  update public.material_requests set project_id=destination, scope_id=null, sequence=next_number,
    ref=project_row.document_code||'-MRF-'||lpad(next_number::text,greatest(4,length(next_number::text)),'0'),
    data=form-'scopeId'-'items',updater_id=caller,updater_name=actor_name where id=target;
  update public.projects set code_locked_at=clock_timestamp() where id=destination and code_locked_at is null;
  if exists(select 1 from jsonb_array_elements(form->'items') row_value
      join public.material_request_items i on i.id=(row_value->>'id')::uuid where i.request_id<>target) then
    raise exception 'Material belongs to another MRF' using errcode='23514';
  end if;
  delete from public.material_request_items where request_id=target
    and id not in(select (value->>'id')::uuid from jsonb_array_elements(form->'items'));
  insert into public.material_request_items(id,request_id,position,data)
    select (value->>'id')::uuid,target,(ordinality-1)::integer,value-'id'
    from jsonb_array_elements(form->'items') with ordinality
    on conflict(id) do update set position=excluded.position,data=excluded.data;
  saved:=private.request_snapshot(target);
  insert into private.audit_events(actor_user_id,actor_name,actor_role,action,entity_type,entity_id,request_id,details)
    values(caller,actor_name,'Site Personnel','mrf.project_corrected','mrf',target,operation,
      jsonb_build_object('before',previous,'after',saved));
  answer:=jsonb_build_object('record',saved,'projectId',destination,'previousProjectId',request_row.project_id,'changed',true);
  update private.request_operations set result=answer where id=operation;
  return answer;
end;
$$;
revoke all on function private.change_mrf_project(jsonb,jsonb) from public,anon,authenticated,service_role;

create table private.mrf_pdf_intakes (
  id uuid primary key,
  request_id uuid not null references public.material_requests(id),
  project_id uuid not null references public.projects(id),
  owner_id uuid not null references public.profiles(user_id),
  access_revision text not null,
  request_version bigint not null,
  name text not null,
  size bigint not null check(size between 5 and 10000000),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  offset_bytes bigint not null default 0 check(offset_bytes between 0 and size),
  lease uuid,
  lease_until timestamptz,
  state text not null default 'open' check(state in('open','pending','running','ready','failed','unusable','expired')),
  proposal jsonb,
  reason text,
  cleanup_scheduled boolean not null default false,
  dispatch_after timestamptz not null default '-infinity',
  expires_at timestamptz not null default clock_timestamp()+interval '24 hours'
);
create index mrf_pdf_intakes_request on private.mrf_pdf_intakes(request_id);
create table private.mrf_pdf_intake_chunks (
  intake_id uuid not null references private.mrf_pdf_intakes(id) on delete cascade,
  offset_bytes bigint not null check(offset_bytes>=0),
  encrypted_bytes bytea not null check(octet_length(encrypted_bytes) between 29 and 1048604),
  primary key(intake_id,offset_bytes)
);
create table private.mrf_browser_autofill (
  request_id uuid primary key references public.material_requests(id),
  intake_id uuid not null references private.mrf_pdf_intakes(id),
  applied jsonb not null
);
alter table private.mrf_pdf_intakes enable row level security;
alter table private.mrf_pdf_intake_chunks enable row level security;
alter table private.mrf_browser_autofill enable row level security;
revoke all on private.mrf_pdf_intakes,private.mrf_pdf_intake_chunks,private.mrf_browser_autofill from public,anon,authenticated,service_role;

create function private.mrf_pdf_intake_current(intake private.mrf_pdf_intakes) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.material_requests r
    where r.id=intake.request_id and r.project_id=intake.project_id and r.version=intake.request_version
      and r.correction_kind is distinct from 'documents' and private.mrf_editable(r.id))
    and private.document_job_allowed(jsonb_build_object('userId',intake.owner_id,'revision',intake.access_revision,
      'activeRole','Site Personnel'),intake.project_id,'validate');
$$;

create function public.mrf_pdf_intake(actor jsonb,command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  caller uuid;
  target uuid:=(command->>'mrfId')::uuid;
  intake_id uuid:=(command->>'id')::uuid;
  action text:=command->>'type';
  source public.material_requests;
  intake private.mrf_pdf_intakes;
  chunk_offset bigint;
  chunk_bytes bytea;
  chunk_size integer;
  dispatch boolean:=false;
begin
  perform set_config('lock_timeout','5s',true);
  perform 1 from private.account_guard where id for share;
  caller:=private.project_actor(actor,false);
  if actor->>'activeRole' is distinct from 'Site Personnel' then raise exception 'Site Personnel required' using errcode='42501'; end if;
  if action='available' then
    select * into source from public.material_requests where id=target;
    if source.id is null or not private.request_project_allowed(actor,source.project_id) then raise exception 'Current project access required' using errcode='42501'; end if;
    return jsonb_build_object('available',private.mrf_editable(target) and source.correction_kind is distinct from 'documents');
  end if;
  if action='begin' then
    select * into source from public.material_requests where id=target for share;
    if source.id is null or not private.request_project_allowed(actor,source.project_id) then raise exception 'Current project access required' using errcode='42501'; end if;
    if source.version::text is distinct from command->>'version' or not private.mrf_editable(target) or source.correction_kind='documents' then
      raise exception 'MRF changed' using errcode='40001';
    end if;
    insert into private.mrf_pdf_intakes(id,request_id,project_id,owner_id,access_revision,request_version,name,size,sha256)
      values(intake_id,target,source.project_id,caller,actor->>'revision',source.version,command->>'name',
        (command->>'size')::bigint,command->>'sha256') on conflict do nothing;
  end if;
  select request_id into target from private.mrf_pdf_intakes where id=intake_id;
  perform 1 from public.material_requests where id=target for share;
  select * into intake from private.mrf_pdf_intakes where id=intake_id for update;
  if intake.owner_id is distinct from caller or intake.access_revision is distinct from actor->>'revision' then
    raise exception 'Intake is unavailable' using errcode='42501';
  end if;
  if not private.mrf_pdf_intake_current(intake) then return jsonb_build_object('state','stale'); end if;
  if action='begin' and row(intake.request_id::text,intake.request_version::text,intake.name,intake.size::text,intake.sha256)
      is distinct from row(command->>'mrfId',command->>'version',command->>'name',command->>'size',command->>'sha256') then
    raise exception 'Intake identity reused' using errcode='P3406';
  end if;
  if action in('begin','status') then
    if intake.expires_at<=clock_timestamp() and intake.state<>'ready' then return jsonb_build_object('state','expired'); end if;
    if intake.state='ready' and intake.proposal is null then return jsonb_build_object('state','expired'); end if;
    dispatch:=intake.dispatch_after<=clock_timestamp() and (intake.state='pending' or intake.state='running' and intake.lease_until<=clock_timestamp());
    if dispatch then update private.mrf_pdf_intakes set dispatch_after=clock_timestamp()+interval '15 seconds' where id=intake.id; end if;
    return jsonb_build_object('id',intake.id,'state',case when intake.state='open' then 'idle' else intake.state end,
      'schedule',not intake.cleanup_scheduled,'dispatch',dispatch,
      'reason',intake.reason,'sha256',intake.sha256,'proposal',intake.proposal);
  end if;
  if action='resume' then return jsonb_build_object('complete',intake.offset_bytes=intake.size,'offset',intake.offset_bytes); end if;
  if action<>'append' then raise exception 'Invalid intake action' using errcode='23514'; end if;
  chunk_offset:=(command->>'offset')::bigint;
  if chunk_offset<intake.offset_bytes then return jsonb_build_object('complete',intake.offset_bytes=intake.size,'offset',intake.offset_bytes); end if;
  if intake.state<>'open' or not intake.cleanup_scheduled or intake.expires_at<=clock_timestamp() then
    raise exception 'Intake upload closed' using errcode='P4382';
  end if;
  chunk_bytes:=decode(command->>'encrypted','base64');
  chunk_size:=octet_length(chunk_bytes)-28;
  if chunk_offset is distinct from intake.offset_bytes or chunk_size is null
    or chunk_size<>least(1048576,intake.size-intake.offset_bytes) then
    raise exception 'Invalid or out-of-order PDF chunk' using errcode='P4382';
  end if;
  insert into private.mrf_pdf_intake_chunks values(intake.id,chunk_offset,chunk_bytes);
  update private.mrf_pdf_intakes set offset_bytes=offset_bytes+chunk_size,
    state=case when offset_bytes+chunk_size=size then 'pending' else state end where id=intake.id returning * into intake;
  return jsonb_build_object('complete',intake.offset_bytes=intake.size,'offset',intake.offset_bytes);
end;
$$;

create function public.mrf_pdf_intake_worker(target uuid,action text,lease_id uuid default null,patch jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare intake private.mrf_pdf_intakes;
begin
  perform set_config('lock_timeout','5s',true);
  perform 1 from private.account_guard where id for share;
  select * into intake from private.mrf_pdf_intakes where id=target;
  if not found then return null; end if;
  if action in('claim','read','check','complete','fail') then
    perform 1 from auth.users where id=intake.owner_id for share;
    perform 1 from public.profiles where user_id=intake.owner_id for share;
    perform 1 from public.material_requests where id=intake.request_id for share;
  end if;
  select * into intake from private.mrf_pdf_intakes where id=target for update;
  if action='schedule' then
    update private.mrf_pdf_intakes set cleanup_scheduled=true where id=target;
  elsif action='cleanup' then
    if intake.lease_until>clock_timestamp() then return jsonb_build_object('retryAt',intake.lease_until); end if;
    if intake.state<>'ready' and intake.expires_at>clock_timestamp() then return jsonb_build_object('retryAt',intake.expires_at); end if;
    if intake.state='ready' and intake.expires_at>clock_timestamp() then return jsonb_build_object('retryAt',intake.expires_at); end if;
    delete from private.mrf_pdf_intake_chunks where intake_id=target;
    update private.mrf_pdf_intakes set state=case when state='ready' then state else 'expired' end,proposal=null where id=target;
  elsif not private.mrf_pdf_intake_current(intake) or intake.expires_at<=clock_timestamp() then
    return null;
  elsif action='claim' and intake.state in('pending','running') and coalesce(intake.lease_until<=clock_timestamp(),true) then
    update private.mrf_pdf_intakes set state='running',lease=gen_random_uuid(),lease_until=clock_timestamp()+interval '4 minutes'
      where id=target returning * into intake;
    return jsonb_build_object('lease',intake.lease,'size',intake.size,'sha256',intake.sha256);
  elsif intake.state='running' and intake.lease=lease_id and intake.lease_until>clock_timestamp() then
    if action='read' then return (select jsonb_build_object('encrypted',encode(encrypted_bytes,'base64'))
      from private.mrf_pdf_intake_chunks where intake_id=target and offset_bytes=(patch->>'offset')::bigint); end if;
    if action='check' then return jsonb_build_object('current',true); end if;
    if action='complete' and jsonb_typeof(patch)='object' and octet_length(patch::text)<=500000 then
      update private.mrf_pdf_intakes set state='ready',proposal=patch,lease=null,lease_until=null where id=target;
      delete from private.mrf_pdf_intake_chunks where intake_id=target;
      return jsonb_build_object('ready',true);
    end if;
    if action='fail' then
      update private.mrf_pdf_intakes set state=case when patch->>'reason'='provider' then 'failed' else 'unusable' end,
        reason=patch->>'reason',lease=null,lease_until=null where id=target;
      delete from private.mrf_pdf_intake_chunks where intake_id=target;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.mrf_pdf_intake_current(private.mrf_pdf_intakes) from public,anon,authenticated,service_role;
revoke all on function public.mrf_pdf_intake(jsonb,jsonb),public.mrf_pdf_intake_worker(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mrf_pdf_intake(jsonb,jsonb),public.mrf_pdf_intake_worker(uuid,text,uuid,jsonb) to service_role;

alter function private.request_snapshot(uuid) rename to request_snapshot_before_browser_pdf;
create function private.request_snapshot(target uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.request_snapshot_before_browser_pdf(target)||jsonb_build_object(
    'projectCorrectable',private.mrf_project_correctable(target),
    'browserAutofill',(select a.applied||jsonb_build_object('sha256',i.sha256,'projectId',i.project_id)
      from private.mrf_browser_autofill a join private.mrf_pdf_intakes i on i.id=a.intake_id where a.request_id=target));
$$;
revoke all on function private.request_snapshot(uuid) from public,anon,authenticated,service_role;

alter function private.request_command(jsonb,jsonb) rename to request_before_browser_pdf;
create function private.request_command(actor jsonb,command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  target uuid:=(command->>'mrfId')::uuid;
  operation uuid:=(command->>'requestId')::uuid;
  action text:=command->>'type';
  caller uuid;
  source public.material_requests;
  receipt private.request_operations;
  intake private.mrf_pdf_intakes;
  saved_proof private.mrf_browser_autofill;
  proof jsonb:=command->'browserAutofill';
  answer jsonb;
begin
  if action not in('changeDraftProject','saveDraft','submitMrf') then return private.request_before_browser_pdf(actor,command); end if;
  select * into saved_proof from private.mrf_browser_autofill where request_id=target;
  if action='changeDraftProject' and saved_proof.request_id is null and proof is null then return private.change_mrf_project(actor,command); end if;
  if saved_proof.request_id is null and proof is null then return private.request_before_browser_pdf(actor,command); end if;
  caller:=private.project_actor(actor,false);
  select * into source from public.material_requests where id=target;
  if actor->>'activeRole' is distinct from 'Site Personnel' or source.id is null or not private.request_project_allowed(actor,source.project_id) then
    raise exception 'Current project access required' using errcode='42501';
  end if;
  select * into receipt from private.request_operations where id=operation;
  if receipt.result is not null and receipt.actor_id=caller and receipt.payload=command then return receipt.result; end if;
  if action='changeDraftProject' and proof is distinct from 'null'::jsonb then raise exception 'Clear the former project autofill' using errcode='P4350'; end if;
  if source.version::text is distinct from command->>'expectedVersion' then raise exception 'MRF changed' using errcode='40001'; end if;
  if proof is distinct from 'null'::jsonb then
    select * into intake from private.mrf_pdf_intakes where id=coalesce((proof->>'id')::uuid,saved_proof.intake_id);
    if proof is not null and (intake.id is null or intake.request_id<>target or intake.state<>'ready'
      or (intake.id is distinct from saved_proof.intake_id and (intake.proposal is null or intake.expires_at<=clock_timestamp()
        or intake.owner_id<>caller or intake.access_revision<>actor->>'revision' or intake.request_version<>source.version or intake.project_id<>source.project_id))
      or jsonb_typeof(proof) is distinct from 'object' or octet_length(proof::text)>750000) then
      raise exception 'PDF autofill is stale' using errcode='P4350';
    end if;
    if action='submitMrf' and (intake.project_id is distinct from source.project_id or not exists (
      select 1 from private.request_document_state s join private.request_documents d on d.id=s.current_document
      where s.request_id=target and s.revision::text=command->>'attachmentRevision' and d.sha256=intake.sha256
    )) then raise exception 'PDF autofill does not match the selected attachment' using errcode='P4350'; end if;
  end if;
  if action='changeDraftProject' then answer:=private.change_mrf_project(actor,command);
  else answer:=private.request_before_browser_pdf(actor,command); end if;
  if action='submitMrf' or proof='null'::jsonb then
    delete from private.mrf_browser_autofill where request_id=target;
  elsif proof is not null then
    insert into private.mrf_browser_autofill(request_id,intake_id,applied) values(target,intake.id,proof)
      on conflict(request_id) do update set intake_id=excluded.intake_id,applied=excluded.applied;
  end if;
  if proof is not null and answer->>'changed'='false' and (saved_proof.applied is distinct from nullif(proof,'null'::jsonb)) then
    update public.material_requests set updater_id=caller,updater_name=(select display_name from public.profiles where user_id=caller) where id=target;
    answer:=jsonb_set(answer,'{changed}','true'::jsonb);
  end if;
  answer:=jsonb_set(answer,'{record}',private.request_snapshot(target));
  update private.request_operations set result=answer where id=operation;
  return answer;
end;
$$;
revoke all on function private.request_command(jsonb,jsonb) from public,anon,authenticated,service_role;

create or replace function private.foundation_write(kind text, args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  result jsonb; before_value jsonb; after_value jsonb; old_bindings jsonb;
  operation uuid:=(args->>'operation')::uuid;
  target uuid:=(args->>'target')::uuid;
  affected_project uuid; previous_project uuid; changed boolean:=false; recipient record; prior jsonb;
begin
  perform set_config('lock_timeout','5s',true);
  -- A real write also rejects stale REPEATABLE READ snapshots.
  update private.account_guard set revision=revision+1 where id;
  select coalesce(jsonb_agg(to_jsonb(b)),'[]'::jsonb) into old_bindings
    from private.session_bindings b join public.profiles p on p.user_id=b.user_id
    join auth.sessions s on s.id=b.session_id and s.user_id=b.user_id
    where p.is_active and p.access_revision=b.access_revision and (s.not_after is null or s.not_after>now());
  if kind='project' then
    operation:=(args->'command'->>'requestId')::uuid;
    select to_jsonb(o) into before_value from private.project_operations o where o.id=operation;
    result:=private.project_command(args->'actor',args->'command');
    affected_project:=(result->>'projectId')::uuid;
    changed:=before_value is null and coalesce((result->>'changed')::boolean,false);
  elsif kind='request' then
    operation:=(args->'command'->>'requestId')::uuid;
    select to_jsonb(o) into before_value from private.request_operations o where o.id=operation;
    result:=private.request_command(args->'actor',args->'command');
    previous_project:=(result->>'previousProjectId')::uuid;
    affected_project:=(result->>'projectId')::uuid;
    changed:=before_value is null and coalesce((result->>'changed')::boolean,false);
  elsif kind in('reserve','complete','save','message') then
    if kind='save' then
      before_value:=private.account_view(target);
    else
      select to_jsonb(o) into before_value from private.account_operations o where o.id=operation;
    end if;
    case kind
      when 'reserve' then result:=private.account_reserve(args->'actor',operation,args->'draft');
      when 'complete' then result:=private.account_complete(args->'actor',operation);
      when 'save' then result:=private.account_save(args->'actor',operation,target,args->>'expected_version',args->'draft');
      when 'message' then result:=private.account_message(args->'actor',operation,target,args->>'expected_version',args->>'message_kind',args->>'outcome');
    end case;
    if kind='save' then
      after_value:=private.account_view(target);
    else
      select to_jsonb(o),o.target_id into after_value,target from private.account_operations o where o.id=operation;
    end if;
    changed:=before_value is distinct from after_value;
  elsif kind='bind' then
    target:=(args->>'target_user')::uuid;
    select to_jsonb(p.first_signed_in_at) into before_value from public.profiles p where p.user_id=target;
    result:=to_jsonb(private.bind_session(target,(args->>'target_session')::uuid,args->>'expected_revision',args->>'expected_credential'));
    select to_jsonb(p.first_signed_in_at) into after_value from public.profiles p where p.user_id=target;
    changed:=before_value is distinct from after_value;
  elsif kind='unbind' then
    perform private.unbind_session((args->>'target_user')::uuid,(args->>'target_session')::uuid);
    result:='null'::jsonb;
  else
    raise exception 'Unsupported foundation write' using errcode='23514';
  end if;
  -- Enqueue last. Native Auth reset/logout never acquires the foundation guard.
  -- SHARE orders publication before native session DELETE, or rechecks after it.
  -- No further Auth/profile/project locks may be acquired after this point.
  perform s.id from auth.sessions s join private.session_bindings b on b.session_id=s.id
    order by s.id for share of s;
  for prior in select value from jsonb_array_elements(old_bindings) loop
    if not exists(select 1 from private.session_bindings b join public.profiles p on p.user_id=b.user_id
      where b.session_id=(prior->>'session_id')::uuid and b.access_revision=(prior->>'access_revision')::bigint
        and p.is_active and p.access_revision=b.access_revision) then
      perform realtime.send('{}'::jsonb,'access_changed',
        private.foundation_topic((prior->>'user_id')::uuid,(prior->>'access_revision')::bigint,(prior->>'session_id')::uuid),true);
    end if;
  end loop;
  if changed then
    for recipient in
      select b.* from private.session_bindings b
      join auth.sessions s on s.id=b.session_id and s.user_id=b.user_id
      join public.profiles p on p.user_id=b.user_id
      join auth.users u on u.id=p.user_id
      where p.is_active and p.access_revision=b.access_revision
        and (s.not_after is null or s.not_after>now())
        and not u.is_anonymous and u.email_confirmed_at is not null
        and (u.banned_until is null or u.banned_until<=now())
        and (
          (kind in('project','request') and (
            exists(select 1 from public.role_grants g where g.user_id=p.user_id and g.role<>'Site Personnel')
            or exists(select 1 from public.project_assignments a where a.user_id=p.user_id and a.project_id in (affected_project,previous_project))))
          or (kind not in('project','request') and (
            p.user_id=target
            or exists(select 1 from public.role_grants g where g.user_id=p.user_id and g.role='Administrator')
            or (kind='save' and before_value->'projectIds' is distinct from after_value->'projectIds'
              and exists(select 1 from public.role_grants g where g.user_id=p.user_id and g.role='Project Manager'))))
        )
    loop
      perform realtime.send('{}'::jsonb,'foundation_changed',
        private.foundation_topic(recipient.user_id,recipient.access_revision,recipient.session_id),true);
    end loop;
  end if;
  return result;
end;
$$;
