-- DE-S02 (Smart Data Entry 2.0 · Part 02) — Smart Duty, Parcel & Report Engine.
--
-- Builds on Part 01 (DE-S01, migration 20261130120000). Additive: new tables are private (no API access, every write
-- is inside a SECURITY DEFINER function), existing functions are replaced with their previous text plus small,
-- guarded changes. docs/DE_S02_ROLLBACK.sql restores the previous bodies and drops everything added here.
--
-- Nothing changes for a hub until the Zonal Manager switches it to Smart Pickup (private.data_entry_shift_settings.
-- smart_pickup, default false). With the switch off the engine, the three reports and the report gate behave exactly as
-- before; the only always-on changes are (a) duplicate-report prevention and optional minutes, (b) dynamic duties that
-- the Zonal Manager creates (none exist until then), (c) the report plan, which defaults to the hub's existing three
-- checkpoints.
--
--  1. Dynamic Duty Engine        duty definitions (daily / weekdays / once), per-person items, report + proof, verification.
--  2. Smart Pickup Forecast      first estimate by the Zonal Manager, then the average of the last 7 verified days; never zero
--                                when nothing is known; Zonal Manager override; no pickup register, no other module.
--  3. Own pickup actuals         the responsible worker (Head) or the Zonal Manager updates the real total; every change logged.
--  4. Live Parcel Balancing      allocation ledger per hub/day/person (entitled, completed, remaining, unassigned), automatic
--                                re-split on every change, completed work never lost, manual override with reason, history.
--  5. Fair distribution          approved transfers, unauthorized-taking detection (excess beyond entitlement), protected
--                                workers, Zonal Manager Verification Queue.
--  6. Dynamic Report Engine      1-8 scheduled rounds per hub, extra rounds (manual + triggers), final round before vehicle
--                                load, cumulative reports, optional minutes, correction, return, duplicate prevention,
--                                reminders and push through the existing notifications table.
--  7. Smart Live Control         one read for the Zonal Manager with clickable lists.
--  8. Performance feed           verified facts for Part 03 (read only).
--
-- All times Asia/Dhaka. Every public function is SECURITY DEFINER, signed-in only, refuses callers outside the hub/zone
-- with 42501, and is revoked from public and anon.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------------------------------------
alter table private.data_entry_shift_settings
  add column smart_pickup boolean not null default false,
  add column smart_pickup_since date,
  add column first_estimate_parcels integer check (first_estimate_parcels between 0 and 1000000),
  add column first_estimate_merchants integer check (first_estimate_merchants between 0 and 1000000),
  add column first_estimate_by uuid,
  add column first_estimate_at timestamptz,
  add column min_history_days smallint not null default 3 check (min_history_days between 1 and 7);

-- Minutes are optional in a report: a verified day with entries but no minutes is stored with zero minutes and is
-- simply left out of the learned rate (every rate query already filters entry_minutes > 0).
do $fix$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'private.data_entry_target_observations'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%attempted = 0%entry_minutes = 0%'
  loop
    execute format('alter table private.data_entry_target_observations drop constraint %I', c.conname);
  end loop;
  alter table private.data_entry_target_observations add constraint data_entry_observation_minutes_check
    check (attempted = 0 and entry_minutes = 0 or attempted > 0);
  for c in select conname from pg_constraint
    where conrelid = 'private.data_entry_shift_reports'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%slot >= 1%slot <= 3%'
  loop
    execute format('alter table private.data_entry_shift_reports drop constraint %I', c.conname);
  end loop;
  alter table private.data_entry_shift_reports add constraint data_entry_shift_reports_slot_range check (slot between 1 and 12);
end $fix$;

alter table private.data_entry_shift_reports
  add column corrected_at timestamptz,
  add column correction_count smallint not null default 0,
  add column returned_at timestamptz,
  add column returned_by uuid,
  add column return_note text check (char_length(return_note) <= 250);

-- 1a. Dynamic duties ------------------------------------------------------------------------------------
create table private.data_entry_duty_defs (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references public.zones(id),
  title text not null check (char_length(btrim(title)) between 2 and 120),
  detail text not null default '' check (char_length(detail) <= 500),
  recurrence text not null check (recurrence in ('daily','weekly','once')),
  weekdays smallint[] not null default '{}',                     -- ISO 1 (Monday) .. 7 (Sunday), for 'weekly'
  once_date date,                                                 -- for 'once'
  due_time time,                                                  -- Asia/Dhaka clock time the duty must be done by
  minutes integer not null default 0 check (minutes between 0 and 480),   -- time the duty takes; leaves the person's entry capacity
  importance text not null default 'normal' check (importance in ('low','normal','high','critical')),
  impact text not null default 'low' check (impact in ('none','low','medium','high')),   -- performance impact
  require_proof boolean not null default false,
  all_team boolean not null default false,
  hub_ids uuid[] not null default '{}',
  levels text[] not null default '{}' check (levels <@ array['junior','senior','team_leader']),
  member_ids uuid[] not null default '{}',
  starts_on date not null default current_date,
  ends_on date,
  active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  revision integer not null default 1,
  check (recurrence <> 'weekly' or (cardinality(weekdays) > 0 and weekdays <@ array[1,2,3,4,5,6,7]::smallint[])),
  check (recurrence <> 'once' or once_date is not null),
  check (all_team or cardinality(hub_ids) > 0 or cardinality(levels) > 0 or cardinality(member_ids) > 0),
  check (ends_on is null or ends_on >= starts_on)
);
create index data_entry_duty_defs_zone_idx on private.data_entry_duty_defs(zone_id) where active;

create table private.data_entry_duty_items (
  id uuid primary key default gen_random_uuid(),
  def_id uuid not null references private.data_entry_duty_defs(id),
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  member_id uuid not null references public.data_entry_team_members(id),
  title text not null,
  detail text not null default '',
  importance text not null,
  impact text not null,
  minutes integer not null default 0,
  require_proof boolean not null default false,
  due_at timestamptz,
  status text not null default 'open' check (status in ('open','submitted','verified','returned','cancelled')),
  report text not null default '' check (char_length(report) <= 1000),
  proof text not null default '' check (char_length(proof) <= 500),
  submitted_at timestamptz,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 250),
  return_count smallint not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  unique (def_id, hub_id, work_date, member_id)
);
create index data_entry_duty_items_hub_idx on private.data_entry_duty_items(hub_id, work_date);
create index data_entry_duty_items_member_idx on private.data_entry_duty_items(member_id, work_date);

-- 1b. Own pickup actuals and forecast -------------------------------------------------------------------
create table private.data_entry_pickup_actuals (
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  parcels integer not null check (parcels between 0 and 1000000),
  merchants integer not null check (merchants between 0 and 1000000),
  revision integer not null default 1,
  entered_by uuid not null,
  entered_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  verified_by uuid,
  verified_at timestamptz,
  primary key (hub_id, work_date),
  check (merchants <= parcels)
);
create table private.data_entry_pickup_log (
  id bigint generated always as identity primary key,
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  parcels_before integer, merchants_before integer,
  parcels_after integer not null, merchants_after integer not null,
  event text not null,
  reason text not null default '' check (char_length(reason) <= 250),
  actor uuid not null,
  at timestamptz not null default clock_timestamp()
);
create index data_entry_pickup_log_hub_idx on private.data_entry_pickup_log(hub_id, work_date, id);
create table private.data_entry_forecast_overrides (
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  parcels integer not null check (parcels between 0 and 1000000),
  merchants integer check (merchants between 0 and 1000000),
  reason text not null check (char_length(btrim(reason)) between 3 and 250),
  active boolean not null default true,
  set_by uuid not null,
  set_at timestamptz not null default clock_timestamp(),
  primary key (hub_id, work_date)
);

