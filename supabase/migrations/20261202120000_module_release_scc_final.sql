-- SCC-FINAL-01: System Control Center final backend enforcement.
--
-- 1. Registers the live modules that main shipped after the control center was written (Data Entry, the HK registers,
--    the register archive, the Route Centre PDF tab, Employee formats). Every one is legacy_live, so it stays published
--    for everyone exactly as today until a Super Admin changes it. Without these rows the pages resolve to no module and
--    the client treats them as release-unavailable.
-- 2. Adds private.release_guard_wrap(): moves a public RPC to the private schema and puts a release-checking wrapper
--    with the identical signature, grants and volatility in its place. It is idempotent (an already guarded function is
--    left alone) and refuses anything it cannot wrap faithfully.
-- 3. Restores the guard on att_month_sheet, wf_pending_month and wf_pending_hub_today.
--    wf_pending_month is re-issued with the HK-FINAL-02 duty-roster body (20261202090000_hk_final02_pending_month_duty);
--    this file runs after it, so the guard wraps the newest implementation and never reverts it. Later main migrations
--    (hub_registers_fixes, hk02_hub_times_month, data_entry_s03_performance) ran "create or replace" on the public
--    names and replaced the wrappers with unguarded bodies; on staging private.wf_pending_month also kept an older body.
--    Re-issuing main's latest body and wrapping again gives the same result in every environment and migration order.
-- 4. Guards the hub-scoped RPCs of Data Entry, HK-02/HK-04, the register archive and the workforce register duties.

insert into private.release_module (id, parent) values
  ('data-entry', null),
  ('data-entry.live', 'data-entry'),
  ('data-entry.team', 'data-entry'),
  ('data-entry.work', 'data-entry'),
  ('data-entry.performance', 'data-entry'),
  ('hub-registers.duties', 'hub-registers'),
  ('hub-registers.attendance', 'hub-registers'),
  ('hub-registers.pickup-return', 'hub-registers'),
  ('registers', null),
  ('routes.tab-pdfs', 'routes'),
  ('hr.formats', 'hr')
on conflict (id) do nothing;
update private.release_module set legacy_live = true where id in ('data-entry', 'data-entry.live', 'data-entry.team',
  'data-entry.work', 'data-entry.performance', 'hub-registers.duties', 'hub-registers.attendance', 'hub-registers.pickup-return',
  'registers', 'routes.tab-pdfs', 'hr.formats');

create or replace function private.release_guard_wrap(p_fn regprocedure, p_modules text[])
returns text language plpgsql set search_path = '' as $fn$
declare
  r record;
  v_ident text;
  v_names text[];
  v_call text;
  v_hub text := 'null';
  v_guard text := '';
  v_invoke text;
  v_auth boolean;
  v_service boolean;
  m text;
