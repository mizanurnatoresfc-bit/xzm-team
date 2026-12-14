-- Rollback for supabase/migrations/20261214090000_p0_performance_hot_paths.sql (P0 performance: the hot paths).
--
-- Puts the seven functions back exactly as they were before that migration (bodies word for word, taken from the
-- database with pg_get_functiondef; the same text is on staging — md5 of every body was compared on 14 Dec 2026),
-- then removes the one helper function and the one index the migration added.
-- Nothing else was changed by the migration, so nothing else is touched here: no table, row, policy, grant or setting.
-- Execute rights stay as they are (create or replace keeps them).
-- supabase/tests/99zzzzzzzzzzzzzzzz_p0_performance_hot_paths.sql runs this file inside its transaction to prove
-- (a) that it works and (b) that old and new functions give the same answers.

CREATE OR REPLACE FUNCTION private.has_permission(p_perm text, p_zone uuid DEFAULT NULL::uuid, p_hub uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_hub_zone uuid;
begin
  if auth.uid() is null then return false; end if;
  if p_hub is not null then
    select h.zone_id into v_hub_zone from public.hubs h where h.id = p_hub;
  end if;
  return exists (
    select 1 from private.my_grants() g
    where (g.permission_code = p_perm or (g.is_super and g.scope_type = 'global'))
      and (
            g.scope_type = 'global'
         or (p_hub is not null and g.scope_type = 'hub'  and g.hub_id  = p_hub)
         or (p_hub is not null and g.scope_type = 'zone' and g.zone_id = v_hub_zone)
         or (p_hub is null and p_zone is not null and g.scope_type = 'zone' and g.zone_id = p_zone)
      ));
end $function$
;

CREATE OR REPLACE FUNCTION private.has_permission_anywhere(p_perm text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from private.my_grants() g where g.permission_code = p_perm or (g.is_super and g.scope_type = 'global'))
$function$
;

CREATE OR REPLACE FUNCTION private.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from private.my_grants() g where g.is_super and g.scope_type = 'global')
$function$
;

CREATE OR REPLACE FUNCTION public.employee_mgmt_access()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'manage_formats', (v_super or private.has_permission_anywhere('hr.profile_field.configure') or private.has_permission_anywhere('hr.request.configure')), 'manage_fields', (v_super or private.has_permission_anywhere('hr.profile_field.configure')), 'collect_data', (v_super or private.has_permission_anywhere('zonal.pulse.manage')), 'company_format',        private.can_company_format(),
      'export_list',           v_super or private.has_permission_anywhere('hr.employee.export')));
end $function$
;

CREATE OR REPLACE FUNCTION private.wf_date_open(p_zone uuid, p_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
       p_date <= private.wf_today()
   and extract(day from p_date)::integer between private.wf_from_day() and private.wf_to_day()
   and (   (date_trunc('month', p_date) = date_trunc('month', private.wf_today()) and private.wf_open())
        or exists (select 1 from public.wf_book_windows w
                    where w.zone_id = p_zone and w.ended_at is null and w.open_until >= private.wf_today()
                      and p_date between w.date_from and w.date_to)), false)
$function$
;

CREATE OR REPLACE FUNCTION public.wf_pending_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e public.employees; v_today date := private.wf_today(); v_open boolean := private.wf_open(); v_from integer := private.wf_from_day();
  v_month date := date_trunc('month', private.wf_today())::date;
  v_mine jsonb; v_manage jsonb; v_missing integer := 0; v_returned integer := 0; v_waiting integer; v_apps integer; v_exp boolean; v_sub boolean;
  v_hubs uuid[]; v_nohub boolean; v_ophubs uuid[]; v_opnohub boolean; v_mw integer; v_ap integer; v_om integer := 0;
  v_zone uuid; v_wfrom date; v_wuntil date; v_lo date;
