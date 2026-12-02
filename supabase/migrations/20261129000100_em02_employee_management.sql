-- =====================================================================
-- EM-02 — Employee Management restructure (backend contract). Additive and idempotent.
--
-- The separate HR department goes away from what people see; the work stays and
-- moves under Employee Management (কর্মী ব্যবস্থাপনা), which sits under Zonal Management.
-- Nothing is dropped: every hr_* function, hr.* permission, table and history row keeps
-- working, so attendance, routes, Data Entry, sorting, accounts and the rest stay connected.
--
--  1. positions.employee_category — Staff Employee / Official Employee, from the position
--     (never from a login role name or a name substring).
--  2. Company Format is a zonal-management capability (hr.company_format.view).
--     Staff and Managers can no longer read the company layouts or export through them.
--  3. public.employee_mgmt_access() — one call that tells the app which of the five
--     surfaces (Staff self, Manager x2, Zonal x2) a person gets and which actions are allowed,
--     computed from the same permissions the database enforces.
--  4. "আমার লোক": a prospect may name the hub it is meant for (any hub); that hub's
--     managers can see it. Who may add people, and the HR-approval path, are unchanged.
--  5. The HR label leaves the role name, new request numbers and a few user-visible messages.
--
-- Rollback notes are at the bottom of this file.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Staff Employee / Official Employee
-- ---------------------------------------------------------------------
alter table public.positions add column if not exists employee_category text not null default 'staff';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'positions_employee_category_check') then
    alter table public.positions add constraint positions_employee_category_check
      check (employee_category in ('staff', 'official'));
  end if;
end $$;
comment on column public.positions.employee_category is
  'EM-02: staff = field / operational employees (riders, drivers, helpers, loaders, guards); official = managers and office-desk posts. Set on the position; an employee takes the category of the position held now.';

-- Known official posts. Zone / head-office level posts are always official.
-- Everything else stays "staff". Re-running this changes nothing once the owner has edited a position
-- (only rows still at the default are touched).
update public.positions set employee_category = 'official'
 where employee_category = 'staff'
   and (code in ('MANAGER', 'ASSISTANTMAN', 'ASSTMANAGER', 'DATAENTRY', 'HUBCC', 'ZONALMANAGER')
        or level in ('zone', 'head_office'));

-- ---------------------------------------------------------------------
-- 2. Company Format = zonal management only
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, resource, action, description)
values ('hr.company_format.view', 'hr', 'company_format', 'view',
        'Use company-format layouts and files: read the layouts, export and print through them')
on conflict (code) do nothing;

-- Roles that already work with company layouts keep the access they had. Staff and Manager roles are not listed.
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
  from public.roles r
  join public.permissions p on p.code = 'hr.company_format.view'
 where r.code in ('admin', 'head_office_manager', 'hr_manager', 'zonal_manager')
on conflict do nothing;

-- Who may use company layouts: a Super Admin, or anyone holding a company-format right anywhere.
create or replace function private.can_company_format() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
       private.has_permission_anywhere('hr.company_format.view')
    or private.has_permission_anywhere('hr.profile_field.configure')
    or private.has_permission_anywhere('hr.request.configure'))
$$;
revoke all on function private.can_company_format() from public, anon;
grant execute on function private.can_company_format() to authenticated;

-- The layouts themselves (before: any signed-in role holder could read them).
drop policy if exists formats_read on public.employee_formats;
create policy formats_read on public.employee_formats for select to authenticated
  using (private.can_company_format());
drop policy if exists company_sheets_read on public.company_sheets;
create policy company_sheets_read on public.company_sheets for select to authenticated
  using (private.can_company_format());
-- hr_request_formats are the request FORMS (fields a Manager fills to ask for a new person, an exit...).
-- They stay readable: they hold no company layout and the Manager's request flow needs them.

-- Export through a company layout: the same functions, now behind the capability.
do $$ begin
  if to_regprocedure('public.hr_export_rows(text[], uuid, uuid, text, text)') is not null
     and to_regprocedure('private.hr_export_rows_core(text[], uuid, uuid, text, text)') is null then
    alter function public.hr_export_rows(text[], uuid, uuid, text, text) rename to hr_export_rows_core;
    alter function public.hr_export_rows_core(text[], uuid, uuid, text, text) set schema private;
  end if;
  if to_regprocedure('public.hr_sheet_people(uuid[], text[])') is not null
     and to_regprocedure('private.hr_sheet_people_core(uuid[], text[])') is null then
    alter function public.hr_sheet_people(uuid[], text[]) rename to hr_sheet_people_core;
    alter function public.hr_sheet_people_core(uuid[], text[]) set schema private;
  end if;