begin
  select p.oid, p.proname, p.prosrc, p.pronargs, p.proargnames, p.proargmodes, p.proargtypes, p.proretset,
         p.provolatile, p.prorettype, n.nspname
    into strict r from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.oid = p_fn;
  if r.nspname <> 'public' then raise exception 'release_guard_wrap: % is not in public', p_fn; end if;
  if coalesce(cardinality(p_modules), 0) = 0 then raise exception 'release_guard_wrap: no module for %', p_fn; end if;
  foreach m in array p_modules loop
    if not exists (select 1 from private.release_module where id = m) then
      raise exception 'release_guard_wrap: unknown module % for %', m, p_fn;
    end if;
  end loop;
  if position('module_release_require' in r.prosrc) > 0 then return 'already guarded'; end if;
  if r.proargmodes is not null and exists (select 1 from unnest(r.proargmodes) x where x::text in ('o', 'b', 'v')) then
    raise exception 'release_guard_wrap: % has OUT/INOUT/VARIADIC arguments', p_fn;
  end if;
  v_names := coalesce(r.proargnames[1:r.pronargs], '{}');
  if cardinality(v_names) <> r.pronargs or exists (select 1 from unnest(v_names) x where coalesce(x, '') = '') then
    raise exception 'release_guard_wrap: % has unnamed arguments', p_fn;
  end if;
  select coalesce(string_agg(format('%I', x), ', ' order by i), '') into v_call from unnest(v_names) with ordinality t(x, i);
  -- The session hub is the RPC's own p_hub argument, the same value the implementation authorizes against.
  if exists (select 1 from unnest(v_names) with ordinality t(x, i)
             where x = 'p_hub' and r.proargtypes[i - 1] = 'uuid'::regtype) then v_hub := 'p_hub'; end if;
  foreach m in array p_modules loop
    v_guard := v_guard || format('    perform public.module_release_require(%L, %s);' || chr(10), m, v_hub);
  end loop;
  v_ident := pg_get_function_identity_arguments(r.oid);
  v_invoke := case
    when r.proretset then format('return query select * from private.%I(%s);', r.proname, v_call)
    when r.prorettype = 'void'::regtype then format('perform private.%I(%s);', r.proname, v_call)
    else format('return private.%I(%s);', r.proname, v_call) end;
  v_auth := has_function_privilege('authenticated', r.oid, 'execute');
  v_service := exists (select 1 from pg_roles where rolname = 'service_role')
    and has_function_privilege('service_role', r.oid, 'execute');

  if exists (select 1 from pg_proc x join pg_namespace xn on xn.oid = x.pronamespace
             where xn.nspname = 'private' and x.proname = r.proname and x.proargtypes = r.proargtypes) then
    execute format('drop function private.%I(%s)', r.proname, v_ident);
  end if;
  execute format('alter function public.%I(%s) set schema private', r.proname, v_ident);
  execute format('revoke all on function private.%I(%s) from public, anon, authenticated', r.proname, v_ident);
  -- Signed-in callers (and anon) are checked. Server-side callers without a user (service_role, cron, migrations) are
  -- trusted, as they are for the implementation itself.
  execute format($w$create function public.%I(%s) returns %s language plpgsql %s security definer set search_path = '' as %L$w$,
    r.proname, pg_get_function_arguments(p_fn::oid), pg_get_function_result(p_fn::oid),
    case when r.provolatile in ('s', 'i') then 'stable' else 'volatile' end,
    'begin' || chr(10) ||
    '  if auth.uid() is not null or coalesce(auth.role(), '''') not in ('''', ''service_role'') then' || chr(10) ||
    v_guard || '  end if;' || chr(10) || '  ' || v_invoke || chr(10) || 'end');
  execute format('revoke all on function public.%I(%s) from public, anon, authenticated', r.proname, v_ident);
  if v_auth then execute format('grant execute on function public.%I(%s) to authenticated', r.proname, v_ident); end if;
  if v_service then execute format('grant execute on function public.%I(%s) to service_role', r.proname, v_ident); end if;
  execute format('comment on function public.%I(%s) is %L', r.proname, v_ident,
    'Release guard (' || array_to_string(p_modules, ', ') || ') over private.' || r.proname);
  return 'wrapped';
end $fn$;
revoke all on function private.release_guard_wrap(regprocedure, text[]) from public, anon, authenticated;

