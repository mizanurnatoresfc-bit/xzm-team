-- P0 performance: the hot paths (staging, 13–14 Dec 2026).
--
-- What happened: the staging database (smallest plan: 0.5 GB memory, shared CPU) reached memory commitment 1.41 GB and
-- CPU 84%, and the API answered 504 / PGRST003 "Timed out acquiring connection from connection pool".
-- pg_stat_statements for 1–13 Dec (2.2 million statements, 29.6 hours of database time) shows where the time went:
--   * public.wf_pending_counts()   18,224 calls, 9,700 s   — the most expensive call of all;
--   * employee counts of the page frame, public.employee_mgmt_access(), the zone / hub lists … — every one of them
--     spends its time in the permission check, which rebuilt the caller's WHOLE grant list on every call
--     (public.permissions: 2.84 million sequential scans, 718 million rows read);
--   * the sign-in functions find the account by e-mail with a full read of public.profiles (no index fits the lookup).
--
-- This migration changes HOW four things are worked out, never WHAT they answer:
--   1. private.has_permission / has_permission_anywhere / is_super_admin ask one indexed question about ONE permission
--      instead of building the full grant list (private.grants_of stays as it is and stays the definition:
--      supabase/tests/99zzzzzzzzzzzzzzzz_p0_performance_hot_paths.sql compares the two for every permission and scope).
--   2. public.employee_mgmt_access() reads the caller's grants once instead of about 25 times.
--   3. public.wf_pending_counts() works the "is this date open" rule out once, not once per day of the month.
--   4. record_login_attempt() finds the account through an index and reads the two lock settings only when a password failed.
--
-- No table, policy, grant, role or setting is changed. No row is written or deleted (audit_logs and login_events are
-- untouched). Every function keeps its name, arguments, result, owner, SECURITY DEFINER, search_path and execute rights.
-- Rollback: docs/P0_PERF_ROLLBACK.sql (the previous bodies, word for word).

