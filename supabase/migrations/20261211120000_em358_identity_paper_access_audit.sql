-- EM-358 Phase 2 (#370, Claude backend/security): every view, download and share of an identity paper
-- (NID front, NID back, birth certificate) leaves a row in the existing append-only audit_logs, and the
-- private bucket refuses to sign a link for one unless that row was written first.
--
-- No new table, bucket or module. Who may read a paper does not change (role, zone and hub scope through
-- private.employee_has_permission, the open-draft preparer, the person themself); only the trail is added.
--
--   public.hr_document_access(path, action)  action = view | download | share
--     allowed  → one audit row  DOC_VIEW / DOC_DOWNLOAD / DOC_SHARE, returns true
--     refused  → one audit row  DOC_ACCESS_DENIED, returns false (nothing about the paper is revealed)
--   private.can_read_employee_object(name)   (storage.objects read policy, unchanged otherwise)
--     identity paper of someone else → also needs the caller's own DOC_* row for that paper in the last 5 minutes
--
-- The audit row holds the document id, its type and the employee id: never the NID number, a name or the file.
-- The person's own papers (My Profile) need no row: reading one's own card is not an access to watch.

create or replace function private.is_identity_doc(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('nid_front', 'nid_back', 'birth_certificate')
$$;

-- The read rule of 20261125000200, as one function, so the policy, the row policy and the RPC cannot drift apart.
create or replace function private.may_read_employee_doc(p_employee uuid, p_type text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_self_employee(p_employee)
      or private.is_open_draft_of_caller(p_employee)
      or (private.is_identity_doc(p_type) and private.employee_has_permission('hr.employee_sensitive.view', p_employee))
      or (not private.is_identity_doc(p_type) and private.employee_has_permission('hr.document.view', p_employee))
$$;

create or replace function private.doc_access_logged(p_document uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.audit_logs l
                  where l.actor_id = auth.uid()
                    and l.occurred_at > now() - interval '5 minutes'
                    and l.table_name = 'employee_documents'
                    and l.record_id = p_document::text
                    and l.action in ('DOC_VIEW', 'DOC_DOWNLOAD', 'DOC_SHARE'))
$$;

create or replace function private.can_read_employee_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.employee_documents d
    where d.storage_path = p_name and d.archived_at is null
      and private.may_read_employee_doc(d.employee_id, d.doc_type)
      and (not private.is_identity_doc(d.doc_type)
           or private.is_self_employee(d.employee_id)
           or private.doc_access_logged(d.id)))
$$;

create or replace function public.hr_document_access(p_path text, p_action text default 'view') returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  d public.employee_documents%rowtype;
  v_ok boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('view', 'download', 'share') then
    raise exception 'Unknown document action' using errcode = '22023';
  end if;
  select * into d from public.employee_documents where storage_path = p_path and archived_at is null;
  v_ok := d.id is not null and private.may_read_employee_doc(d.employee_id, d.doc_type);

  if v_ok then
    -- other papers (photo, CV…) are logged too when they are downloaded or shared, so the trail of what left the app is whole
    if private.is_identity_doc(d.doc_type) or p_action <> 'view' then
      perform private.write_audit('DOC_' || upper(p_action), 'hr', 'employee_documents', d.id::text, null,
        jsonb_build_object('doc_type', d.doc_type, 'employee_id', d.employee_id, 'action', p_action), null);
    end if;
    return true;
  end if;

  -- a refused try is kept as well; it names only what was asked, so it reveals nothing about a paper the caller may not see
  perform private.write_audit('DOC_ACCESS_DENIED', 'hr', 'employee_documents', d.id::text, null,
    jsonb_build_object('action', p_action, 'known', d.id is not null), null);
  return false;
end $$;

revoke all on function public.hr_document_access(text, text) from public, anon;
grant execute on function public.hr_document_access(text, text) to authenticated;
revoke all on function private.may_read_employee_doc(uuid, text) from public;
revoke all on function private.doc_access_logged(uuid) from public;