-- Main's latest bodies, re-issued so the wrap below starts from the same implementation everywhere.
create or replace function public.wf_pending_month(p_hub uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  zone uuid;
  today date := private.wf_today();
  current_month date := date_trunc('month', today::timestamp)::date;
  first_day date := date_trunc('month', p_month::timestamp)::date;
  last_day date;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false) then
    raise exception 'You may not view this hub' using errcode = '42501';
  end if;

  if first_day is null or first_day > current_month
    or (first_day < current_month - interval '1 month'
      and not coalesce(private.has_permission('zonal.dashboard.view', zone, null), false)) then
    raise exception 'This month is outside your archive access' using errcode = '22023';
  end if;

  last_day := least(today, (first_day + interval '1 month' - interval '1 day')::date);

  return (
    with days as (
      select g::date as d from pg_catalog.generate_series(first_day::timestamp, last_day::timestamp, interval '1 day') g
    ),
    -- latest entry of each person per day AT THIS HUB (same rule as before: a newer entry at another hub does not hide it)
    latest as (
      select s.work_date as d, s.employee_id, s.pending_count,
             a.snapshot_id is not null as decided, a.return_reason
        from public.wf_pending_snapshots s
        left join public.wf_pending_approvals a on a.snapshot_id = s.id
       where s.hub_id = p_hub and s.work_date between first_day and last_day
         and not exists (
           select 1 from public.wf_pending_snapshots newer
            where newer.employee_id = s.employee_id and newer.work_date = s.work_date
              and newer.hub_id = s.hub_id and newer.id > s.id)
    ),
    sub as (
      select l.d,
             count(*) as submissions,
             sum(l.pending_count) filter (where l.return_reason is null) as submitted_count,
             count(*) filter (where l.decided and l.return_reason is null) as approvals,
             sum(l.pending_count) filter (where l.decided and l.return_reason is null) as approved_count,
             count(*) filter (where l.return_reason is not null) as returned
        from latest l group by l.d
    ),
    ros as (
      select days.d, r.employee_id, r.on_leave
        from days cross join lateral private.wf_pending_roster(p_hub, days.d) r
       where not r.is_backup
    ),
    duty as (
      select ros.d,
             count(*) as roster,
             count(*) filter (where ros.on_leave) as on_leave,
             count(*) filter (where not ros.on_leave) as due,
             count(*) filter (where not ros.on_leave and l.employee_id is not null and l.return_reason is null) as reported,
             count(*) filter (where not ros.on_leave and l.decided and l.return_reason is null) as approved_duty,
             count(*) filter (where not ros.on_leave and l.employee_id is not null and not l.decided) as waiting_duty,
             count(*) filter (where not ros.on_leave and l.return_reason is not null) as returned_duty
        from ros
        left join latest l on l.d = ros.d and l.employee_id = ros.employee_id
       group by ros.d
    ),
    off as (
      select l.d, count(*) as off_roster
        from latest l
       where not exists (select 1 from ros where ros.d = l.d and ros.employee_id = l.employee_id)
       group by l.d
    ),
    waiting_any as (
      select l.d, count(*) as waiting from latest l where not l.decided group by l.d
    ),
    lk as (
      select k.work_date as d
        from public.wf_register_day_lock k
       where k.hub_id = p_hub and k.register_kind = 'pending_return' and k.unlocked_at is null
         and k.work_date between first_day and last_day
    ),
    report as (
      select days.d as date,
             coalesce(sub.submissions, 0) as submissions,
             sub.submitted_count,
             coalesce(sub.approvals, 0) as approvals,
             sub.approved_count,
             coalesce(sub.returned, 0) as returned,
             coalesce(duty.roster, 0) as roster,
             coalesce(duty.on_leave, 0) as on_leave,
             coalesce(duty.due, 0) as due,
             coalesce(duty.reported, 0) as reported,
             coalesce(duty.approved_duty, 0) as approved_duty,
             coalesce(duty.waiting_duty, 0) as waiting_duty,
             coalesce(duty.returned_duty, 0) as returned_duty,
             coalesce(duty.due, 0) - coalesce(duty.reported, 0) as missing,
             coalesce(off.off_roster, 0) as off_roster,
             lk.d is not null as locked,
             case when coalesce(duty.roster, 0) = 0 then 'no_roster'
                  when lk.d is not null then 'locked'
                  when duty.approved_duty = duty.due and coalesce(waiting_any.waiting, 0) = 0 then 'complete'
                  else 'open' end as state
        from days
        left join sub on sub.d = days.d
        left join duty on duty.d = days.d
        left join off on off.d = days.d
        left join waiting_any on waiting_any.d = days.d
        left join lk on lk.d = days.d
       where sub.d is not null or duty.d is not null or lk.d is not null
    )
    select coalesce(jsonb_agg(to_jsonb(report) order by report.date), '[]'::jsonb) from report
  );
end $$;

create or replace function public.wf_pending_hub_today(p_hub uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  zone uuid;
  today date := private.wf_today();
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false) then
    raise exception 'You may not view this hub' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'date', today,
    'can_edit', coalesce(private.has_permission('ops.staff_daily.edit', zone, p_hub), false),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
      'employee_id', e.id,
      'name', e.full_name,
      'snapshot', s.id::text,
      'count', s.pending_count,
      'proxy_reason', s.proxy_reason,
      'approved', a.snapshot_id is not null and a.return_reason is null,
      'return_reason', a.return_reason,
      -- HIGH-004: let the UI auto-dim on-leave rows and offer a one-click "০ জমা দিন" bulk action
      'attendance', coalesce(dl.final_status, 'unknown'),
      'leave_applied_on', dl.leave_applied_on
    ) order by e.full_name, e.id), '[]'::jsonb)
    from public.employees e
    -- SEV-002: pick the latest snapshot FOR THIS HUB, not the global latest
    left join lateral (
      select x.* from public.wf_pending_snapshots x
      where x.employee_id = e.id and x.work_date = today and x.hub_id = p_hub
      order by x.id desc limit 1
    ) s on true
    left join public.wf_pending_approvals a on a.snapshot_id = s.id
    left join public.att_day_sheets sh on sh.hub_id = p_hub and sh.work_date = today
    left join public.att_day_lines dl on dl.sheet_id = sh.id and dl.employee_id = e.id
    where e.hub_id = p_hub and e.archived_at is null and e.status = 'active')
  );