-- ---------------------------------------------------------------------
-- 1. The permission check
-- ---------------------------------------------------------------------
-- Same rule as private.grants_of(auth.uid(), true), read for one permission only:
--   me   : the caller's account, usable now (active, not archived, no forced password change, not locked);
--   ur   : the roles held today (role active, not archived, assignment in force, not revoked);
--   sup  : a Super Admin role at global scope holds every permission everywhere;
--   ov   : the caller's personal overrides for THIS permission in force today (a Super Admin has none);
--   sc   : every scope at which the permission is held — from a role that has it, or from a personal grant
--          (a personal grant with scope "role" follows each scope of the roles held);
--   a personal "deny" for the permission removes it everywhere.
-- p_any = true answers "held at any scope" (has_permission_anywhere); p_perm null answers "is a Super Admin".
create or replace function private.grant_check(p_perm text, p_any boolean, p_zone uuid, p_hub uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_hub_zone uuid;
  v_hit boolean;
begin
  if v_uid is null then return false; end if;
  if p_hub is not null and not p_any then
    select h.zone_id into v_hub_zone from public.hubs h where h.id = p_hub;
  end if;
  with me as materialized (
    select pr.id
      from public.profiles pr
     where pr.id = v_uid
       and pr.status = 'active' and pr.archived_at is null
       and not pr.must_change_password
       and (pr.locked_until is null or pr.locked_until < now())),
  ur as materialized (
    select a.role_id, a.scope_type, a.zone_id, a.hub_id, r.is_super
      from me
      join public.user_roles a on a.user_id = me.id
      join public.roles r on r.id = a.role_id
     where a.revoked_at is null
       and a.valid_from <= current_date
       and (a.valid_to is null or a.valid_to >= current_date)
       and r.status = 'active' and r.archived_at is null),
  sup as materialized (
    select exists (select 1 from ur s where s.is_super and s.scope_type = 'global') as yes),
  perm as materialized (
    select p.id from public.permissions p where p.code = p_perm),
  ov as materialized (
    select o.effect, o.scope_type, o.zone_id, o.hub_id
      from me
      join public.user_permission_overrides o on o.user_id = me.id
      join perm on perm.id = o.permission_id
     where o.revoked_at is null
       and o.valid_from <= current_date
       and (o.valid_to is null or o.valid_to >= current_date)
       and not (select sup.yes from sup)),
  sc as materialized (
    select u.scope_type, u.zone_id, u.hub_id
      from ur u
     where exists (select 1 from public.role_permissions rp join perm on perm.id = rp.permission_id
                    where rp.role_id = u.role_id)
    union all
    select s.scope_type, s.zone_id, s.hub_id
      from ov
      cross join lateral (
        select ov.scope_type, ov.zone_id, ov.hub_id where ov.scope_type <> 'role'
        union all
        select u.scope_type, u.zone_id, u.hub_id from ur u where ov.scope_type = 'role') s
     where ov.effect = 'grant')
  select (select sup.yes from sup)
      or (    not exists (select 1 from ov x where x.effect = 'deny')
          and exists (select 1 from sc
                       where p_any
                          or sc.scope_type = 'global'
                          or (p_hub is not null and sc.scope_type = 'hub'  and sc.hub_id  = p_hub)
                          or (p_hub is not null and sc.scope_type = 'zone' and sc.zone_id = v_hub_zone)
                          or (p_hub is null and p_zone is not null and sc.scope_type = 'zone' and sc.zone_id = p_zone)))
    into v_hit;
  return coalesce(v_hit, false);
end $$;
revoke all on function private.grant_check(text, boolean, uuid, uuid) from public, anon, authenticated;

create or replace function private.has_permission(p_perm text, p_zone uuid default null, p_hub uuid default null)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return private.grant_check(p_perm, false, p_zone, p_hub);
end $$;

create or replace function private.has_permission_anywhere(p_perm text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return private.grant_check(p_perm, true, null, null);
end $$;

create or replace function private.is_super_admin()
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return private.grant_check(null, true, null, null);
end $$;

-- ---------------------------------------------------------------------
-- 2. The Employee Management access contract: one read of the caller's grants
-- ---------------------------------------------------------------------
-- Was: private.has_permission_anywhere() about 25 times + private.is_super_admin() + private.my_grants(), each one
-- building the grant list again. Now the list is read once; "holds X anywhere" is "Super Admin, or X is in the list".
create or replace function public.employee_mgmt_access()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_emp uuid;
  v_codes text[];
  v_super boolean;
  v_view boolean; v_zonal boolean; v_manager boolean; v_lists boolean;
  v_global boolean; v_zones uuid[]; v_hubs uuid[];
  v_scope jsonb;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select id into v_emp from public.employees where profile_id = v_uid and archived_at is null limit 1;

  select coalesce(array_agg(distinct g.permission_code) filter (where g.permission_code is not null), '{}'),
         coalesce(bool_or(g.is_super and g.scope_type = 'global'), false),
         coalesce(bool_or(g.is_super or g.scope_type = 'global')
                    filter (where g.permission_code = 'hr.employee.view' or g.is_super), false),
         coalesce(array_agg(distinct g.zone_id)
                    filter (where g.scope_type = 'zone' and (g.permission_code = 'hr.employee.view' or g.is_super)), '{}'),
         coalesce(array_agg(distinct g.hub_id)
                    filter (where g.scope_type = 'hub' and (g.permission_code = 'hr.employee.view' or g.is_super)), '{}')
    into v_codes, v_super, v_global, v_zones, v_hubs
    from private.my_grants() g;

  v_view := v_super or 'hr.employee.view' = any (v_codes);
  v_zonal := v_super
    or 'hr.employee.edit' = any (v_codes) or 'hr.transfer.edit' = any (v_codes)
    or 'hr.employee.archive' = any (v_codes) or 'hr.application.approve' = any (v_codes);
  v_manager := not v_zonal and (v_view or 'hr.request.create' = any (v_codes) or 'hr.application.create' = any (v_codes));
  v_lists := v_view or v_super;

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
      'see_sensitive',         v_super or 'hr.employee_sensitive.view' = any (v_codes),
      'edit_profile',          v_super or 'hr.employee_profile.edit' = any (v_codes) or 'hr.employee.edit' = any (v_codes),
      'request_new',           v_super or 'hr.request.create' = any (v_codes) or 'hr.application.create' = any (v_codes),
      'request_exit',          v_super or 'hr.request.create' = any (v_codes),
      'decide_requests',       v_super or 'hr.request.approve' = any (v_codes),
      'add_new_direct',        v_super or 'hr.application.approve' = any (v_codes),
      'issue_id',              v_super or 'hr.application.approve' = any (v_codes),
      'change_status',         v_super or 'hr.status.edit' = any (v_codes) or 'hr.employee.edit' = any (v_codes),
      'transfer',              v_super or 'hr.transfer.edit' = any (v_codes) or 'hr.employee.edit' = any (v_codes),
      'delete_wrong_entry',    v_super or 'hr.employee.archive' = any (v_codes),
      'bring_people',          v_emp is not null,
      'manage_formats',        v_super or 'hr.profile_field.configure' = any (v_codes) or 'hr.request.configure' = any (v_codes),
      'manage_fields',         v_super or 'hr.profile_field.configure' = any (v_codes),
      'collect_data',          v_super or 'zonal.pulse.manage' = any (v_codes),
      -- private.can_company_format(): signed in, and holds one of the three anywhere
      'company_format',        v_super or 'hr.company_format.view' = any (v_codes)
                               or 'hr.profile_field.configure' = any (v_codes) or 'hr.request.configure' = any (v_codes),
      'export_list',           v_super or 'hr.employee.export' = any (v_codes)));
