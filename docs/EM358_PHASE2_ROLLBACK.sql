-- EM-358 Phase 2 backend — ROLLBACK (not a migration; run only on the Owner's word, newest part first).
-- Undoes, in reverse order:
--   20261213200000_em358_one_open_id_create_request
--   20261211140000_em358_secure_early_draft
--   20261211130000_em358_new_id_notifications
--   20261211120000_em358_identity_paper_access_audit
-- Nothing here deletes a row. Applications, papers, audit rows and notifications written meanwhile all stay.
-- The web needs none of these objects: without hr_new_id_draft it opens the draft at step 4, and without hr_document_access
-- it signs links as before (both fallbacks are in web/src/lib and tested in web/tests/newId.browser.mjs).
-- Each part is one transaction and can be run on its own.

-- ---- 4. one open ID CREATE request per applicant ----
begin;
drop index if exists public.hr_requests_one_open_id_create;
commit;

-- ---- 3. secure early draft ----
begin;
do $$
declare v_job boolean;
begin
  -- the nightly job exists only where pg_cron does (Supabase); a plain database has no cron.job table
  if to_regclass('cron.job') is not null then
    execute $q$select exists (select 1 from cron.job where jobname = 'em358-purge-stale-drafts')$q$ into v_job;
    if v_job then execute $q$select cron.unschedule('em358-purge-stale-drafts')$q$; end if;
  end if;
end $$;
drop trigger if exists employee_applications_em358_placeholder on public.employee_applications;
drop function if exists private.em358_no_placeholder_submit();
drop function if exists public.hr_purge_stale_new_id_drafts(integer);
drop function if exists public.hr_new_id_draft(uuid);
-- private.new_id_placeholder() is kept: drafts opened meanwhile carry that name, and the web hides it by its text.
-- A blank early draft left behind is an ordinary applicant draft of its preparer: it can be finished or rejected as before.
commit;

-- ---- 2. New ID notifications ----
begin;
drop trigger if exists hr_requests_em358_notify on public.hr_requests;
drop trigger if exists employee_applications_em358_returned on public.employee_applications;
drop function if exists private.em358_notify_request();
drop function if exists private.em358_notify_returned();
commit;

-- ---- 1. identity-paper access audit ----
-- The bucket's read rule goes back to the body that was live before (read from production on 13 Dec 2026, equal to
-- 20261125000200_birth_certificate_instead_of_nid.sql). Compare with the copy taken on the release day before running.
begin;
create or replace function private.can_read_employee_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.employee_documents d
    where d.storage_path = p_name and d.archived_at is null
      and (private.is_self_employee(d.employee_id)
           or private.is_open_draft_of_caller(d.employee_id)
           or (d.doc_type in ('nid_front','nid_back','birth_certificate')
               and private.employee_has_permission('hr.employee_sensitive.view', d.employee_id))
           or (d.doc_type not in ('nid_front','nid_back','birth_certificate')
               and private.employee_has_permission('hr.document.view', d.employee_id))))
$$;
drop function if exists public.hr_document_access(text, text);
drop function if exists private.doc_access_logged(uuid);
drop function if exists private.may_read_employee_doc(uuid, text);
drop function if exists private.is_identity_doc(text);
commit;
