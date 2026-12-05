alter table private.quotation_intakes
  add column prefilled boolean not null default false;

alter function private.quotation_capture_command(jsonb,jsonb) rename to quotation_capture_before_prefill;

create function private.quotation_capture_command(actor jsonb, command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  operation uuid := (command->>'requestId')::uuid;
  intake private.quotation_intakes;
  draft private.quotation_drafts;
  reply jsonb;
  filled_body jsonb;
  supplier_fields text[] := array['supplierName','address','tin','contactName','email','phone'];
begin
  if not command ? 'intakeId' or exists(select 1 from private.quotation_operations where id=operation) then
    return private.quotation_capture_before_prefill(actor,command);
  end if;

  -- The existing link command checks access, intake ownership, approval and
  -- supplier identity, then admits the originals in this same transaction.
  reply := private.quotation_capture_before_prefill(actor,command);
  if (reply->>'changed')::boolean is distinct from true then return reply; end if;
  select * into intake from private.quotation_intakes
  where id=(command->>'intakeId')::uuid and quote_id=(reply->>'quoteId')::uuid for update;
  if not found or intake.prefilled or intake.proposal is null then return reply; end if;

  select * into strict draft from private.quotation_drafts where id=intake.quote_id;
  filled_body := private.quotation_body(
    draft.body || ((intake.proposal->'body') - supplier_fields),
    draft.request_id
  );
  if exists (
    select 1 from jsonb_array_elements(filled_body->'lines') as entry(line)
    where line->>'sourceFileId' is not null and not exists (
      select 1 from private.quotation_files f
      where f.id=(line->>'sourceFileId')::uuid and f.quote_id=draft.id
        and f.group_id=intake.id and f.state='validating'
    )
  ) then
    raise exception 'Extracted line belongs to another original group' using errcode='23514';
  end if;

  update private.quotation_drafts set body=filled_body where id=draft.id;
  -- Consume the carried result so the original-group commit cannot reapply it.
  update private.quotation_intakes set prefilled=true, proposal=null where id=intake.id;
  perform private.quotation_audit(actor,'quotation.prefill',draft.id,gen_random_uuid(),
    jsonb_build_object('intakeId',intake.id,'linkOperationId',operation,'notes',intake.proposal->'notes',
      'before',reply->'quote','after',private.quotation_view(draft.id)));
  reply := jsonb_set(reply,'{quote}',private.quotation_view(draft.id));
  update private.quotation_operations set result=reply where id=operation;
  return reply;
end $$;

revoke all on function private.quotation_capture_command(jsonb,jsonb),
  private.quotation_capture_before_prefill(jsonb,jsonb) from public,anon,authenticated,service_role;
