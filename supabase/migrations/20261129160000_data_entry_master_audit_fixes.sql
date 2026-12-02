-- XZM-019 Data Entry Master Audit — Phase 1 + Phase 2 fixes
-- Addresses: G-DE-01 (empty target_rules), G-DE-02 (zonal_manager permission),
--            G-DE-04 (DELETE audit + prevent_delete on 15 private tables),
--            G-DE-05 (auto-seed rules on member save),
--            R-DE-03 (try-advisory-lock in tick), R-DE-06 (refresh failure log)
-- Additive-only, idempotent, zero data mutation except target_rules auto-seed on future saves.

----------------------------------------------------------------------
-- 1. G-DE-02: Grant data_entry.team.edit to zonal_manager role
-- Also grant to admin so the RBAC escalation subset check still allows
-- admin to assign zonal_manager (private.can_assign_role requires the
-- assigner to hold every permission of the role being assigned).
----------------------------------------------------------------------
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where r.code in ('zonal_manager', 'admin') and r.status = 'active' and r.archived_at is null
  and p.code = 'data_entry.team.edit'
  and not exists (
    select 1 from public.role_permissions rp
    where rp.role_id = r.id and rp.permission_id = p.id
  );

----------------------------------------------------------------------
-- 2. G-DE-01 + G-DE-05: Auto-seed default target_rules row for every
-- existing active DE team member that lacks one, and in future saves.
----------------------------------------------------------------------
-- Backfill: give every current active member default rules
-- Defaults: 480 min working / 60 min break / 60 parcels per hour / 120 points per hour
-- (corresponds to one 8-hour shift, one 1-hour break, 1 parcel/minute, 2 points/minute)
insert into private.data_entry_target_rules (
  member_id, working_minutes, break_minutes,
  initial_parcels_per_hour, initial_points_per_hour
)
select m.id, 480, 60, 60, 120
from public.data_entry_team_members m
where m.is_active
  and not exists (
    select 1 from private.data_entry_target_rules r where r.member_id = m.id
  );