-- 1c. Allocation ledger, transfers, verification queue --------------------------------------------------
create table private.data_entry_alloc (
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  member_id uuid not null references public.data_entry_team_members(id),
  entitled integer not null check (entitled >= 0),        -- the person's protected allocation (completed + remaining)
  completed integer not null default 0 check (completed >= 0),   -- verified completed
  remaining integer not null default 0 check (remaining >= 0),
  reported integer not null default 0 check (reported >= 0),     -- latest cumulative report, not yet verified
  excess integer not null default 0 check (excess >= 0),         -- verified completed beyond the entitlement
  approved_extra integer not null default 0 check (approved_extra >= 0),
  shortfall_by_others integer not null default 0 check (shortfall_by_others >= 0),
  pin integer check (pin >= 0),                                  -- manual / transfer: remaining pinned to this value
  pin_kind text check (pin_kind in ('override','transfer')),
  pin_reason text not null default '' check (char_length(pin_reason) <= 250),
  rule_break boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (hub_id, work_date, member_id)
);
create index data_entry_alloc_member_idx on private.data_entry_alloc(member_id, work_date);
create table private.data_entry_alloc_log (
  id bigint generated always as identity primary key,
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  member_id uuid not null references public.data_entry_team_members(id),
  event text not null,
  entitled_before integer, entitled_after integer not null,
  completed integer not null default 0,
  remaining_after integer not null default 0,
  reason text not null default '' check (char_length(reason) <= 250),
  actor uuid,
  at timestamptz not null default clock_timestamp()
);
create index data_entry_alloc_log_hub_idx on private.data_entry_alloc_log(hub_id, work_date, id);
create index data_entry_alloc_log_member_idx on private.data_entry_alloc_log(member_id);
create table private.data_entry_transfers (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  kind text not null check (kind in ('handover','assist','excess_approval')),
  from_member uuid references public.data_entry_team_members(id),
  to_member uuid not null references public.data_entry_team_members(id),
  parcels integer not null check (parcels between 1 and 1000000),
  reason text not null check (char_length(btrim(reason)) between 3 and 250),
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  requested_by uuid not null,
  requested_at timestamptz not null default clock_timestamp(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 250),
  check (from_member is distinct from to_member),
  check (kind = 'excess_approval' or from_member is not null)
);
create index data_entry_transfers_hub_idx on private.data_entry_transfers(hub_id, work_date);
create index data_entry_transfers_from_idx on private.data_entry_transfers(from_member);
create index data_entry_transfers_to_idx on private.data_entry_transfers(to_member);
create table private.data_entry_queue (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  kind text not null check (kind in ('allocation_excess','total_below_completed','report_mismatch','duty_overdue','pickup_unverified')),
  member_id uuid references public.data_entry_team_members(id),
  details jsonb not null default '{}',
  status text not null default 'open' check (status in ('open','resolved')),
  resolution text check (resolution in ('approve','reject','dismiss','auto')),
  note text not null default '' check (char_length(note) <= 250),
  created_at timestamptz not null default clock_timestamp(),
  resolved_by uuid,
  resolved_at timestamptz
);
create unique index data_entry_queue_open_uq on private.data_entry_queue(hub_id, work_date, kind, coalesce(member_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'open';
create index data_entry_queue_member_idx on private.data_entry_queue(member_id);

-- 1d. Dynamic reports -----------------------------------------------------------------------------------
create table private.data_entry_report_plans (
  hub_id uuid primary key references public.hubs(id),
  report_count smallint not null default 3 check (report_count between 1 and 8),
  offsets integer[] not null,                                  -- minutes after the shift start, strictly increasing
  load_time time,                                              -- vehicle loading time (Asia/Dhaka); the last report is due before it
  final_lead_minutes integer not null default 20 check (final_lead_minutes between 5 and 180),
  extra_enabled boolean not null default false,                -- automatic extra reports (a manual request is always possible)
  extra_max smallint not null default 3 check (extra_max between 0 and 4),
  extra_min_interval integer not null default 30 check (extra_min_interval between 10 and 240),
  trigger_parcels_abs integer check (trigger_parcels_abs between 1 and 1000000),
  trigger_parcels_pct integer check (trigger_parcels_pct between 1 and 1000),
  trigger_remaining integer check (trigger_remaining between 1 and 1000000),
  reminder_after integer not null default 10 check (reminder_after between 3 and 120),
  reminder_max smallint not null default 1 check (reminder_max between 0 and 3),
  notify_gap integer not null default 15 check (notify_gap between 1 and 240),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  check (cardinality(offsets) = report_count)
);
create table private.data_entry_report_day_plans (
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  report_count smallint check (report_count between 1 and 8),
  load_time time,
  reason text not null default '' check (char_length(reason) <= 250),
  set_by uuid not null,
  set_at timestamptz not null default clock_timestamp(),
  primary key (hub_id, work_date)
);
create table private.data_entry_report_rounds (
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  slot smallint not null check (slot between 1 and 12),
  kind text not null check (kind in ('scheduled','extra')),
  opens_at timestamptz not null,
  actual_at_open integer,
  planned_total smallint not null default 3,                   -- scheduled rounds the plan had when this round opened
  reason text not null default '' check (char_length(reason) <= 250),
  requested_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  primary key (hub_id, work_date, slot)
);
create table private.data_entry_report_log (
  id bigint generated always as identity primary key,
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  member_id uuid not null references public.data_entry_team_members(id),
  slot smallint not null,
  event text not null check (event in ('corrected','returned')),
  attempted_before integer, merchants_before integer, minutes_before integer, note_before text,
  attempted_after integer, merchants_after integer, minutes_after integer,
  reason text not null default '' check (char_length(reason) <= 250),
  actor uuid not null,
  at timestamptz not null default clock_timestamp()
);
create index data_entry_report_log_member_idx on private.data_entry_report_log(member_id);
create index data_entry_report_log_hub_idx on private.data_entry_report_log(hub_id, work_date);
create table private.data_entry_notices (
  profile_id uuid not null,
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  kind text not null,
  ref text not null,
  seq smallint not null default 1,
  sent_at timestamptz not null default clock_timestamp(),
  primary key (profile_id, hub_id, work_date, kind, ref, seq)
);
create index data_entry_notices_hub_idx on private.data_entry_notices(hub_id);

revoke all on private.data_entry_duty_defs, private.data_entry_duty_items, private.data_entry_pickup_actuals,
  private.data_entry_pickup_log, private.data_entry_forecast_overrides, private.data_entry_alloc, private.data_entry_alloc_log,
  private.data_entry_transfers, private.data_entry_queue, private.data_entry_report_plans, private.data_entry_report_day_plans,
  private.data_entry_report_rounds, private.data_entry_report_log, private.data_entry_notices from public, anon, authenticated;

-- Audit every write; history and ledger rows can never be deleted.
do $audit$
declare name text;
begin
  foreach name in array array['data_entry_duty_defs','data_entry_duty_items','data_entry_pickup_actuals','data_entry_forecast_overrides',
    'data_entry_transfers','data_entry_queue','data_entry_report_plans','data_entry_report_day_plans']
  loop
    execute format('create trigger data_entry_audit after insert or update on private.%I
      for each row execute function private.data_entry_audit_any()', name);
  end loop;
  foreach name in array array['data_entry_duty_defs','data_entry_duty_items','data_entry_pickup_actuals','data_entry_pickup_log',
    'data_entry_forecast_overrides','data_entry_alloc','data_entry_alloc_log','data_entry_transfers','data_entry_queue',
    'data_entry_report_plans','data_entry_report_day_plans','data_entry_report_rounds','data_entry_report_log','data_entry_notices']
  loop
    execute format('create trigger data_entry_no_delete before delete on private.%I
      for each row execute function private.prevent_delete()', name);
  end loop;
end $audit$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Helpers (private: callable only inside SECURITY DEFINER functions)
-- ---------------------------------------------------------------------------------------------------------
create function private.data_entry_smart_on(p_hub uuid, p_day date) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select s.smart_pickup and p_day >= coalesce(s.smart_pickup_since, '-infinity'::date)
    from private.data_entry_shift_settings s where s.hub_id = p_hub), false)
$$;

-- Verified completed entries and the latest reported (not yet verified) cumulative total, per person, for one hub and day.
-- Same rule as the target engine's observed work: the verified observation, or the last verified report.
create function private.data_entry_completed_by_member(p_hub uuid, p_day date)
returns table (member_id uuid, completed integer, reported integer)
language sql stable set search_path = '' as $$
  with work as (
    select o.member_id, o.correct, 0 as source from private.data_entry_target_observations o
    where o.hub_id = p_hub and o.work_date = p_day
    union all
    select r.member_id, r.correct, r.slot from private.data_entry_shift_reports r
    where r.hub_id = p_hub and r.work_date = p_day and r.reviewed_at is not null
  ), done as (
    select w.member_id,
      greatest(coalesce(max(w.correct) filter (where w.source = 0), 0),
               coalesce((array_agg(w.correct order by w.source desc) filter (where w.source > 0))[1], 0)) as completed
    from work w group by w.member_id
  ), said as (
    select r.member_id, max(r.attempted) as reported from private.data_entry_shift_reports r
    where r.hub_id = p_hub and r.work_date = p_day group by r.member_id
  )
  select coalesce(d.member_id, s.member_id), coalesce(d.completed, 0)::integer, coalesce(s.reported, 0)::integer
  from done d full join said s on s.member_id = d.member_id
$$;

-- Pickup forecast of a hub for a day. Never zero when nothing is known: the parcels are then null with a reason.
--   manager_override   the Zonal Manager set this day's figure
--   verified_average   average of the verified real pickups of the last 7 days (needs min_history_days days)
--   first_estimate     the Zonal Manager's first estimate, used until enough verified days exist
--   none               nothing known: no forecast
-- Verified real pickups = Data Entry's own pickup actuals that were verified, plus the opening history the Zonal Manager
-- entered in Data Entry. The pickup register and every other module are not read.
create function private.data_entry_forecast_calc(p_hub uuid, p_day date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  cfg private.data_entry_shift_settings%rowtype;
  ovr private.data_entry_forecast_overrides%rowtype;
  days jsonb;
  samples integer;
  avg_parcels numeric;
  avg_points numeric;
  avg_merchants numeric;
  points_known boolean;
begin
  select * into cfg from private.data_entry_shift_settings where hub_id = p_hub;
  select * into ovr from private.data_entry_forecast_overrides where hub_id = p_hub and work_date = p_day and active;
  select count(*), avg(x.parcels), count(x.merchants) = count(*) and count(*) > 0,
         avg(x.parcels + 5 * x.merchants + 2 * x.complexity), avg(x.merchants),
         jsonb_agg(jsonb_build_object('date', x.day, 'verified_parcels', x.parcels, 'merchants', x.merchants, 'source', x.source) order by x.day)
    into samples, avg_parcels, points_known, avg_points, avg_merchants, days
  from (
    select d.day, coalesce(a.parcels, s.parcels) as parcels, coalesce(a.merchants, s.merchants) as merchants,
           case when a.parcels is not null then 'verified_actual' else 'opening_history' end as source,
           least(coalesce(a.parcels, s.parcels, 0), coalesce(cx.complex_parcels, 0)) as complexity
    from generate_series(1, 7) as g(n)
    cross join lateral (select p_day - g.n as day) d
    left join private.data_entry_pickup_actuals a on a.hub_id = p_hub and a.work_date = d.day and a.verified_at is not null
    left join private.data_entry_seed_pickups s on s.hub_id = p_hub and s.work_date = d.day and a.parcels is null
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = d.day
    where coalesce(a.parcels, s.parcels) is not null
  ) x;
  if ovr.hub_id is not null then
    return jsonb_build_object('parcels', ovr.parcels, 'merchants', ovr.merchants,
      'points', case when ovr.merchants is not null then ovr.parcels + 5 * ovr.merchants end,
      'samples', samples, 'source', 'manager_override', 'reason', ovr.reason, 'days', coalesce(days, '[]'::jsonb),
      'min_days', coalesce(cfg.min_history_days, 3));
  end if;
  if samples >= coalesce(cfg.min_history_days, 3) then
    return jsonb_build_object('parcels', round(avg_parcels)::bigint,
      'merchants', case when points_known then round(avg_merchants)::bigint end,
      'points', case when points_known then avg_points end,
      'samples', samples, 'source', 'verified_average', 'reason', '', 'days', days, 'min_days', coalesce(cfg.min_history_days, 3));
  end if;
  if cfg.first_estimate_parcels is not null then
    return jsonb_build_object('parcels', cfg.first_estimate_parcels, 'merchants', cfg.first_estimate_merchants,
      'points', case when cfg.first_estimate_merchants is not null then cfg.first_estimate_parcels + 5 * cfg.first_estimate_merchants end,
      'samples', samples, 'source', 'first_estimate', 'reason', '', 'days', coalesce(days, '[]'::jsonb), 'min_days', coalesce(cfg.min_history_days, 3));
  end if;
  return jsonb_build_object('parcels', null, 'merchants', null, 'points', null, 'samples', coalesce(samples, 0), 'source', 'none',
    'reason', case when coalesce(samples, 0) = 0 then 'no_data' else 'insufficient_history' end,
    'days', coalesce(days, '[]'::jsonb), 'min_days', coalesce(cfg.min_history_days, 3));
end $$;

-- Who may decide (verify / return / approve) for a worker. Nobody decides their own work; a team leader's work is decided
-- by the Zonal Manager only; a Head decides for the others.
create function private.data_entry_can_decide_for(p_hub uuid, p_target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_target is null or auth.uid() is null then false
    when exists (select 1 from public.data_entry_team_members m join public.employees e on e.id = m.employee_id
                 where m.id = p_target and e.profile_id = auth.uid()) then false
    when private.data_entry_is_zone_owner(p_hub) then true
    when private.data_entry_member_is_leader(p_target) then false
    else private.data_entry_owner_or_head(p_hub, 'duties') or private.data_entry_owner_or_head(p_hub, 'reports')
  end
$$;

-- Profiles to tell about a hub: the Zonal Managers of its zone and the active Heads. Used only by system notices.
create function private.data_entry_manager_profiles(p_hub uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct c.pid from (
    select pr.id as pid from public.hubs h
    join public.profiles pr on pr.status = 'active' and pr.archived_at is null
    where h.id = p_hub
      and (exists (select 1 from public.user_roles ur where ur.user_id = pr.id and ur.revoked_at is null)
        or exists (select 1 from public.user_permission_overrides o where o.user_id = pr.id and o.revoked_at is null))
      and exists (select 1 from private.grants_of(pr.id, true) g
        where (g.permission_code = 'data_entry.team.edit' or (g.is_super and g.scope_type = 'global'))
          and (g.scope_type = 'global' or (g.scope_type = 'zone' and g.zone_id = h.zone_id)))
    union
    select e.profile_id from private.data_entry_heads d join public.employees e on e.id = d.employee_id
    where d.hub_id = p_hub and d.active and e.profile_id is not null
  ) c where c.pid is not null
$$;

-- One notice per person, kind, hub, day and reference (and repeat number); never two within the hub's quiet gap.
-- Returns true when a notification was written (the existing notifications table, so the phone push follows).
create function private.data_entry_notice(p_profile uuid, p_hub uuid, p_day date, p_kind text, p_ref text, p_title text,
  p_body text, p_link text, p_gap integer default 15, p_seq integer default 1) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_profile is null then return false; end if;
  if exists (select 1 from private.data_entry_notices n
      where n.profile_id = p_profile and n.hub_id = p_hub and n.work_date = p_day and n.kind = p_kind and n.ref = p_ref and n.seq = p_seq)
     or exists (select 1 from private.data_entry_notices n
      where n.profile_id = p_profile and n.sent_at > private.data_entry_shift_now() - make_interval(mins => greatest(p_gap, 0))) then
    return false;
  end if;
  insert into private.data_entry_notices (profile_id, hub_id, work_date, kind, ref, seq, sent_at) values (p_profile, p_hub, p_day, p_kind, p_ref, p_seq, private.data_entry_shift_now())
  on conflict do nothing;
  if not found then return false; end if;
  perform private.notify(p_profile, p_title, p_body, p_link, 'data_entry');
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Dynamic duties: generation
-- ---------------------------------------------------------------------------------------------------------
-- Creates the day's duty items for every worker a definition applies to (hub, level, person, whole team), cancels open
-- items that no longer apply. Idempotent; called by the tick, the boards and after a definition is saved.
create function private.data_entry_duties_generate(p_hub uuid, p_day date) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  zone uuid;
  starts time;
  made integer := 0;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub and h.status = 'active' and h.archived_at is null;
  if zone is null or not exists (select 1 from private.data_entry_target_hubs c where c.hub_id = p_hub and c.enabled) then return 0; end if;
  starts := private.data_entry_shift_start(p_hub, p_day)::time;
  insert into private.data_entry_duty_items (def_id, hub_id, work_date, member_id, title, detail, importance, impact, minutes, require_proof, due_at)
  select d.id, p_hub, p_day, t.member_id, d.title, d.detail, d.importance, d.impact, d.minutes, d.require_proof,
    case when d.due_time is null then null
      else ((p_day + case when d.due_time < starts then 1 else 0 end) + d.due_time) at time zone 'Asia/Dhaka' end
  from private.data_entry_duty_defs d
  cross join private.data_entry_target_team(p_hub) t
  join public.data_entry_team_members m on m.id = t.member_id
  where d.zone_id = zone and d.active and d.starts_on <= p_day and (d.ends_on is null or d.ends_on >= p_day)
    and (d.recurrence = 'daily'
      or (d.recurrence = 'weekly' and extract(isodow from p_day)::integer = any (d.weekdays::integer[]))
      or (d.recurrence = 'once' and d.once_date = p_day))
    and ((t.member_id = any (d.member_ids) and ((cardinality(d.hub_ids) = 0 and m.primary_hub_id = p_hub) or p_hub = any (d.hub_ids)))
      or ((d.all_team or cardinality(d.hub_ids) > 0 or cardinality(d.levels) > 0)
          and (cardinality(d.hub_ids) = 0 or p_hub = any (d.hub_ids))
          and (cardinality(d.levels) = 0 or m.level = any (d.levels))))
  on conflict (def_id, hub_id, work_date, member_id) do nothing;
  get diagnostics made = row_count;
  -- an open item follows its definition when the definition was edited (submitted and verified work is never rewritten)
  update private.data_entry_duty_items i set title = d.title, detail = d.detail, importance = d.importance, impact = d.impact,
    minutes = d.minutes, require_proof = d.require_proof,
    due_at = case when d.due_time is null then null
      else ((p_day + case when d.due_time < starts then 1 else 0 end) + d.due_time) at time zone 'Asia/Dhaka' end
  from private.data_entry_duty_defs d
  where d.id = i.def_id and i.hub_id = p_hub and i.work_date = p_day and i.status = 'open'
    and (i.title, i.detail, i.importance, i.impact, i.minutes, i.require_proof, i.due_at) is distinct from
        (d.title, d.detail, d.importance, d.impact, d.minutes, d.require_proof,
         case when d.due_time is null then null
           else ((p_day + case when d.due_time < starts then 1 else 0 end) + d.due_time) at time zone 'Asia/Dhaka' end);
  -- an open item whose definition ended, was paused or no longer names the person is cancelled; submitted work is kept
  update private.data_entry_duty_items i set status = 'cancelled'
  where i.hub_id = p_hub and i.work_date = p_day and i.status = 'open'
    and (not exists (select 1 from private.data_entry_target_team(p_hub) t where t.member_id = i.member_id)
      or not exists (select 1 from private.data_entry_duty_defs d join public.data_entry_team_members m on m.id = i.member_id
        where d.id = i.def_id and d.active and d.starts_on <= p_day and (d.ends_on is null or d.ends_on >= p_day)
          and ((i.member_id = any (d.member_ids) and ((cardinality(d.hub_ids) = 0 and m.primary_hub_id = p_hub) or p_hub = any (d.hub_ids)))
            or ((d.all_team or cardinality(d.hub_ids) > 0 or cardinality(d.levels) > 0)
                and (cardinality(d.hub_ids) = 0 or p_hub = any (d.hub_ids))
                and (cardinality(d.levels) = 0 or m.level = any (d.levels))))));
  return made;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Dynamic Report Engine (private part)
-- ---------------------------------------------------------------------------------------------------------
-- Report times of a hub for a shift day, in minutes after the shift start.
--   * no plan row: the hub's existing three checkpoints (first/second/third minute) - nothing changes;
--   * a plan row: its offsets; a day override may reduce the count (first and last are always kept);
--   * a vehicle loading time makes the LAST report due `final_lead_minutes` before it.
create function private.data_entry_plan_offsets(p_hub uuid, p_day date) returns integer[]
language plpgsql stable set search_path = '' as $$
declare
  plan private.data_entry_report_plans%rowtype;
  day_plan private.data_entry_report_day_plans%rowtype;
  base integer[];
  chosen integer[] := '{}';
  want integer;
  have integer;
  i integer;
  starts timestamp;
  load_at timestamp;
  final_at integer;
  open_minutes integer;
begin
  select * into plan from private.data_entry_report_plans where hub_id = p_hub;
  select * into day_plan from private.data_entry_report_day_plans where hub_id = p_hub and work_date = p_day;
  select coalesce(c.open_minutes, 480) into open_minutes from (select 1) x left join private.data_entry_shift_settings c on c.hub_id = p_hub;
  if plan.hub_id is null then
    select array[coalesce(c.first_minute, 0), coalesce(c.second_minute, 90), coalesce(c.third_minute, 180)] into base
    from (select 1) x left join private.data_entry_shift_settings c on c.hub_id = p_hub;
  else
    base := plan.offsets;
  end if;
  have := cardinality(base);
  want := least(coalesce(day_plan.report_count, have), have);
  if want < have then
    if want = 1 then chosen := array[base[have]];
    else
      for i in 1 .. want loop
        chosen := chosen || base[1 + round((i - 1) * (have - 1)::numeric / (want - 1))::integer];
      end loop;
    end if;
  else
    chosen := base;
  end if;
  if coalesce(day_plan.load_time, plan.load_time) is not null then
    starts := private.data_entry_shift_start(p_hub, p_day);
    load_at := p_day + coalesce(day_plan.load_time, plan.load_time);
    if load_at <= starts then load_at := load_at + interval '1 day'; end if;
    final_at := floor(extract(epoch from load_at - starts) / 60)::integer - coalesce(plan.final_lead_minutes, 20);
    if final_at < open_minutes and (cardinality(chosen) = 1 or final_at > chosen[cardinality(chosen) - 1]) and final_at >= 0 then
      chosen[cardinality(chosen)] := final_at;
    end if;
  end if;
  return chosen;
end $$;

-- Today's actual pickup total of a hub as the engine sees it (null when none is known).
create function private.data_entry_actual_now(p_hub uuid, p_day date) returns integer
language sql stable set search_path = '' as $$
  select case when private.data_entry_smart_on(p_hub, p_day)
    then (select a.parcels from private.data_entry_pickup_actuals a where a.hub_id = p_hub and a.work_date = p_day)
    else (select (private.data_entry_target_snapshot(p_hub, p_day)->>'actual_pickups')::integer) end
$$;

-- Opens the scheduled rounds whose time has come, in time order, so a round's number never changes.
-- Called by the tick and, as a fallback where pg_cron is absent, by every worker read and report.
create function private.data_entry_rounds_open(p_hub uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  offs integer[];
  starts timestamp;
  sched integer;
  last_slot integer;
  k integer;
  opened integer := 0;
  actual integer;
begin
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  if w.elapsed < 0 or w.elapsed >= w.open_minutes
     or not exists (select 1 from private.data_entry_target_hubs c where c.hub_id = p_hub and c.enabled) then
    return 0;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_hub::text || '/rounds/' || w.day::text, 0));
  offs := private.data_entry_plan_offsets(p_hub, w.day);
  select count(*) filter (where r.kind = 'scheduled'), coalesce(max(r.slot), 0) into sched, last_slot
  from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = w.day;
  if sched >= cardinality(offs) or offs[sched + 1] > w.elapsed then return 0; end if;
  starts := private.data_entry_shift_start(p_hub, w.day);
  actual := private.data_entry_actual_now(p_hub, w.day);
  for k in sched + 1 .. cardinality(offs) loop
    exit when offs[k] > w.elapsed or last_slot >= 12;
    last_slot := last_slot + 1;
    insert into private.data_entry_report_rounds (hub_id, work_date, slot, kind, opens_at, actual_at_open, planned_total)
    values (p_hub, w.day, last_slot, 'scheduled', (starts + offs[k] * interval '1 minute') at time zone 'Asia/Dhaka', actual, cardinality(offs))
    on conflict do nothing;
    opened := opened + 1;
  end loop;
  return opened;
end $$;

-- Same truth as before for the three default checkpoints, now for any number of rounds. A round that is due by the clock
-- but not yet recorded (the tick has not run) is due too; recording only fixes its number.
create or replace function private.data_entry_report_due(p_hub uuid,p_day date,p_slot integer,p_now timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(p_slot between 1 and 12 and p_day = w.day
    and private.data_entry_shift_ready(p_hub,p_now)
    and (not w.pickup_only or case when private.data_entry_smart_on(p_hub,p_day)
          then exists (select 1 from private.data_entry_pickup_actuals a where a.hub_id = p_hub and a.work_date = p_day)
          else exists (select 1 from public.pickup_consolidations c
            where c.hub_id = p_hub and c.pickup_date = p_day and c.voided_at is null) end)
    and (exists (select 1 from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day and r.slot = p_slot)
      or (p_slot > coalesce((select max(r.slot) from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day), 0)
          and p_slot - (select count(*) from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day and r.kind = 'extra')
              between 1 and cardinality(private.data_entry_plan_offsets(p_hub, p_day))
          and (private.data_entry_plan_offsets(p_hub, p_day))[p_slot - (select count(*) from private.data_entry_report_rounds r
              where r.hub_id = p_hub and r.work_date = p_day and r.kind = 'extra')::integer] <= w.elapsed)), false)
  from private.data_entry_shift_window(p_hub,p_now) w
$$;

-- Is this the round whose verified figures become the day's observation? The last round, once every scheduled round exists.
-- Days recorded before rounds existed keep the old rule: slot 3.
create function private.data_entry_closing_round(p_hub uuid, p_day date, p_slot integer) returns boolean
language sql stable set search_path = '' as $$
  select case when exists (select 1 from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day)
    then p_slot = (select max(r.slot) from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day)
      and (select count(*) filter (where r.kind = 'scheduled') from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day)
          >= (select max(r.planned_total) from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day)
    else p_slot = 3 end
$$;

-- Extra round: a Zonal Manager / Head request or an automatic trigger. Never more than the plan's limit, never closer
-- than the minimum interval to the previous round. Strict mode raises for a person; the tick uses non-strict (returns null).
create function private.data_entry_round_request(p_hub uuid, p_reason text, p_by uuid, p_strict boolean) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  plan private.data_entry_report_plans%rowtype;
  extras integer;
  total integer;
  last_open timestamptz;
  slot integer;
begin
  perform private.data_entry_rounds_open(p_hub);
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  select * into plan from private.data_entry_report_plans where hub_id = p_hub;
  perform pg_advisory_xact_lock(hashtextextended(p_hub::text || '/rounds/' || w.day::text, 0));
  select count(*) filter (where r.kind = 'extra'), count(*), max(r.opens_at) into extras, total, last_open
  from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = w.day and r.opens_at <= private.data_entry_shift_now();
  if not private.data_entry_shift_ready(p_hub, private.data_entry_shift_now()) then
    if p_strict then raise exception 'The shift is not running' using errcode = '22023'; end if;
    return null;
  end if;
  if extras >= coalesce(plan.extra_max, 3) or total >= 12 then
    if p_strict then raise exception 'The extra report limit for this shift is reached' using errcode = '22023'; end if;
    return null;
  end if;
  if last_open is not null and private.data_entry_shift_now() < last_open + make_interval(mins => coalesce(plan.extra_min_interval, 30)) then
    if p_strict then raise exception 'A report was opened less than % minutes ago', coalesce(plan.extra_min_interval, 30) using errcode = '22023'; end if;
    return null;
  end if;
  select coalesce(max(r.slot), 0) + 1 into slot from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = w.day;
  insert into private.data_entry_report_rounds (hub_id, work_date, slot, kind, opens_at, actual_at_open, planned_total, reason, requested_by)
  values (p_hub, w.day, slot, 'extra', private.data_entry_shift_now(), private.data_entry_actual_now(p_hub, w.day),
    coalesce((select max(r.planned_total) from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = w.day),
             cardinality(private.data_entry_plan_offsets(p_hub, w.day))), left(coalesce(p_reason, ''), 250), p_by);
  return slot;
end $$;

-- Report save: one report per person and round. The same figures sent again are accepted without a second row (double tap,
-- retry after a bad network); changed figures correct an unverified report and are logged; a verified report is final.
-- Entries and merchants are cumulative; minutes and the note are optional.
create function private.data_entry_report_save(p_hub uuid, p_day date, p_member uuid, p_slot integer, p_attempted integer,
  p_merchants integer, p_minutes integer, p_note text, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  existing private.data_entry_shift_reports%rowtype;
  smart boolean := private.data_entry_smart_on(p_hub, p_day);
  note_value text := coalesce(btrim(p_note), '');
begin
  perform private.data_entry_rounds_open(p_hub);
  if p_member is null or p_slot is null or not private.data_entry_report_due(p_hub, p_day, p_slot, private.data_entry_shift_now())
     or private.data_entry_member_on_leave(p_hub, p_member, p_day) then
    raise exception 'Report is not open for this worker and shift' using errcode = '42501';
  end if;
  if p_attempted is null or p_attempted not between 0 and 100000
     or (p_merchants is not null and p_merchants not between 0 and p_attempted)
     or (p_minutes is not null and p_minutes not between 0 and 720)
     or char_length(note_value) > 250 then
    raise exception 'Enter total entries, merchants (not more than entries) and optional minutes' using errcode = '22023';
  end if;
  if smart and p_merchants is null then
    raise exception 'Enter total entries and merchants' using errcode = '22023';
  end if;
  perform 1 from public.data_entry_team_members where id = p_member for update;
  if exists (select 1 from private.data_entry_shift_reports r where r.hub_id = p_hub and r.work_date = p_day and r.member_id = p_member
      and r.slot <> p_slot
      and ((r.slot < p_slot and (r.attempted > p_attempted or r.entry_minutes > p_minutes or r.merchants > p_merchants))
        or (r.slot > p_slot and (r.attempted < p_attempted or r.entry_minutes < p_minutes or r.merchants < p_merchants)))) then
    raise exception 'Cumulative entries or minutes conflict with an adjacent report' using errcode = '22023';
  end if;
  select * into existing from private.data_entry_shift_reports
  where hub_id = p_hub and work_date = p_day and member_id = p_member and slot = p_slot for update;
  if found then
    if (existing.attempted, existing.merchants, existing.entry_minutes, existing.note) is not distinct from (p_attempted, p_merchants, p_minutes, note_value)
       and existing.returned_at is null then
      return;   -- duplicate submission: nothing to do
    end if;
    if existing.reviewed_at is not null then
      raise exception 'This report is already verified and cannot be changed' using errcode = '22023';
    end if;
    insert into private.data_entry_report_log (hub_id, work_date, member_id, slot, event, attempted_before, merchants_before, minutes_before,
      note_before, attempted_after, merchants_after, minutes_after, reason, actor)
    values (p_hub, p_day, p_member, p_slot, 'corrected', existing.attempted, existing.merchants, existing.entry_minutes, existing.note,
      p_attempted, p_merchants, p_minutes, coalesce(existing.return_note, ''), p_actor);
    update private.data_entry_shift_reports set attempted = p_attempted, merchants = p_merchants, entry_minutes = p_minutes, note = note_value,
      corrected_at = clock_timestamp(), correction_count = correction_count + 1, returned_at = null, returned_by = null, return_note = null
    where hub_id = p_hub and work_date = p_day and member_id = p_member and slot = p_slot;
    return;
  end if;
  insert into private.data_entry_shift_reports (hub_id, work_date, member_id, slot, attempted, merchants, entry_minutes, note)
  values (p_hub, p_day, p_member, p_slot, p_attempted, p_merchants, p_minutes, note_value);
end $$;

-- A verifier sends an unverified report back for correction (never a verified one, never their own, never a team leader's
-- unless they are the Zonal Manager).
create function private.data_entry_report_return(p_hub uuid, p_day date, p_member uuid, p_slot integer, p_note text, p_actor uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare existing private.data_entry_shift_reports%rowtype;
begin
  if not private.data_entry_can_decide_for(p_hub, p_member) then
    raise exception 'Permission to return this report is required' using errcode = '42501';
  end if;
  if p_note is null or char_length(btrim(p_note)) not between 3 and 250 then
    raise exception 'Say what is wrong with the report' using errcode = '22023';
  end if;
  perform 1 from public.data_entry_team_members where id = p_member for update;
  select * into existing from private.data_entry_shift_reports
  where hub_id = p_hub and work_date = p_day and member_id = p_member and slot = p_slot for update;
  if not found or existing.reviewed_at is not null then
    raise exception 'Choose a report that is not verified yet' using errcode = '22023';
  end if;
  update private.data_entry_shift_reports set returned_at = clock_timestamp(), returned_by = p_actor, return_note = btrim(p_note)
  where hub_id = p_hub and work_date = p_day and member_id = p_member and slot = p_slot;
  insert into private.data_entry_report_log (hub_id, work_date, member_id, slot, event, attempted_before, merchants_before, minutes_before,
    note_before, attempted_after, reason, actor)
  values (p_hub, p_day, p_member, p_slot, 'returned', existing.attempted, existing.merchants, existing.entry_minutes, existing.note,
    existing.attempted, btrim(p_note), p_actor);
  perform private.data_entry_notice((select e.profile_id from public.data_entry_team_members m join public.employees e on e.id = m.employee_id where m.id = p_member),
    p_hub, p_day, 'de_report_returned', p_slot::text || '/' || (existing.correction_count + 1)::text,
    'রিপোর্ট সংশোধন করুন', left(btrim(p_note), 120), '/app/staff', 1);
end $$;

-- Reminders and quiet notices for the open rounds of a hub (called by the tick; harmless to repeat).
--   de_round_due       a worker who has not reported a round that has opened
--   de_round_reminder  up to `reminder_max` reminders, each `reminder_after` minutes apart
--   de_round_missing   the managers once per round, when workers are still missing after twice the reminder time
-- No person gets two notices within `notify_gap` minutes; a worker who is absent, on leave or off is never asked.
create function private.data_entry_notify_rounds(p_hub uuid, p_day date) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  plan private.data_entry_report_plans%rowtype;
  snap jsonb;
  rnd record;
  who record;
  sent integer := 0;
  late_min integer;
  seq integer;
  missing integer;
  gap integer;
  after_min integer;
  max_rem integer;
begin
  select * into plan from private.data_entry_report_plans where hub_id = p_hub;
  gap := coalesce(plan.notify_gap, 15);
  after_min := coalesce(plan.reminder_after, 10);
  max_rem := coalesce(plan.reminder_max, 1);
  snap := private.data_entry_target_snapshot(p_hub, p_day);
  for rnd in select r.slot, r.opens_at, r.kind from private.data_entry_report_rounds r
      where r.hub_id = p_hub and r.work_date = p_day and r.opens_at <= private.data_entry_shift_now()
        and r.opens_at > private.data_entry_shift_now() - interval '6 hours' order by r.slot
  loop
    late_min := floor(extract(epoch from private.data_entry_shift_now() - rnd.opens_at) / 60)::integer;
    missing := 0;
    for who in select t.member_id, e.profile_id from private.data_entry_target_team(p_hub) t join public.employees e on e.id = t.employee_id
        where snap->'workers'->t.member_id::text->>'attendance' in ('present','late','half_day','pending')
          and not private.data_entry_member_on_leave(p_hub, t.member_id, p_day)
          and not exists (select 1 from private.data_entry_shift_reports r where r.hub_id = p_hub and r.work_date = p_day
            and r.member_id = t.member_id and r.slot = rnd.slot and r.returned_at is null)
    loop
      missing := missing + 1;
      -- 1 = the first notice, 2.. = reminders (`reminder_after` minutes apart, at most `reminder_max`)
      seq := 1 + least(max_rem, greatest(0, late_min / after_min));
      if private.data_entry_notice(who.profile_id, p_hub, p_day, case when seq = 1 then 'de_round_due' else 'de_round_reminder' end,
          rnd.slot::text, case when seq = 1 then 'রিপোর্ট দেওয়ার সময় হয়েছে' else 'রিপোর্ট এখনো জমা হয়নি' end,
          case rnd.kind when 'extra' then 'অতিরিক্ত রিপোর্ট — মোট এন্ট্রি ও মার্চেন্ট সংখ্যা দিন' else 'মোট এন্ট্রি ও মার্চেন্ট সংখ্যা জমা দিন' end,
          '/app/staff', gap, seq) then sent := sent + 1; end if;
    end loop;
    if missing > 0 and late_min >= 2 * after_min then
      for who in select private.data_entry_manager_profiles(p_hub) as profile_id loop
        if private.data_entry_notice(who.profile_id, p_hub, p_day, 'de_round_missing', rnd.slot::text, 'রিপোর্ট বাকি আছে',
            missing::text || ' জনের রিপোর্ট এখনো জমা হয়নি', '/app/data-entry/live', gap, 1) then sent := sent + 1; end if;
      end loop;
    end if;
  end loop;
  return sent;
end $$;

-- Automatic extra report when the real pickup grew (absolute or percent) since the last round opened, or when the work
-- left is large. Only when the hub's plan enables it; honours the plan's limits.
create function private.data_entry_auto_extra(p_hub uuid, p_day date, p_snapshot jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  plan private.data_entry_report_plans%rowtype;
  last_round private.data_entry_report_rounds%rowtype;
  actual integer := (p_snapshot->>'actual_pickups')::integer;
  jump integer;
  left_work integer;
  why text;
begin
  select * into plan from private.data_entry_report_plans where hub_id = p_hub;
  if plan.hub_id is null or not plan.extra_enabled or actual is null then return null; end if;
  select * into last_round from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day order by r.slot desc limit 1;
  if last_round.hub_id is null then return null; end if;
  jump := actual - coalesce(last_round.actual_at_open, 0);
  left_work := coalesce((p_snapshot->'actual_summary'->>'unassigned')::integer, 0)
             + coalesce((select sum((w.value->'actual_remaining'->>'parcels')::integer) from jsonb_each(p_snapshot->'workers') w), 0);
  if last_round.actual_at_open is not null and jump > 0
     and ((plan.trigger_parcels_abs is not null and jump >= plan.trigger_parcels_abs)
       or (plan.trigger_parcels_pct is not null and last_round.actual_at_open > 0 and jump * 100 >= plan.trigger_parcels_pct * last_round.actual_at_open)) then
    why := 'trigger:parcels_up ' || jump::text;
  elsif plan.trigger_remaining is not null and left_work >= plan.trigger_remaining then
    why := 'trigger:work_left ' || left_work::text;
  end if;
  if why is null then return null; end if;
  return private.data_entry_round_request(p_hub, why, null, false);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 5. Own pickup actuals, allocation ledger and balancing (private part)
-- ---------------------------------------------------------------------------------------------------------
-- Sets the real total pickup of a hub for a shift day. The Zonal Manager's entry is verified at once; a Head's entry waits
-- for a second person. The total can never go below what is already verified as completed. Same figures again = no change.
create function private.data_entry_pickup_apply(p_hub uuid, p_day date, p_parcels integer, p_merchants integer, p_revision integer,
  p_reason text, p_actor uuid, p_event text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  cur private.data_entry_pickup_actuals%rowtype;
  owner boolean := private.data_entry_is_zone_owner(p_hub);
  done integer;
  added integer;
  rev integer;
  existed boolean;
begin
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  if p_parcels is null or p_merchants is null or p_parcels not between 0 and 1000000 or p_merchants not between 0 and p_parcels then
    raise exception 'Enter total parcels and merchants (merchants cannot be more than parcels)' using errcode = '22023';
  end if;
  if p_day is null or p_day not between w.day - 7 and w.day then
    raise exception 'The pickup total can be set for this shift or the last seven days' using errcode = '22023';
  end if;
  if p_day < w.day and not owner then
    raise exception 'Only the Zonal Manager corrects an earlier day' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_hub::text || '/' || p_day::text, 0));
  select * into cur from private.data_entry_pickup_actuals where hub_id = p_hub and work_date = p_day for update;
  existed := found;
  if existed then
    if p_revision is not null and p_revision <> cur.revision then
      raise exception 'The pickup total changed. Refresh and try again.' using errcode = '40001';
    end if;
    if cur.parcels = p_parcels and cur.merchants = p_merchants then return cur.revision; end if;
  elsif p_revision is not null and p_revision <> 0 then
    raise exception 'The pickup total changed. Refresh and try again.' using errcode = '40001';
  end if;
  select coalesce(sum(c.completed), 0) into done from private.data_entry_completed_by_member(p_hub, p_day) c;
  if p_parcels < done then
    raise exception 'The total cannot be lower than the % parcels already completed', done using errcode = '22023';
  end if;
  if existed then
    update private.data_entry_pickup_actuals set parcels = p_parcels, merchants = p_merchants, revision = revision + 1,
      updated_by = p_actor, updated_at = clock_timestamp(),
      verified_by = case when owner then p_actor end, verified_at = case when owner then clock_timestamp() end
    where hub_id = p_hub and work_date = p_day returning revision into rev;
  else
    insert into private.data_entry_pickup_actuals (hub_id, work_date, parcels, merchants, entered_by, updated_by, verified_by, verified_at)
    values (p_hub, p_day, p_parcels, p_merchants, p_actor, p_actor, case when owner then p_actor end, case when owner then clock_timestamp() end)
    on conflict do nothing;
    get diagnostics added = row_count;
    if added = 0 then raise exception 'The pickup total changed. Refresh and try again.' using errcode = '40001'; end if;
    rev := 1;
  end if;
  insert into private.data_entry_pickup_log (hub_id, work_date, parcels_before, merchants_before, parcels_after, merchants_after, event, reason, actor)
  values (p_hub, p_day, cur.parcels, cur.merchants, p_parcels, p_merchants, p_event, left(coalesce(p_reason, ''), 250), p_actor);
  if p_day = w.day then
    perform private.data_entry_target_refresh(p_hub, w.day, 'pickup_updated');
  end if;
  return rev;
end $$;

-- The balancing rule, in one place:
--   * verified completed work is never touched;
--   * the rest of the day's total is split by each present person's remaining capacity (the Target Engine's own weights,
--     equal or smart), so a new arrival, a departure, more or fewer parcels re-split only the work that is left;
--   * entitlement = completed + remaining, per person; what nobody has capacity for is Unassigned Work;
--   * manual pins (Zonal Manager override, approved transfer) are applied first, never beyond the work left;
--   * a person whose verified completed count went beyond their own entitlement (more than a small rounding tolerance)
--     is frozen at that entitlement and put in the Zonal Manager Verification Queue, so nobody else's entitlement is
--     silently taken; the people who are left short are marked protected.
create function private.data_entry_balance(p_hub uuid, p_day date, p_reason text, p_snapshot jsonb, p_actor uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  snap jsonb := p_snapshot;
  total integer;
  equal_mode boolean;
  per_parcel numeric;
  res jsonb;
  r jsonb;
  changes integer := 0;
  frozen_total integer;
  all_done integer;
  q uuid;
  inserted integer;
begin
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  if p_day <> w.day or not private.data_entry_smart_on(p_hub, p_day) then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_hub::text || '/' || p_day::text, 0));
  if snap is null then snap := private.data_entry_target_snapshot(p_hub, p_day); end if;
  total := (snap->>'actual_pickups')::integer;
  if total is null then return 0; end if;
  equal_mode := snap->>'distribution_mode' = 'equal';
  per_parcel := case when total > 0 then coalesce((snap->>'actual_work_points')::numeric, total) / total else 1 end;

  with base as (
    select i.member_id, coalesce(c.completed, 0) as done, coalesce(c.reported, 0) as said, a.entitled as old_e, a.pin,
           case when ro.member_id is not null
             then coalesce((snap->'workers'->i.member_id::text->'actual_remaining'->>'capacity')::numeric, 0) else 0 end as cap
    from (select t.member_id from private.data_entry_target_team(p_hub) t
          union select x.member_id from private.data_entry_alloc x where x.hub_id = p_hub and x.work_date = p_day) i
    left join private.data_entry_completed_by_member(p_hub, p_day) c on c.member_id = i.member_id
    left join private.data_entry_alloc a on a.hub_id = p_hub and a.work_date = p_day and a.member_id = i.member_id
    left join private.data_entry_target_team(p_hub) ro on ro.member_id = i.member_id
  ), eff as (
    select b.*, (b.old_e is not null and b.done > b.old_e + greatest(2, ceil(b.old_e * 0.02)::integer)) as frozen
    from base b
  ), eff2 as (
    select e.*, case when e.frozen then e.old_e else e.done end as ceff, (e.cap > 0 and not e.frozen) as can_work from eff e
  ), pool as (
    select greatest(0, total - coalesce(sum(ceff), 0))::integer as pool from eff2
  ), pins as (
    select e.member_id,
      case when e.pin is not null and e.can_work then
        least(e.pin, greatest(0, p.pool - coalesce(sum(e.pin) filter (where e.can_work)
          over (order by e.member_id rows between unbounded preceding and 1 preceding), 0)))::integer end as pin_applied
    from eff2 e cross join pool p
  ), rest as (
    select (select pool from pool) - coalesce(sum(pin_applied), 0)::integer as rem from pins
  ), split as (
    select private.data_entry_target_split((select rem from rest)::bigint,
        case when equal_mode then count(*)::numeric else per_parcel * (select rem from rest) end,
        coalesce(jsonb_agg(jsonb_build_object('member', member_id, 'capacity', cap)), '[]'::jsonb)) as j
    from eff2 where can_work and pin is null
  ), calc as (
    select e.member_id, e.done, e.said, e.old_e, e.frozen, e.ceff, e.pin,
      case when not e.can_work then 0
           when e.pin is not null then coalesce(pn.pin_applied, 0)
           else coalesce((s.j->'workers'->e.member_id::text->>'parcels')::integer, 0) end as new_rem
    from eff2 e left join pins pn on pn.member_id = e.member_id cross join split s
  ), fin as (
    select c.*, c.ceff + c.new_rem as entitled, greatest(0, c.done - (c.ceff + c.new_rem)) as excess,
      sum(greatest(0, c.done - (c.ceff + c.new_rem))) over () as excess_all,
      sum(case when c.frozen then 0 else c.new_rem end) over () as rem_open
    from calc c
  )
  select jsonb_agg(jsonb_build_object('m', f.member_id, 'done', f.done, 'said', f.said, 'old', f.old_e, 'entitled', f.entitled,
      'remaining', f.new_rem, 'excess', f.excess, 'frozen', f.frozen,
      'short', case when f.frozen or f.new_rem = 0 or f.excess_all = 0 or f.rem_open = 0 then 0
        else least(f.new_rem, ceil(f.excess_all * f.new_rem::numeric / f.rem_open)::integer) end) order by f.member_id),
    coalesce(sum(f.excess), 0)
  into res, frozen_total from fin f;
  if res is null then return 0; end if;

  for r in select value from jsonb_array_elements(res) loop
    insert into private.data_entry_alloc (hub_id, work_date, member_id, entitled, completed, remaining, reported, excess, shortfall_by_others)
    values (p_hub, p_day, (r->>'m')::uuid, (r->>'entitled')::integer, (r->>'done')::integer, (r->>'remaining')::integer,
      (r->>'said')::integer, (r->>'excess')::integer, (r->>'short')::integer)
    on conflict (hub_id, work_date, member_id) do update set entitled = excluded.entitled, completed = excluded.completed,
      remaining = excluded.remaining, reported = excluded.reported, excess = excluded.excess,
      shortfall_by_others = excluded.shortfall_by_others, updated_at = clock_timestamp()
    where (private.data_entry_alloc.entitled, private.data_entry_alloc.completed, private.data_entry_alloc.remaining,
           private.data_entry_alloc.reported, private.data_entry_alloc.excess, private.data_entry_alloc.shortfall_by_others)
      is distinct from (excluded.entitled, excluded.completed, excluded.remaining, excluded.reported, excluded.excess, excluded.shortfall_by_others);
    if (r->>'old') is distinct from (r->>'entitled') and ((r->>'old') is not null or (r->>'entitled')::integer > 0 or (r->>'done')::integer > 0) then
      insert into private.data_entry_alloc_log (hub_id, work_date, member_id, event, entitled_before, entitled_after, completed, remaining_after, reason, actor)
      values (p_hub, p_day, (r->>'m')::uuid, left(coalesce(p_reason, 'recalculated'), 60), (r->>'old')::integer, (r->>'entitled')::integer,
        (r->>'done')::integer, (r->>'remaining')::integer, '', p_actor);
      changes := changes + 1;
    end if;
    if (r->>'frozen')::boolean then
      insert into private.data_entry_queue (hub_id, work_date, kind, member_id, details)
      values (p_hub, p_day, 'allocation_excess', (r->>'m')::uuid,
        jsonb_build_object('entitled', (r->>'entitled')::integer, 'completed', (r->>'done')::integer, 'reported', (r->>'said')::integer,
          'excess', (r->>'excess')::integer))
      on conflict (hub_id, work_date, kind, coalesce(member_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'open'
      do update set details = excluded.details
      returning id into q;
      get diagnostics inserted = row_count;
      if q is not null then
        perform private.data_entry_queue_notify(p_hub, p_day, q, 'বণ্টন অসামঞ্জস্য — যাচাই করুন');
      end if;
    else
      update private.data_entry_queue set status = 'resolved', resolution = 'auto', resolved_at = clock_timestamp()
      where hub_id = p_hub and work_date = p_day and kind = 'allocation_excess' and member_id = (r->>'m')::uuid and status = 'open';
    end if;
  end loop;

  select coalesce(sum(c.completed), 0) into all_done from private.data_entry_completed_by_member(p_hub, p_day) c;
  if total < all_done then
    insert into private.data_entry_queue (hub_id, work_date, kind, details)
    values (p_hub, p_day, 'total_below_completed', jsonb_build_object('total', total, 'completed', all_done))
    on conflict (hub_id, work_date, kind, coalesce(member_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'open'
    do update set details = excluded.details returning id into q;
    if q is not null then perform private.data_entry_queue_notify(p_hub, p_day, q, 'মোট পিকআপ সম্পন্ন কাজের চেয়ে কম'); end if;
  else
    update private.data_entry_queue set status = 'resolved', resolution = 'auto', resolved_at = clock_timestamp()
    where hub_id = p_hub and work_date = p_day and kind = 'total_below_completed' and status = 'open';
  end if;
  return changes;
end $$;

-- One notice to the managers about a new queue item (the item id is the reference, so it is sent once).
create function private.data_entry_queue_notify(p_hub uuid, p_day date, p_item uuid, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare who uuid;
begin
  for who in select private.data_entry_manager_profiles(p_hub) loop
    perform private.data_entry_notice(who, p_hub, p_day, 'de_queue', p_item::text, p_title, 'Zonal Manager Verification Queue', '/app/data-entry/live', 30, 1);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 6. Duty notices and the Part 02 tick
-- ---------------------------------------------------------------------------------------------------------
-- New / overdue duties and duties waiting for a verifier. One notice per duty and kind; quiet gap per person.
create function private.data_entry_notify_duties(p_hub uuid, p_day date) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  it record;
  who uuid;
  sent integer := 0;
begin
  for it in select i.id, i.title, i.status, i.due_at, i.member_id, e.profile_id from private.data_entry_duty_items i
      join public.data_entry_team_members m on m.id = i.member_id join public.employees e on e.id = m.employee_id
      where i.hub_id = p_hub and i.work_date = p_day and i.status in ('open','returned','submitted') order by i.created_at, i.id
  loop
    if it.status in ('open','returned') then
      if private.data_entry_notice(it.profile_id, p_hub, p_day, case when it.status = 'open' then 'de_duty' else 'de_duty_returned' end,
          it.id::text, case when it.status = 'open' then 'নতুন দায়িত্ব' else 'দায়িত্ব সংশোধন করুন' end, left(it.title, 120), '/app/staff', 15, 1) then
        sent := sent + 1;
      end if;
      if it.due_at is not null and it.due_at < private.data_entry_shift_now()
         and private.data_entry_notice(it.profile_id, p_hub, p_day, 'de_duty_overdue', it.id::text, 'দায়িত্বের সময় পার হয়েছে', left(it.title, 120), '/app/staff', 15, 1) then
        sent := sent + 1;
      end if;
    elsif it.status = 'submitted' then
      for who in select private.data_entry_manager_profiles(p_hub) loop
        if who is distinct from it.profile_id
           and private.data_entry_notice(who, p_hub, p_day, 'de_duty_verify', it.id::text, 'দায়িত্ব যাচাই করুন', left(it.title, 120), '/app/data-entry/team', 30, 1) then
          sent := sent + 1;
        end if;
      end loop;
    end if;
  end loop;
  return sent;
end $$;

-- Everything Part 02 does once a minute for a running hub; each step isolated so one failure never stops the others.
create function private.data_entry_ops_tick(p_hub uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare snap jsonb;
begin
  begin perform private.data_entry_duties_generate(p_hub, p_day);
  exception when others then
    insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message) values ('duties', p_hub, p_day, sqlstate, sqlerrm);
  end;
  begin perform private.data_entry_rounds_open(p_hub);
  exception when others then
    insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message) values ('rounds', p_hub, p_day, sqlstate, sqlerrm);
  end;
  begin
    snap := private.data_entry_target_snapshot(p_hub, p_day);
    perform private.data_entry_auto_extra(p_hub, p_day, snap);
  exception when others then
    insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message) values ('auto_extra', p_hub, p_day, sqlstate, sqlerrm);
  end;
  begin perform private.data_entry_notify_rounds(p_hub, p_day);
  exception when others then
    insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message) values ('notify_rounds', p_hub, p_day, sqlstate, sqlerrm);
  end;
  begin perform private.data_entry_notify_duties(p_hub, p_day);
  exception when others then
    insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message) values ('notify_duties', p_hub, p_day, sqlstate, sqlerrm);
  end;
end $$;

revoke execute on function private.data_entry_smart_on(uuid,date), private.data_entry_completed_by_member(uuid,date),
  private.data_entry_forecast_calc(uuid,date), private.data_entry_can_decide_for(uuid,uuid), private.data_entry_manager_profiles(uuid),
  private.data_entry_notice(uuid,uuid,date,text,text,text,text,text,integer,integer), private.data_entry_duties_generate(uuid,date),
  private.data_entry_plan_offsets(uuid,date), private.data_entry_actual_now(uuid,date), private.data_entry_rounds_open(uuid),
  private.data_entry_closing_round(uuid,date,integer), private.data_entry_round_request(uuid,text,uuid,boolean),
  private.data_entry_report_save(uuid,date,uuid,integer,integer,integer,integer,text,uuid),
  private.data_entry_report_return(uuid,date,uuid,integer,text,uuid), private.data_entry_notify_rounds(uuid,date),
  private.data_entry_auto_extra(uuid,date,jsonb), private.data_entry_pickup_apply(uuid,date,integer,integer,integer,text,uuid,text),
  private.data_entry_balance(uuid,date,text,jsonb,uuid), private.data_entry_queue_notify(uuid,date,uuid,text),
  private.data_entry_notify_duties(uuid,date), private.data_entry_ops_tick(uuid,date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 7. Dynamic Duty Engine (public API)
-- ---------------------------------------------------------------------------------------------------------
-- Zonal Manager creates, edits, pauses a duty. p: title, detail, recurrence ('daily'|'weekly'|'once'), weekdays [1..7], once_date,
-- due_time 'HH:MM', minutes, importance, impact, require_proof, all_team, hub_ids, levels, member_ids, starts_on, ends_on, active.
create function public.data_entry_duty_save(p_zone uuid, p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  rec private.data_entry_duty_defs%rowtype;
  new_id uuid;
  hubs uuid[] := coalesce(array(select jsonb_array_elements_text(p->'hub_ids'))::uuid[], '{}');
  members uuid[] := coalesce(array(select jsonb_array_elements_text(p->'member_ids'))::uuid[], '{}');
  lvls text[] := coalesce(array(select jsonb_array_elements_text(p->'levels')), '{}');
  days smallint[] := coalesce(array(select jsonb_array_elements_text(p->'weekdays'))::smallint[], '{}');
  h record;
begin
  if p_zone is null or not private.has_permission('data_entry.team.edit', p_zone, null) then
    raise exception 'Data entry team permission required' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(hubs) x where not exists (select 1 from public.hubs hh where hh.id = x and hh.zone_id = p_zone and hh.status = 'active' and hh.archived_at is null)) then
    raise exception 'A chosen hub is outside this zone' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(members) x where not exists (select 1 from public.data_entry_team_members m where m.id = x and m.zone_id = p_zone and m.is_active)) then
    raise exception 'A chosen person is not in this zone''s Data Entry team' using errcode = '22023';
  end if;
  if p_id is null then
    insert into private.data_entry_duty_defs (zone_id, title, detail, recurrence, weekdays, once_date, due_time, minutes, importance, impact,
      require_proof, all_team, hub_ids, levels, member_ids, starts_on, ends_on, active, created_by)
    values (p_zone, btrim(p->>'title'), coalesce(btrim(p->>'detail'), ''), p->>'recurrence', days, nullif(p->>'once_date', '')::date,
      nullif(p->>'due_time', '')::time, coalesce((p->>'minutes')::integer, 0), coalesce(p->>'importance', 'normal'), coalesce(p->>'impact', 'low'),
      coalesce((p->>'require_proof')::boolean, false), coalesce((p->>'all_team')::boolean, false), hubs, lvls, members,
      coalesce(nullif(p->>'starts_on', '')::date, private.wf_today()), nullif(p->>'ends_on', '')::date, coalesce((p->>'active')::boolean, true), auth.uid())
    returning id into new_id;
  else
    select * into rec from private.data_entry_duty_defs where id = p_id and zone_id = p_zone for update;
    if not found then raise exception 'Duty not found in this zone' using errcode = '22023'; end if;
    if (p->>'revision') is not null and (p->>'revision')::integer <> rec.revision then
      raise exception 'The duty changed. Refresh and try again.' using errcode = '40001';
    end if;
    update private.data_entry_duty_defs set title = coalesce(btrim(p->>'title'), title), detail = coalesce(btrim(p->>'detail'), detail),
      recurrence = coalesce(p->>'recurrence', recurrence),
      weekdays = case when p ? 'weekdays' then days else weekdays end,
      once_date = case when p ? 'once_date' then nullif(p->>'once_date', '')::date else once_date end,
      due_time = case when p ? 'due_time' then nullif(p->>'due_time', '')::time else due_time end,
      minutes = coalesce((p->>'minutes')::integer, minutes), importance = coalesce(p->>'importance', importance), impact = coalesce(p->>'impact', impact),
      require_proof = coalesce((p->>'require_proof')::boolean, require_proof), all_team = coalesce((p->>'all_team')::boolean, all_team),
      hub_ids = case when p ? 'hub_ids' then hubs else hub_ids end, levels = case when p ? 'levels' then lvls else levels end,
      member_ids = case when p ? 'member_ids' then members else member_ids end,
      starts_on = coalesce(nullif(p->>'starts_on', '')::date, starts_on), ends_on = case when p ? 'ends_on' then nullif(p->>'ends_on', '')::date else ends_on end,
      active = coalesce((p->>'active')::boolean, active), revision = revision + 1
    where id = p_id;
    new_id := p_id;
    -- open items follow the new definition when the next generation runs; submitted and verified work is kept
  end if;
  -- today's items for the zone's running hubs, so staff panels show the duty at once
  for h in select c.hub_id, w.day from private.data_entry_target_hubs c join public.hubs hh on hh.id = c.hub_id and hh.zone_id = p_zone
      cross join lateral private.data_entry_shift_window(c.hub_id, private.data_entry_shift_now()) w where c.enabled
  loop
    begin
      perform private.data_entry_duties_generate(h.hub_id, h.day);
      perform private.data_entry_target_refresh(h.hub_id, h.day, 'duty_saved');
      perform private.data_entry_balance(h.hub_id, h.day, 'duty_saved', null, auth.uid());
    exception when others then
      insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message) values ('duty_saved', h.hub_id, h.day, sqlstate, sqlerrm);
    end;
  end loop;
  return new_id;
end $$;

create function public.data_entry_duty_list(p_zone uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_zone is null or not private.has_permission('data_entry.team.edit', p_zone, null) then
    raise exception 'Data entry team permission required' using errcode = '42501';
  end if;
  return jsonb_build_object('duties', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'detail', d.detail,
      'recurrence', d.recurrence, 'weekdays', d.weekdays, 'once_date', d.once_date, 'due_time', to_char(d.due_time, 'HH24:MI'), 'minutes', d.minutes,
      'importance', d.importance, 'impact', d.impact, 'require_proof', d.require_proof, 'all_team', d.all_team, 'hub_ids', d.hub_ids,
      'levels', d.levels, 'member_ids', d.member_ids, 'starts_on', d.starts_on, 'ends_on', d.ends_on, 'active', d.active, 'revision', d.revision,
      'today', jsonb_build_object(
        'assigned', (select count(*) from private.data_entry_duty_items i where i.def_id = d.id and i.work_date >= private.wf_today() - 1 and i.status <> 'cancelled'),
        'verified', (select count(*) from private.data_entry_duty_items i where i.def_id = d.id and i.work_date >= private.wf_today() - 1 and i.status = 'verified'),
        'submitted', (select count(*) from private.data_entry_duty_items i where i.def_id = d.id and i.work_date >= private.wf_today() - 1 and i.status = 'submitted')))
      order by d.active desc, d.created_at desc)
    from private.data_entry_duty_defs d where d.zone_id = p_zone), '[]'::jsonb));
end $$;

-- The hub's duty board for a shift day: every item, who, status, due, and whether the caller may decide it.
create function public.data_entry_duty_board(p_hub uuid, p_day date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; day date;
begin
  if not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  day := coalesce(p_day, w.day);
  if day not between private.wf_today() - 90 and private.wf_today() + 1 then
    raise exception 'Date is outside the report window' using errcode = '22023';
  end if;
  if day = w.day then perform private.data_entry_duties_generate(p_hub, day); end if;
  return jsonb_build_object('day', day, 'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'member_id', i.member_id,
      'name', coalesce(e.full_name_bn, e.full_name), 'level', m.level, 'title', i.title, 'detail', i.detail, 'importance', i.importance,
      'impact', i.impact, 'minutes', i.minutes, 'due_at', i.due_at, 'status', i.status, 'report', i.report, 'proof', i.proof,
      'require_proof', i.require_proof, 'submitted_at', i.submitted_at, 'decided_at', i.decided_at, 'decision_note', i.decision_note,
      'return_count', i.return_count,
      'overdue', i.due_at is not null and i.due_at < private.data_entry_shift_now() and i.status in ('open','returned'),
      'can_decide', i.status = 'submitted' and private.data_entry_can_decide_for(p_hub, i.member_id))
      order by case i.importance when 'critical' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, e.full_name, i.id)
    from private.data_entry_duty_items i join public.data_entry_team_members m on m.id = i.member_id join public.employees e on e.id = m.employee_id
    where i.hub_id = p_hub and i.work_date = day and i.status <> 'cancelled'), '[]'::jsonb));
