-- =====================================================================
-- EM-04 — Company Format & Employee Action management (backend). Additive and idempotent.
--
-- What the audit of the existing format system found (docs/project-control/audits/EM-04_COMPANY_FORMAT_ACTIONS.md):
--   * A real change (hr_change_status / hr_transfer_employee / hr_remove_wrong_entry / hr_staff_*_request + hr_request_decide /
--     hr_start_application + hr_approve_application) and a company file (company_sheets + hr_sheet_people, read only)
--     are already two separate sets of calls. "Format Only" therefore needs no new write path; it must simply
--     never call a writing function. It is proved by test (state before = state after).
--   * Company Format (EM-02) left five holes, closed here:
--       1. the Manager's "new staff" request form was built from employee_formats, which EM-02 closed to a Manager
--          -> hr_join_form(hub): only the boxes of the form, nothing of the layout;
--       2. employee_formats of ANOTHER zone were readable by any Company Format holder -> zone aware;
--       3. hr_record_files (company-format records) were readable by anyone able to approve requests
--          -> also needs Company Format;
--       4. hr_change_register (the feed of the company file) was open to anyone able to see staff
--          -> Company Format only;
--       5. hr_sheet_people / hr_export_rows ignored the profile-privacy rule that RLS applies to employees
--          (another zonal manager's profile stayed hidden on screen but came out in a company file).
-- Nothing is dropped. Rollback notes are at the bottom.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 2. Layouts are read within the zone of the holder
-- ---------------------------------------------------------------------
create or replace function private.can_company_format(p_zone uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
       private.has_permission('hr.company_format.view', p_zone)
    or private.has_permission('hr.profile_field.configure', p_zone)
    or private.has_permission('hr.request.configure', p_zone))
$$;
revoke all on function private.can_company_format(uuid) from public, anon;
grant execute on function private.can_company_format(uuid) to authenticated;

drop policy if exists formats_read on public.employee_formats;
create policy formats_read on public.employee_formats for select to authenticated
  using ((zone_id is null and private.can_company_format()) or (zone_id is not null and private.can_company_format(zone_id)));

-- ---------------------------------------------------------------------
-- 3. Company-format records belong to Company Format holders
-- ---------------------------------------------------------------------
drop policy if exists hr_record_files_read on public.hr_record_files;
create policy hr_record_files_read on public.hr_record_files for select to authenticated using (
  private.can_company_format() and (
    private.has_permission('hr.request.approve', zone_id, hub_id)
    or (to_hub_id is not null and private.has_permission('hr.request.approve', private.hub_zone(to_hub_id), to_hub_id))));

-- ---------------------------------------------------------------------
-- 5. The company file honours the profile-privacy rule of the employee list
-- ---------------------------------------------------------------------
do $$
declare r record; v_def text; v_new text;
begin
  for r in select p.oid, p.proname from pg_proc p
            where p.pronamespace = 'private'::regnamespace and p.proname in ('hr_sheet_people_core', 'hr_export_rows_core') loop
    v_def := pg_get_functiondef(r.oid);
    v_new := replace(v_def, 'private.has_permission(''hr.employee.view'', e.zone_id, e.hub_id)',
                            'private.has_permission(''hr.employee.view'', e.zone_id, e.hub_id) and private.can_see_employee_profile(e.id)');
    if v_new is distinct from v_def then
      execute v_new;
    elsif v_def not like '%can_see_employee_profile(e.id)%' then
      raise warning '%: expected scope check not found; profile privacy NOT applied', r.proname;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4. The change register feeds the company file: Company Format only
-- ---------------------------------------------------------------------
do $$ begin
  if to_regprocedure('public.hr_change_register(uuid, date, date)') is not null
     and to_regprocedure('private.hr_change_register_core(uuid, date, date)') is null then
    alter function public.hr_change_register(uuid, date, date) rename to hr_change_register_core;
    alter function public.hr_change_register_core(uuid, date, date) set schema private;
  end if;
end $$;
revoke all on function private.hr_change_register_core(uuid, date, date) from public, anon, authenticated;

create or replace function public.hr_change_register(p_zone uuid, p_from date, p_to date)
returns table (source text, kind text, event_date date, employee_id uuid, employee_code text, full_name text, mobile text,
               position_name text, from_hub text, to_hub text, from_status text, to_status text, reason text,
               request_no text, request_status text, reference text, done_by text, recorded_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_company_format() then
    raise exception 'Company-format files are available to zonal management only.' using errcode = '42501';
  end if;
  return query select * from private.hr_change_register_core(p_zone, p_from, p_to);
end $$;
revoke all on function public.hr_change_register(uuid, date, date) from public, anon;
grant execute on function public.hr_change_register(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------
-- 1. The "new staff" form: the boxes to ask, nothing of the company layout
-- ---------------------------------------------------------------------
-- The zone's staff format decides which boxes the new-staff request asks (the same pick the app made before EM-02).
-- A Manager may ask for these boxes for the own hub; the layout's name, order of other formats and the rest stay closed.
create or replace function public.hr_join_form(p_hub uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_zone uuid; f public.employee_formats;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select zone_id into v_zone from public.hubs where id = p_hub and archived_at is null;
  if v_zone is null then raise exception 'Hub not found.' using errcode = 'P0002'; end if;
  if not (private.has_permission('hr.request.create', v_zone, p_hub) or private.has_permission('hr.application.create', v_zone, p_hub)) then
    raise exception 'Not authorised to ask for new staff of this hub.' using errcode = '42501';
  end if;
  select * into f from public.employee_formats x
   where x.archived_at is null and (x.zone_id is null or x.zone_id = v_zone)
   order by (case when x.zone_id is null then 4 else 0 end) + (case when x.purpose = 'export' then 2 else 0 end) + (case when x.is_default then 0 else 1 end), x.name
   limit 1;
  if f.id is null then return jsonb_build_object('columns', '[]'::jsonb); end if;
  return jsonb_build_object('columns', f.columns);
end $$;
revoke all on function public.hr_join_form(uuid) from public, anon;
grant execute on function public.hr_join_form(uuid) to authenticated;
comment on function public.hr_join_form(uuid) is
  'EM-04: the boxes of the new-staff request form for a hub ({columns:[{field,label,label_bn}]}). Needs hr.request.create or hr.application.create there; shows no layout name.';

-- ---------------------------------------------------------------------
-- Rollback (no data is touched):
--   * policies: formats_read -> using (private.can_company_format()); hr_record_files_read -> the approve-only predicate of 20261122000400.
--   * hr_change_register: drop the public wrapper, then  alter function private.hr_change_register_core(uuid,date,date) set schema public;
--     and rename it back to hr_change_register.
--   * the two cores: re-run their definitions from 20261113001900 / 20261121000500 (+ the EM-02 renames) without can_see_employee_profile.
--   * drop function public.hr_join_form(uuid), private.can_company_format(uuid).
-- ---------------------------------------------------------------------