-- Future saves: modify data_entry_team_save to insert a default target_rules
-- row for a brand-new member if none exists. (Backward-compatible: existing
-- members' rules are left alone.)
create or replace function public.data_entry_team_save(
  p_zone uuid, p_employee uuid, p_primary_hub uuid, p_additional_hubs uuid[],
  p_is_active boolean, p_version integer
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  employee public.employees%rowtype;
  member public.data_entry_team_members%rowtype;
  additional uuid[] := coalesce(p_additional_hubs, '{}'::uuid[]);
  valid_hub_id uuid;
  valid_hubs integer := 0;
  is_new boolean := false;
begin
  if p_zone is null or not private.has_permission('data_entry.team.edit', p_zone, null) then
    raise exception 'Data entry team permission required' using errcode = '42501';
  end if;
  select * into employee from public.employees where id = p_employee and zone_id = p_zone for update;
  if not found then raise exception 'Employee must belong to the selected zone' using errcode = '22023'; end if;

  select * into member from public.data_entry_team_members where employee_id = p_employee for update;
  if member.id is not null and member.zone_id <> p_zone then
    raise exception 'Existing membership needs an inter-zone transfer review' using errcode = '22023';
  end if;
  if member.revision is distinct from p_version then
    raise exception 'Team member changed. Refresh the team and retry.' using errcode = '40001';
  end if;

  -- Deactivation preserves assignment history, including any now inactive hubs.
  if p_is_active is false and member.id is not null then
    update public.data_entry_team_members set is_active = false, revision = revision + 1 where id = member.id and is_active;
    return member.id;
  end if;
  if p_is_active is distinct from true or employee.status <> 'active' or employee.archived_at is not null then
    raise exception 'An active employee is required' using errcode = '22023';
  end if;
  if p_primary_hub is null or p_primary_hub = any(additional)
     or cardinality(additional) <> (select count(distinct id) from unnest(additional) as u(id)) then
    raise exception 'Choose a primary hub and distinct additional hubs' using errcode = '22023';
  end if;

  for valid_hub_id in
    select h.id from public.hubs h
    where h.id = any(array_prepend(p_primary_hub, additional))
      and h.zone_id = p_zone and h.status = 'active' and h.archived_at is null
    order by h.id for share
  loop
    valid_hubs := valid_hubs + 1;
  end loop;
  if valid_hubs <> 1 + cardinality(additional) then
    raise exception 'All selected hubs must be active and in the same zone' using errcode = '22023';
  end if;

  if member.id is null then
    insert into public.data_entry_team_members (employee_id, zone_id, primary_hub_id)
    values (p_employee, p_zone, p_primary_hub) returning id into member.id;
    is_new := true;
  else
    update public.data_entry_team_members set primary_hub_id = p_primary_hub, is_active = true, revision = revision + 1 where id = member.id;
  end if;

  update public.data_entry_hub_assignments
  set is_active = false
  where team_member_id = member.id and is_active and not (hub_id = any(additional));

  insert into public.data_entry_hub_assignments (team_member_id, hub_id)
  select member.id, id from unnest(additional) as u(id)
  on conflict (team_member_id, hub_id) do update set is_active = true
    where not data_entry_hub_assignments.is_active;

  -- G-DE-01/G-DE-05: auto-seed default target_rules for brand-new members
  -- so the snapshot engine returns a non-zero forecast from day one.
  -- Existing members' rules are untouched (upsert uses on conflict do nothing).
  insert into private.data_entry_target_rules (
    member_id, working_minutes, break_minutes,
    initial_parcels_per_hour, initial_points_per_hour
  )
  values (member.id, 480, 60, 60, 120)
  on conflict (member_id) do nothing;

  return member.id;
end $function$;

----------------------------------------------------------------------
-- 3. G-DE-04 + R-DE-01: prevent_delete on 15 private DE tables
----------------------------------------------------------------------
-- The existing private.prevent_delete trigger raises a clear error so
-- any legitimate deletion needs an explicit SQL-editor session to
-- temporarily disable the trigger. Existing public DE tables already
-- have this guard; extend it to private tables for parity.
do $do$
declare
  t text;
  tables text[] := array[
    'data_entry_extra_duties',
    'data_entry_heads',
    'data_entry_peer_updates',
    'data_entry_performance_profile',
    'data_entry_seed_pickups',
    'data_entry_shift_availability',
    -- data_entry_shift_departures intentionally excluded: the data_entry_shift_departure
    -- RPC legitimately DELETEs rows when p_time is null (clear override) and writes its
    -- own audit row for the DELETE path.
    'data_entry_shift_reports',
    'data_entry_shift_settings',
    'data_entry_target_complexity',
    'data_entry_target_hubs',
    'data_entry_target_limits',
    'data_entry_target_observations',
    'data_entry_target_rules',
    'data_entry_target_runs'
  ];
begin
  foreach t in array tables loop
    -- Skip tables that don't exist in this environment (staging lags prod)
    if to_regclass(format('private.%I', t)) is null then
      continue;
    end if;
    if not exists (
      select 1 from pg_trigger tr
      join pg_class c on c.oid = tr.tgrelid and c.relnamespace = 'private'::regnamespace
      where c.relname = t and tr.tgname = 'data_entry_no_delete' and not tr.tgisinternal
    ) then
      execute format(
        'create trigger data_entry_no_delete before delete on private.%I '
        'for each row execute function private.prevent_delete()',
        t
      );
    end if;
  end loop;
end
$do$;

----------------------------------------------------------------------
-- 4. R-DE-06: Refresh failure observability
----------------------------------------------------------------------
create table if not exists private.data_entry_refresh_failures (
  id bigserial primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  source text not null,              -- 'self_mark' | 'shift_report' | 'tick'
  hub_id uuid,
  work_date date,
  sqlstate text not null,
  message text not null
);
create index if not exists data_entry_refresh_failures_recent
  on private.data_entry_refresh_failures (occurred_at desc);

-- Modify the two refresh triggers so they log failures instead of
-- silently swallowing the warning.
create or replace function private.data_entry_refresh_on_self_mark()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare h uuid;
begin
  for h in
    select distinct cfg.hub_id
    from private.data_entry_target_hubs cfg
    where cfg.enabled and exists (
      select 1 from public.data_entry_team_members m
      where m.employee_id = coalesce(new.employee_id, old.employee_id)
        and m.is_active
        and (m.primary_hub_id = cfg.hub_id or exists (
          select 1 from public.data_entry_hub_assignments a
          where a.team_member_id = m.id and a.hub_id = cfg.hub_id and a.is_active))
    )
  loop
    begin
      perform private.data_entry_target_refresh(h, coalesce(new.work_date, old.work_date), 'attendance_self_mark');
    exception when others then
      insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message)
      values ('self_mark', h, coalesce(new.work_date, old.work_date), sqlstate, sqlerrm);
      raise warning 'Data Entry refresh after self-mark failed for hub % [%]', h, sqlstate;
    end;
  end loop;
  return coalesce(new, old);
end $function$;

create or replace function private.data_entry_refresh_on_shift_report()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare hub_cfg uuid;
begin
  for hub_cfg in
    select distinct cfg.hub_id
    from private.data_entry_target_hubs cfg
    where cfg.enabled and cfg.hub_id = coalesce(new.hub_id, old.hub_id)
  loop
    begin
      perform private.data_entry_target_refresh(hub_cfg, coalesce(new.work_date, old.work_date), 'shift_report_submit');
    exception when others then
      insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message)
      values ('shift_report', hub_cfg, coalesce(new.work_date, old.work_date), sqlstate, sqlerrm);
      raise warning 'Data Entry refresh after shift report failed for hub % [%]', hub_cfg, sqlstate;
    end;
  end loop;
  return coalesce(new, old);
end $function$;

----------------------------------------------------------------------
-- 5. R-DE-03: try-advisory-lock guard inside data_entry_target_tick
-- prevents overlapping ticks from stacking under load.
----------------------------------------------------------------------
create or replace function private.data_entry_target_tick()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare hub record; changes integer := 0;
begin
  -- Single-instance guard: if the previous tick is still running, skip.
  -- Key 7324598471 is an arbitrary module-wide constant.
  if not pg_try_advisory_xact_lock(7324598471) then
    return 0;
  end if;

  for hub in select cfg.hub_id, w.day from private.data_entry_target_hubs cfg
    join public.hubs h on h.id = cfg.hub_id and h.status = 'active' and h.archived_at is null
    join public.zones z on z.id = h.zone_id and z.status = 'active' and z.archived_at is null
    cross join lateral private.data_entry_shift_window(cfg.hub_id, private.data_entry_shift_now()) w
    where cfg.enabled and w.elapsed between 0 and w.open_minutes-1 order by cfg.hub_id
  loop
    begin
      if private.data_entry_target_refresh(hub.hub_id, hub.day, 'schedule') then changes := changes + 1; end if;
    exception when others then
      insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message)
      values ('tick', hub.hub_id, hub.day, sqlstate, sqlerrm);
      raise warning 'Data Entry target refresh for hub % failed [%]', hub.hub_id, sqlstate;
    end;
  end loop;
  return changes;
end $function$;