end $$;
revoke all on function private.hr_export_rows_core(text[], uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function private.hr_sheet_people_core(uuid[], text[]) from public, anon, authenticated;

create or replace function public.hr_export_rows(
  p_fields text[], p_zone uuid default null, p_hub uuid default null,
  p_status text default null, p_q text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_company_format() then
    raise exception 'Company-format files are available to zonal management only.' using errcode = '42501';
  end if;
  return private.hr_export_rows_core(p_fields, p_zone, p_hub, p_status, p_q);
end $$;

create or replace function public.hr_sheet_people(p_ids uuid[], p_fields text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_company_format() then
    raise exception 'Company-format files are available to zonal management only.' using errcode = '42501';
  end if;
  return private.hr_sheet_people_core(p_ids, p_fields);
end $$;

revoke all on function public.hr_export_rows(text[], uuid, uuid, text, text), public.hr_sheet_people(uuid[], text[]) from public, anon;
grant execute on function public.hr_export_rows(text[], uuid, uuid, text, text), public.hr_sheet_people(uuid[], text[]) to authenticated;

-- Server-side callers (the record file written when a request is approved) are not a company-format download:
-- they go straight to the core, exactly as before.
do $$
declare r record; v_def text; v_new text;
begin
  for r in select p.oid from pg_proc p
            where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
              and p.prosrc like '%public.hr_sheet_people(%'
              and p.proname not in ('hr_sheet_people') loop
    v_def := pg_get_functiondef(r.oid);
    v_new := replace(v_def, 'public.hr_sheet_people(', 'private.hr_sheet_people_core(');
    if v_new is distinct from v_def then execute v_new; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3. The access contract the pages are built on
-- ---------------------------------------------------------------------
-- Computed from permissions only (what the database enforces anyway); never from a role name.
--   view     'zonal'   — any of employee edit / transfer / archive / application approve (the full management view)
--            'manager' — can see employees and/or send requests, without the above (hub work, request flow)
--            'staff'   — neither; the person's own profile only
--   pages    which of the five surfaces to open (a list page also needs hr.employee.view)
--   scope    where the person's employee-view right applies
--   can      one flag per action, each mirroring the gate of the function that does the work
create or replace function public.employee_mgmt_access() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp uuid;
  v_super boolean := private.is_super_admin();
  v_view boolean; v_zonal boolean; v_manager boolean; v_lists boolean;
  v_global boolean; v_zones uuid[]; v_hubs uuid[];
  v_scope jsonb;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select id into v_emp from public.employees where profile_id = v_uid and archived_at is null limit 1;

  v_view := private.has_permission_anywhere('hr.employee.view');
  v_zonal := v_super
    or private.has_permission_anywhere('hr.employee.edit') or private.has_permission_anywhere('hr.transfer.edit')
    or private.has_permission_anywhere('hr.employee.archive') or private.has_permission_anywhere('hr.application.approve');
  v_manager := not v_zonal and (v_view or private.has_permission_anywhere('hr.request.create')
                                or private.has_permission_anywhere('hr.application.create'));
  v_lists := v_view or v_super;

  select coalesce(bool_or(g.is_super or g.scope_type = 'global'), false),
         coalesce(array_agg(distinct g.zone_id) filter (where g.scope_type = 'zone'), '{}'),
         coalesce(array_agg(distinct g.hub_id)  filter (where g.scope_type = 'hub'),  '{}')
    into v_global, v_zones, v_hubs
    from private.my_grants() g
   where g.permission_code = 'hr.employee.view' or g.is_super;

  v_scope := jsonb_build_object('global', v_global, 'zone_ids', to_jsonb(v_zones), 'hub_ids', to_jsonb(v_hubs),
    'hubs', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'zone_id', h.zone_id, 'code', h.code::text, 'name', h.name) order by h.name)
                        from public.hubs h
                       where h.archived_at is null
                         and (v_global or h.zone_id = any(v_zones) or h.id = any(v_hubs))), '[]'::jsonb));

  return jsonb_build_object(
    'employee_id', v_emp,
    'view', case when v_zonal then 'zonal' when v_manager then 'manager' else 'staff' end,
    'categories', jsonb_build_array('staff', 'official'),
    'pages', jsonb_build_object(
      'staff_self',       v_emp is not null,
      'manager_staff',    v_manager and v_lists,
      'manager_official', v_manager and v_lists,
      'zonal_staff',      v_zonal and v_lists,
      'zonal_official',   v_zonal and v_lists),
    'scope', v_scope,
    'can', jsonb_build_object(
      'view_list',             v_lists,
      'see_sensitive',         v_super or private.has_permission_anywhere('hr.employee_sensitive.view'),
      'edit_profile',          v_super or private.has_permission_anywhere('hr.employee_profile.edit') or private.has_permission_anywhere('hr.employee.edit'),
      'request_new',           v_super or private.has_permission_anywhere('hr.request.create') or private.has_permission_anywhere('hr.application.create'),
      'request_exit',          v_super or private.has_permission_anywhere('hr.request.create'),
      'decide_requests',       v_super or private.has_permission_anywhere('hr.request.approve'),
      'add_new_direct',        v_super or private.has_permission_anywhere('hr.application.approve'),
      'issue_id',              v_super or private.has_permission_anywhere('hr.application.approve'),
      'change_status',         v_super or private.has_permission_anywhere('hr.status.edit') or private.has_permission_anywhere('hr.employee.edit'),
      'transfer',              v_super or private.has_permission_anywhere('hr.transfer.edit') or private.has_permission_anywhere('hr.employee.edit'),
      'delete_wrong_entry',    v_super or private.has_permission_anywhere('hr.employee.archive'),
      'bring_people',          v_emp is not null,
      'company_format',        private.can_company_format(),
      'export_list',           v_super or private.has_permission_anywhere('hr.employee.export')));