end $$;

-- ---------------------------------------------------------------------
-- 3. Workforce: "is this date open" worked out once
-- ---------------------------------------------------------------------
-- private.wf_date_open() called private.wf_today() four times and private.wf_open() / wf_from_day() / wf_to_day() on top
-- (12 reads of system_settings per call). Same rule, with the three values read once per call.
create or replace function private.wf_date_open(p_zone uuid, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  with c as materialized (select private.wf_today() as t, private.wf_from_day() as f, private.wf_to_day() as u)
  select coalesce(
       p_date <= c.t
   and extract(day from p_date)::integer between c.f and c.u
   and (   (date_trunc('month', p_date) = date_trunc('month', c.t) and extract(day from c.t)::integer between c.f and c.u)
        or exists (select 1 from public.wf_book_windows w
                    where w.zone_id = p_zone and w.ended_at is null and w.open_until >= c.t
                      and p_date between w.date_from and w.date_to)), false)
    from c
$$;

-- public.wf_pending_counts(): the small alert numbers of the page frame, asked on every page by every signed-in person.
-- It called private.wf_date_open() once for every day of the month (about 1.3 ms a day: 80% of the whole call).
-- The same rule is now applied inside the one query, with today / from-day / to-day / open read once.
create or replace function public.wf_pending_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  e public.employees; v_today date := private.wf_today(); v_from integer := private.wf_from_day(); v_to integer := private.wf_to_day();
  v_open boolean := extract(day from v_today)::integer between v_from and v_to;   -- private.wf_open()
  v_month date := date_trunc('month', v_today)::date;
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
       -- private.wf_date_open(v_zone, g.work_date), with its three settings already read above
       where g.work_date <= v_today
         and extract(day from g.work_date)::integer between v_from and v_to
         and (   (date_trunc('month', g.work_date) = date_trunc('month', v_today) and v_open)
              or exists (select 1 from public.wf_book_windows w
                          where w.zone_id = v_zone and w.ended_at is null and w.open_until >= v_today
                            and g.work_date between w.date_from and w.date_to));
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
end $$;

-- ---------------------------------------------------------------------
-- 4. Sign-in bookkeeping
-- ---------------------------------------------------------------------
-- login_lock_state() and record_login_attempt() both find the account by e-mail on every sign-in; the table had only its
-- primary key, so each was a full read of public.profiles (and record_login_attempt takes its row lock on the way).
-- Both functions run with search_path = '', where the comparison "email = p_email::extensions.citext" is carried out on
-- the TEXT of the two values (the citext operator lives in schema "extensions", which is not on that path). The index is
-- therefore on the text of the e-mail — a plain index on the column would never be chosen. The comparison itself is not
-- touched: the same account is found (or not found) as before.
create index if not exists profiles_email_text_idx on public.profiles ((email::text));

-- Same steps, same lock rule (N failed passwords -> locked for M minutes), same row in login_events, same answer.
-- The two settings are only needed when a password failed, so they are read there and not on every successful sign-in.
create or replace function public.record_login_attempt(
  p_email text, p_success boolean, p_portal text,
  p_failure_reason text default null, p_ip text default null, p_user_agent text default null)
returns table (locked boolean, locked_until timestamptz, failed_count integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_profile public.profiles%rowtype;
  v_max int;
  v_minutes int;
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
    v_max := coalesce((select (value)::text::int from public.system_settings
                        where key = 'security.max_failed_logins'), 5);
    v_minutes := coalesce((select (value)::text::int from public.system_settings
                            where key = 'security.lockout_minutes'), 30);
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
end $$;

-- No API reload is asked for: no function gained or lost an argument, so the API's picture of the database is unchanged.