end $$;

-- A worker's own duties (all hubs they work in): today's shift plus anything still waiting from the day before.
create function public.data_entry_duty_mine() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare h record;
begin
  if auth.uid() is null then raise exception 'Sign in' using errcode = '42501'; end if;
  for h in select distinct t.hub_id from public.data_entry_team_members m join public.employees e on e.id = m.employee_id and e.profile_id = auth.uid()
      cross join lateral (select m.primary_hub_id as hub_id union select a.hub_id from public.data_entry_hub_assignments a where a.team_member_id = m.id and a.is_active) t
      where m.is_active and t.hub_id is not null
  loop
    if private.data_entry_my_member(h.hub_id) is not null then
      begin
        perform private.data_entry_duties_generate(h.hub_id, (select w.day from private.data_entry_shift_window(h.hub_id, private.data_entry_shift_now()) w));
      exception when others then null;
      end;
    end if;
  end loop;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'hub_id', i.hub_id, 'hub', coalesce(hh.name_bn, hh.name),
      'date', i.work_date, 'title', i.title, 'detail', i.detail, 'importance', i.importance, 'impact', i.impact, 'minutes', i.minutes,
      'due_at', i.due_at, 'status', i.status, 'report', i.report, 'proof', i.proof, 'require_proof', i.require_proof,
      'decision_note', i.decision_note, 'return_count', i.return_count,
      'overdue', i.due_at is not null and i.due_at < private.data_entry_shift_now() and i.status in ('open','returned'))
      order by i.work_date desc, case i.status when 'returned' then 0 when 'open' then 1 when 'submitted' then 2 else 3 end,
        case i.importance when 'critical' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, i.id)
    from private.data_entry_duty_items i join public.data_entry_team_members m on m.id = i.member_id join public.employees e on e.id = m.employee_id
    join public.hubs hh on hh.id = i.hub_id
    where e.profile_id = auth.uid() and i.status <> 'cancelled' and i.work_date >= private.wf_today() - 1
      and (i.work_date = (select w.day from private.data_entry_shift_window(i.hub_id, private.data_entry_shift_now()) w) or i.status in ('open','returned'))), '[]'::jsonb));
