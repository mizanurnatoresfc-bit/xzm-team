-- EM-358 Phase 2 (#370, Claude backend: "secure early server draft and recovery, no sensitive browser persistence;
-- preserve existing approval, duplicate checks and cleanup of abandoned drafts").
--
-- Today the server draft opens at step 4 (hr_start_application needs name, phone, post), so the card pictures, NID number and
-- photo of steps 1–2 live only in the page's memory and are lost when the app closes. This lets the wizard open the draft at
-- step 1 with only the hub, on the same tables, row security and private bucket — nothing goes to the browser's storage:
--
--   public.hr_new_id_draft(hub)            the caller's own empty draft in that hub is reused (opening the wizard ten times
--                                          leaves one blank draft, not ten); otherwise a new applicant + draft application.
--                                          The name is a fixed placeholder until step 3; the phone stays empty (null).
--   guard on employee_applications         an application still carrying the placeholder name can never be sent.
--   public.hr_purge_stale_new_id_drafts(d) drafts nobody touched for d days (default 30) are closed as "rejected — abandoned",
--                                          their private boxes (NID, date of birth, parents, addresses) are emptied so the
--                                          number is free again (the row stays: private rows are never deleted), their papers are archived (no link can be signed for them), one audit row each.
--                                          Super Admin or the scheduler only. Returned applications are never purged.
-- Duplicate NID / phone checks are the existing unique indexes: with the draft open at step 1, a number already on file is
-- refused when step 1 is saved, not at step 4.

create or replace function private.new_id_placeholder() returns text
language sql immutable set search_path = '' as $$ select 'নতুন আবেদন (খসড়া)'::text $$;

create or replace function public.hr_new_id_draft(p_hub uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_zone uuid; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  v_zone := private.hub_zone(p_hub);
  if v_zone is null then raise exception 'হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.application.create', v_zone, p_hub) then
    raise exception 'এই হাবে নতুন আইডির আবেদন খোলার অনুমতি নেই' using errcode = '42501';
  end if;
  -- one blank draft per preparer and hub: nothing typed, no private row, no paper yet
  select e.id into v_id
    from public.employees e join public.employee_applications a on a.employee_id = e.id
   where e.created_by = auth.uid() and e.hub_id = p_hub and e.status = 'applicant' and e.archived_at is null
     and e.full_name = private.new_id_placeholder() and e.mobile is null and a.status = 'draft'
     and not exists (select 1 from public.employee_sensitive s where s.employee_id = e.id)
     and not exists (select 1 from public.employee_documents d where d.employee_id = e.id and d.archived_at is null)
   order by e.created_at desc limit 1;
  if v_id is not null then return v_id; end if;

  insert into public.employees (full_name, hub_id) values (private.new_id_placeholder(), p_hub) returning id into v_id;
  perform private.create_application_row(v_id);
  perform private.write_audit('NEW_ID_DRAFT', 'hr', 'employees', v_id::text, null, jsonb_build_object('hub_id', p_hub), null);
  return v_id;
end $$;
revoke all on function public.hr_new_id_draft(uuid) from public, anon;
grant execute on function public.hr_new_id_draft(uuid) to authenticated;

create or replace function private.em358_no_placeholder_submit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'submitted' and old.status is distinct from 'submitted'
     and exists (select 1 from public.employees e where e.id = new.employee_id and e.full_name = private.new_id_placeholder()) then
    raise exception 'Application is incomplete: full_name' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists employee_applications_em358_placeholder on public.employee_applications;
create trigger employee_applications_em358_placeholder before update of status on public.employee_applications
  for each row execute function private.em358_no_placeholder_submit();

create or replace function public.hr_purge_stale_new_id_drafts(p_days integer default 30) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0; v_clear text;
begin
  -- the scheduler runs without a signed-in user; a person must be Super Admin
  if auth.uid() is not null and not private.is_super_admin() then
    raise exception 'Only Super Admin may purge drafts' using errcode = '42501';
  end if;
  if p_days is null or p_days < 7 then raise exception 'Keep drafts at least 7 days' using errcode = '22023'; end if;
  -- private rows are never deleted (foundation rule): every private box is emptied instead, including boxes added later
  select string_agg(format('%I = null', c.column_name), ', ') into v_clear from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'employee_sensitive' and c.is_nullable = 'YES' and c.column_name not in ('created_by', 'updated_by');
  for r in
    select e.id
      from public.employees e join public.employee_applications a on a.employee_id = e.id
     where e.status = 'applicant' and e.archived_at is null and a.status = 'draft'
       and greatest(e.updated_at, a.updated_at,
                    coalesce((select max(d.created_at) from public.employee_documents d where d.employee_id = e.id), e.updated_at),
                    coalesce((select s.updated_at from public.employee_sensitive s where s.employee_id = e.id), e.updated_at))
           < now() - make_interval(days => p_days)
     for update of e skip locked
  loop
    execute format('update public.employee_sensitive set %s where employee_id = $1', v_clear) using r.id;
    update public.employee_documents set archived_at = now() where employee_id = r.id and archived_at is null;
    update public.employee_applications set status = 'rejected', reviewed_at = now(), review_note = 'Abandoned draft — closed automatically'
     where employee_id = r.id and status = 'draft';
    update public.employees set status = 'rejected', status_since = current_date where id = r.id;
    insert into public.employee_status_history (employee_id, from_status, to_status, effective_date, reason)
    values (r.id, 'applicant', 'rejected', current_date, 'Abandoned New ID draft');
    perform private.write_audit('PURGE_DRAFT', 'hr', 'employees', r.id::text, null, jsonb_build_object('days', p_days), 'Abandoned New ID draft');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.hr_purge_stale_new_id_drafts(integer) from public, anon;
grant execute on function public.hr_purge_stale_new_id_drafts(integer) to authenticated;

-- nightly at 02:17 Dhaka (20:17 UTC), where pg_cron exists (Supabase); a plain test database has none
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('em358-purge-stale-drafts', '17 20 * * *', 'select public.hr_purge_stale_new_id_drafts(30)');
  end if;
end $$;