end $$;
revoke all on function public.employee_mgmt_access() from public, anon;
grant execute on function public.employee_mgmt_access() to authenticated;
comment on function public.employee_mgmt_access() is
  'EM-02: which Employee Management surfaces and actions the caller gets (Staff self, Manager x2, Zonal x2). Permission-based; the app must not guess from role names.';

-- ---------------------------------------------------------------------
-- 4. আমার লোক — a prospect may name the hub it is meant for (any hub)
-- ---------------------------------------------------------------------
alter table public.referral_prospects add column if not exists target_hub_id uuid references public.hubs(id);
create index if not exists referral_prospects_target_hub_idx on public.referral_prospects (target_hub_id) where target_hub_id is not null;
comment on column public.referral_prospects.target_hub_id is
  'EM-02: the hub this person is meant for. Any active hub may be named, not only the referrer''s own; that hub''s managers (hr.referral.view there) can see the entry.';

create or replace function private.prospect_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.mobile is not null then
    new.mobile := regexp_replace(regexp_replace(new.mobile, '[^0-9]', '', 'g'), '^(88)?', '');
    if new.mobile !~ private.setting_text('hr.mobile_pattern') then
      raise exception 'Invalid mobile number.' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.referrer_id <> old.referrer_id then
    raise exception 'A prospect cannot be moved to another referrer.' using errcode = 'P0001';
  end if;
  if new.target_hub_id is not null and (tg_op = 'INSERT' or new.target_hub_id is distinct from old.target_hub_id)
     and not exists (select 1 from public.hubs h where h.id = new.target_hub_id and h.archived_at is null and h.status = 'active') then
    raise exception 'Choose an active hub for this person.' using errcode = '22023';
  end if;
  return new;
end $$;

-- The referrer and the managers of the referrer's area keep seeing the list (unchanged);
-- the managers of the destination hub see what was meant for them.
drop policy if exists prospects_read on public.referral_prospects;
create policy prospects_read on public.referral_prospects for select to authenticated
  using (private.is_self_employee(referrer_id)
         or private.employee_has_permission('hr.referral.view', referrer_id)
         or (target_hub_id is not null and private.has_permission('hr.referral.view', private.hub_zone(target_hub_id), target_hub_id)));

-- ---------------------------------------------------------------------
-- 5. The HR label leaves what people see (codes and history stay)
-- ---------------------------------------------------------------------
update public.roles
   set name = 'Employee Management Admin', name_bn = 'কর্মী ব্যবস্থাপনা অ্যাডমিন',
       description = 'Employee management (former HR role; same permissions)'
 where code = 'hr_manager' and name = 'HR Manager';

alter table public.hr_requests alter column request_no
  set default ('EM-' || lpad(nextval('public.hr_request_no_seq')::text, 5, '0'));

-- User-visible messages only. Old text is replaced where found; a function that no longer contains it is left alone.
do $$
declare
  r record; v_def text; v_new text;
  v_map text[][] := array[
    ['only through HR workflow functions', 'only through employee-management functions'],
    ['Ask HR to correct approved leave.', 'Ask the zonal manager to correct approved leave.'],
    ['Requires HR edit and user management rights.', 'Requires employee edit and user management rights.'],
    ['is already in HR (%)', 'is already an employee (%)'],
    ['Sent to HR review', 'Sent for zonal review'],
    ['HR and management decide.', 'Zonal management decides.'],
    ['normal HR workflow', 'normal employee-management workflow']];
  i int;
begin
  for r in select p.oid from pg_proc p
            where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
              and p.proname in ('employees_guard', 'hr_cancel_leave', 'hr_link_login', 'hub_ops_save', 'hr_submit_application', 'zm_workforce_plan') loop
    v_def := pg_get_functiondef(r.oid); v_new := v_def;
    for i in 1 .. array_length(v_map, 1) loop
      v_new := replace(v_new, v_map[i][1], v_map[i][2]);
    end loop;
    if v_new is distinct from v_def then execute v_new; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Rollback (nothing here deletes data):
--   * policies: re-create formats_read / company_sheets_read as  using (exists (select 1 from private.my_grants()))
--     and prospects_read without the target_hub_id branch (see 20261113001800_fields_and_referrals.sql).
--   * functions: drop public.hr_export_rows / hr_sheet_people (the wrappers), then
--     alter function private.hr_export_rows_core(...) / private.hr_sheet_people_core(...) set schema public and rename back.
--   * drop function public.employee_mgmt_access(), private.can_company_format().
--   * columns positions.employee_category and referral_prospects.target_hub_id may stay (unused) or be dropped when empty.
--   * the role label and the EM- request-number default are cosmetic; restore the old text if wanted.
--   * hr.company_format.view and its role grants are inert once the policies are back.
-- ---------------------------------------------------------------------