end $$;

-- The assignee reports the work done and may add a proof reference (note, number, link). One of the two is required;
-- the proof is required when the duty says so. A returned duty is corrected the same way. Sending the same text again is harmless.
create function public.data_entry_duty_submit(p_item uuid, p_report text, p_proof text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  it private.data_entry_duty_items%rowtype;
  rep text := coalesce(btrim(p_report), '');
  prf text := coalesce(btrim(p_proof), '');
begin
  select i.* into it from private.data_entry_duty_items i
    join public.data_entry_team_members m on m.id = i.member_id join public.employees e on e.id = m.employee_id
  where i.id = p_item and e.profile_id = auth.uid() for update of i;
  if not found then raise exception 'This duty is not assigned to you' using errcode = '42501'; end if;
  if it.status = 'submitted' and it.report = rep and it.proof = prf then return; end if;
  if it.status not in ('open','returned') then raise exception 'This duty cannot be changed now' using errcode = '22023'; end if;
  if char_length(rep) > 1000 or char_length(prf) > 500 or (rep = '' and prf = '') or (it.require_proof and prf = '') then
    raise exception 'Write a short report%', case when it.require_proof then ' and add the proof' else ' or add a proof' end using errcode = '22023';
  end if;
  update private.data_entry_duty_items set status = 'submitted', report = rep, proof = prf, submitted_at = clock_timestamp(),
    decided_by = null, decided_at = null where id = p_item;
end $$;

-- A verifier accepts ('verify') or sends back ('return', with a reason) a submitted duty. Never one's own duty; a team leader's
-- duty only the Zonal Manager.
create function public.data_entry_duty_decide(p_item uuid, p_decision text, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare it private.data_entry_duty_items%rowtype; note_value text := coalesce(btrim(p_note), '');
begin
  select * into it from private.data_entry_duty_items where id = p_item for update;
  if not found or not private.data_entry_can_decide_for(it.hub_id, it.member_id) then
    raise exception 'Permission to verify this duty is required' using errcode = '42501';
  end if;
  if p_decision not in ('verify','return') then raise exception 'Choose verify or return' using errcode = '22023'; end if;
  if it.status = 'verified' and p_decision = 'verify' then return; end if;
  if it.status <> 'submitted' then raise exception 'This duty is not waiting for verification' using errcode = '22023'; end if;
  if p_decision = 'return' and char_length(note_value) < 3 then raise exception 'Say what to correct' using errcode = '22023'; end if;
  update private.data_entry_duty_items set status = case p_decision when 'verify' then 'verified' else 'returned' end,
    decided_by = auth.uid(), decided_at = clock_timestamp(), decision_note = left(note_value, 250),
    return_count = return_count + case when p_decision = 'return' then 1 else 0 end where id = p_item;
end $$;

-- The Zonal Manager cancels one day's item (for example, the person was moved).
create function public.data_entry_duty_cancel(p_item uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare it private.data_entry_duty_items%rowtype;
begin
  select * into it from private.data_entry_duty_items where id = p_item for update;
  if not found or not private.data_entry_is_zone_owner(it.hub_id) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'Give a reason' using errcode = '22023'; end if;
  if it.status = 'verified' then raise exception 'A verified duty cannot be cancelled' using errcode = '22023'; end if;
  update private.data_entry_duty_items set status = 'cancelled', decided_by = auth.uid(), decided_at = clock_timestamp(),
    decision_note = left(btrim(p_reason), 250) where id = p_item;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 8. Smart Pickup: switch, forecast, real total (public API)
-- ---------------------------------------------------------------------------------------------------------
-- Zonal Manager: switch a hub to Smart Pickup (own forecast and own real total, live balancing, dynamic reports'
-- pickup gate). Off = the hub keeps using the pickup register / opening history exactly as before.
create function public.data_entry_smart_mode_set(p_hub uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare w record;
begin
  if auth.uid() is null or not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  if p_enabled is null then raise exception 'Choose on or off' using errcode = '22023'; end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  insert into private.data_entry_shift_settings (hub_id, smart_pickup, smart_pickup_since)
  values (p_hub, p_enabled, case when p_enabled then w.day end)
  on conflict (hub_id) do update set smart_pickup = excluded.smart_pickup,
    smart_pickup_since = case when excluded.smart_pickup and not private.data_entry_shift_settings.smart_pickup
                              then excluded.smart_pickup_since else private.data_entry_shift_settings.smart_pickup_since end;
  perform private.data_entry_target_refresh(p_hub, w.day, 'smart_mode');
  perform private.data_entry_balance(p_hub, w.day, 'smart_mode', null, auth.uid());
end $$;

-- p_kind 'first' (the first estimate: parcels, merchants), 'override' (one day, with a reason), 'clear_override', 'min_days'
-- (p_parcels = how many verified days the average needs, 1-7).
create function public.data_entry_forecast_set(p_hub uuid, p_kind text, p_day date, p_parcels integer, p_merchants integer, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare w record;
begin
  if auth.uid() is null or not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  case p_kind
    when 'first' then
      if p_parcels is null or p_parcels not between 0 and 1000000 or (p_merchants is not null and p_merchants not between 0 and p_parcels) then
        raise exception 'Enter the expected total pickup parcels (and merchants, not more than parcels)' using errcode = '22023';
      end if;
      insert into private.data_entry_shift_settings (hub_id, first_estimate_parcels, first_estimate_merchants, first_estimate_by, first_estimate_at)
      values (p_hub, p_parcels, p_merchants, auth.uid(), clock_timestamp())
      on conflict (hub_id) do update set first_estimate_parcels = excluded.first_estimate_parcels,
        first_estimate_merchants = excluded.first_estimate_merchants, first_estimate_by = excluded.first_estimate_by, first_estimate_at = excluded.first_estimate_at;
    when 'override' then
      if p_day is null or p_day not between w.day and w.day + 1 then
        raise exception 'A forecast can be changed for this shift or the next' using errcode = '22023';
      end if;
      if p_parcels is null or p_parcels not between 0 and 1000000 or (p_merchants is not null and p_merchants not between 0 and p_parcels)
         or p_reason is null or char_length(btrim(p_reason)) < 3 then
        raise exception 'Enter the parcels and the reason for the change' using errcode = '22023';
      end if;
      insert into private.data_entry_forecast_overrides (hub_id, work_date, parcels, merchants, reason, set_by)
      values (p_hub, p_day, p_parcels, p_merchants, btrim(p_reason), auth.uid())
      on conflict (hub_id, work_date) do update set parcels = excluded.parcels, merchants = excluded.merchants, reason = excluded.reason,
        active = true, set_by = excluded.set_by, set_at = clock_timestamp();
    when 'clear_override' then
      update private.data_entry_forecast_overrides set active = false, set_by = auth.uid(), set_at = clock_timestamp()
      where hub_id = p_hub and work_date = p_day and active;
      if not found then raise exception 'There is no override for this day' using errcode = '22023'; end if;
    when 'min_days' then
      if p_parcels is null or p_parcels not between 1 and 7 then raise exception 'Choose 1 to 7 days' using errcode = '22023'; end if;
      insert into private.data_entry_shift_settings (hub_id, min_history_days) values (p_hub, p_parcels)
      on conflict (hub_id) do update set min_history_days = excluded.min_history_days;
    else raise exception 'Unknown forecast change' using errcode = '22023';
  end case;
  perform private.data_entry_target_refresh(p_hub, w.day, 'forecast_updated');
  perform private.data_entry_balance(p_hub, w.day, 'forecast_updated', null, auth.uid());
end $$;

create function public.data_entry_forecast_get(p_hub uuid, p_day date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; day date;
begin
  if not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  day := coalesce(p_day, w.day);
  if day not between private.wf_today() - 90 and private.wf_today() + 1 then
    raise exception 'Date is outside the report window' using errcode = '22023';
  end if;
  return jsonb_build_object('day', day, 'smart', private.data_entry_smart_on(p_hub, day), 'smart_since',
      (select s.smart_pickup_since from private.data_entry_shift_settings s where s.hub_id = p_hub and s.smart_pickup),
    'forecast', private.data_entry_forecast_calc(p_hub, day),
    'first_estimate', (select jsonb_build_object('parcels', s.first_estimate_parcels, 'merchants', s.first_estimate_merchants, 'at', s.first_estimate_at)
      from private.data_entry_shift_settings s where s.hub_id = p_hub and s.first_estimate_parcels is not null),
    'override', (select jsonb_build_object('parcels', o.parcels, 'merchants', o.merchants, 'reason', o.reason, 'at', o.set_at)
      from private.data_entry_forecast_overrides o where o.hub_id = p_hub and o.work_date = day and o.active),
    'actual', (select jsonb_build_object('parcels', a.parcels, 'merchants', a.merchants, 'revision', a.revision, 'verified', a.verified_at is not null,
        'verified_at', a.verified_at, 'updated_at', a.updated_at) from private.data_entry_pickup_actuals a where a.hub_id = p_hub and a.work_date = day),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('date', a.work_date, 'parcels', a.parcels, 'merchants', a.merchants, 'verified', a.verified_at is not null,
        'revision', a.revision) order by a.work_date desc)
      from private.data_entry_pickup_actuals a where a.hub_id = p_hub and a.work_date between day - 7 and day), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'event', l.event, 'before', l.parcels_before, 'after', l.parcels_after,
        'reason', l.reason) order by l.id desc) from (select * from private.data_entry_pickup_log x where x.hub_id = p_hub and x.work_date = day
        order by x.id desc limit 20) l), '[]'::jsonb));
end $$;

-- The responsible worker (a Head) or the Zonal Manager updates the real total pickup (parcels, merchants). A Head's figure waits
-- to be verified by a second person; the Zonal Manager's is verified at once.
create function public.data_entry_pickup_update(p_hub uuid, p_day date, p_parcels integer, p_merchants integer,
  p_revision integer default null, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; rev integer;
begin
  if auth.uid() is null or not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'Permission to enter the pickup total is required' using errcode = '42501';
  end if;
  if not private.data_entry_smart_on(p_hub, p_day) then
    raise exception 'This hub has not been switched to Smart Pickup' using errcode = '22023';
  end if;
  rev := private.data_entry_pickup_apply(p_hub, p_day, p_parcels, p_merchants, p_revision, p_reason, auth.uid(), 'update');
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  if p_day = w.day then perform private.data_entry_balance(p_hub, w.day, 'pickup_updated', null, auth.uid()); end if;
  return jsonb_build_object('revision', rev, 'verified', (select a.verified_at is not null from private.data_entry_pickup_actuals a where a.hub_id = p_hub and a.work_date = p_day));
end $$;

-- A second person confirms a total entered by someone else (the Zonal Manager, or a Head who did not enter it).
create function public.data_entry_pickup_verify(p_hub uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare cur private.data_entry_pickup_actuals%rowtype; w record;
begin
  if auth.uid() is null or not (private.data_entry_is_zone_owner(p_hub)
      or (private.data_entry_owner_or_head(p_hub, 'reports') or private.data_entry_owner_or_head(p_hub, 'duties'))) then
    raise exception 'Permission to verify the pickup total is required' using errcode = '42501';
  end if;
  select * into cur from private.data_entry_pickup_actuals where hub_id = p_hub and work_date = p_day for update;
  if not found then raise exception 'No pickup total was entered for this day' using errcode = '22023'; end if;
  if cur.verified_at is not null then return; end if;
  if cur.updated_by = auth.uid() and not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Someone else must verify the total you entered' using errcode = '42501';
  end if;
  update private.data_entry_pickup_actuals set verified_by = auth.uid(), verified_at = clock_timestamp() where hub_id = p_hub and work_date = p_day;
  insert into private.data_entry_pickup_log (hub_id, work_date, parcels_before, merchants_before, parcels_after, merchants_after, event, actor)
  values (p_hub, p_day, cur.parcels, cur.merchants, cur.parcels, cur.merchants, 'verified', auth.uid());
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  perform private.data_entry_target_refresh(p_hub, w.day, 'pickup_verified');
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 9. Live Parcel Balancing, transfers, Verification Queue (public API)
-- ---------------------------------------------------------------------------------------------------------
-- The effective Basic Target of a person, one rule: pinned person target > level default > the stored rule.
create function private.data_entry_basic_for(p_member uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'source', case when r.member_id is not null and r.custom then 'person' when lt.zone_id is not null then 'level' when r.member_id is not null then 'default' end,
    'working_minutes', x.wm, 'break_minutes', x.bm, 'parcels_per_hour', x.pph, 'points_per_hour', x.pts,
    'daily_parcels', case when x.wm is not null then floor(greatest(0, x.wm - x.bm) * x.pph / 60)::integer end)
  from public.data_entry_team_members m
  left join private.data_entry_target_rules r on r.member_id = m.id
  left join private.data_entry_level_targets lt on lt.zone_id = m.zone_id and lt.level = m.level
  cross join lateral (select
    case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.working_minutes else lt.working_minutes end as wm,
    case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.break_minutes else lt.break_minutes end as bm,
    case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.initial_parcels_per_hour else lt.initial_parcels_per_hour end as pph,
    case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.initial_points_per_hour else lt.initial_points_per_hour end as pts) x
  where m.id = p_member
$$;
revoke execute on function private.data_entry_basic_for(uuid) from public, anon, authenticated;

-- The ledger for a hub and day: every person's Basic Target, Daily Planned Target and Live Actual Target apart, the totals and
-- the identity allocated + unassigned = real total. Live hubs without Smart Pickup get the same shape from the engine.
create function private.data_entry_ledger(p_hub uuid, p_day date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  smart boolean := private.data_entry_smart_on(p_hub, p_day);
  snap jsonb := private.data_entry_target_snapshot(p_hub, p_day);
  total integer := (snap->>'actual_pickups')::integer;
  workers jsonb;
  alloc integer; done integer; remaining integer; excess integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('member_id', t.member_id, 'name', coalesce(e.full_name_bn, e.full_name), 'level', m.level,
      'attendance', snap->'workers'->t.member_id::text->>'attendance',
      'basic', private.data_entry_basic_for(t.member_id),
      'planned', (snap->'workers'->t.member_id::text->'forecast'->>'parcels')::integer,
      'entitled', case when smart then a.entitled else coalesce(c.completed, 0) + coalesce((snap->'workers'->t.member_id::text->'actual_remaining'->>'parcels')::integer, 0) end,
      'completed', coalesce(c.completed, 0),
      'remaining', case when smart then coalesce(a.remaining, 0) else coalesce((snap->'workers'->t.member_id::text->'actual_remaining'->>'parcels')::integer, 0) end,
      'reported', coalesce(c.reported, 0),
      'excess', coalesce(a.excess, 0), 'pin', a.pin, 'pin_kind', a.pin_kind, 'pin_reason', coalesce(a.pin_reason, ''),
      'shortfall_by_others', coalesce(a.shortfall_by_others, 0), 'rule_break', coalesce(a.rule_break, false),
      'protected', coalesce(a.shortfall_by_others, 0) > 0 or coalesce((snap->'workers'->t.member_id::text->>'protected_from_negative_eval')::boolean, false),
      'basic_source', private.data_entry_basic_for(t.member_id)->>'source')
      order by e.full_name, t.member_id), '[]'::jsonb)
  into workers
  from private.data_entry_target_team(p_hub) t join public.employees e on e.id = t.employee_id
  join public.data_entry_team_members m on m.id = t.member_id
  left join private.data_entry_alloc a on a.hub_id = p_hub and a.work_date = p_day and a.member_id = t.member_id
  left join private.data_entry_completed_by_member(p_hub, p_day) c on c.member_id = t.member_id;
  select coalesce(sum((x->>'entitled')::integer), 0), coalesce(sum((x->>'completed')::integer), 0),
         coalesce(sum((x->>'remaining')::integer), 0), coalesce(sum((x->>'excess')::integer), 0)
    into alloc, done, remaining, excess from jsonb_array_elements(workers) x;
  return jsonb_build_object('smart', smart, 'actual', total, 'workers', workers,
    'totals', jsonb_build_object('allocated', alloc, 'completed', done, 'remaining', remaining, 'excess', excess,
      'unassigned', case when total is not null then total - alloc end,
      'completed_outside_roster', coalesce((snap->>'completed_outside_roster')::integer, 0)),
    'identity_ok', total is null or (total - alloc) >= 0);
end $$;
revoke execute on function private.data_entry_ledger(uuid, date) from public, anon, authenticated;

create function public.data_entry_alloc_view(p_hub uuid, p_day date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; day date;
begin
  if not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  day := coalesce(p_day, w.day);
  if day not between private.wf_today() - 90 and private.wf_today() then
    raise exception 'Date is outside the report window' using errcode = '22023';
  end if;
  return private.data_entry_ledger(p_hub, day) || jsonb_build_object('day', day, 'is_owner', private.data_entry_is_zone_owner(p_hub));
end $$;

create function public.data_entry_alloc_history(p_hub uuid, p_day date default null, p_member uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; day date;
begin
  if not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  day := coalesce(p_day, w.day);
  return jsonb_build_object('day', day, 'rows', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'member_id', l.member_id,
      'name', coalesce(e.full_name_bn, e.full_name), 'event', l.event, 'before', l.entitled_before, 'after', l.entitled_after, 'completed', l.completed,
      'remaining', l.remaining_after, 'reason', l.reason) order by l.id desc)
    from (select * from private.data_entry_alloc_log x where x.hub_id = p_hub and x.work_date = day and (p_member is null or x.member_id = p_member)
          order by x.id desc limit 200) l
    join public.data_entry_team_members m on m.id = l.member_id join public.employees e on e.id = m.employee_id), '[]'::jsonb));
