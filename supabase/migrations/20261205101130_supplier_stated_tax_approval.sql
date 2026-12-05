-- Admit supplier-stated tax from an immutable quotation through awards and PO conversion.
create or replace function private.purchasing_without_payment_review_body(target uuid,quote uuid,body jsonb,previous jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare q private.quotation_drafts; revision private.quotation_revisions; line jsonb; source jsonb; config jsonb; prior jsonb; adjusted jsonb:='[]'; ids text[]:='{}'; expected_adjustments bigint; basis_changed boolean;
begin
  select * into q from private.quotation_drafts where id=quote and request_id=target;
  select * into revision from private.quotation_revisions where quote_id=q.id;
  if revision.id is null or jsonb_typeof(body->'lines') is distinct from 'array' or jsonb_array_length(body->'lines') not between 1 and 1000
    or jsonb_typeof(body->'fields') is distinct from 'object' or jsonb_typeof(body->'adjustments') is distinct from 'array'
    or length(btrim(body->>'reason')) not between 5 and 2000 then raise exception 'Review the supplier reason and order fields' using errcode='23514'; end if;
  basis_changed:=coalesce((select jsonb_agg(l-array['discountReason','discountConfirmed'] order by l->>'id') from jsonb_array_elements(coalesce(previous->'lines','[]')) l),'[]')
    is distinct from coalesce((select jsonb_agg(l-array['discountReason','discountConfirmed'] order by l->>'id') from jsonb_array_elements(body->'lines') l),'[]');
  for line in select * from jsonb_array_elements(body->'lines') loop
    if line->>'id'=any(ids) or line->>'sourceLineId'=any(ids) then raise exception 'Duplicate order row' using errcode='23514'; end if;
    ids:=ids||array[line->>'id',line->>'sourceLineId'];
    select l into source from jsonb_array_elements(revision.snapshot->'source'->'lines') l where l->>'id'=line->>'sourceLineId';
    select c into config from jsonb_array_elements(revision.snapshot->'review'->'rows') c where c->>'id'=line->>'sourceLineId';
    if source is null or config->>'role' is distinct from 'material' or source->>'requestItemId' is distinct from line->>'itemId'
      or not exists(select 1 from public.material_request_items i where i.id=(line->>'itemId')::uuid and i.request_id=target)
      or revision.snapshot->'matches'->(source->>'id')->'line' is distinct from source
      or revision.snapshot->'matches'->(source->>'id')->>'fileVersion' is distinct from revision.file_version::text then raise exception 'Confirmed matched source material required' using errcode='23514'; end if;
    if config->>'discountType'<>'fixed' and coalesce(line->>'fixedDiscount','')<>'' then raise exception 'Quoted percentage rates and discount classification are fixed' using errcode='23514'; end if;
    if jsonb_typeof(line->'quantity') is distinct from 'string' or jsonb_typeof(line->'offeredQuantity') is distinct from 'string'
      or length(line->>'quantity')>80 or length(line->>'offeredQuantity')>80 or line->>'quantity' !~ '^[0-9]+(\.[0-9]+)?$' or line->>'offeredQuantity' !~ '^[0-9]+(\.[0-9]+)?$'
      or (line->>'quantity')::numeric<=0 or (line->>'offeredQuantity')::numeric<=0
      or (line->>'offeredQuantity')::numeric*(source->>'conversionFactor')::numeric<>(line->>'quantity')::numeric
      or (line->>'offeredQuantity')::numeric>(source->>'quantity')::numeric then raise exception 'Exact positive source quantity required' using errcode='23514'; end if;
    select p into prior from jsonb_array_elements(coalesce(previous->'lines','[]')) p where p->>'id'=line->>'id';
    if prior is null or (prior-array['discountConfirmed','discountReason']) is distinct from (line-array['discountConfirmed','discountReason']) then line:=line||'{"discountConfirmed":false}'; end if;
    adjusted:=adjusted||jsonb_build_array(line);
  end loop;
  body:=jsonb_set(body,'{lines}',adjusted); adjusted:='[]';
  select (select count(*) from jsonb_array_elements(revision.snapshot->'review'->'rows') c where c->>'role' in('shipping','other','discount'))+
    (select count(*) from jsonb_array_elements(revision.snapshot->'review'->'adjustments') c where c->>'kind' in('shipping','other','discount','supplier_tax')) into expected_adjustments;
  if jsonb_array_length(body->'adjustments')<>expected_adjustments then raise exception 'Review every quoted adjustment; no invented charges' using errcode='23514'; end if;
  ids:='{}';
  for line in select * from jsonb_array_elements(body->'adjustments') loop
    if (line->>'sourceKind')||':'||(line->>'id')=any(ids) or line->>'sourceKind' not in('line','adjustment') then raise exception 'Invalid adjustment identity' using errcode='23514'; end if;
    ids:=array_append(ids,(line->>'sourceKind')||':'||(line->>'id'));
    if line->>'sourceKind'='line' then
      select c into config from jsonb_array_elements(revision.snapshot->'review'->'rows') c where c->>'id'=line->>'id' and c->>'role' in('shipping','other','discount');
    else
      select c into config from jsonb_array_elements(revision.snapshot->'review'->'adjustments') c where c->>'id'=line->>'id' and c->>'kind' in('shipping','other','discount','supplier_tax');
      if config->>'calculation'='percentage' then
        select s into source from jsonb_array_elements(revision.snapshot->'source'->'adjustments') s where s->>'id'=line->>'id';
        if nullif(line->>'amount','')::numeric is distinct from abs((source->>'value')::numeric) then raise exception 'Quoted percentage rates cannot change' using errcode='23514'; end if;
      end if;
    end if;
    if config is null then raise exception 'Unquoted adjustment cannot be added' using errcode='23514'; end if;
    select p into prior from jsonb_array_elements(coalesce(previous->'adjustments','[]')) p where p->>'id'=line->>'id' and p->>'sourceKind'=line->>'sourceKind';
    if basis_changed or prior is null or (prior-array['confirmed','reason']) is distinct from (line-array['confirmed','reason']) then line:=line||'{"confirmed":false}'; end if;
    adjusted:=adjusted||jsonb_build_array(line);
  end loop;
  return jsonb_set(body,'{adjustments}',adjusted);
end $$;

create or replace function private.purchasing_po_body(target uuid,quote uuid,body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare revision private.quotation_revisions; line jsonb; source jsonb; config jsonb; value text; lines jsonb:='[]'; adjustments jsonb:='[]';
begin
  select * into revision from private.quotation_revisions where quote_id=quote;
  for line in select * from jsonb_array_elements(body->'lines') loop
    select s into source from jsonb_array_elements(revision.snapshot->'source'->'lines') s where s->>'id'=line->>'sourceLineId';
    select c into config from jsonb_array_elements(revision.snapshot->'review'->'rows') c where c->>'id'=line->>'sourceLineId';
    value:=case when config->>'discountType'='fixed' and (line->>'offeredQuantity')::numeric=(source->>'quantity')::numeric then regexp_replace(source->>'discountValue','^-','') else '' end;
    lines:=lines||jsonb_build_array(line||jsonb_build_object('fixedDiscount',value,'discountReason','','discountConfirmed',false));
  end loop;
  for config in select * from jsonb_array_elements(revision.snapshot->'review'->'rows') c where c->>'role' in('shipping','other','discount') loop
    select c->>'input' into value from jsonb_array_elements(revision.snapshot->'calculation'->'rows') c where c->>'id'=config->>'id';
    adjustments:=adjustments||jsonb_build_array(jsonb_build_object('id',config->>'id','sourceKind','line','include',true,'amount',regexp_replace(value,'^-',''),'reason','','confirmed',false));
  end loop;
  for config in select * from jsonb_array_elements(revision.snapshot->'review'->'adjustments') c where c->>'kind' in('shipping','other','discount','supplier_tax') loop
    select s->>'value' into value from jsonb_array_elements(revision.snapshot->'source'->'adjustments') s where s->>'id'=config->>'id';
    adjustments:=adjustments||jsonb_build_array(jsonb_build_object('id',config->>'id','sourceKind','adjustment','include',true,'amount',regexp_replace(value,'^-',''),'reason','','confirmed',false));
  end loop;
  return private.purchasing_validate_body(target,quote,body||jsonb_build_object('lines',lines,'adjustments',adjustments),null);
end $$;

-- Freeze confirmed withholding and payable in the approved PO and its retained snapshot.
create or replace function private.accounting_command(actor jsonb,command jsonb,snapshot jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare
  caller uuid; target uuid:=(command->>'targetId')::uuid; operation uuid:=(command->>'requestId')::uuid;
  kind text:=command->>'type'; reason text:=btrim(coalesce(command->>'reason',''));
  r private.purchasing_records; parent public.material_requests; p public.projects;
  receipt private.accounting_operations; a private.po_approvals; sub private.po_submissions;
  job private.po_archive_jobs; actor_value jsonb; payload jsonb; result jsonb;
  approved_calculation jsonb; withholding numeric; supplier_tax boolean;
  current_mrf uuid; mapping uuid; next_version bigint; amount numeric; created timestamptz:=clock_timestamp();
begin
  perform set_config('lock_timeout','5s',true);
  update private.account_guard set revision=revision+1 where id;
  caller:=private.quotation_actor(actor);
  perform 1 from auth.sessions where id=(actor->>'sessionId')::uuid and user_id=caller for share;
  if not found then raise exception 'Current session required' using errcode='42501'; end if;
  if kind in ('submitPo','recallPo') then
    if actor->>'activeRole'<>'Procurement' then raise exception 'Procurement required' using errcode='42501'; end if;
  elsif kind in ('approvePo','holdPo','returnPo','rejectPo','revokePo','reconfirmPo','retryPoArchive') then
    if actor->>'activeRole'<>'Accounting' then raise exception 'Accounting required' using errcode='42501'; end if;
  else raise exception 'Unsupported Accounting action' using errcode='23514'; end if;
  payload:=jsonb_build_object('command',command,'role',actor->>'activeRole');
  select * into receipt from private.accounting_operations where id=operation;
  if found then
    if receipt.actor_id<>caller or receipt.payload<>payload then raise exception 'Retry identity reused' using errcode='P4803'; end if;
    return receipt.result;
  end if;
  select pr.* into r from private.purchasing_records pr where pr.id=target and pr.kind='po';
  if r.id is null or r.request_id::text is distinct from command->>'mrfId' then raise exception 'PO unavailable' using errcode='P4801'; end if;
  select * into p from public.projects where id=r.project_id for update;
  select * into parent from public.material_requests where id=r.request_id for update;
  select * into r from private.purchasing_records where id=target for update;
  if r.version::text is distinct from command->>'expectedPoVersion'
    or coalesce((select version::text from private.purchasing_heads where request_id=r.request_id),'0') is distinct from command->>'expectedVersion'
    or private.demand_snapshot(r.request_id)->>'version' is distinct from command->>'expectedDemand'
    or p.version::text is distinct from command->>'expectedProjectVersion'
    or (select version::text from private.quotation_families where id=(select family_id from private.quotation_drafts where id=r.quote_id)) is distinct from command->>'expectedFamily'
    or coalesce(private.quotation_mrf_archive(r.request_id)::text,'') is distinct from coalesce(command->>'expectedMrfArchive','') then
    raise exception 'PO, source, MRF or budget changed' using errcode='40001';
  end if;
  actor_value:=private.document_actor_snapshot(actor);
  current_mrf:=private.quotation_mrf_archive(r.request_id);
  if kind not in ('submitPo','approvePo') and length(reason) not between 5 and 2000 then
    raise exception 'Give a reason of at least five characters' using errcode='P4904';
  end if;

  if kind='submitPo' then
    if r.state<>'active' or r.po_status not in ('draft','returned') then raise exception 'PO is locked' using errcode='P4902'; end if;
    if not coalesce((private.purchasing_preparation_view(r.id)->>'checked')::boolean,false)
      or not private.po_terms_ready(r.body) or snapshot is null
      or snapshot->'po'->'body' is distinct from r.body
      or snapshot->'po'->'calculation' is distinct from r.calculation
      or snapshot->'po'->>'id' is distinct from r.id::text then
      raise exception 'Complete and confirm the current saved PO first' using errcode='P4904';
    end if;
    insert into private.po_submissions(po_id,request_id,actor_id,actor,snapshot,mrf_archive_id)
      values(r.id,r.request_id,caller,actor_value,snapshot,current_mrf) returning * into sub;
    update private.purchasing_records set po_status='submitted',submission_id=sub.id where id=r.id;
  elsif kind='recallPo' then
    if r.po_status not in ('submitted','held') then raise exception 'Submitted or Held PO required' using errcode='P4902'; end if;
    update private.purchasing_records set po_status='draft',checked=null where id=r.id;
  elsif kind in ('holdPo','returnPo','rejectPo','approvePo') then
    if r.state<>'active' or r.po_status not in ('submitted','held') then raise exception 'Current submission required' using errcode='P4902'; end if;
    if kind='approvePo' then
      if private.po_cannot_approve(r.id,caller) then raise exception 'PO preparers and submitters cannot approve' using errcode='P4903'; end if;
      if not coalesce((private.purchasing_preparation_view(r.id)->>'checked')::boolean,false)
        or not private.po_terms_ready(r.body) then raise exception 'Review current source, pricing and payment terms' using errcode='P4904'; end if;
      amount:=private.project_money(r.calculation->'gross');
      if amount<=0 or (r.calculation->>'net')::numeric<0
        or not exists(select 1 from public.scopes s where s.id=parent.scope_id and s.project_id=r.project_id)
        or coalesce(private.scope_uncommitted(parent.scope_id),-1)<amount then
        raise exception 'Insufficient uncommitted allocation for approved gross' using errcode='P4901'; end if;
      select * into sub from private.po_submissions where id=r.submission_id;
      approved_calculation:=r.calculation;
      supplier_tax:=exists(select 1 from jsonb_array_elements(r.calculation->'adjustments') adj where adj->>'role'='supplier_tax');
      if supplier_tax then
        if coalesce(command->>'withholdingAmount','') !~ '^[0-9]{1,16}(\.[0-9]{1,2})?$' or length(reason) not between 5 and 2000 then
          raise exception 'Confirm supplier withholding before approval' using errcode='P4910';
        end if;
        withholding:=(command->>'withholdingAmount')::numeric;
        if withholding>amount then
          raise exception 'Withholding cannot exceed the approved gross' using errcode='P4910';
        end if;
        approved_calculation:=approved_calculation||jsonb_build_object(
          'withholding',jsonb_build_object('amount',withholding::numeric(18,2)::text,'reason',reason),
          'net',(amount-withholding)::numeric(18,2)::text);
      elsif command ? 'withholdingAmount' then
        raise exception 'Manual withholding applies only to a supplier-stated tax charge' using errcode='P4910';
      end if;
      if sub.mrf_archive_id is distinct from current_mrf then raise exception 'Submission MRF changed' using errcode='40001'; end if;
      select id into mapping from private.project_document_folders where project_id=r.project_id and current;
      if mapping is null then raise exception 'Project folder required' using errcode='P4201'; end if;
      select coalesce(max(version),0)+1 into next_version from private.po_approvals where po_id=r.id;
      insert into private.po_approvals(po_id,request_id,project_id,scope_id,submission_id,version,snapshot,actor,approved_at)
        values(r.id,r.request_id,r.project_id,parent.scope_id,sub.id,next_version,
          jsonb_set(sub.snapshot,'{po,calculation}',approved_calculation)||jsonb_build_object('mrfArchiveId',current_mrf,'approvedAt',created,'approvedBy',actor_value),actor_value,created)
        returning * into a;
      insert into private.budget_commitment_entries(approval_id,project_id,scope_id,kind,amount,actor)
        values(a.id,r.project_id,parent.scope_id,'commit',amount,actor_value);
      insert into private.po_archive_jobs(approval_id,actor,original_actor,folder_mapping_id) values(a.id,actor,actor,mapping);
      update private.purchasing_records set po_status='approved',approval_id=a.id,calculation=approved_calculation where id=r.id;
    else
      update private.purchasing_records set
        po_status=case kind when 'holdPo' then 'held' when 'returnPo' then 'returned' else 'rejected' end,
        state=case when kind='rejectPo' then 'cancelled' else state end,
        checked=case when kind='holdPo' then checked else null end where id=r.id;
      if kind='rejectPo' then
        perform private.purchasing_apply_claims(actor,r.request_id,operation,command->>'expectedDemand',reason);
      end if;
    end if;
  elsif kind='revokePo' then
    if r.po_status<>'approved' or r.approval_id is null then raise exception 'Current unissued approval required' using errcode='P4902'; end if;
    select * into a from private.po_approvals where id=r.approval_id;
    insert into private.budget_commitment_entries(approval_id,project_id,scope_id,kind,amount,actor)
      select a.id,a.project_id,a.scope_id,'release',-e.amount,actor_value
      from private.budget_commitment_entries e where e.approval_id=a.id and e.kind='commit';
    update private.purchasing_records set po_status='returned',approval_id=null,checked=null,
      calculation=case when r.calculation ? 'withholding' then
        (select submission.snapshot#>'{po,calculation}' from private.po_submissions submission where submission.id=a.submission_id)
        else r.calculation end
      where id=r.id;
  elsif kind='reconfirmPo' then
    if r.po_status<>'approved' or private.po_cannot_approve(r.id,caller) then
      raise exception 'Independent Accounting approval required' using errcode='P4903'; end if;
    if current_mrf is null or not private.mrf_ready(r.request_id)
      or exists(select 1 from private.quotation_revision_events e where e.revision_id=r.revision_id and e.kind='withdraw')
      or not exists(select 1 from private.quotation_revision_events e where e.revision_id=r.revision_id and e.kind='reconfirmMrf' and e.mrf_archive_id=current_mrf) then
      raise exception 'Procurement must reconfirm the corrected MRF first' using errcode='P4904'; end if;
  else
    select * into job from private.po_archive_jobs where id=(command->>'archiveId')::uuid and approval_id in (select id from private.po_approvals where po_id=r.id) for update;
    if job.id is null or job.state not in ('failed','paused') then raise exception 'Archive is complete or processing' using errcode='P4904'; end if;
    select id into mapping from private.project_document_folders where project_id=r.project_id and current;
    if mapping is null then raise exception 'Project folder required' using errcode='P4201'; end if;
    update private.po_archive_jobs set attempts=attempts||jsonb_build_array(jsonb_build_object('actor',job.actor,'folder',job.folder_mapping_id,
      'checkpoint',job.checkpoint,'state',job.state,'message',job.message,'retriedAt',created,'retriedBy',actor_value)),
      actor=actor,folder_mapping_id=mapping,checkpoint=case when mapping=job.folder_mapping_id then job.checkpoint else '{}' end,
      state='pending',lease=null,lease_until=null,dispatched_at=null,message=null where id=job.id;
  end if;
  insert into private.po_review_events(po_id,approval_id,mrf_archive_id,action,reason,actor)
    values(r.id,coalesce(a.id,r.approval_id),current_mrf,kind,reason,actor_value);
  update private.purchasing_records set version=version+1,updated_at=created,
    checked=case when kind in ('submitPo','holdPo') then jsonb_set(checked,'{version}',to_jsonb((version+1)::text)) else checked end where id=r.id;
  insert into private.purchasing_heads(request_id,version) values(r.request_id,1)
    on conflict(request_id) do update set version=private.purchasing_heads.version+1;
  insert into private.audit_events(actor_user_id,actor_name,actor_role,action,entity_type,entity_id,request_id,details)
    select caller,display_name,actor->>'activeRole','purchasing.'||kind,'purchasing',r.request_id,operation,
      jsonb_build_object('targetId',r.id,'reason',reason,'approvalId',coalesce(a.id,r.approval_id)) from public.profiles where user_id=caller;
  result:=jsonb_build_object('targetId',r.id,'changed',true);
  insert into private.accounting_operations values(operation,caller,r.request_id,payload,result);
  perform private.quotation_notify();
  return result;
end $$;