end $$;

create or replace function public.att_month_sheet(p_hub uuid, p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_m date := date_trunc('month', coalesce(p_month, private.wf_today()))::date; v_last date; v_dates jsonb; v_people jsonb; v_days jsonb; v_by jsonb; v_sum jsonb;
begin
  perform 1 from private.wf_hubs('hr.attendance.view', null, p_hub);
  v_last := least((v_m + interval '1 month' - interval '1 day')::date, private.wf_today());
  select coalesce(jsonb_agg(g::date order by g), '[]'::jsonb) into v_dates from generate_series(v_m, v_last, interval '1 day') g;
  select coalesce(jsonb_agg(jsonb_build_object('date', s.work_date, 'status', s.status) order by s.work_date), '[]'::jsonb) into v_days
    from public.att_day_sheets s where s.hub_id = p_hub and s.work_date between v_m and v_last;

  with ln as (
    select l.employee_id, s.work_date d, case when l.final_status = 'absent' and l.unauthorized then 'unauthorized' else l.final_status end k
      from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
     where s.hub_id = p_hub and s.status = 'submitted' and s.work_date between v_m and v_last
  ), ppl as (
    select distinct e.id, e.employee_code::text code, e.full_name, coalesce(nullif(po.name_bn, ''), po.name) pname, coalesce(po.sort_order, 999) psort
      from public.employees e left join public.positions po on po.id = e.position_id
     where (e.hub_id = p_hub and e.archived_at is null and e.status = 'active' and (e.joining_date is null or e.joining_date <= v_last))
        or e.id in (select employee_id from ln)
  )
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', p.id, 'code', p.code, 'name', p.full_name, 'position', p.pname,
           'de_duty_days', private.data_entry_duty_count(p.id, v_m, v_last),
           'cells', (select jsonb_agg(coalesce(case when c.k in ('present', 'late', 'half_day') then 'P' when c.k in ('absent', 'unauthorized') then 'A'
                                                    when c.k in ('unchecked', 'pending_leave') then 'U' when c.k is not null then 'O' end, '') order by dd.d)
                       from (select (x)::text::date d from jsonb_array_elements_text(v_dates) x) dd left join ln c on c.employee_id = p.id and c.d = dd.d),
           'marks', (select jsonb_agg(coalesce(c.k, '') order by dd.d)
                       from (select (x)::text::date d from jsonb_array_elements_text(v_dates) x) dd left join ln c on c.employee_id = p.id and c.d = dd.d),
           'present', (select count(*) from ln where employee_id = p.id and k in ('present', 'late', 'half_day')),
           'absent', (select count(*) from ln where employee_id = p.id and k in ('absent', 'unauthorized')),
           'off', (select count(*) from ln where employee_id = p.id and k in ('leave', 'holiday', 'weekly_off')),
           'totals', jsonb_build_object(
             'days', (select count(*) from ln where employee_id = p.id),
             'attended', (select count(*) from ln where employee_id = p.id and k in ('present', 'late', 'half_day')),
             'present', (select count(*) from ln where employee_id = p.id and k = 'present'),
             'late', (select count(*) from ln where employee_id = p.id and k = 'late'),
             'half_day', (select count(*) from ln where employee_id = p.id and k = 'half_day'),
             'absent', (select count(*) from ln where employee_id = p.id and k = 'absent'),
             'unauthorized', (select count(*) from ln where employee_id = p.id and k = 'unauthorized'),
             'leave', (select count(*) from ln where employee_id = p.id and k = 'leave'),
             'holiday', (select count(*) from ln where employee_id = p.id and k = 'holiday'),
             'weekly_off', (select count(*) from ln where employee_id = p.id and k = 'weekly_off'),
             'unchecked', (select count(*) from ln where employee_id = p.id and k in ('unchecked', 'pending_leave'))))
         order by p.psort, p.full_name), '[]'::jsonb) into v_people from ppl p;

  with ln as (
    select s.work_date d, case when l.final_status = 'absent' and l.unauthorized then 'unauthorized' else l.final_status end k
      from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
     where s.hub_id = p_hub and s.status = 'submitted' and s.work_date between v_m and v_last
  )
  select coalesce(jsonb_agg(c.j order by c.d), '[]'::jsonb) into v_by from (
    select dd.d, jsonb_build_object('date', dd.d, 'status', (select s.status from public.att_day_sheets s where s.hub_id = p_hub and s.work_date = dd.d),
           'present', count(ln.k) filter (where ln.k = 'present'), 'late', count(ln.k) filter (where ln.k = 'late'), 'half_day', count(ln.k) filter (where ln.k = 'half_day'),
           'absent', count(ln.k) filter (where ln.k = 'absent'), 'unauthorized', count(ln.k) filter (where ln.k = 'unauthorized'),
           'off', count(ln.k) filter (where ln.k in ('leave', 'holiday', 'weekly_off'))) as j
      from (select (x)::text::date d from jsonb_array_elements_text(v_dates) x) dd left join ln on ln.d = dd.d group by dd.d) c;

  with ln as (
    select case when l.final_status = 'absent' and l.unauthorized then 'unauthorized' else l.final_status end k
      from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
     where s.hub_id = p_hub and s.status = 'submitted' and s.work_date between v_m and v_last
  )
  select jsonb_build_object('lines', count(*), 'present', count(*) filter (where k = 'present'), 'late', count(*) filter (where k = 'late'),
           'half_day', count(*) filter (where k = 'half_day'), 'absent', count(*) filter (where k = 'absent'), 'unauthorized', count(*) filter (where k = 'unauthorized'),
           'leave', count(*) filter (where k = 'leave'), 'holiday', count(*) filter (where k = 'holiday'), 'weekly_off', count(*) filter (where k = 'weekly_off'),
           'unchecked', count(*) filter (where k in ('unchecked', 'pending_leave'))) into v_sum from ln;

  return jsonb_build_object('hub', jsonb_build_object('id', p_hub, 'name', private.hub_name(p_hub)), 'month', v_m, 'today', private.wf_today(),
    'dates', v_dates, 'days', v_days, 'people', v_people, 'by_date', v_by, 'summary', v_sum);