end $$;

-- Zonal Manager: fix one person's remaining work by hand (with a reason), or release it (p_remaining null). The others are
-- re-split around it; completed work is never touched.
create function public.data_entry_alloc_override(p_hub uuid, p_day date, p_member uuid, p_remaining integer, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  cur private.data_entry_alloc%rowtype;
  snap jsonb;
begin
  if auth.uid() is null or not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  if p_day is distinct from w.day or not private.data_entry_smart_on(p_hub, p_day) then
    raise exception 'An override is for the running shift of a Smart Pickup hub' using errcode = '22023';
  end if;
  if not exists (select 1 from private.data_entry_target_team(p_hub) where member_id = p_member) then
    raise exception 'Choose a worker of this hub' using errcode = '22023';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'A reason is required for a manual override' using errcode = '22023'; end if;
  if p_remaining is not null and p_remaining not between 0 and 1000000 then raise exception 'Enter the remaining parcels' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_hub::text || '/' || p_day::text, 0));
  snap := private.data_entry_target_snapshot(p_hub, p_day);
  if p_remaining is not null and coalesce((snap->'workers'->p_member::text->'actual_remaining'->>'capacity')::numeric, 0) <= 0 then
    raise exception 'This worker is not available for work now' using errcode = '22023';
  end if;
  perform private.data_entry_balance(p_hub, p_day, 'before_override', snap, auth.uid());
  select * into cur from private.data_entry_alloc where hub_id = p_hub and work_date = p_day and member_id = p_member for update;
  if not found then raise exception 'No pickup total is set for this shift yet' using errcode = '22023'; end if;
  insert into private.data_entry_alloc_log (hub_id, work_date, member_id, event, entitled_before, entitled_after, completed, remaining_after, reason, actor)
  values (p_hub, p_day, p_member, case when p_remaining is null then 'override_released' else 'manual_override' end, cur.entitled, cur.entitled,
    cur.completed, coalesce(p_remaining, cur.remaining), btrim(p_reason), auth.uid());
  update private.data_entry_alloc set pin = p_remaining, pin_kind = case when p_remaining is null then null else 'override' end,
    pin_reason = case when p_remaining is null then '' else left(btrim(p_reason), 250) end, updated_at = clock_timestamp()
  where hub_id = p_hub and work_date = p_day and member_id = p_member;
  perform private.data_entry_balance(p_hub, p_day, case when p_remaining is null then 'override_released' else 'manual_override' end, null, auth.uid());
end $$;

-- A transfer of remaining work from one worker to another, or an approval of extra work already done.
--   handover  the giver passes remaining parcels on; assist  a colleague helps with them; both need approval
--   excess_approval  (only the Zonal Manager decides) recognises extra verified work as authorised
create function public.data_entry_transfer_request(p_hub uuid, p_day date, p_kind text, p_from uuid, p_to uuid, p_parcels integer, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  self uuid := private.data_entry_my_member(p_hub);
  boss boolean := private.data_entry_owner_or_head(p_hub, 'read');
  existing uuid;
  new_id uuid;
begin
  if auth.uid() is null or (not boss and self is null) then
    raise exception 'Team membership is required' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  if p_day is distinct from w.day or not private.data_entry_smart_on(p_hub, p_day) then
    raise exception 'A transfer is for the running shift of a Smart Pickup hub' using errcode = '22023';
  end if;
  if p_kind not in ('handover','assist','excess_approval') or p_parcels is null or p_parcels < 1
     or p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Choose the kind, the parcels and say why' using errcode = '22023';
  end if;
  if not exists (select 1 from private.data_entry_target_team(p_hub) where member_id = p_to)
     or (p_kind <> 'excess_approval' and not exists (select 1 from private.data_entry_target_team(p_hub) where member_id = p_from))
     or p_from is not distinct from p_to then
    raise exception 'Choose two different workers of this hub' using errcode = '22023';
  end if;
  if p_kind = 'excess_approval' and not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Only the Zonal Manager approves extra work' using errcode = '42501';
  end if;
  if not boss and self is distinct from p_from and self is distinct from p_to then
    raise exception 'You can ask only for a transfer that involves you' using errcode = '42501';
  end if;
  select t.id into existing from private.data_entry_transfers t
  where t.hub_id = p_hub and t.work_date = p_day and t.status = 'pending' and t.kind = p_kind and t.from_member is not distinct from p_from
    and t.to_member = p_to and t.parcels = p_parcels;
  if existing is not null then return existing; end if;   -- the same request again (double tap)
  insert into private.data_entry_transfers (hub_id, work_date, kind, from_member, to_member, parcels, reason, requested_by)
  values (p_hub, p_day, p_kind, case when p_kind = 'excess_approval' then null else p_from end, p_to, p_parcels, btrim(p_reason), auth.uid())
  returning id into new_id;
  for existing in select private.data_entry_manager_profiles(p_hub) loop
    perform private.data_entry_notice(existing, p_hub, p_day, 'de_transfer', new_id::text, 'পার্সেল ট্রান্সফারের অনুরোধ', left(btrim(p_reason), 120), '/app/data-entry/live', 15, 1);
  end loop;
  return new_id;
end $$;

-- Recognises a worker's extra verified work as authorised: the entitlement grows to cover it and the rest of the day re-splits.
create function private.data_entry_excess_approve(p_hub uuid, p_day date, p_member uuid, p_parcels integer, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare cur private.data_entry_alloc%rowtype;
begin
  select * into cur from private.data_entry_alloc where hub_id = p_hub and work_date = p_day and member_id = p_member for update;
  if not found or cur.excess <= 0 then raise exception 'There is no extra work to approve for this worker' using errcode = '22023'; end if;
  update private.data_entry_alloc set entitled = least(completed, entitled + p_parcels), approved_extra = approved_extra + least(p_parcels, excess),
    updated_at = clock_timestamp() where hub_id = p_hub and work_date = p_day and member_id = p_member;
  insert into private.data_entry_alloc_log (hub_id, work_date, member_id, event, entitled_before, entitled_after, completed, remaining_after, reason, actor)
  values (p_hub, p_day, p_member, 'extra_work_approved', cur.entitled, least(cur.completed, cur.entitled + p_parcels), cur.completed, cur.remaining, '', p_actor);
  perform private.data_entry_balance(p_hub, p_day, 'extra_work_approved', null, p_actor);
end $$;
revoke execute on function private.data_entry_excess_approve(uuid,date,uuid,integer,uuid) from public, anon, authenticated;

create function public.data_entry_transfer_decide(p_id uuid, p_decision text, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  t private.data_entry_transfers%rowtype;
  w record;
  snap jsonb;
  a_from private.data_entry_alloc%rowtype;
  a_to private.data_entry_alloc%rowtype;
begin
  select * into t from private.data_entry_transfers where id = p_id for update;
  if not found then raise exception 'Transfer not found' using errcode = '22023'; end if;
  if p_decision not in ('approve','reject','cancel') then raise exception 'Choose approve, reject or cancel' using errcode = '22023'; end if;
  if t.status <> 'pending' then
    if (t.status = 'approved' and p_decision = 'approve') or (t.status in ('rejected','cancelled') and p_decision in ('reject','cancel')) then return; end if;
    raise exception 'This transfer was already decided' using errcode = '22023';
  end if;
  if p_decision = 'cancel' then
    if t.requested_by is distinct from auth.uid() then raise exception 'Only the requester cancels a request' using errcode = '42501'; end if;
    update private.data_entry_transfers set status = 'cancelled', decided_by = auth.uid(), decided_at = clock_timestamp() where id = p_id;
    return;
  end if;
  -- nobody decides their own request or a transfer that involves them; a team leader's transfer is the Zonal Manager's
  if t.requested_by = auth.uid() and not private.data_entry_is_zone_owner(t.hub_id) then
    raise exception 'Someone else decides your request' using errcode = '42501';
  end if;
  if not private.data_entry_can_decide_for(t.hub_id, t.to_member)
     or (t.from_member is not null and not private.data_entry_can_decide_for(t.hub_id, t.from_member))
     or (t.kind = 'excess_approval' and not private.data_entry_is_zone_owner(t.hub_id)) then
    raise exception 'Permission to decide this transfer is required' using errcode = '42501';
  end if;
  if p_decision = 'reject' then
    update private.data_entry_transfers set status = 'rejected', decided_by = auth.uid(), decided_at = clock_timestamp(), decision_note = left(coalesce(btrim(p_note), ''), 250) where id = p_id;
    return;
  end if;
  select * into w from private.data_entry_shift_window(t.hub_id, private.data_entry_shift_now());
  if t.work_date <> w.day or not private.data_entry_smart_on(t.hub_id, t.work_date) then
    raise exception 'This transfer belongs to a shift that has ended' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(t.hub_id::text || '/' || t.work_date::text, 0));
  snap := private.data_entry_target_snapshot(t.hub_id, t.work_date);
  perform private.data_entry_balance(t.hub_id, t.work_date, 'before_transfer', snap, auth.uid());
  if t.kind = 'excess_approval' then
    perform private.data_entry_excess_approve(t.hub_id, t.work_date, t.to_member, t.parcels, auth.uid());
  else
    select * into a_from from private.data_entry_alloc where hub_id = t.hub_id and work_date = t.work_date and member_id = t.from_member for update;
    select * into a_to from private.data_entry_alloc where hub_id = t.hub_id and work_date = t.work_date and member_id = t.to_member for update;
    if a_from.hub_id is null or a_to.hub_id is null or a_from.remaining < t.parcels then
      raise exception 'The giver has fewer remaining parcels than the transfer' using errcode = '22023';
    end if;
    if coalesce((snap->'workers'->t.to_member::text->'actual_remaining'->>'capacity')::numeric, 0) <= 0 then
      raise exception 'The receiving worker is not available for work now' using errcode = '22023';
    end if;
    insert into private.data_entry_alloc_log (hub_id, work_date, member_id, event, entitled_before, entitled_after, completed, remaining_after, reason, actor)
    values (t.hub_id, t.work_date, t.from_member, 'transfer_out', a_from.entitled, a_from.entitled - t.parcels, a_from.completed, a_from.remaining - t.parcels, t.reason, auth.uid()),
           (t.hub_id, t.work_date, t.to_member, 'transfer_in', a_to.entitled, a_to.entitled + t.parcels, a_to.completed, a_to.remaining + t.parcels, t.reason, auth.uid());
    update private.data_entry_alloc set pin = remaining - t.parcels, pin_kind = 'transfer', pin_reason = left(t.reason, 250), updated_at = clock_timestamp()
      where hub_id = t.hub_id and work_date = t.work_date and member_id = t.from_member;
    update private.data_entry_alloc set pin = remaining + t.parcels, pin_kind = 'transfer', pin_reason = left(t.reason, 250), updated_at = clock_timestamp()
      where hub_id = t.hub_id and work_date = t.work_date and member_id = t.to_member;
  end if;
  update private.data_entry_transfers set status = 'approved', decided_by = auth.uid(), decided_at = clock_timestamp(), decision_note = left(coalesce(btrim(p_note), ''), 250) where id = p_id;
  perform private.data_entry_balance(t.hub_id, t.work_date, 'transfer_approved', null, auth.uid());
end $$;

create function public.data_entry_transfer_list(p_hub uuid, p_day date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; day date; self uuid := private.data_entry_my_member(p_hub); boss boolean := private.data_entry_owner_or_head(p_hub, 'read');
begin
  if auth.uid() is null or (not boss and self is null) then raise exception 'This hub is outside your Data Entry scope' using errcode = '42501'; end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  day := coalesce(p_day, w.day);
  return jsonb_build_object('day', day, 'rows', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'parcels', t.parcels,
      'from_id', t.from_member, 'from', (select coalesce(e.full_name_bn, e.full_name) from public.data_entry_team_members m join public.employees e on e.id = m.employee_id where m.id = t.from_member),
      'to_id', t.to_member, 'to', (select coalesce(e.full_name_bn, e.full_name) from public.data_entry_team_members m join public.employees e on e.id = m.employee_id where m.id = t.to_member),
      'reason', t.reason, 'status', t.status, 'requested_at', t.requested_at, 'decided_at', t.decided_at, 'decision_note', t.decision_note,
      'mine', t.requested_by = auth.uid(),
      'can_decide', t.status = 'pending' and t.requested_by is distinct from auth.uid()
        and private.data_entry_can_decide_for(p_hub, t.to_member) and (t.from_member is null or private.data_entry_can_decide_for(p_hub, t.from_member))
        and (t.kind <> 'excess_approval' or private.data_entry_is_zone_owner(p_hub))) order by t.requested_at desc)
    from private.data_entry_transfers t where t.hub_id = p_hub and t.work_date = day
      and (boss or t.from_member = self or t.to_member = self or t.requested_by = auth.uid())), '[]'::jsonb));
end $$;

-- Zonal Manager Verification Queue
create function public.data_entry_queue_list(p_hub uuid, p_status text default 'open') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  return jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'day', q.work_date, 'kind', q.kind, 'member_id', q.member_id,
      'name', (select coalesce(e.full_name_bn, e.full_name) from public.data_entry_team_members m join public.employees e on e.id = m.employee_id where m.id = q.member_id),
      'details', q.details, 'status', q.status, 'resolution', q.resolution, 'note', q.note, 'created_at', q.created_at, 'resolved_at', q.resolved_at)
      order by q.created_at desc)
    from (select * from private.data_entry_queue x where x.hub_id = p_hub and (p_status is null or x.status = p_status)
          order by x.created_at desc limit 100) q), '[]'::jsonb));
end $$;

