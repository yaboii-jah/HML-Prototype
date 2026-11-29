alter table private.quotation_intakes add column batch_group boolean not null default false;
drop index private.quotation_open_intake;
create unique index quotation_open_intake on private.quotation_intakes(request_id,owner_id)
  where state not in('saved','closed') and not batch_group;
create index quotation_batch_intakes on private.quotation_intakes(request_id,owner_id)
  where state not in('saved','closed') and batch_group;

create or replace function private.quotation_intake_command(actor jsonb,command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare target uuid:=(command->>'mrfId')::uuid; action text:=command->>'type'; caller uuid;
  batch boolean:=coalesce(command->>'batch'='true',false); group_id uuid;
  i private.quotation_intakes; item jsonb; archive uuid; n integer:=0; total bigint:=0; dispatch boolean:=false;
begin
  perform set_config('lock_timeout','5s',true);
  perform 1 from private.account_guard where id for share;
  caller:=private.quotation_actor(actor,true);
  perform 1 from public.material_requests r where r.id=target and private.request_project_allowed(actor,r.project_id) for share;
  if not found then raise exception 'MRF access denied' using errcode='42501'; end if;
  if action='list' then
    return jsonb_build_object('ids', coalesce((
      select jsonb_agg(x.id order by x.expires_at,x.id)
      from private.quotation_intakes x
      where x.request_id=target and x.owner_id=caller
        and x.state not in('saved','closed') and x.expires_at>clock_timestamp()
    ),'[]'::jsonb));
  end if;
  if action='begin' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'quotation-intake:'||target::text||':'||caller::text,0));
  end if;
  group_id:=case when action='begin' and batch then (command->>'operationId')::uuid
    else (command->>'intakeId')::uuid end;
  archive:=private.quotation_mrf_archive(target);
  update private.quotation_intakes set state='closed',proposal=null
    where request_id=target and owner_id=caller and state not in('saved','closed') and expires_at<=clock_timestamp();
  select * into i from private.quotation_intakes x where x.request_id=target and x.owner_id=caller
    and (x.id=group_id or group_id is null and not x.batch_group and x.state not in('saved','closed'))
    order by x.expires_at desc limit 1 for update;
  if action='begin' and i.id is null then
    if archive is null or not private.mrf_ready(target) then raise exception 'Current archived MRF required' using errcode='P4502'; end if;
    if jsonb_typeof(command->'files') is distinct from 'array' or jsonb_array_length(command->'files') not between 1 and 12
      or not coalesce(command->>'folderId' ~ '^[A-Za-z0-9_-]{10,}$',false) then raise exception 'Invalid intake originals' using errcode='23514'; end if;
    insert into private.quotation_intakes(id,request_id,archive_id,owner_id,actor,folder_id,descriptors,batch_group)
      values((command->>'operationId')::uuid,target,archive,caller,private.document_actor_snapshot(actor),command->>'folderId',command->'files',batch) returning * into i;
    for item in select value from jsonb_array_elements(command->'files') loop
      if not coalesce(length(item->>'name') between 1 and 240 and item->>'mime' in('application/pdf','image/jpeg','image/png','image/webp')
        and jsonb_typeof(item->'size')='number' and item->>'size' ~ '^[0-9]+$' and (item->>'size')::bigint between 5 and 20971520
        and item->>'sha256' ~ '^[a-f0-9]{64}$',false) then raise exception 'Invalid intake original' using errcode='23514'; end if;
      n:=n+1; total:=total+(item->>'size')::bigint;
      insert into private.quotation_intake_files(intake_id,position,name,mime,size,sha256)
        values(i.id,n,item->>'name',item->>'mime',(item->>'size')::bigint,item->>'sha256');
    end loop;
    if total>47185920 then raise exception 'Intake exceeds file limit' using errcode='23514'; end if;
  elsif action='begin' and i.descriptors is distinct from command->'files' then
    raise exception 'An intake already exists' using errcode='P4551';
  end if;
  if i.id is null or i.state in('saved','closed') then return jsonb_build_object('state','idle'); end if;
  if action='cancel' then
    update private.quotation_intakes set state='closed',proposal=null where id=i.id;
    return jsonb_build_object('state','idle','cleanupId',i.id);
  end if;
  if i.actor->>'revision' is distinct from actor->>'revision' or not private.quotation_intake_current(i) then
    return jsonb_build_object('state','stale','id',i.id);
  end if;
  if action='start' and i.state in('open','failed') and not exists(select 1 from private.quotation_intake_files f where f.intake_id=i.id and not f.uploaded) then
    update private.quotation_intakes set state='pending',reason=null,dispatch_after=clock_timestamp() where id=i.id returning * into i;
  end if;
  if i.state in('pending','running') and i.dispatch_after<=clock_timestamp() and coalesce(i.lease_until<=clock_timestamp(),true) then
    update private.quotation_intakes set dispatch_after=clock_timestamp()+interval '15 seconds' where id=i.id;
    dispatch:=true;
  end if;
  return jsonb_build_object('id',i.id,'state',i.state,'reason',i.reason,'verified',i.verified,'expiresAt',i.expires_at,
    'schedule',not i.cleanup_scheduled,'dispatch',dispatch,
    'supplier',case when i.state='ready' then (select jsonb_object_agg(k,i.proposal->'body'->k)
      from unnest(array['supplierName','address','tin','contactName','email','phone']) k) end,
    'files',(select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime,'size',f.size,
      'sha256',f.sha256,'offset',f.offset_bytes,'uploaded',f.uploaded) order by f.position) from private.quotation_intake_files f where f.intake_id=i.id));
end;
$$;