end $$;

select private.release_guard_wrap(f::regprocedure, m) from (values
  -- restored guards (original modules from module_release_expansion_batch_2)
  ('public.att_month_sheet(uuid, date)', array['attendance']),
  ('public.wf_pending_month(uuid, date)', array['workforce']),
  ('public.wf_pending_hub_today(uuid)', array['workforce']),
  -- attendance register (HK-02) and its shared reads
  ('public.att_sheet_get(uuid, date)', array['attendance']),
  ('public.att_hub_time_save(uuid, text, integer)', array['hub-registers.attendance']),
  ('public.att_hub_times_get(uuid)', array['hub-registers.attendance']),
  ('public.wf_outside_leave_dates(uuid, date)', array['workforce']),
  ('public.wf_pending_queue_summary(uuid)', array['workforce']),
  -- register duties
  ('public.wf_register_duty_list(uuid)', array['hub-registers.duties']),
  ('public.wf_register_duty_assign(uuid, text, uuid, boolean, text)', array['hub-registers.duties']),
  ('public.wf_register_duty_retire(bigint)', array['hub-registers.duties']),
  -- pickup & return register (HK-04)
  ('public.hk4_day(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_decide(uuid, integer, boolean, text)', array['hub-registers.pickup-return']),
  ('public.hk4_duty_assign(uuid, uuid, boolean, text)', array['hub-registers.pickup-return']),
  ('public.hk4_duty_retire(bigint)', array['hub-registers.pickup-return']),
  ('public.hk4_entry_history(uuid)', array['hub-registers.pickup-return']),
  ('public.hk4_months(uuid)', array['hub-registers.pickup-return']),
  ('public.hk4_my(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_overview(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_range(uuid, date, date)', array['hub-registers.pickup-return']),
  ('public.hk4_reopen(uuid, date, text, integer)', array['hub-registers.pickup-return']),
  ('public.hk4_save(uuid, date, integer, integer, integer, integer, text, uuid, integer)', array['hub-registers.pickup-return']),
  ('public.hk4_staff(uuid)', array['hub-registers.pickup-return']),
  ('public.hk4_time_save(uuid, text)', array['hub-registers.pickup-return']),
  -- register archive (HK-01)
  ('public.hk_register_dashboard(uuid, date, text)', array['registers']),
  ('public.hk_register_day(uuid, text, date)', array['registers']),
  ('public.hk_register_days(uuid, text, date)', array['registers']),
  ('public.hk_register_months(uuid, text)', array['registers']),
  ('public.hk_register_overview(uuid)', array['registers']),
  -- Data Entry
  ('public.data_entry_alloc_history(uuid, date, uuid)', array['data-entry']),
  ('public.data_entry_alloc_override(uuid, date, uuid, integer, text)', array['data-entry']),
  ('public.data_entry_alloc_view(uuid, date)', array['data-entry']),
  ('public.data_entry_basic_target_list(uuid)', array['data-entry']),
  ('public.data_entry_basic_target_save(uuid, text, text, uuid, jsonb)', array['data-entry']),
  ('public.data_entry_distribution_mode_set(uuid, text)', array['data-entry']),
  ('public.data_entry_duty_board(uuid, date)', array['data-entry']),
  ('public.data_entry_duty_cancel(uuid, text)', array['data-entry']),
  ('public.data_entry_duty_check(uuid, date, uuid, text, boolean, text)', array['data-entry']),
  ('public.data_entry_duty_decide(uuid, text, text)', array['data-entry']),
  ('public.data_entry_duty_list(uuid)', array['data-entry']),
  ('public.data_entry_duty_mine()', array['data-entry']),
  ('public.data_entry_duty_save(uuid, uuid, jsonb)', array['data-entry']),
  ('public.data_entry_duty_submit(uuid, text, text)', array['data-entry']),
  ('public.data_entry_fairness_decide(uuid, text, text, integer)', array['data-entry']),
  ('public.data_entry_forecast_get(uuid, date)', array['data-entry']),
  ('public.data_entry_forecast_set(uuid, text, date, integer, integer, text)', array['data-entry']),
  ('public.data_entry_live_overview(uuid, date)', array['data-entry']),
  ('public.data_entry_member_level_set(uuid, uuid, text, integer)', array['data-entry']),
  ('public.data_entry_ops_mine()', array['data-entry']),
  ('public.data_entry_perf_mine(integer)', array['data-entry']),
  ('public.data_entry_perf_overview(uuid, integer)', array['data-entry']),
  ('public.data_entry_perf_refresh(uuid, date)', array['data-entry']),
  ('public.data_entry_perf_settings_get(uuid)', array['data-entry']),
  ('public.data_entry_perf_settings_save(uuid, jsonb)', array['data-entry']),
  ('public.data_entry_performance_feed(uuid, date, date)', array['data-entry']),
  ('public.data_entry_pickup_update(uuid, date, integer, integer, integer, text)', array['data-entry']),
  ('public.data_entry_pickup_verify(uuid, date)', array['data-entry']),
  ('public.data_entry_queue_list(uuid, text)', array['data-entry']),
  ('public.data_entry_queue_resolve(uuid, text, text)', array['data-entry']),
  ('public.data_entry_rank_assign(uuid, uuid, uuid)', array['data-entry']),
  ('public.data_entry_rank_assign(uuid, uuid, uuid, integer)', array['data-entry']),
  ('public.data_entry_rank_list(uuid)', array['data-entry']),
  ('public.data_entry_rank_save(uuid, uuid, text, text, numeric, boolean, integer)', array['data-entry']),
  ('public.data_entry_rank_seed_defaults(uuid)', array['data-entry']),
  ('public.data_entry_report_plan_day(uuid, date, integer, time, text)', array['data-entry']),
  ('public.data_entry_report_plan_get(uuid)', array['data-entry']),
  ('public.data_entry_report_plan_save(uuid, jsonb)', array['data-entry']),
  ('public.data_entry_report_request(uuid, text)', array['data-entry']),
  ('public.data_entry_report_return(uuid, date, uuid, integer, text)', array['data-entry']),
  ('public.data_entry_shift_action(uuid, date, text, jsonb)', array['data-entry']),
  ('public.data_entry_shift_control(uuid, date)', array['data-entry']),
  ('public.data_entry_shift_departure(uuid, date, time)', array['data-entry']),
  ('public.data_entry_shift_mine()', array['data-entry']),
  ('public.data_entry_shift_office_start(uuid, time)', array['data-entry']),
  ('public.data_entry_shift_timing(uuid)', array['data-entry']),
  ('public.data_entry_smart_mode_set(uuid, boolean)', array['data-entry']),
  ('public.data_entry_staff_week(integer)', array['data-entry']),
  ('public.data_entry_target_admin(uuid, date, uuid)', array['data-entry']),
  ('public.data_entry_target_mine(date)', array['data-entry']),
  ('public.data_entry_target_save(uuid, date, uuid, text, jsonb)', array['data-entry']),
  ('public.data_entry_team_candidates(uuid, text)', array['data-entry']),
  ('public.data_entry_team_save(uuid, uuid, uuid, uuid[], boolean, integer)', array['data-entry']),
  ('public.data_entry_team_snapshot(uuid)', array['data-entry']),
  ('public.data_entry_team_zones()', array['data-entry']),
  ('public.data_entry_transfer_decide(uuid, text, text)', array['data-entry']),
  ('public.data_entry_transfer_list(uuid, date)', array['data-entry']),
  ('public.data_entry_transfer_request(uuid, date, text, uuid, uuid, integer, text)', array['data-entry'])
) as g(f, m);