-- approve = the extra work is authorised (the entitlement grows, the others re-split);
-- reject  = not authorised: recorded on the worker's day as a rule break for the Performance Engine (no automatic penalty);
-- dismiss = a rounding or data issue, nothing recorded against anyone.
create function public.data_entry_queue_resolve(p_id uuid, p_resolution text, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare q private.data_entry_queue%rowtype; note_value text := coalesce(btrim(p_note), '');
begin
  select * into q from private.data_entry_queue where id = p_id for update;
  if not found or auth.uid() is null or not private.data_entry_is_zone_owner(q.hub_id) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  if p_resolution not in ('approve','reject','dismiss') then raise exception 'Choose approve, reject or dismiss' using errcode = '22023'; end if;
  if q.status <> 'open' then return; end if;
  if char_length(note_value) < 3 and p_resolution <> 'approve' then raise exception 'Write a short note' using errcode = '22023'; end if;
  if q.kind = 'allocation_excess' then
    if p_resolution = 'approve' then
      perform pg_advisory_xact_lock(hashtextextended(q.hub_id::text || '/' || q.work_date::text, 0));
      insert into private.data_entry_transfers (hub_id, work_date, kind, to_member, parcels, reason, status, requested_by, decided_by, decided_at, decision_note)
      select q.hub_id, q.work_date, 'excess_approval', q.member_id, a.excess, coalesce(nullif(note_value, ''), 'extra work approved'), 'approved', auth.uid(), auth.uid(), clock_timestamp(), note_value
      from private.data_entry_alloc a where a.hub_id = q.hub_id and a.work_date = q.work_date and a.member_id = q.member_id and a.excess > 0;
      perform private.data_entry_excess_approve(q.hub_id, q.work_date, q.member_id, (select a.excess from private.data_entry_alloc a
        where a.hub_id = q.hub_id and a.work_date = q.work_date and a.member_id = q.member_id), auth.uid());
    elsif p_resolution = 'reject' then
      update private.data_entry_alloc set rule_break = true, updated_at = clock_timestamp()
      where hub_id = q.hub_id and work_date = q.work_date and member_id = q.member_id;
    end if;
  end if;
  update private.data_entry_queue set status = 'resolved', resolution = p_resolution, note = left(note_value, 250), resolved_by = auth.uid(), resolved_at = clock_timestamp()
  where id = p_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 10. Dynamic reports (public API)
-- ---------------------------------------------------------------------------------------------------------
create function public.data_entry_report_plan_get(p_hub uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; plan private.data_entry_report_plans%rowtype; has_plan boolean;
begin
  if not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  select * into plan from private.data_entry_report_plans where hub_id = p_hub;
  has_plan := found;
  return jsonb_build_object('is_default', not has_plan, 'day', w.day, 'open_minutes', w.open_minutes,
    'offsets', to_jsonb(private.data_entry_plan_offsets(p_hub, w.day)),
    'report_count', cardinality(private.data_entry_plan_offsets(p_hub, w.day)),
    'plan_count', case when has_plan then plan.report_count else 3 end,
    'load_time', to_char(coalesce((select d.load_time from private.data_entry_report_day_plans d where d.hub_id = p_hub and d.work_date = w.day), plan.load_time), 'HH24:MI'),
    'final_lead_minutes', coalesce(plan.final_lead_minutes, 20),
    'extra_enabled', coalesce(plan.extra_enabled, false), 'extra_max', coalesce(plan.extra_max, 3),
    'extra_min_interval', coalesce(plan.extra_min_interval, 30), 'trigger_parcels_abs', plan.trigger_parcels_abs,
    'trigger_parcels_pct', plan.trigger_parcels_pct, 'trigger_remaining', plan.trigger_remaining,
    'reminder_after', coalesce(plan.reminder_after, 10), 'reminder_max', coalesce(plan.reminder_max, 1), 'notify_gap', coalesce(plan.notify_gap, 15),
    'day_count', (select d.report_count from private.data_entry_report_day_plans d where d.hub_id = p_hub and d.work_date = w.day),
    'rounds', coalesce((select jsonb_agg(jsonb_build_object('slot', r.slot, 'kind', r.kind, 'opens_at', r.opens_at, 'reason', r.reason) order by r.slot)
      from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = w.day), '[]'::jsonb));
end $$;

-- Zonal Manager: the hub's report plan. p: report_count 1-8, offsets (minutes after the shift start, increasing), load_time 'HH:MM'|null,
-- final_lead_minutes, extra_enabled, extra_max, extra_min_interval, trigger_parcels_abs, trigger_parcels_pct, trigger_remaining,
-- reminder_after, reminder_max, notify_gap. 'reset': true returns to the hub's three standing checkpoints.
create function public.data_entry_report_plan_save(p_hub uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  cfg private.data_entry_shift_settings%rowtype;
  offs integer[];
  cnt integer;
  i integer;
  open_minutes integer;
  cur private.data_entry_report_plans%rowtype;
begin
  if auth.uid() is null or not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  select * into cfg from private.data_entry_shift_settings where hub_id = p_hub;
  open_minutes := coalesce(cfg.open_minutes, 480);
  select * into cur from private.data_entry_report_plans where hub_id = p_hub;
  if coalesce((p->>'reset')::boolean, false) then
    offs := array[coalesce(cfg.first_minute, 0), coalesce(cfg.second_minute, 90), coalesce(cfg.third_minute, 180)];
    p := '{}'::jsonb;
  else
    offs := coalesce(array(select jsonb_array_elements_text(p->'offsets'))::integer[], coalesce(cur.offsets, '{}'));
  end if;
  cnt := coalesce((p->>'report_count')::integer, cardinality(offs));
  if cnt <> cardinality(offs) or cnt not between 1 and 8 or offs[1] < 0 or offs[cardinality(offs)] >= open_minutes then
    raise exception 'Give one time for each report, inside the shift (1 to 8 reports)' using errcode = '22023';
  end if;
  for i in 2 .. cardinality(offs) loop
    if offs[i] <= offs[i - 1] then raise exception 'Report times must be increasing' using errcode = '22023'; end if;
  end loop;
  if (select count(*) from private.data_entry_report_rounds r where r.hub_id = p_hub
        and r.work_date = (select w.day from private.data_entry_shift_window(p_hub, private.data_entry_shift_now()) w) and r.kind = 'scheduled') > cnt then
    raise exception 'More reports have already been opened today than this plan has' using errcode = '22023';
  end if;
  insert into private.data_entry_report_plans (hub_id, report_count, offsets, load_time, final_lead_minutes, extra_enabled, extra_max,
    extra_min_interval, trigger_parcels_abs, trigger_parcels_pct, trigger_remaining, reminder_after, reminder_max, notify_gap, updated_by)
  values (p_hub, cnt, offs,
    case when p ? 'load_time' then nullif(p->>'load_time', '')::time else cur.load_time end,
    coalesce((p->>'final_lead_minutes')::integer, cur.final_lead_minutes, 20),
    coalesce((p->>'extra_enabled')::boolean, cur.extra_enabled, false), coalesce((p->>'extra_max')::integer, cur.extra_max, 3),
    coalesce((p->>'extra_min_interval')::integer, cur.extra_min_interval, 30),
    case when p ? 'trigger_parcels_abs' then nullif(p->>'trigger_parcels_abs', '')::integer else cur.trigger_parcels_abs end,
    case when p ? 'trigger_parcels_pct' then nullif(p->>'trigger_parcels_pct', '')::integer else cur.trigger_parcels_pct end,
    case when p ? 'trigger_remaining' then nullif(p->>'trigger_remaining', '')::integer else cur.trigger_remaining end,
    coalesce((p->>'reminder_after')::integer, cur.reminder_after, 10), coalesce((p->>'reminder_max')::integer, cur.reminder_max, 1),
    coalesce((p->>'notify_gap')::integer, cur.notify_gap, 15), auth.uid())
  on conflict (hub_id) do update set report_count = excluded.report_count, offsets = excluded.offsets, load_time = excluded.load_time,
    final_lead_minutes = excluded.final_lead_minutes, extra_enabled = excluded.extra_enabled, extra_max = excluded.extra_max,
    extra_min_interval = excluded.extra_min_interval, trigger_parcels_abs = excluded.trigger_parcels_abs,
    trigger_parcels_pct = excluded.trigger_parcels_pct, trigger_remaining = excluded.trigger_remaining,
    reminder_after = excluded.reminder_after, reminder_max = excluded.reminder_max, notify_gap = excluded.notify_gap,
    updated_by = excluded.updated_by, updated_at = clock_timestamp();
end $$;

-- Zonal Manager: fewer reports (or a loading time) for one day. Only reduces; reports already opened stay.
create function public.data_entry_report_plan_day(p_hub uuid, p_day date, p_count integer, p_load_time time, p_reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare w record; full_count integer; opened integer;
begin
  if auth.uid() is null or not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Zonal Manager access is required' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  if p_day is null or p_day not between w.day and w.day + 1 then
    raise exception 'A report change is for this shift or the next' using errcode = '22023';
  end if;
  select coalesce((select report_count from private.data_entry_report_plans where hub_id = p_hub), 3) into full_count;
  select count(*) into opened from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = p_day and r.kind = 'scheduled';
  if p_count is not null and (p_count not between 1 and full_count or p_count < opened) then
    raise exception 'Choose between % and % reports', greatest(1, opened), full_count using errcode = '22023';
  end if;
  insert into private.data_entry_report_day_plans (hub_id, work_date, report_count, load_time, reason, set_by)
  values (p_hub, p_day, p_count, p_load_time, left(coalesce(btrim(p_reason), ''), 250), auth.uid())
  on conflict (hub_id, work_date) do update set report_count = excluded.report_count, load_time = excluded.load_time,
    reason = excluded.reason, set_by = excluded.set_by, set_at = clock_timestamp();
end $$;

-- Zonal Manager or Head: ask for one extra report now (bounded by the plan's limit and minimum interval).
create function public.data_entry_report_request(p_hub uuid, p_reason text default '') returns integer
language plpgsql security definer set search_path = '' as $$
declare slot integer; w record;
begin
  if auth.uid() is null or not (private.data_entry_is_zone_owner(p_hub)
      or private.data_entry_owner_or_head(p_hub, 'reports') or private.data_entry_owner_or_head(p_hub, 'duties')) then
    raise exception 'Permission to ask for a report is required' using errcode = '42501';
  end if;
  slot := private.data_entry_round_request(p_hub, coalesce(nullif(btrim(p_reason), ''), 'manager request'), auth.uid(), true);
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  perform private.data_entry_notify_rounds(p_hub, w.day);
  return slot;
end $$;

create function public.data_entry_report_return(p_hub uuid, p_day date, p_member uuid, p_slot integer, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.data_entry_report_return(p_hub, p_day, p_member, p_slot, p_note, auth.uid());
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 11. Worker's own Part 02 view and the Zonal Manager's Smart Live Control
-- ---------------------------------------------------------------------------------------------------------
create function public.data_entry_ops_mine() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare h record; result jsonb := '[]'::jsonb; w record; me uuid; snap jsonb; ledger jsonb; mine jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in' using errcode = '42501'; end if;
  for h in select distinct t.hub_id from public.data_entry_team_members m join public.employees e on e.id = m.employee_id and e.profile_id = auth.uid()
      cross join lateral (select m.primary_hub_id as hub_id union select a.hub_id from public.data_entry_hub_assignments a where a.team_member_id = m.id and a.is_active) t
      where m.is_active and t.hub_id is not null order by 1
  loop
    me := private.data_entry_my_member(h.hub_id);
    continue when me is null;
    select * into w from private.data_entry_shift_window(h.hub_id, private.data_entry_shift_now());
    begin perform private.data_entry_rounds_open(h.hub_id); exception when others then null; end;
    snap := private.data_entry_target_snapshot(h.hub_id, w.day);
    ledger := private.data_entry_ledger(h.hub_id, w.day);
    select x into mine from jsonb_array_elements(ledger->'workers') x where x->>'member_id' = me::text;
    result := result || jsonb_build_array(jsonb_build_object('hub_id', h.hub_id,
      'hub', (select coalesce(hh.name_bn, hh.name) from public.hubs hh where hh.id = h.hub_id), 'day', w.day,
      'running', private.data_entry_shift_ready(h.hub_id, private.data_entry_shift_now()), 'smart', ledger->'smart',
      'forecast', jsonb_build_object('parcels', snap->'forecast_pickups', 'source', snap->>'forecast_source'),
      'actual', snap->'actual_pickups', 'mine', mine, 'totals', ledger->'totals',
      'rounds', coalesce((select jsonb_agg(jsonb_build_object('slot', r.slot, 'kind', r.kind, 'opens_at', r.opens_at, 'reason', r.reason,
          'report', (select jsonb_build_object('attempted', s.attempted, 'merchants', s.merchants, 'entry_minutes', s.entry_minutes, 'note', s.note,
            'submitted_at', s.submitted_at, 'reviewed_at', s.reviewed_at, 'correct', s.correct, 'returned_at', s.returned_at,
            'return_note', s.return_note, 'correction_count', s.correction_count)
            from private.data_entry_shift_reports s where s.hub_id = h.hub_id and s.work_date = w.day and s.member_id = me and s.slot = r.slot))
        order by r.slot) from private.data_entry_report_rounds r where r.hub_id = h.hub_id and r.work_date = w.day), '[]'::jsonb),
      'transfers', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'parcels', t.parcels, 'status', t.status,
          'from_id', t.from_member, 'to_id', t.to_member, 'reason', t.reason, 'mine', t.requested_by = auth.uid()) order by t.requested_at desc)
        from private.data_entry_transfers t where t.hub_id = h.hub_id and t.work_date = w.day and (t.from_member = me or t.to_member = me or t.requested_by = auth.uid())), '[]'::jsonb)));
  end loop;
  return jsonb_build_object('hubs', result);
end $$;

-- Smart Live Control. One read for the Zonal Manager (a Head sees the same without the manager-only switches); every number has
-- the list behind it so a tap opens the names.
create function public.data_entry_live_overview(p_hub uuid, p_day date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w record; day date; snap jsonb; ledger jsonb; smart boolean; latest private.data_entry_report_rounds%rowtype;
  team jsonb; duties jsonb; present jsonb; not_present jsonb; reported jsonb; not_reported jsonb; queue_rows jsonb;
  d_done int; d_pend int; d_over int; d_sub int; d_total int;
begin
  if not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  day := coalesce(p_day, w.day);
  if day not between private.wf_today() - 90 and private.wf_today() then
    raise exception 'Date is outside the report window' using errcode = '22023';
  end if;
  if day = w.day then
    perform private.data_entry_rounds_open(p_hub);
    perform private.data_entry_duties_generate(p_hub, day);
  end if;
  smart := private.data_entry_smart_on(p_hub, day);
  snap := private.data_entry_target_snapshot(p_hub, day);
  ledger := private.data_entry_ledger(p_hub, day);
  select * into latest from private.data_entry_report_rounds r where r.hub_id = p_hub and r.work_date = day and r.opens_at <= private.data_entry_shift_now()
    order by r.slot desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('id', x->>'member_id', 'name', x->>'name', 'state', x->>'attendance') order by x->>'name'), '[]'::jsonb)
    into present from jsonb_array_elements(ledger->'workers') x where x->>'attendance' in ('present','late','half_day');
  select coalesce(jsonb_agg(jsonb_build_object('id', x->>'member_id', 'name', x->>'name', 'state', x->>'attendance') order by x->>'name'), '[]'::jsonb)
    into not_present from jsonb_array_elements(ledger->'workers') x where x->>'attendance' not in ('present','late','half_day');
  if latest.hub_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('id', t.member_id, 'name', coalesce(e.full_name_bn, e.full_name), 'attempted', r.attempted, 'merchants', r.merchants,
        'reviewed', r.reviewed_at is not null, 'returned', r.returned_at is not null) order by e.full_name), '[]'::jsonb)
      into reported from private.data_entry_target_team(p_hub) t join public.employees e on e.id = t.employee_id
      join private.data_entry_shift_reports r on r.hub_id = p_hub and r.work_date = day and r.member_id = t.member_id and r.slot = latest.slot and r.returned_at is null;
    select coalesce(jsonb_agg(jsonb_build_object('id', t.member_id, 'name', coalesce(e.full_name_bn, e.full_name),
        'state', snap->'workers'->t.member_id::text->>'attendance') order by e.full_name), '[]'::jsonb)
      into not_reported from private.data_entry_target_team(p_hub) t join public.employees e on e.id = t.employee_id
      where snap->'workers'->t.member_id::text->>'attendance' in ('present','late','half_day','pending')
        and not exists (select 1 from private.data_entry_shift_reports r where r.hub_id = p_hub and r.work_date = day and r.member_id = t.member_id
          and r.slot = latest.slot and r.returned_at is null);
  else
    reported := '[]'::jsonb; not_reported := '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'member_id', i.member_id, 'name', coalesce(e.full_name_bn, e.full_name), 'title', i.title,
      'importance', i.importance, 'impact', i.impact, 'status', i.status, 'due_at', i.due_at,
      'overdue', i.due_at is not null and i.due_at < private.data_entry_shift_now() and i.status in ('open','returned'))
      order by case i.importance when 'critical' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, e.full_name, i.id), '[]'::jsonb)
    into duties from private.data_entry_duty_items i join public.data_entry_team_members m on m.id = i.member_id join public.employees e on e.id = m.employee_id
    where i.hub_id = p_hub and i.work_date = day and i.status <> 'cancelled';
  select count(*) filter (where x->>'status' = 'verified'), count(*) filter (where x->>'status' in ('open','returned')),
         count(*) filter (where (x->>'overdue')::boolean), count(*) filter (where x->>'status' = 'submitted'), count(*)
    into d_done, d_pend, d_over, d_sub, d_total from jsonb_array_elements(duties) x;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'member_id', q.member_id,
      'name', (select coalesce(e.full_name_bn, e.full_name) from public.data_entry_team_members m join public.employees e on e.id = m.employee_id where m.id = q.member_id),
      'details', q.details, 'created_at', q.created_at) order by q.created_at), '[]'::jsonb)
    into queue_rows from private.data_entry_queue q where q.hub_id = p_hub and q.work_date = day and q.status = 'open'
      and private.data_entry_is_zone_owner(p_hub);
  return jsonb_build_object('day', day, 'operating_day', w.day, 'running', private.data_entry_shift_ready(p_hub, private.data_entry_shift_now()),
    'smart', smart, 'is_owner', private.data_entry_is_zone_owner(p_hub),
    'forecast', jsonb_build_object('parcels', snap->'forecast_pickups', 'source', snap->>'forecast_source', 'reason', snap->>'forecast_reason'),
    'actual', (select jsonb_build_object('parcels', a.parcels, 'merchants', a.merchants, 'revision', a.revision, 'verified', a.verified_at is not null)
      from private.data_entry_pickup_actuals a where a.hub_id = p_hub and a.work_date = day and smart),
    'totals', jsonb_build_object('forecast', snap->'forecast_pickups', 'actual', snap->'actual_pickups',
      'allocated', ledger->'totals'->'allocated', 'completed', ledger->'totals'->'completed', 'remaining', ledger->'totals'->'remaining',
      'unassigned', ledger->'totals'->'unassigned', 'excess', ledger->'totals'->'excess',
      'workers', jsonb_array_length(ledger->'workers'), 'present', jsonb_array_length(present), 'not_present', jsonb_array_length(not_present),
      'duties_total', d_total, 'duties_done', d_done, 'duties_submitted', d_sub, 'duties_pending', d_pend, 'duties_overdue', d_over,
      'mismatches', jsonb_array_length(queue_rows), 'reported', jsonb_array_length(reported), 'not_reported', jsonb_array_length(not_reported)),
    'identity_ok', ledger->'identity_ok',
    'lists', jsonb_build_object('present', present, 'not_present', not_present, 'workers', ledger->'workers', 'duties', duties,
      'mismatches', queue_rows, 'reported', reported, 'not_reported', not_reported),
    'round', case when latest.hub_id is not null then jsonb_build_object('slot', latest.slot, 'kind', latest.kind, 'opens_at', latest.opens_at, 'reason', latest.reason) end);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 12. Verified facts for the Part 03 Performance Engine (read only, Zonal Manager)
-- ---------------------------------------------------------------------------------------------------------
-- One row per person and day, only facts a verifier or the engine already confirmed. The Performance Engine adds no data of its
-- own: it reads this.
create function public.data_entry_performance_feed(p_zone uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_zone is null or not private.has_permission('data_entry.team.edit', p_zone, null) then
    raise exception 'Data entry team permission required' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 or p_to > private.wf_today() or p_from < private.wf_today() - 365 then
    raise exception 'Choose at most 31 days up to today' using errcode = '22023';
  end if;
  return jsonb_build_object('contract', 'data_entry_performance_feed/1', 'from', p_from, 'to', p_to, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('member_id', m.id, 'name', coalesce(e.full_name_bn, e.full_name), 'level', m.level, 'hub_id', d.hub_id, 'date', d.day,
      'attendance', (select a.state from private.data_entry_attendance a where a.hub_id = d.hub_id and a.work_date = d.day and a.member_id = m.id),
      'reports', jsonb_build_object('submitted', (select count(*) from private.data_entry_shift_reports r where r.hub_id = d.hub_id and r.work_date = d.day and r.member_id = m.id),
        'verified', (select count(*) from private.data_entry_shift_reports r where r.hub_id = d.hub_id and r.work_date = d.day and r.member_id = m.id and r.reviewed_at is not null),
        'returned', (select count(*) from private.data_entry_report_log l where l.hub_id = d.hub_id and l.work_date = d.day and l.member_id = m.id and l.event = 'returned'),
        'entries', (select o.attempted from private.data_entry_target_observations o where o.hub_id = d.hub_id and o.work_date = d.day and o.member_id = m.id),
        'verified_entries', (select o.correct from private.data_entry_target_observations o where o.hub_id = d.hub_id and o.work_date = d.day and o.member_id = m.id)),
      'duties', jsonb_build_object(
        'assigned', (select count(*) from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id and i.status <> 'cancelled'),
        'verified', (select count(*) from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id and i.status = 'verified'),
        'returned', (select coalesce(sum(i.return_count), 0) from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id),
        'not_done', (select count(*) from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id and i.status in ('open','returned')),
        'late', (select count(*) from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id and i.due_at is not null
                 and ((i.submitted_at is not null and i.submitted_at > i.due_at) or (i.submitted_at is null and i.status in ('open','returned') and i.due_at < private.data_entry_shift_now()))),
        'impact_verified', (select coalesce(sum(case i.impact when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end), 0)
                 from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id and i.status = 'verified'),
        'impact_missed', (select coalesce(sum(case i.impact when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end), 0)
                 from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id and i.status in ('open','returned'))),
      'allocation', (select jsonb_build_object('entitled', a.entitled, 'completed', a.completed, 'excess', a.excess, 'shortfall_by_others', a.shortfall_by_others,
          'protected', a.shortfall_by_others > 0, 'rule_break', a.rule_break, 'approved_extra', a.approved_extra)
        from private.data_entry_alloc a where a.hub_id = d.hub_id and a.work_date = d.day and a.member_id = m.id),
      'transfers', jsonb_build_object(
        'in', (select coalesce(sum(t.parcels), 0) from private.data_entry_transfers t where t.hub_id = d.hub_id and t.work_date = d.day and t.to_member = m.id and t.status = 'approved'),
        'out', (select coalesce(sum(t.parcels), 0) from private.data_entry_transfers t where t.hub_id = d.hub_id and t.work_date = d.day and t.from_member = m.id and t.status = 'approved')))
      order by d.day, e.full_name, m.id)
    from public.data_entry_team_members m join public.employees e on e.id = m.employee_id
    cross join lateral (select h.id as hub_id, (p_from + g.n) as day from public.hubs h cross join generate_series(0, p_to - p_from) g(n)
      where h.zone_id = p_zone and (m.primary_hub_id = h.id or exists (select 1 from public.data_entry_hub_assignments x where x.team_member_id = m.id and x.hub_id = h.id and x.is_active))) d
    where m.zone_id = p_zone and (exists (select 1 from private.data_entry_attendance a where a.hub_id = d.hub_id and a.work_date = d.day and a.member_id = m.id)
      or exists (select 1 from private.data_entry_shift_reports r where r.hub_id = d.hub_id and r.work_date = d.day and r.member_id = m.id)
      or exists (select 1 from private.data_entry_duty_items i where i.hub_id = d.hub_id and i.work_date = d.day and i.member_id = m.id)
      or exists (select 1 from private.data_entry_alloc a where a.hub_id = d.hub_id and a.work_date = d.day and a.member_id = m.id))), '[]'::jsonb));
end $$;

revoke all on function public.data_entry_smart_mode_set(uuid,boolean), public.data_entry_forecast_set(uuid,text,date,integer,integer,text),
  public.data_entry_forecast_get(uuid,date), public.data_entry_pickup_update(uuid,date,integer,integer,integer,text),
  public.data_entry_pickup_verify(uuid,date), public.data_entry_alloc_view(uuid,date), public.data_entry_alloc_history(uuid,date,uuid),
  public.data_entry_alloc_override(uuid,date,uuid,integer,text), public.data_entry_transfer_request(uuid,date,text,uuid,uuid,integer,text),
  public.data_entry_transfer_decide(uuid,text,text), public.data_entry_transfer_list(uuid,date), public.data_entry_queue_list(uuid,text),
  public.data_entry_queue_resolve(uuid,text,text), public.data_entry_duty_save(uuid,uuid,jsonb), public.data_entry_duty_list(uuid),
  public.data_entry_duty_board(uuid,date), public.data_entry_duty_mine(), public.data_entry_duty_submit(uuid,text,text),
  public.data_entry_duty_decide(uuid,text,text), public.data_entry_duty_cancel(uuid,text), public.data_entry_report_plan_get(uuid),
  public.data_entry_report_plan_save(uuid,jsonb), public.data_entry_report_plan_day(uuid,date,integer,time,text),
  public.data_entry_report_request(uuid,text), public.data_entry_report_return(uuid,date,uuid,integer,text), public.data_entry_ops_mine(),
  public.data_entry_live_overview(uuid,date), public.data_entry_performance_feed(uuid,date,date) from public, anon;
grant execute on function public.data_entry_smart_mode_set(uuid,boolean), public.data_entry_forecast_set(uuid,text,date,integer,integer,text),
  public.data_entry_forecast_get(uuid,date), public.data_entry_pickup_update(uuid,date,integer,integer,integer,text),
  public.data_entry_pickup_verify(uuid,date), public.data_entry_alloc_view(uuid,date), public.data_entry_alloc_history(uuid,date,uuid),
  public.data_entry_alloc_override(uuid,date,uuid,integer,text), public.data_entry_transfer_request(uuid,date,text,uuid,uuid,integer,text),
  public.data_entry_transfer_decide(uuid,text,text), public.data_entry_transfer_list(uuid,date), public.data_entry_queue_list(uuid,text),
  public.data_entry_queue_resolve(uuid,text,text), public.data_entry_duty_save(uuid,uuid,jsonb), public.data_entry_duty_list(uuid),
  public.data_entry_duty_board(uuid,date), public.data_entry_duty_mine(), public.data_entry_duty_submit(uuid,text,text),
  public.data_entry_duty_decide(uuid,text,text), public.data_entry_duty_cancel(uuid,text), public.data_entry_report_plan_get(uuid),
  public.data_entry_report_plan_save(uuid,jsonb), public.data_entry_report_plan_day(uuid,date,integer,time,text),
  public.data_entry_report_request(uuid,text), public.data_entry_report_return(uuid,date,uuid,integer,text), public.data_entry_ops_mine(),
  public.data_entry_live_overview(uuid,date), public.data_entry_performance_feed(uuid,date,date) to authenticated;


-- ---------------------------------------------------------------------------------------------------------
-- 13. Engine: Part 01 function bodies with the Part 02 changes (everything else is unchanged)
-- ---------------------------------------------------------------------------------------------------------

-- Report times of the running shift for the timeline: opened rounds as they happened, then the rounds still to come.
create function private.data_entry_timing_points(p_hub uuid, p_day date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  offs integer[] := private.data_entry_plan_offsets(p_hub, p_day);
  starts timestamp := private.data_entry_shift_start(p_hub, p_day);
  res jsonb := '[]'::jsonb;
  r record;
  seen integer := 0;
  last_slot integer := 0;
  k integer;
begin
  for r in select x.slot, x.kind, x.opens_at, x.reason from private.data_entry_report_rounds x where x.hub_id = p_hub and x.work_date = p_day order by x.slot loop
    if r.kind = 'scheduled' then seen := seen + 1; end if;
    last_slot := r.slot;
    res := res || jsonb_build_array(jsonb_build_object('slot', r.slot, 'kind', r.kind,
      'minute', floor(extract(epoch from r.opens_at - (starts at time zone 'Asia/Dhaka')) / 60)::integer, 'at', r.opens_at,
      'final', r.kind = 'scheduled' and seen = cardinality(offs), 'reason', r.reason));
  end loop;
  for k in seen + 1 .. cardinality(offs) loop
    last_slot := last_slot + 1;
    res := res || jsonb_build_array(jsonb_build_object('slot', last_slot, 'kind', 'scheduled', 'minute', offs[k],
      'at', (starts + offs[k] * interval '1 minute') at time zone 'Asia/Dhaka', 'final', k = cardinality(offs), 'reason', ''));
  end loop;
  return res;
end $$;
revoke execute on function private.data_entry_timing_points(uuid, date) from public, anon, authenticated;

create or replace function private.data_entry_target_refresh(p_hub uuid, p_day date, p_trigger text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  next_snapshot jsonb;
  previous jsonb;
  explanation text;
begin
  if not exists (select 1 from private.data_entry_target_hubs where hub_id = p_hub and enabled) then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_hub::text || '/' || p_day::text, 0));
  next_snapshot := private.data_entry_target_snapshot(p_hub, p_day);
  select snapshot into previous from private.data_entry_target_runs where hub_id = p_hub and work_date = p_day order by id desc limit 1;
  if next_snapshot is not distinct from previous then return false; end if;
  explanation := case
    when previous is null then 'first_calculation'
    when p_trigger <> 'schedule' then p_trigger
    when (next_snapshot->'actual_pickups', next_snapshot->'actual_merchants', next_snapshot->'complex_parcels')
      is distinct from (previous->'actual_pickups', previous->'actual_merchants', previous->'complex_parcels') then 'verified_pickup_changed'
    when next_snapshot->'forecast_days' is distinct from previous->'forecast_days' then 'verified_history_changed'
    else 'attendance_capacity_or_roster_changed'
  end;
  insert into private.data_entry_target_runs (hub_id, work_date, reason, snapshot)
  values (p_hub, p_day, explanation, next_snapshot);
  -- DE-S02: a changed snapshot re-balances the day's allocation ledger (Smart Pickup hubs only); never blocks the refresh
  begin
    perform private.data_entry_balance(p_hub, p_day, explanation, next_snapshot);
  exception when others then
    insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message)
    values ('balance', p_hub, p_day, sqlstate, sqlerrm);
    raise warning 'Data Entry balancing for hub % failed [%]', p_hub, sqlstate;
  end;
  return true;
