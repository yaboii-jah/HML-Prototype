create function private.mrf_form_preview(
  actor jsonb, target_request uuid, expected_version text, expected_attachment_revision text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  request_row public.material_requests;
  project_row public.projects;
  attachment private.request_document_state;
  submission private.mrf_submissions;
  approval private.mrf_archive_snapshots;
  form jsonb;
  source_id uuid;
  source_name text;
begin
  -- Session authorization takes row locks and requires a writable transaction.
  perform private.project_actor(actor,false);
  select * into request_row from public.material_requests where id=target_request;
  if not found or not private.request_project_allowed(actor,request_row.project_id) then return null; end if;
  if request_row.version::text is distinct from expected_version then return jsonb_build_object('stale',true); end if;

  if request_row.status='approved' then
    select * into approval from private.mrf_archive_snapshots where request_id=target_request order by version desc limit 1;
  end if;

  if private.mrf_editable(target_request) then
    select * into attachment from private.request_document_state where request_id=target_request;
    if coalesce(attachment.revision,1)::text is distinct from expected_attachment_revision then
      return jsonb_build_object('stale',true);
    end if;
    source_id:=attachment.current_document;
    if request_row.correction_kind='documents' then
      form:=approval.snapshot;
    else
      select * into project_row from public.projects where id=request_row.project_id;
      form:=jsonb_build_object('ref',request_row.ref,'projectName',project_row.name,'projectLocation',project_row.location,
        'draft',private.request_draft_snapshot(target_request)->'draft');
    end if;
  elsif request_row.status in ('submitted','rejected') or request_row.correction_state='submitted' then
    select * into submission from private.mrf_submissions where id=request_row.submission_id and request_id=target_request;
    form:=submission.snapshot;
    source_id:=submission.source_document;
  elsif request_row.status='approved' then
    if private.mrf_ready(target_request) then return jsonb_build_object('stale',true); end if;
    form:=approval.snapshot;
    source_id:=approval.source_document;
  end if;

  if form is null then return null; end if;
  select name into source_name from private.request_documents where id=source_id and request_id=target_request;
  return form||jsonb_build_object('sourceName',source_name);
end;
$$;

create function public.mrf_form_preview(
  actor jsonb, target_request uuid, expected_version text, expected_attachment_revision text
) returns jsonb language sql volatile security definer set search_path='' as $$
  select private.mrf_form_preview(actor,target_request,expected_version,expected_attachment_revision);
$$;

revoke all on function private.mrf_form_preview(jsonb,uuid,text,text) from public,anon,authenticated,service_role;
revoke all on function public.mrf_form_preview(jsonb,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.mrf_form_preview(jsonb,uuid,text,text) to service_role;