begin
  if auth.uid() is null then return jsonb_build_object('today', v_today, 'open', v_open, 'mine', null, 'manage', null); end if;
  e := private.wf_me();
  if e.id is not null then
    v_zone := private.wf_zone_of(e.hub_id, e.zone_id);
    select min(w.date_from), max(w.open_until) into v_wfrom, v_wuntil from public.wf_book_windows w
     where w.zone_id = v_zone and w.ended_at is null and w.open_until >= v_today;
    v_lo := least(case when v_open then v_month + (v_from - 1) end, v_wfrom);   -- least() skips a null
    if v_lo is not null then
      select count(*) filter (where g.state = 'missing'), count(*) filter (where g.state = 'returned') into v_missing, v_returned
        from private.wf_grid(v_lo, v_today, null, e.id) g
       where private.wf_date_open(v_zone, g.work_date);
    end if;
    select count(*) into v_waiting from public.attendance_self_marks m
     where m.employee_id = e.id and m.status = 'waiting'
       and not exists (select 1 from public.attendance_records r where r.employee_id = m.employee_id and r.work_date = m.work_date);
    select count(*) into v_apps from public.wf_absence_applications a where a.employee_id = e.id and a.status = 'pending';
    select exists (select 1 from public.wf_daily_ops o where o.employee_id = e.id and o.work_date between v_today - 14 and v_today),
           exists (select 1 from public.wf_daily_ops o where o.employee_id = e.id and o.work_date = v_today)
      into v_exp, v_sub;
    v_mine := jsonb_build_object('missing_days', v_missing, 'returned_days', v_returned, 'waiting_days', v_waiting, 'applications_pending', v_apps,
                                 'ops_expected', v_exp, 'ops_submitted_today', v_sub, 'catch_up_until', v_wuntil);
  end if;
  v_hubs := array(select w.hub_id from private.wf_hubs('hr.attendance.create') w);
  v_nohub := private.has_permission('hr.attendance.create');
  if cardinality(v_hubs) > 0 or v_nohub then
    select count(*) into v_mw from public.attendance_self_marks m join public.employees x on x.id = m.employee_id
     where m.status = 'waiting' and x.archived_at is null and (x.hub_id = any (v_hubs) or (v_nohub and x.hub_id is null)) and x.profile_id is distinct from auth.uid();
    select count(*) into v_ap from public.wf_absence_applications a join public.employees x on x.id = a.employee_id
     where a.status = 'pending' and x.archived_at is null and (x.hub_id = any (v_hubs) or (v_nohub and x.hub_id is null)) and x.profile_id is distinct from auth.uid();
    v_ophubs := array(select w.hub_id from private.wf_hubs('ops.staff_daily.view') w);
    v_opnohub := private.has_permission('ops.staff_daily.view');
    if cardinality(v_ophubs) > 0 or v_opnohub then
      select count(*) into v_om from private.wf_ops_missing(v_today, v_ophubs, v_opnohub);
    end if;
    v_manage := jsonb_build_object('marks_waiting', v_mw, 'applications_pending', v_ap, 'ops_missing_today', v_om);
  end if;
  return jsonb_build_object('today', v_today, 'open', v_open, 'mine', v_mine, 'manage', v_manage);
end $function$
;

CREATE OR REPLACE FUNCTION public.record_login_attempt(p_email text, p_success boolean, p_portal text, p_failure_reason text DEFAULT NULL::text, p_ip text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text)
 RETURNS TABLE(locked boolean, locked_until timestamp with time zone, failed_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_profile public.profiles%rowtype;
  v_max int := coalesce((select (value)::text::int from public.system_settings
                         where key = 'security.max_failed_logins'), 5);
  v_minutes int := coalesce((select (value)::text::int from public.system_settings
                         where key = 'security.lockout_minutes'), 30);
begin
  select * into v_profile from public.profiles where email = p_email::extensions.citext for update;

  insert into public.login_events (user_id, email, portal, success, failure_reason, ip_address, user_agent)
  values (v_profile.id, p_email, p_portal, p_success, p_failure_reason, p_ip, p_user_agent);

  if v_profile.id is null then
    return query select false, null::timestamptz, 0;
    return;
  end if;

  if p_success then
    update public.profiles
       set failed_login_count = 0, locked_until = null, last_login_at = now()
     where id = v_profile.id;
    return query select false, null::timestamptz, 0;
  else
    update public.profiles
       set failed_login_count = failed_login_count + 1,
           locked_until = case when failed_login_count + 1 >= v_max
                               then now() + make_interval(mins => v_minutes)
                               else locked_until end
     where id = v_profile.id
     returning (profiles.locked_until is not null and profiles.locked_until > now()),
               profiles.locked_until, profiles.failed_login_count
      into locked, locked_until, failed_count;
    return next;
  end if;
end $function$
;

drop function if exists private.grant_check(text, boolean, uuid, uuid);
drop index if exists public.profiles_email_text_idx;