end $$;

create or replace function private.data_entry_target_tick()
returns integer
language plpgsql security definer set search_path to '' as $function$
declare hub record; changes integer := 0;
begin
  if not pg_try_advisory_xact_lock(7324598471) then
    return 0;
  end if;
  begin
    perform private.data_entry_open_shifts();
  exception when others then
    insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message)
    values ('shift_open', null, null, sqlstate, sqlerrm);
  end;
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
    -- DE-S02: duties, report rounds, extra-report triggers, reminders (each step isolated inside)
    perform private.data_entry_ops_tick(hub.hub_id, hub.day);
  end loop;
  return changes;
end $function$;

create or replace function private.data_entry_target_snapshot(p_hub uuid, p_day date)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  with mode as (
    select coalesce(
      (select distribution_mode from private.data_entry_target_hubs where hub_id = p_hub),
      'smart'
    ) as distribution_mode
  ), smart as (
    -- DE-S02: a Smart Pickup hub reads its own forecast and real total (never the pickup register)
    select private.data_entry_smart_on(p_hub, p_day) as is_on
  ), own_fc as (
    select case when (select is_on from smart) then private.data_entry_forecast_calc(p_hub, p_day) end as j
  ), pickup_days as (
    select d.day, coalesce(a.parcels, b.parcels) as parcels,
           case when a.parcels is not null then a.merchants else b.merchants end as merchants,
           case when a.parcels is not null then 'approved_pickup' when b.parcels is not null then 'opening_history' end as source,
           least(coalesce(a.parcels,b.parcels,0),coalesce(cx.complex_parcels,0)) as complexity
    from generate_series(1, 7) as lookback(days)
    cross join lateral (select p_day - lookback.days as day) d
    left join lateral (
      select sum(c.parcel_count) as parcels, count(distinct c.merchant_id) as merchants from public.pickup_consolidations c
      where c.hub_id = p_hub and c.pickup_date = d.day and c.voided_at is null and not (select is_on from smart)
    ) a on true
    left join private.data_entry_seed_pickups b on b.hub_id = p_hub and b.work_date = d.day and not (select is_on from smart)
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = d.day
  ), forecast as (
    select case when (select is_on from smart) then (select (j->>'parcels')::bigint from own_fc) else round(avg(parcels))::bigint end as parcels,
           case when (select is_on from smart) then (select (j->>'samples')::bigint from own_fc) else count(parcels) end as samples,
           case when (select is_on from smart) then (select (j->>'points')::numeric from own_fc)
                when count(merchants) = count(parcels) then avg(parcels + 5 * merchants + 2 * complexity) end as points,
           case when (select is_on from smart) then (select j->'days' from own_fc)
                else jsonb_agg(jsonb_build_object('date', day, 'verified_parcels', parcels, 'merchants', merchants, 'source', source) order by day) end as days,
           (select j->>'source' from own_fc) as source, (select j->>'reason' from own_fc) as reason
    from pickup_days
  ), current_pickup as (
    -- DE-S01: a volume entered in Data Entry (Zonal Manager or Head) is used before the pickup register.
    -- DE-S02: in a Smart Pickup hub only Data Entry's own real total counts.
    select case when (select is_on from smart) then act.parcels else coalesce(own.parcels, reg.parcels) end as parcels,
           case when (select is_on from smart) then act.merchants when own.parcels is not null then own.merchants else reg.merchants end as merchants,
           case when (select is_on from smart) then (case when act.parcels is not null then 1 else 0 end)
                when own.parcels is not null then 1 else reg.observed_rows end as observed_rows
    from (select sum(parcel_count) filter (where voided_at is null) as parcels,
                 count(distinct merchant_id) filter (where voided_at is null) as merchants,
                 count(*) as observed_rows
          from public.pickup_consolidations
          where hub_id = p_hub and pickup_date = p_day and not (select is_on from smart)) reg
    left join private.data_entry_seed_pickups own
      on own.hub_id = p_hub and own.work_date = p_day and own.merchants is not null and not (select is_on from smart)
    left join private.data_entry_pickup_actuals act
      on act.hub_id = p_hub and act.work_date = p_day and (select is_on from smart)
  ), observed_work as (
    select member_id, hub_id,
           greatest(coalesce(max(correct) filter (where source = 0), 0), coalesce((array_agg(correct order by source desc) filter (where source > 0))[1], 0)) as completed,
           greatest(coalesce(max(entry_minutes) filter (where source = 0), 0), coalesce((array_agg(entry_minutes order by source desc) filter (where source > 0 and entry_minutes is not null))[1], 0)) as elapsed
    from (
      select o.member_id, o.hub_id, o.correct, o.entry_minutes, 0 as source
      from private.data_entry_target_observations o where o.work_date = p_day
      union all
      select r.member_id, r.hub_id, r.correct, r.entry_minutes, r.slot
      from private.data_entry_shift_reports r where r.work_date = p_day and r.reviewed_at is not null
    ) work
    group by member_id, hub_id
  ), rates as (
    select t.member_id, t.employee_id, t.hub_id as attendance_hub, eff.working_minutes, eff.break_minutes,
           eff.initial_parcels_per_hour, eff.initial_points_per_hour,
           tm.level as member_level, ind.is_on as independent, own.source as attendance_source, own.marked_at as attendance_at,
           past.parcel_days, past.parcel_minutes, past.point_days, past.point_minutes,
           past.parcel_rate, past.point_rate, past.accuracy,
           day.attendance, coalesce(done.completed, 0) as completed, limit_cfg.maximum,
           duties.duty_detail, duties.duty_minutes, duties.assigned_duty_minutes, duties.spent_minutes, active_hubs.count as hub_count,
           case when (select is_on from smart) and (coalesce(r.custom, false) or lt.zone_id is not null) then 1.0   -- DE-S02: the Basic Target already carries the level benefit; count it once
           else coalesce((
             select dr.target_multiplier_pct / 100.0
             from public.data_entry_team_members m
             join public.data_entry_ranks dr on dr.id = m.rank_id
             where m.id = t.member_id and dr.is_active
           ), 1.0) end as rank_multiplier
    from private.data_entry_target_team(p_hub) t
    left join private.data_entry_target_rules r using (member_id)
    left join public.data_entry_team_members tm on tm.id = t.member_id
    left join private.data_entry_level_targets lt on lt.zone_id = t.zone_id and lt.level = tm.level
    -- DE-S01 Basic Target: a pinned person rule wins; otherwise the level default; otherwise the stored rule.
    cross join lateral (select
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.working_minutes else lt.working_minutes end as working_minutes,
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.break_minutes else lt.break_minutes end as break_minutes,
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.initial_parcels_per_hour else lt.initial_parcels_per_hour end as initial_parcels_per_hour,
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.initial_points_per_hour else lt.initial_points_per_hour end as initial_points_per_hour) eff
    cross join lateral (select private.data_entry_independent_on(p_hub, p_day) as is_on) ind
    left join lateral (
      select a.state, a.source, a.marked_at from private.data_entry_attendance a
      where ind.is_on and a.hub_id = p_hub and a.work_date = p_day and a.member_id = t.member_id
        and (a.source <> 'self' or a.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, a.marked_at))
    ) own on true
    left join observed_work done on done.member_id = t.member_id and done.hub_id = p_hub
    left join private.data_entry_target_limits limit_cfg
      on limit_cfg.member_id = t.member_id and limit_cfg.hub_id = p_hub and limit_cfg.work_date = p_day
    left join private.data_entry_shift_availability evening
      on evening.hub_id = p_hub and evening.work_date = p_day and evening.member_id = t.member_id
    left join public.attendance_records ar on ar.employee_id = t.employee_id and ar.work_date = p_day
      -- DE-UI-03: a present/late/half-day record entered before the hub's office start does not count
      and (ar.status not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, ar.updated_at))
      and not ind.is_on
    left join lateral (
      select l.state from public.wf_morning_subs s join public.wf_morning_lines l on l.sub_id = s.id
      where s.hub_id = t.hub_id and s.work_date = p_day and s.status = 'submitted' and l.employee_id = t.employee_id
        and (l.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, s.submitted_at))
        and not ind.is_on
    ) am on true
    -- Online self-mark counts without manager approval while it is waiting. A mark the manager
    -- turned down never counts, and an approved mark counts as the manager decided it
    -- (decided_as), not as the staff member first tapped (kind).
    left join lateral (
      select y.state from (
        select case when x.status = 'approved' then coalesce(x.decided_as, x.kind) else x.kind end as state, x.marked_at
        from public.attendance_self_marks x
        where x.employee_id = t.employee_id and x.work_date = p_day and x.status <> 'rejected'
        order by x.marked_at desc limit 1) y
      where (y.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, y.marked_at))
        and not ind.is_on
    ) sm on true
    -- NEW: any submitted shift report ⇒ present (owner directive — report jomar sathe presence nishchit)
    left join lateral (
      select 1 as hit
      from private.data_entry_shift_reports r2
      where r2.member_id = t.member_id and r2.work_date = p_day and r2.submitted_at is not null
      limit 1
    ) rpt on true
    cross join lateral (
      select case when ind.is_on and own.state = 'leave' then 'leave'
                  when not ind.is_on and private.wf_leave_on(t.employee_id, p_day) is not null then 'leave'
                  when evening.state is not null then evening.state
                  when ind.is_on then coalesce(own.state, case when rpt.hit is not null then 'present' else 'pending' end)
                  when am.state is not null and am.state <> 'unknown' then am.state
                  when ar.status is not null then ar.status   -- the register is a manager decision: it beats unapproved evidence
                  when sm.state is not null then sm.state
                  when rpt.hit is not null then 'present'
                  else 'pending' end as attendance
    ) day
    cross join lateral (
      select count(*) as count
      from private.data_entry_target_hubs cfg
      join public.hubs h on h.id = cfg.hub_id and h.zone_id = t.zone_id and h.status = 'active' and h.archived_at is null
      join public.data_entry_team_members m on m.id = t.member_id
      where cfg.enabled and (m.primary_hub_id = cfg.hub_id or exists (
        select 1 from public.data_entry_hub_assignments a where a.team_member_id = m.id and a.hub_id = cfg.hub_id and a.is_active))
    ) active_hubs
    cross join lateral (
      select coalesce(sum(senior_minutes::bigint + loading_minutes + big_parcel_minutes + training_minutes + other_minutes), 0) as duty_minutes,
             coalesce((select sum(ow.elapsed) from observed_work ow where ow.member_id = t.member_id), 0) as spent_minutes,
             coalesce((select sum(d.minutes) from private.data_entry_extra_duties d where d.member_id = t.member_id
               and d.work_date = p_day and d.kind <> 'extra_entry'), 0)
             + coalesce((select sum(i.minutes) from private.data_entry_duty_items i where i.member_id = t.member_id
               and i.work_date = p_day and i.status <> 'cancelled'), 0) as assigned_duty_minutes,
             jsonb_build_object('senior', coalesce(sum(senior_minutes), 0), 'loading', coalesce(sum(loading_minutes), 0),
               'big_parcel', coalesce(sum(big_parcel_minutes), 0), 'training', coalesce(sum(training_minutes), 0),
               'other', coalesce(sum(other_minutes), 0)) as duty_detail
      from private.data_entry_target_observations o where o.member_id = t.member_id and o.work_date = p_day
    ) duties
    cross join lateral (
      select count(distinct work_date) as parcel_days, coalesce(sum(entry_minutes), 0) as parcel_minutes,
             count(distinct work_date) filter (where merchants is not null) as point_days,
             coalesce(sum(entry_minutes) filter (where merchants is not null), 0) as point_minutes,
             round(60 * sum(correct)::numeric / nullif(sum(entry_minutes), 0), 4) as parcel_rate,
             round(60 * sum((attempted + 5 * merchants + 2 * coalesce(complex,0)) * correct::numeric / nullif(attempted, 0))
                / nullif(sum(entry_minutes) filter (where merchants is not null), 0), 4) as point_rate,
             round(100 * sum(correct)::numeric / nullif(sum(attempted), 0), 2) as accuracy
      from private.data_entry_target_observations o
      where o.member_id = t.member_id and o.work_date between p_day - 28 and p_day - 1 and o.entry_minutes > 0
    ) past
  ), timings as (
    select *,
      case when attendance = 'half_day' then floor(working_minutes / 2.0) else working_minutes end as effective_shift,
      case when parcel_days >= 3 and parcel_minutes >= 180 then parcel_rate else initial_parcels_per_hour end as applied_parcel_rate,
      case when point_days >= 3 and point_minutes >= 180 then point_rate else initial_points_per_hour end as applied_point_rate
    from rates
  ), capacity as (
    select *,
      -- Confirmed minutes: only attendance that is present, late or half day. They drive the ACTUAL split.
      case when attendance in ('present','late','half_day') and effective_shift is not null then
        greatest(0, effective_shift - break_minutes - duty_minutes - assigned_duty_minutes) else 0 end as entry_minutes,
      -- DE-02: planned minutes also count a worker whose attendance is not recorded yet ('pending'). The FORECAST
      -- plan expects them to work; only absent, leave and off days (holiday, weekly off) are left out. Without this
      -- every worker is 0 until the first attendance evidence arrives and the whole hub shows a zero target.
      case when attendance in ('present','late','half_day','pending') and effective_shift is not null then
        greatest(0, effective_shift - break_minutes - duty_minutes - assigned_duty_minutes) else 0 end as planned_minutes
    from timings
  ), weights as (
    select c.*,
      least(coalesce((planned_minutes / nullif(hub_count, 0))
        * case when f.points is not null then applied_point_rate else applied_parcel_rate end / 60, 0),
        maximum * coalesce(f.points / nullif(f.parcels,0), 1)) as forecast_capacity,
      least(coalesce((greatest(0, entry_minutes - spent_minutes) / nullif(hub_count, 0)) * applied_point_rate / 60, 0),
        greatest(0, maximum - completed) * (cp.parcels + 5 * cp.merchants + 2 * least(cp.parcels,coalesce(cx.complex_parcels,0))) / nullif(cp.parcels,0))
            as capped_actual_capacity,
      coalesce((greatest(0, entry_minutes - spent_minutes) / nullif(hub_count, 0)) * applied_point_rate / 60, 0) as raw_actual_capacity
    from capacity c cross join forecast f cross join current_pickup cp
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = p_day
  ), sums as (
    select coalesce((select sum(completed) from weights), 0) as active_completed,
      coalesce((select sum(o.completed) from observed_work o where o.hub_id = p_hub), 0) as completed,
      coalesce((select count(*) from weights where forecast_capacity > 0), 0) as eligible_count
  ), actual as (
    select case when cp.observed_rows > 0 then coalesce(cp.parcels, 0) end as parcels, cp.merchants,
      least(coalesce(cp.parcels, 0), coalesce(cx.complex_parcels, 0)) as complex,
      cx.complex_parcels is not null as complexity_known,
      sums.completed, sums.active_completed
    from current_pickup cp cross join sums
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = p_day
  ), supply as (
    select a.*, greatest(0, a.parcels - a.completed) as outstanding,
      a.parcels + 5 * a.merchants + 2 * a.complex as points from actual a
  ), fair as (
    select case when s.eligible_count > 0 then coalesce(f.parcels, 0)::numeric / s.eligible_count end as fair_share_parcels
    from sums s cross join forecast f
  ), splits as (
    select f.*, s.parcels as actual_parcels, s.merchants, s.complex, s.complexity_known,
      s.completed, s.active_completed, s.points as actual_points, s.outstanding,
      m.distribution_mode,
      -- Equal mode: every eligible worker weighs 1, so the work-unit total must be the number of eligible
      -- workers (not hub Work Points). Otherwise assignable = parcels * N / points, which is almost nothing.
      private.data_entry_target_split(coalesce(f.parcels, 0),
        case m.distribution_mode when 'equal' then (select count(*) from weights where forecast_capacity > 0)
          else coalesce(f.points, f.parcels, 0) end, coalesce((
        select jsonb_agg(jsonb_build_object('member', member_id, 'capacity',
          case m.distribution_mode when 'equal' then case when forecast_capacity > 0 then 1 else 0 end
          else forecast_capacity * rank_multiplier end
        )) from weights), '[]'::jsonb)) as plan,
      private.data_entry_target_split(s.outstanding,
        case m.distribution_mode when 'equal'
          then (select count(*) from weights where (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) > 0)
          else s.points * s.outstanding / nullif(s.parcels, 0) end, coalesce((
        select jsonb_agg(jsonb_build_object('member', member_id, 'capacity',
          case m.distribution_mode when 'equal'
            then case when (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) > 0 then 1 else 0 end
          else (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) * rank_multiplier end
        )) from weights), '[]'::jsonb)) as actual
    from forecast f cross join supply s cross join mode m
  )
  select jsonb_build_object(
    'rule', 'smart_or_equal_v2', 'forecast_days', s.days, 'forecast_sample_days', s.samples, 'forecast_pickups', s.parcels,
    'forecast_work_points', s.points,
    'actual_pickups', s.actual_parcels, 'actual_merchants', s.merchants,
    'complex_parcels', case when s.complexity_known then s.complex end,
    'actual_work_points', case when s.actual_parcels is not null then s.actual_points end, 'verified_completed', s.completed,
    'completed_outside_roster', s.completed - s.active_completed,
    'distribution_mode', s.distribution_mode,
    'fair_equal_share_parcels', round((select fair_share_parcels from fair), 4),
    'forecast_summary', s.plan - 'workers',
    'actual_summary', case when s.actual_parcels is not null then s.actual - 'workers' end,
    'workers', coalesce((select jsonb_object_agg(w.member_id::text, jsonb_build_object(
      'attendance', attendance, 'attendance_source', attendance_source, 'attendance_at', attendance_at,
      'level', member_level, 'independent', independent, 'working_minutes', effective_shift, 'break_minutes', break_minutes,
      'duty_minutes', duty_minutes + assigned_duty_minutes, 'assigned_duty_minutes', assigned_duty_minutes, 'daily_limit', maximum, 'duty_detail', duty_detail, 'entry_minutes', entry_minutes,
      'planned_minutes', planned_minutes, 'attendance_confirmed', attendance in ('present','late','half_day'),
      'forecast_hub_minutes', planned_minutes / nullif(hub_count, 0),
      'remaining_hub_minutes', greatest(0, entry_minutes - spent_minutes) / nullif(hub_count, 0),
      'worked_minutes', spent_minutes, 'hub_count', hub_count, 'prior_accuracy_pct', accuracy,
      'parcel_sample_days', parcel_days, 'parcel_sample_minutes', parcel_minutes,
      'point_sample_days', point_days, 'point_sample_minutes', point_minutes,
      'parcel_rate', applied_parcel_rate, 'point_rate', applied_point_rate,
      'parcel_rate_source', case when parcel_days >= 3 and parcel_minutes >= 180 then 'verified' when initial_parcels_per_hour is not null then 'approved_initial' else 'missing' end,
      'point_rate_source', case when point_days >= 3 and point_minutes >= 180 then 'verified' when initial_points_per_hour is not null then 'approved_initial' else 'missing' end,
      'rank_multiplier_pct', round(rank_multiplier * 100, 2),
      'effective_forecast_capacity', round(forecast_capacity * rank_multiplier, 4),
      'distribution_mode', s.distribution_mode,
      'under_assigned',
        case when (select fair_share_parcels from fair) is not null
                  and ((s.plan->'workers')->w.member_id::text->'parcels')::numeric
                      < (select fair_share_parcels from fair) - 1
             then true else false end,
      'protected_from_negative_eval',
        case when ((select fair_share_parcels from fair) is not null
                   and ((s.plan->'workers')->w.member_id::text->'parcels')::numeric
                       < (select fair_share_parcels from fair) - 1)
                 or (s.actual_parcels is not null
                     and ((s.actual->'workers')->w.member_id::text->'parcels')::numeric > 0
                     and w.completed >= ((s.actual->'workers')->w.member_id::text->'parcels')::numeric)
             then true else false end,
      'forecast', case when s.parcels is not null then (s.plan->'workers')->w.member_id::text end,
      'actual_remaining', case when s.actual_parcels is not null then (s.actual->'workers')->w.member_id::text end,
      'completed', w.completed
    )) from weights w), '{}'::jsonb)
  ) || case when (select is_on from smart) then jsonb_build_object('smart', true, 'forecast_source', s.source, 'forecast_reason', s.reason)
            else '{}'::jsonb end
  from splits s
$function$;