-- System Health for the Super Admin control center: one read that shows what is not fully live, what is limited,
-- the latest changes across all modules (with names), and whether any public RPC has lost its release guard.
create or replace function private.release_guard_gaps() returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(pu.proname || '(' || pg_get_function_identity_arguments(pu.oid) || ')' order by pu.proname), '{}')
  from pg_proc pu join pg_namespace a on a.oid = pu.pronamespace and a.nspname = 'public'
  join pg_proc pr on pr.proname = pu.proname and pr.proargtypes = pu.proargtypes
  join pg_namespace b on b.oid = pr.pronamespace and b.nspname = 'private'
  where position('module_release_require' in pu.prosrc) = 0 and pu.proname not in ('hub_ops_summary', 'my_employee_id')
$$;
revoke all on function private.release_guard_gaps() from public, anon, authenticated;

create or replace function public.module_release_health()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_super_admin() then
    raise exception 'Super Admin required' using errcode = '42501';
  end if;
  return (with cfg as (
    select m.id, coalesce(c.config, private.release_default(m.legacy_live)) as config
    from private.release_module m left join private.release_config c on c.module = m.id
  )
  select jsonb_build_object(
    'modules', (select count(*) from cfg),
    'stages', (select jsonb_object_agg(stage, n) from (select config->>'stage' as stage, count(*) n from cfg group by 1) s),
    'off', (select coalesce(jsonb_agg(id order by id), '[]') from cfg
      where not (config->>'enabled')::boolean or config->>'stage' <> 'published'),
    'limited', (select coalesce(jsonb_agg(jsonb_build_object('id', id,
        'web_only', config->'platforms' = '["web"]'::jsonb, 'android_only', config->'platforms' = '["android"]'::jsonb,
        'roles', config->'roles' <> 'null'::jsonb, 'hubs', config->'hubs' <> 'null'::jsonb,
        'users', config->'users' <> '{}'::jsonb) order by id), '[]') from cfg
      where jsonb_array_length(config->'platforms') < 2 or config->'roles' <> 'null'::jsonb
        or config->'hubs' <> 'null'::jsonb or config->'users' <> '{}'::jsonb),
    'recent', (select coalesce(jsonb_agg(r order by r.id desc), '[]') from (
      select a.id, a.module, a.created_at, a.actor, coalesce(nullif(p.full_name, ''), a.actor::text) as actor_name,
        a.before_config->>'stage' as before_stage, a.after_config->>'stage' as after_stage,
        (a.after_config->>'enabled')::boolean as enabled, a.rollback_of
      from private.release_audit a left join public.profiles p on p.id = a.actor
      order by a.id desc limit 30) r),
    'guard_gaps', to_jsonb(private.release_guard_gaps()),
    'demo_hub', exists (select 1 from public.hubs where (lower(code::text) = 'demo' or lower(code::text) like 'demo-%')
      and status = 'active' and archived_at is null),
    'checked_at', now()));
end $$;
revoke all on function public.module_release_health() from public, anon, authenticated;
grant execute on function public.module_release_health() to authenticated;
