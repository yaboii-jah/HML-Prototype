-- One Procurement action composes the existing capture, review and revision
-- commands in a transaction. The outer receipt covers the entire action.
create or replace function private.quotation_review_command(actor jsonb, command jsonb, calculation jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<review_action>>
declare
  kind text := command->>'type';
  operation uuid := (command->>'requestId')::uuid;
  target uuid := (command->>'quoteId')::uuid;
  caller uuid;
  receipt private.quotation_operations;
  draft private.quotation_drafts;
  family private.quotation_families;
  input jsonb;
  result jsonb;
  source_changed boolean;
  linked_lines jsonb;
  match_stamps jsonb;
  actor_snapshot jsonb;
begin
  perform set_config('lock_timeout','5s',true);
  update private.account_guard set revision=revision+1 where id;
  caller := private.quotation_actor(actor,true);
  if operation is null or kind is null or kind not in ('saveDraftReview','confirmAndFinalize') then
    raise exception 'Invalid quotation review action' using errcode='23514';
  end if;
  insert into private.quotation_operations(id,actor_id,payload)
  values(operation,caller,command) on conflict do nothing;
  select * into receipt from private.quotation_operations where id=operation for update;
  if receipt.actor_id is distinct from caller or receipt.payload is distinct from command then
    raise exception 'Retry identity reused' using errcode='P4503';
  end if;
  if receipt.result is not null then return receipt.result; end if;

  select * into draft from private.quotation_drafts where id=target;
  if not found then raise exception 'Quotation unavailable' using errcode='P4501'; end if;
  perform 1 from public.material_requests where id=draft.request_id for update;
  select * into family from private.quotation_families where id=draft.family_id for update;
  select * into draft from private.quotation_drafts where id=target for update;
  if draft.version::text is distinct from command->>'expectedVersion'
    or draft.file_version::text is distinct from command->>'expectedFiles'
    or family.version::text is distinct from command->>'expectedFamily'
    or private.quotation_mrf_archive(draft.request_id)::text is distinct from command->>'expectedMrf' then
    raise exception 'Review the current quotation, originals and MRF' using errcode='40001';
  end if;

  input := jsonb_build_object('quoteId',target,'expectedFiles',command->>'expectedFiles',
    'expectedFamily',command->>'expectedFamily');
  result := private.quotation_command(actor,input || jsonb_build_object(
    'type','save','requestId',gen_random_uuid(),'expectedVersion',draft.version::text,'body',command->'body'));
  source_changed := (result->>'changed')::boolean;
  result := private.quotation_financial_command(actor,input || jsonb_build_object(
    'type','saveFinancial','requestId',gen_random_uuid(),'expectedVersion',result#>>'{quote,version}',
    'review',command->'review'),calculation);
  result := jsonb_set(result,'{changed}',to_jsonb(source_changed or (result->>'changed')::boolean));

  if kind='confirmAndFinalize' then
    result := private.quotation_command(actor,input || jsonb_build_object(
      'type','checkSource','requestId',gen_random_uuid(),'expectedVersion',result#>>'{quote,version}'));
    select coalesce(jsonb_agg(line),'[]'::jsonb) into linked_lines
      from jsonb_array_elements(result#>'{quote,body,lines}') line
      join jsonb_array_elements(command#>'{review,rows}') reviewed on reviewed->>'id'=line->>'id'
      where line->>'requestItemId' is not null and reviewed->>'role'='material';
    -- Save validates MRF ownership and exact decimals. Apply the same required
    -- fields and unit-variance checks as confirmMatch, then stamp all lines once.
    if exists (
      select 1 from jsonb_array_elements(linked_lines) line
      left join public.material_request_items item on item.id=(line->>'requestItemId')::uuid
      where item.id is null or btrim(line->>'description')='' or btrim(line->>'unit')=''
        or nullif(btrim(item.data->>'unit'),'') is null
        or line->>'conversionFactor'=''
        or (
          regexp_replace(lower(regexp_replace(line->>'unit', '^[[:space:]]+|[[:space:]]+$', '', 'g')), '^(pc|pcs|piece|pieces)$', 'pcs') is distinct from
          regexp_replace(lower(regexp_replace(item.data->>'unit', '^[[:space:]]+|[[:space:]]+$', '', 'g')), '^(pc|pcs|piece|pieces)$', 'pcs')
          and btrim(line->>'varianceReason')=''
        )
    ) then
      raise exception 'Review the linked materials and unit conversions' using errcode='P4504';
    end if;
    actor_snapshot := private.document_actor_snapshot(actor);
    select coalesce(jsonb_object_agg(line->>'id',jsonb_build_object(
      'line',line,'fileVersion',draft.file_version::text,'actor',actor_snapshot)),'{}'::jsonb)
      into match_stamps from jsonb_array_elements(linked_lines) line;
    update private.quotation_drafts set matches=matches||match_stamps,version=version+1
      where id=target and matches is distinct from matches||match_stamps;
    select * into draft from private.quotation_drafts where id=target;
    result := private.quotation_financial_command(actor,input || jsonb_build_object(
      'type','checkFinancial','requestId',gen_random_uuid(),'expectedVersion',draft.version::text,
      'expectedFinancial',result#>>'{quote,financial,version}'),null);
    result := private.quotation_financial_command(actor,input || jsonb_build_object(
      'type','finalize','requestId',gen_random_uuid(),'expectedVersion',result#>>'{quote,version}',
      'expectedFinancial',result#>>'{quote,financial,version}'),calculation);
    perform private.quotation_audit(actor,'quotation.confirmAndFinalize',target,operation,
      jsonb_build_object('revisionId',result#>>'{quote,revision,id}','matchedLineIds',result#>'{quote,matches}'));
  end if;

  update private.quotation_operations set result=review_action.result where id=operation;
  return result;
end $$;

revoke all on function private.quotation_review_command(jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function private.quotation_review_command(jsonb,jsonb,jsonb) to service_role;

create or replace function public.quotation_financial_command(actor jsonb,command jsonb,calculation jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
  select case when command->>'type' in ('saveDraftReview','confirmAndFinalize')
    then private.quotation_review_command(actor,command,calculation)
    else private.quotation_financial_command(actor,command,calculation)
  end;
$$;