create or replace function public.data_entry_shift_action(p_hub uuid,p_day date,p_action text,p_values jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  self uuid := private.data_entry_my_member(p_hub);
  target uuid := (p_values->>'member_id')::uuid;
  owner boolean := private.data_entry_is_zone_owner(p_hub);
  slot_no integer := (p_values->>'slot')::integer;
  amount integer := (p_values->>'attempted')::integer;
  duration integer := (p_values->>'entry_minutes')::integer;
  verified_count integer := (p_values->>'correct')::integer;
  duty_kind text := p_values->>'kind';
  item uuid := (p_values->>'id')::uuid;
  note_value text := coalesce(btrim(p_values->>'note'),'');
  actor uuid := auth.uid();
  day_window record;
  work_report private.data_entry_shift_reports%rowtype;
  duty private.data_entry_extra_duties%rowtype;
  new_state text := p_values->>'state';
  late_grace integer;
  head_count integer;
  head_employee uuid := (p_values->>'employee_id')::uuid;
  volume_parcels integer := (p_values->>'parcels')::integer;
  volume_merchants integer := (p_values->>'merchants')::integer;
  mode_on boolean;
begin
  select * into day_window from private.data_entry_shift_window(p_hub,private.data_entry_shift_now());
  if actor is null or p_day is null or p_day not between private.wf_today()-90 and private.wf_today() then
    raise exception 'Sign in and choose a valid shift date' using errcode = '42501';
  end if;

  if p_action = 'report' then
    -- DE-S02: one report per person and round; the same figures again are accepted once, changed figures correct an
    -- unverified report; minutes and the note are optional
    perform private.data_entry_report_save(p_hub,p_day,self,slot_no,amount,(p_values->>'merchants')::integer,duration,note_value,actor);
    return;
  end if;

  -- DE-S01: a worker gives own attendance. Present up to the hub's grace after the shift start, late after it.
  if p_action = 'attend' then
    if self is null then raise exception 'Team membership is required' using errcode = '42501'; end if;
    if not private.data_entry_independent(p_hub) then
      raise exception 'This hub still uses the general attendance register' using errcode = '22023';
    end if;
    if p_day <> day_window.day then
      raise exception 'Attendance can be given only for the current shift' using errcode = '22023';
    end if;
    perform 1 from public.data_entry_team_members where id=self for update;
    if exists (select 1 from private.data_entry_attendance a where a.hub_id=p_hub and a.work_date=p_day and a.member_id=self and a.source='self') then
      return;
    end if;
    if exists (select 1 from private.data_entry_attendance a where a.hub_id=p_hub and a.work_date=p_day and a.member_id=self and a.source in ('head','zonal')) then
      raise exception 'Attendance was already decided by a manager' using errcode = '22023';
    end if;
    if not private.data_entry_can_attend(p_hub,self,private.data_entry_shift_now()) then
      raise exception 'Attendance is not open for this shift yet' using errcode = '42501';
    end if;
    perform private.data_entry_ensure_shift(p_hub,'first_action');
    select coalesce((select s.late_grace_minutes from private.data_entry_shift_settings s where s.hub_id=p_hub),15) into late_grace;
    insert into private.data_entry_attendance(hub_id,work_date,member_id,state,source,marked_by)
    values (p_hub,p_day,self,case when day_window.elapsed <= late_grace then 'present' else 'late' end,'self',actor)
    on conflict (hub_id,work_date,member_id) do update set state=excluded.state, source='self',
      marked_at=clock_timestamp(), marked_by=actor, note=''
      where private.data_entry_attendance.source='legacy';
    return;
  end if;

  -- DE-S01: a Head (own hub) or the Zonal Manager decides a worker's attendance. A Head never decides their own,
  -- and never overrides a Zonal Manager decision.
  if p_action = 'mark_attendance' then
    if not private.data_entry_owner_or_head(p_hub,'read') then
      raise exception 'Permission to record attendance is required' using errcode = '42501';
    end if;
    if not private.data_entry_independent(p_hub) then
      raise exception 'This hub still uses the general attendance register' using errcode = '22023';
    end if;
    if p_day <> day_window.day or target is null or new_state is null
       or new_state not in ('present','late','half_day','absent','leave','off')
       or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target) then
      raise exception 'Choose a worker of this hub, a valid state and the current shift' using errcode = '22023';
    end if;
    if self is not null and self=target and not owner then
      raise exception 'Give your own attendance with the attendance button' using errcode = '42501';
    end if;
    perform 1 from public.data_entry_team_members where id=target for update;
    insert into private.data_entry_attendance(hub_id,work_date,member_id,state,source,marked_by,note)
    values (p_hub,p_day,target,new_state,case when owner then 'zonal' else 'head' end,actor,left(note_value,250))
    on conflict (hub_id,work_date,member_id) do update set state=excluded.state, source=excluded.source,
      marked_at=clock_timestamp(), marked_by=actor, note=excluded.note
      where owner or private.data_entry_attendance.source <> 'zonal';
    if not found then
      raise exception 'The Zonal Manager already decided this attendance' using errcode = '42501';
    end if;
    return;
  end if;

  -- DE-S01: own volume (parcels, merchants) entered by the Zonal Manager or a Head; used before the pickup register.
  if p_action = 'volume' then
    if not private.data_entry_owner_or_head(p_hub,'read') then
      raise exception 'Permission to enter the volume is required' using errcode = '42501';
    end if;
    if p_day not between day_window.day-7 and day_window.day or volume_parcels is null or volume_merchants is null
       or volume_parcels not between 0 and 1000000 or volume_merchants not between 0 and volume_parcels then
      raise exception 'Enter parcels and merchants for today or the last seven days' using errcode = '22023';
    end if;
    if private.data_entry_smart_on(p_hub,p_day) then
      -- DE-S02: a Smart Pickup hub keeps one real total with revision, verification and history
      perform private.data_entry_pickup_apply(p_hub,p_day,volume_parcels,volume_merchants,null,note_value,actor,'volume');
      if p_day = day_window.day then perform private.data_entry_balance(p_hub,day_window.day,'volume_entered',null,actor); end if;
      return;
    end if;
    insert into private.data_entry_seed_pickups values (p_hub,p_day,volume_parcels,volume_merchants,actor)
    on conflict (hub_id,work_date) do update set parcels=excluded.parcels,merchants=excluded.merchants,approved_by=excluded.approved_by;
    perform private.data_entry_target_refresh(p_hub,day_window.day,'volume_entered');
    return;
  end if;

  if p_action = 'peer' then
    if self is null or target is null or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target)
      or p_day <> day_window.day
    then raise exception 'Select a colleague in your own hub and shift' using errcode = '42501'; end if;
    insert into private.data_entry_peer_updates(hub_id,work_date,reporter_id,subject_id,kind,note)
    values (p_hub,p_day,self,target,duty_kind,note_value);
    return;
  end if;

  if p_action = 'complete_duty' then
    if self is null then raise exception 'Team membership is required' using errcode = '42501'; end if;
    update private.data_entry_extra_duties set completed_at=now() where id=item and hub_id=p_hub and work_date=p_day
      and member_id=self and completed_at is null;
    if not found then raise exception 'Open duty not found' using errcode = '42501'; end if;
    return;
  end if;

  if p_action = 'review' then
    if not private.data_entry_owner_or_head(p_hub,'reports') or (self is not null and self=target) then
      raise exception 'Permission to verify this report is required' using errcode = '42501';
    end if;
    if private.data_entry_member_is_leader(target) and not owner then
      raise exception 'A team leader''s work is verified by the Zonal Manager' using errcode = '42501';
    end if;
    perform 1 from public.data_entry_team_members where id=target for update;
    select * into work_report from private.data_entry_shift_reports where hub_id=p_hub and work_date=p_day and member_id=target and slot=slot_no for update;
    if not found or verified_count is null or verified_count not between 0 and work_report.attempted or work_report.reviewed_at is not null or work_report.returned_at is not null then
      raise exception 'Choose a pending report and enter a valid verified count' using errcode = '22023';
    end if;
    if exists (select 1 from private.data_entry_shift_reports r
      where r.hub_id=p_hub and r.work_date=p_day and r.member_id=target
        and (r.slot < slot_no and r.correct > verified_count or r.slot > slot_no and r.correct < verified_count))
    then raise exception 'Verified entry totals must remain cumulative' using errcode = '22023'; end if;

    if private.data_entry_closing_round(p_hub,p_day,slot_no) then
      if coalesce((select sum(o.entry_minutes) from private.data_entry_target_observations o
        where o.member_id=target and o.work_date=p_day and o.hub_id<>p_hub),0)+coalesce(work_report.entry_minutes,0)>1440 then
        raise exception 'Combined verified minutes exceed one day' using errcode = '22023';
      end if;
      insert into private.data_entry_target_observations(
        member_id,hub_id,work_date,entry_minutes,attempted,correct,merchants,verified_by
      ) values (target,p_hub,p_day,coalesce(work_report.entry_minutes,0),work_report.attempted,verified_count,work_report.merchants,actor)
      on conflict (member_id,hub_id,work_date) do update set entry_minutes=excluded.entry_minutes,
        attempted=excluded.attempted,correct=excluded.correct,merchants=excluded.merchants,
        complex=case when data_entry_target_observations.complex<=excluded.attempted
                     then data_entry_target_observations.complex end,verified_by=excluded.verified_by;
    end if;
    update private.data_entry_shift_reports set correct=verified_count, reviewed_at=now(),reviewed_by=actor
    where hub_id=p_hub and work_date=p_day and member_id=target and slot=slot_no;
    perform private.data_entry_target_refresh(p_hub,day_window.day,'shift_report_verified');
    return;
  end if;

  if p_action in ('assign_duty','approve_duty') then
    if not private.data_entry_owner_or_head(p_hub,'duties') then
      raise exception 'Permission to assign duties is required' using errcode = '42501';
    end if;
    if p_action='approve_duty' then
      update private.data_entry_extra_duties set approved_at=now(), approved_by=actor where id=item and hub_id=p_hub and work_date=p_day
        and completed_at is not null and approved_at is null and (self is null or member_id<>self)
        and (owner or not private.data_entry_member_is_leader(member_id));
      if not found then raise exception 'Completed duty is not available for verification' using errcode = '42501'; end if;
      return;
    end if;
    perform 1 from public.data_entry_team_members where id=target for update;
    if p_day<>day_window.day or not private.data_entry_shift_ready(p_hub,private.data_entry_shift_now())
      or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target)
      or not exists (select 1 from (
          select snapshot->'workers'->target::text worker from private.data_entry_target_runs
          where hub_id=p_hub and work_date=p_day order by id desc limit 1
        ) latest where latest.worker->>'attendance' in ('present','late','half_day') and (
         (owner and coalesce((p_values->>'override')::boolean,false)) or (latest.worker->'actual_remaining'->>'parcels')::integer=0))
    then raise exception 'Choose an available worker with zero remaining quota, or use an explicit Zonal Manager exception' using errcode = '22023'; end if;
    if duration is null or duration>day_window.open_minutes-day_window.elapsed then
      raise exception 'Duty must fit within the time remaining in this shift' using errcode = '22023';
    end if;
    if coalesce((select sum(minutes) from private.data_entry_extra_duties where member_id=target and work_date=p_day and completed_at is null),0)
          + duration > day_window.open_minutes-day_window.elapsed then
      raise exception 'Open duties already use this worker''s remaining time' using errcode = '22023';
    end if;
    insert into private.data_entry_extra_duties(hub_id,member_id,work_date,kind,minutes,note,assigned_by)
    values (p_hub,target,p_day,duty_kind,duration,note_value,actor);
    perform private.data_entry_target_refresh(p_hub,p_day,'extra_duty_assigned');
    return;
  end if;

  if not owner then raise exception 'Zone manager access is required' using errcode = '42501'; end if;
  case p_action
    when 'seed_pickups' then
      if p_day not between day_window.day-7 and day_window.day-1 then
        raise exception 'Opening history accepts the seven days before the operating date' using errcode = '22023';
      end if;
      insert into private.data_entry_seed_pickups values (p_hub,p_day,(p_values->>'parcels')::integer,(p_values->>'merchants')::integer,actor)
      on conflict (hub_id,work_date) do update set parcels=excluded.parcels,merchants=excluded.merchants,approved_by=excluded.approved_by;
    when 'schedule' then
      insert into private.data_entry_shift_settings(hub_id,start_time,open_minutes,first_minute,second_minute,third_minute,pickup_only,late_grace_minutes)
      values (p_hub,(p_values->>'start_time')::time,(p_values->>'open_minutes')::integer,(p_values->>'first_minute')::integer,
        (p_values->>'second_minute')::integer,(p_values->>'third_minute')::integer,(p_values->>'pickup_only')::boolean,
        coalesce((p_values->>'late_grace')::integer,15))
      on conflict (hub_id) do update set start_time=excluded.start_time,open_minutes=excluded.open_minutes,
        first_minute=excluded.first_minute,second_minute=excluded.second_minute,third_minute=excluded.third_minute,pickup_only=excluded.pickup_only,
        late_grace_minutes=coalesce((p_values->>'late_grace')::integer,private.data_entry_shift_settings.late_grace_minutes);
    when 'appoint_head' then
      if not private.data_entry_head_eligible(p_hub,(p_values->>'employee_id')::uuid) then
        raise exception 'Select an eligible Hub Manager or Data Entry employee' using errcode = '22023';
      end if;
      -- DE-S01: one or two responsible workers per hub. The hub row is locked so two appointments cannot both pass.
      perform 1 from public.hubs where id=p_hub for update;
      select count(*) into head_count from private.data_entry_heads where hub_id=p_hub and active and employee_id is distinct from head_employee;
      if head_count >= 2 then
        raise exception 'A hub can have at most two responsible workers' using errcode = '22023';
      end if;
      insert into private.data_entry_heads values (p_hub,head_employee,
        (p_values->>'verify_reports')::boolean,(p_values->>'assign_duties')::boolean,true,actor)
      on conflict (hub_id,employee_id) do update set verify_reports=excluded.verify_reports,
        assign_duties=excluded.assign_duties, active=true,approved_by=excluded.approved_by;
    when 'revoke_head' then
      update private.data_entry_heads set active=false,approved_by=actor
      where hub_id=p_hub and active and (head_employee is null or employee_id=head_employee);
    when 'availability' then
      if p_day<>day_window.day or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target) then
        raise exception 'Choose a worker and the current operating date' using errcode = '22023';
      end if;
      insert into private.data_entry_shift_availability values(p_hub,p_day,target,p_values->>'state',note_value,actor)
      on conflict (hub_id,work_date,member_id) do update set state=excluded.state,note=excluded.note,approved_by=excluded.approved_by;
    when 'limit' then
      if p_day<>day_window.day or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target) then
        raise exception 'Choose a team member and the current operating date' using errcode = '22023';
      end if;
      insert into private.data_entry_target_limits values (p_hub,p_day,target,(p_values->>'maximum')::integer,actor)
      on conflict (hub_id,work_date,member_id) do update set maximum=excluded.maximum,approved_by=excluded.approved_by;
    when 'attendance_mode' then
      mode_on := coalesce((p_values->>'independent')::boolean,false);
      if mode_on and not private.data_entry_independent(p_hub) then
        perform private.data_entry_attendance_adopt(p_hub,day_window.day);
      end if;
      insert into private.data_entry_shift_settings(hub_id,independent_attendance,independent_since)
      values (p_hub,mode_on,case when mode_on then day_window.day end)
      on conflict (hub_id) do update set independent_attendance=excluded.independent_attendance,
        independent_since=case when excluded.independent_attendance and not private.data_entry_shift_settings.independent_attendance
                               then excluded.independent_since else private.data_entry_shift_settings.independent_since end;
    when 'peer_read' then
      update private.data_entry_peer_updates set read_at=now(),read_by=actor where id=item and hub_id=p_hub and read_at is null;
    else raise exception 'Unknown Data Entry action' using errcode = '22023';
  end case;
  if p_action in ('seed_pickups','limit','availability','attendance_mode') then
    perform private.data_entry_target_refresh(p_hub,day_window.day,p_action);
  end if;
end $$;

create or replace function private.data_entry_head_payload(p_hub uuid,p_day date,p_self uuid default null)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'reports', coalesce((select jsonb_agg(jsonb_build_object('member_id',r.member_id,'name',coalesce(e.full_name_bn,e.full_name),
      'slot',r.slot,'attempted',r.attempted,'merchants',r.merchants,'entry_minutes',r.entry_minutes,'note',r.note,
      'submitted_at',r.submitted_at,'correct',r.correct,'reviewed_at',r.reviewed_at,'level',m.level,
      'returned_at',r.returned_at,'return_note',r.return_note,'correction_count',r.correction_count)
      order by r.slot,e.full_name,r.member_id)
      from private.data_entry_shift_reports r join public.data_entry_team_members m on m.id=r.member_id
      join public.employees e on e.id=m.employee_id
      where r.hub_id=p_hub and r.work_date=p_day and (p_self is null or r.member_id=p_self)), '[]'::jsonb),
    'duties', coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'member_id',d.member_id,'name',coalesce(e.full_name_bn,e.full_name),
      'kind',d.kind,'minutes',d.minutes,'note',d.note,'completed_at',d.completed_at,'approved_at',d.approved_at)
      order by d.completed_at nulls first,d.id)
      from private.data_entry_extra_duties d join public.data_entry_team_members m on m.id=d.member_id
      join public.employees e on e.id=m.employee_id
      where d.hub_id=p_hub and d.work_date=p_day and (p_self is null or d.member_id=p_self)), '[]'::jsonb)
  )
$$;

create function private.data_entry_shift_mine_read()
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (
    select m.id as member_id,e.id as employee_id from public.employees e
    left join public.data_entry_team_members m on m.employee_id=e.id and m.is_active and m.zone_id=e.zone_id
    join public.profiles p on p.id=e.profile_id and p.status='active'
    where e.profile_id=auth.uid() and e.status='active' and e.archived_at is null
  ), my_hubs as (
    select m.primary_hub_id as hub_id, me.member_id from me join public.data_entry_team_members m on m.id=me.member_id
    union
    select a.hub_id,me.member_id from me join public.data_entry_hub_assignments a on a.team_member_id=me.member_id and a.is_active
  ), own as (
    select h.id,coalesce(h.name_bn,h.name) as name, w.day,
      private.data_entry_shift_ready(h.id,private.data_entry_shift_now()) as running,
      private.data_entry_independent(h.id) as independent,
      private.data_entry_smart_on(h.id,w.day) as smart,
      private.data_entry_can_attend(h.id,mine.member_id,private.data_entry_shift_now()) as can_attend,
      (select a.source from private.data_entry_attendance a where a.hub_id=h.id and a.work_date=w.day and a.member_id=mine.member_id) as attendance_source,
      (select a.marked_at from private.data_entry_attendance a where a.hub_id=h.id and a.work_date=w.day and a.member_id=mine.member_id) as attendance_at,
      (select s.opened_at from private.data_entry_shifts s where s.hub_id=h.id and s.work_date=w.day) as shift_opened_at,
      (select m.level from public.data_entry_team_members m where m.id=mine.member_id) as level,
      private.data_entry_target_snapshot(h.id,w.day)->'workers'->mine.member_id::text->>'attendance' as attendance,
      (select max(s.attempted) from private.data_entry_shift_reports s where s.hub_id=h.id and s.work_date=w.day and s.member_id=mine.member_id) as last_attempted,
      (select max(s.entry_minutes) from private.data_entry_shift_reports s where s.hub_id=h.id and s.work_date=w.day and s.member_id=mine.member_id) as last_minutes,
      prompts.due_slots[1] as next_slot, coalesce(prompts.due_slots,'{}'::integer[]) as due_slots,
      (select coalesce(jsonb_agg(jsonb_build_object('id',t.member_id,'name',coalesce(e.full_name_bn,e.full_name)) order by e.full_name,t.member_id), '[]'::jsonb)
        from private.data_entry_target_team(h.id) t join public.employees e on e.id=t.employee_id where t.member_id<>mine.member_id) as colleagues,
      private.data_entry_head_payload(h.id,w.day,mine.member_id)->'duties' as duties
    from my_hubs mine join public.hubs h on h.id=mine.hub_id cross join lateral private.data_entry_shift_window(h.id,private.data_entry_shift_now()) w
    cross join lateral (
      select array_agg(s order by s) as due_slots from generate_series(1,12) s
      where private.data_entry_report_due(h.id,w.day,s,private.data_entry_shift_now())
        and not exists (select 1 from private.data_entry_shift_reports r
          where r.hub_id=h.id and r.work_date=w.day and r.member_id=mine.member_id and r.slot=s and r.returned_at is null)
    ) prompts
    where private.data_entry_my_member(h.id)=mine.member_id
  )
  select jsonb_build_object('hubs',coalesce((select jsonb_agg(to_jsonb(own) order by name,id) from own),'[]'::jsonb),
    'heads',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'name',coalesce(h.name_bn,h.name)) order by h.name,h.id)
      from me join private.data_entry_heads d on d.employee_id=me.employee_id and d.active
      join public.hubs h on h.id=d.hub_id where private.data_entry_owner_or_head(h.id,'read')), '[]'::jsonb))
$$;

-- The worker's read opens any report round whose time has come (the tick does it every minute; this is the fallback), then
-- returns exactly what Part 01 returned plus `smart`, any number of due slots, and returned reports to correct.
create or replace function public.data_entry_shift_mine()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare hub uuid;
begin
  for hub in select distinct t.hub_id from public.data_entry_team_members m join public.employees e on e.id = m.employee_id and e.profile_id = auth.uid()
      cross join lateral (select m.primary_hub_id as hub_id union select a.hub_id from public.data_entry_hub_assignments a where a.team_member_id = m.id and a.is_active) t
      where m.is_active and t.hub_id is not null
  loop
    begin perform private.data_entry_rounds_open(hub); exception when others then null; end;
  end loop;
  return private.data_entry_shift_mine_read();
end $$;
revoke all on function public.data_entry_shift_mine() from public, anon;
grant execute on function public.data_entry_shift_mine() to authenticated;
revoke execute on function private.data_entry_shift_mine_read() from public, anon, authenticated;

create or replace function public.data_entry_shift_timing(p_hub uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  w record;
  starts timestamp;
  standing time;
begin
  if auth.uid() is null or not (private.data_entry_owner_or_head(p_hub, 'read') or private.data_entry_my_member(p_hub) is not null) then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  starts := private.data_entry_shift_start(p_hub, w.day);
  standing := coalesce((select c.start_time from private.data_entry_shift_settings c where c.hub_id = p_hub), '18:00'::time);
  return jsonb_build_object(
    'day', w.day, 'elapsed', w.elapsed, 'open_minutes', w.open_minutes,
    'running', private.data_entry_shift_ready(p_hub, private.data_entry_shift_now()),
    'starts_at', starts at time zone 'Asia/Dhaka', 'ends_at', (starts + w.open_minutes * interval '1 minute') at time zone 'Asia/Dhaka',
    'standing_start', to_char(standing, 'HH24:MI'),
    'independent', private.data_entry_independent(p_hub),
    'late_grace', coalesce((select c.late_grace_minutes from private.data_entry_shift_settings c where c.hub_id = p_hub), 15),
    'opened_at', (select s.opened_at from private.data_entry_shifts s where s.hub_id = p_hub and s.work_date = w.day),
    'office_start', (select to_char(c.office_start, 'HH24:MI') from private.data_entry_shift_settings c where c.hub_id = p_hub),
    'departure', (select to_char(d.departure_time, 'HH24:MI') from private.data_entry_shift_departures d where d.hub_id = p_hub and d.work_date = w.day),
    'next_day', w.day + 1,
    'next_departure', (select to_char(d.departure_time, 'HH24:MI') from private.data_entry_shift_departures d where d.hub_id = p_hub and d.work_date = w.day + 1),
    'checkpoints', private.data_entry_timing_points(p_hub, w.day),
    'smart', private.data_entry_smart_on(p_hub, w.day));
end $$;
