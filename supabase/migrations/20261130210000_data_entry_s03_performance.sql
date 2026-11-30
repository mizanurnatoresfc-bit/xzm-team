-- DE-S03 (Smart Data Entry 2.0 · Part 03) — Smart Performance & Final Release.
--
-- Upgrades the existing Data Entry module. No new module, no new page. Additive tables + new functions; two existing
-- functions are replaced with the same body plus one clearly marked addition (restored by docs/DE_S03_ROLLBACK.sql):
--   * private.data_entry_target_snapshot  - Part 02's body (20261130180000) plus: capacity is multiplied by the worker's Target Weight (default 100 % = no change)
-- This migration REQUIRES Part 02 (DE-S02, 20261130180000): it reads its allocation ledger, duty items and Smart Pickup switch.
--   * public.att_month_sheet              - each person row gets ONE extra number, de_duty_days (read-only, display only)
--
--  1. Performance rules per zone (nine factors: weight, reward, penalty, on/off) set by the Zonal Manager.
--  2. Daily performance per worker, hub and day, built only from verified facts. While anything is still waiting for
--     verification the row is 'running' or 'incomplete' and never becomes a final score or a target change.
--  3. Next-day Dynamic Target Weight: Basic Target stays the permanent base; the weight (Daily Target) moves
--     within a Zonal-Manager min/max and a per-day step, with the reasons stored; Live Target is still the engine's
--     live re-balancing of the day.
--  4. Fairness flags: suspicious distribution is flagged, only the Zonal Manager decides; one incident = one flag = one
--     penalty; a corrected decision recomputes performance and the target chain.
--  5. Daily duty completion by a Zonal-Manager rule; vehicle load / departure checks by a Head or the Zonal Manager,
--     never for one's own work, a team leader's only by the Zonal Manager.
--  0. Switch: the whole engine is OFF for every zone until its Zonal Manager turns it on (then it applies from that day).
--  6. Monthly duty-day count: one day = one duty day however many reports; shown in the existing hub monthly
--     register as a single number. Data Entry never reads the register; the register only reads this count.
--
-- All times Asia/Dhaka. All writes stay inside SECURITY DEFINER functions; tables are revoked from API roles.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------------------------------------
create table private.data_entry_perf_settings (
  zone_id uuid primary key references public.zones(id),
  -- Off by default: nothing is calculated, no target moves and nobody is notified until the Zonal Manager switches
  -- the zone on. It applies from the switch day (enabled_since); earlier days are never judged.
  enabled boolean not null default false,
  enabled_since date,
  min_weight numeric(6,2) not null default 80 check (min_weight between 10 and 100),
  max_weight numeric(6,2) not null default 120 check (max_weight between 100 and 300),
  max_daily_step numeric(6,2) not null default 2 check (max_daily_step between 0 and 50),
  met_pct numeric(5,2) not null default 90 check (met_pct between 1 and 100),
  miss_pct numeric(5,2) not null default 60 check (miss_pct between 0 and 99),
  min_reports integer not null default 1 check (min_reports between 0 and 3),
  need_attendance boolean not null default true,
  need_duties_approved boolean not null default true,
  need_vehicle boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (miss_pct < met_pct)
);

create table private.data_entry_perf_factor_rules (
  zone_id uuid not null references public.zones(id),
  factor text not null check (factor in ('attendance','on_time','assigned_done','daily_duties','big_parcel',
    'team_support','vehicle_load','report_accuracy','fair_distribution')),
  enabled boolean not null default true,
  weight numeric(6,2) not null check (weight between 0 and 100),
  reward numeric(6,2) not null check (reward between 0 and 20),
  penalty numeric(6,2) not null check (penalty between 0 and 20),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (zone_id, factor)
);

create table private.data_entry_daily_performance (
  member_id uuid not null references public.data_entry_team_members(id),
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  status text not null check (status in ('running','incomplete','final','excused')),
  score numeric(5,1),
  delta_raw numeric(6,2) not null default 0,
  components jsonb not null default '{}'::jsonb,
  pending jsonb not null default '[]'::jsonb,
  duty_status text not null check (duty_status in ('completed','pending','incomplete','excused')),
  duty_detail jsonb not null default '{}'::jsonb,
  run_id bigint,
  revision integer not null default 1,
  computed_at timestamptz not null default clock_timestamp(),
  primary key (member_id, hub_id, work_date)
);
create index data_entry_daily_perf_hub_idx on private.data_entry_daily_performance(hub_id, work_date);

-- Daily Target Weight. effective_day = the working day the weight starts to apply (source day + 1).
create table private.data_entry_target_weights (
  member_id uuid not null references public.data_entry_team_members(id),
  effective_day date not null,
  source_day date not null,
  prior_weight numeric(6,2) not null,
  weight numeric(6,2) not null,
  delta_raw numeric(6,2) not null default 0,
  delta_applied numeric(6,2) not null default 0,
  capped text,
  reasons jsonb not null default '[]'::jsonb,
  revision integer not null default 1,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (member_id, effective_day)
);
create table private.data_entry_target_weight_log (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.data_entry_team_members(id),
  effective_day date not null,
  source_day date not null,
  revision integer not null,
  prior_weight numeric(6,2) not null,
  weight numeric(6,2) not null,
  capped text,
  reasons jsonb not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create index data_entry_weight_log_member_idx on private.data_entry_target_weight_log(member_id, id desc);

create table private.data_entry_fairness_flags (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  member_id uuid not null references public.data_entry_team_members(id),
  kind text not null check (kind in ('over_take','under_assigned')),
  status text not null default 'open' check (status in ('open','confirmed','dismissed','info')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 500),
  revision integer not null default 1,
  -- One incident (hub, day, worker, kind) is one flag, so it can be penalised at most once.
  unique (hub_id, work_date, member_id, kind),
  check ((kind = 'under_assigned') = (status = 'info'))
);
create index data_entry_fairness_member_idx on private.data_entry_fairness_flags(member_id, work_date);

create table private.data_entry_duty_checks (
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  member_id uuid not null references public.data_entry_team_members(id),
  kind text not null check (kind in ('vehicle_load','vehicle_departure')),
  done boolean not null,
  note text not null default '' check (char_length(note) <= 250),
  checked_by uuid not null,
  checked_at timestamptz not null default clock_timestamp(),
  primary key (hub_id, work_date, member_id, kind)
);

-- One row per worker and day however many reports, hubs or corrections. counted = a verified duty day.
create table private.data_entry_duty_days (
  member_id uuid not null references public.data_entry_team_members(id),
  work_date date not null,
  status text not null check (status in ('completed','pending','incomplete','excused')),
  counted boolean not null,
  revision integer not null default 1,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (member_id, work_date),
  check (counted = (status = 'completed'))
);
create index data_entry_duty_days_month_idx on private.data_entry_duty_days(work_date) where counted;

revoke all on private.data_entry_perf_settings, private.data_entry_perf_factor_rules, private.data_entry_daily_performance,
  private.data_entry_target_weights, private.data_entry_target_weight_log, private.data_entry_fairness_flags,
  private.data_entry_duty_checks, private.data_entry_duty_days from public, anon, authenticated;

do $audit$
declare name text;
begin
  foreach name in array array['data_entry_perf_settings','data_entry_perf_factor_rules','data_entry_daily_performance',
    'data_entry_target_weights','data_entry_target_weight_log','data_entry_fairness_flags','data_entry_duty_checks','data_entry_duty_days']
  loop
    execute format('create trigger data_entry_audit after insert or update on private.%I for each row execute function private.data_entry_audit_any()', name);
    execute format('create trigger data_entry_no_delete before delete on private.%I for each row execute function private.prevent_delete()', name);
  end loop;
end $audit$;
-- the weight log can never be rewritten
create function private.data_entry_log_append_only() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'The target weight log is append-only' using errcode = '42501'; end $$;
create trigger data_entry_log_no_update before update on private.data_entry_target_weight_log
  for each row execute function private.data_entry_log_append_only();

-- ---------------------------------------------------------------------------------------------------------
-- 2. Rules, settings, weight lookup
-- ---------------------------------------------------------------------------------------------------------
create function private.data_entry_perf_factors()
returns table (factor text, weight numeric, reward numeric, penalty numeric, name_bn text, name_en text, sort integer)
language sql immutable set search_path = '' as $$
  select * from (values
    ('attendance',      15::numeric, 0.50::numeric, 1.00::numeric, 'নিজের ডাটা এন্ট্রি হাজিরা',       'Own data entry attendance', 1),
    ('on_time',         10, 0.25, 0.50, 'সময়মতো কাজ শুরু',                 'Started work on time', 2),
    ('assigned_done',   20, 1.00, 3.00, 'বরাদ্দকৃত কাজ সম্পন্ন',            'Assigned work completed', 3),
    ('daily_duties',    10, 0.50, 0.50, 'দৈনিক নির্ধারিত দায়িত্ব',          'Daily assigned duties', 4),
    ('big_parcel',       5, 0.50, 0.25, 'বড় পার্সেলের দায়িত্ব',            'Big parcel duty', 5),
    ('team_support',     5, 0.25, 0.00, 'অনুমোদিত দলীয় সহযোগিতা',          'Approved team support', 6),
    ('vehicle_load',    10, 0.50, 0.50, 'গাড়ি লোড পর্যন্ত দায়িত্ব',        'Duty until the vehicle is loaded', 7),
    ('report_accuracy', 15, 0.75, 0.75, 'রিপোর্টের যথার্থতা',               'Report accuracy', 8),
    ('fair_distribution', 10, 0.25, 2.00, 'ন্যায্য পার্সেল বণ্টন মেনে চলা', 'Followed fair parcel distribution', 9)
  ) f(factor, weight, reward, penalty, name_bn, name_en, sort)
$$;

create function private.data_entry_perf_cfg(p_zone uuid)
returns table (min_weight numeric, max_weight numeric, max_daily_step numeric, met_pct numeric, miss_pct numeric,
  min_reports integer, need_attendance boolean, need_duties_approved boolean, need_vehicle boolean, enabled boolean, enabled_since date)
language sql stable set search_path = '' as $$
  select coalesce(s.min_weight, 80), coalesce(s.max_weight, 120), coalesce(s.max_daily_step, 2),
         coalesce(s.met_pct, 90), coalesce(s.miss_pct, 60), coalesce(s.min_reports, 1),
         coalesce(s.need_attendance, true), coalesce(s.need_duties_approved, true), coalesce(s.need_vehicle, false),
         coalesce(s.enabled, false), s.enabled_since
  from (select 1) x left join private.data_entry_perf_settings s on s.zone_id = p_zone
$$;

-- The engine runs for a hub day only when the hub's zone is switched on and the day is on or after the switch day.
create function private.data_entry_perf_on(p_hub uuid, p_day date)
returns boolean language sql stable set search_path = '' as $$
  select coalesce((select s.enabled and p_day >= coalesce(s.enabled_since, 'infinity'::date)
    from public.hubs h join private.data_entry_perf_settings s on s.zone_id = h.zone_id where h.id = p_hub), false)
$$;

create function private.data_entry_perf_rules_for(p_zone uuid)
returns table (factor text, enabled boolean, weight numeric, reward numeric, penalty numeric, name_bn text, name_en text, sort integer)
language sql stable set search_path = '' as $$
  select f.factor, coalesce(r.enabled, true), coalesce(r.weight, f.weight), coalesce(r.reward, f.reward),
         coalesce(r.penalty, f.penalty), f.name_bn, f.name_en, f.sort
  from private.data_entry_perf_factors() f
  left join private.data_entry_perf_factor_rules r on r.zone_id = p_zone and r.factor = f.factor
  order by f.sort
$$;

-- The Target Weight (Daily Target) that applies on a day: the latest stored weight starting on or before it, else 100.
create function private.data_entry_target_weight(p_member uuid, p_day date)
returns numeric language sql stable set search_path = '' as $$
  select coalesce((select w.weight from private.data_entry_target_weights w
    where w.member_id = p_member and w.effective_day <= p_day order by w.effective_day desc limit 1), 100)
$$;

create function private.data_entry_perf_judge(p_ratio numeric, p_met numeric, p_miss numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p_ratio >= p_met / 100 then 'met' when p_ratio < p_miss / 100 then 'missed' else 'neutral' end
$$;

-- Adds one factor result (state, ratio, weight, delta, wording) to the member's component object.
create function private.data_entry_perf_put(p_res jsonb, p_rules jsonb, p_factor text, p_state text, p_ratio numeric,
  p_bn text, p_en text)
returns jsonb language sql immutable set search_path = '' as $$
  select case when coalesce((p_rules->p_factor->>'enabled')::boolean, true) then
    p_res || jsonb_build_object(p_factor, jsonb_build_object(
      'state', p_state, 'ratio', round(p_ratio, 4), 'weight', (p_rules->p_factor->>'weight')::numeric,
      'delta', case p_state when 'met' then (p_rules->p_factor->>'reward')::numeric
                            when 'missed' then -(p_rules->p_factor->>'penalty')::numeric else 0 end,
      'bn', p_bn, 'en', p_en)) else p_res end
$$;

create function private.data_entry_shift_closed(p_hub uuid, p_day date)
returns boolean language sql stable set search_path = '' as $$
  select (private.data_entry_shift_now() at time zone 'Asia/Dhaka') >= private.data_entry_shift_start(p_hub, p_day)
    + coalesce((select s.open_minutes from private.data_entry_shift_settings s where s.hub_id = p_hub), 480) * interval '1 minute'
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Fairness scan (flags only; no penalty without a Zonal Manager decision)
-- ---------------------------------------------------------------------------------------------------------
-- What each worker was assigned for the day: the first calculation made once the day's real volume was known
-- (completed + remaining at that moment), reduced by the minutes of duties assigned later. Nothing is assigned
-- from the forecast alone: a day whose real volume was never entered has no assignment, so nobody is judged on it.
create function private.data_entry_assigned_basis(p_hub uuid, p_day date, p_latest jsonb)
returns table (member_id uuid, assigned numeric)
language sql stable set search_path = '' as $$
  with first_actual as (
    select r.snapshot from private.data_entry_target_runs r
    where r.hub_id = p_hub and r.work_date = p_day and r.snapshot->>'actual_pickups' is not null
    order by r.id limit 1
  )
  -- Part 02 hub-day: the protected allocation of the allocation ledger is the assignment
  select a.member_id, a.entitled::numeric from private.data_entry_alloc a where a.hub_id = p_hub and a.work_date = p_day
  union all
  select w.key::uuid,
         case when w.value->'actual_remaining' is not null and w.value->'actual_remaining'->>'parcels' is not null
           then (w.value->>'completed')::numeric + (w.value->'actual_remaining'->>'parcels')::numeric end
           * coalesce((l.value->>'entry_minutes')::numeric / nullif((l.value->>'entry_minutes')::numeric + (l.value->>'assigned_duty_minutes')::numeric, 0), 1)
  from first_actual fa cross join lateral jsonb_each(fa.snapshot->'workers') w
  left join lateral (select value from jsonb_each(p_latest->'workers') x where x.key = w.key) l on true
  where not exists (select 1 from private.data_entry_alloc a where a.hub_id = p_hub and a.work_date = p_day)
$$;

-- Flags suspicious distribution. A flag is only a question for the Zonal Manager: entering more than assigned is not
-- blame by itself, it needs a colleague who ended far below an assignment that was finished by someone else.
create function private.data_entry_scan_rows(p_hub uuid, p_day date, p_run jsonb)
returns table (member_id uuid, assigned numeric, entered integer, done numeric, ok boolean)
language sql stable set search_path = '' as $$
  select b.member_id, b.assigned,
    (select r.attempted from private.data_entry_shift_reports r where r.hub_id = p_hub and r.work_date = p_day and r.member_id = b.member_id order by r.slot desc limit 1),
    coalesce((p_run->'workers'->b.member_id::text->>'completed')::numeric, 0),
    coalesce(p_run->'workers'->b.member_id::text->>'attendance' in ('present','late','half_day'), false)
  from private.data_entry_assigned_basis(p_hub, p_day, p_run) b where b.assigned > 0
$$;

create function private.data_entry_fairness_scan(p_hub uuid, p_day date, p_run jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare w record; shortfall jsonb;
begin
  -- a Part 02 hub already detects extra work in its allocation ledger and queue; one mechanism only
  if exists (select 1 from private.data_entry_alloc a where a.hub_id = p_hub and a.work_date = p_day) then return; end if;
  select coalesce(jsonb_agg(r.member_id), '[]'::jsonb) into shortfall
    from private.data_entry_scan_rows(p_hub, p_day, p_run) r where r.ok and r.done < r.assigned * 0.75;

  for w in select * from private.data_entry_scan_rows(p_hub, p_day, p_run) loop
    if w.entered is not null and w.ok and w.entered > w.assigned * 1.25 + 10
       and jsonb_array_length(shortfall - w.member_id::text) > 0
       and not exists (select 1 from private.data_entry_extra_duties d where d.hub_id = p_hub and d.work_date = p_day
         and d.member_id = w.member_id and d.kind = 'extra_entry' and d.approved_at is not null)
    then
      insert into private.data_entry_fairness_flags(hub_id, work_date, member_id, kind, status, detail)
      values (p_hub, p_day, w.member_id, 'over_take', 'open',
        jsonb_build_object('entered', w.entered, 'assigned', round(w.assigned), 'colleagues_below_assignment', shortfall - w.member_id::text))
      on conflict (hub_id, work_date, member_id, kind) do nothing;
    elsif w.entered is not null then
      -- the suspicion no longer holds: an undecided flag closes itself (a decided one is never touched)
      update private.data_entry_fairness_flags set status = 'dismissed', decided_at = clock_timestamp(),
        decision_note = 'auto: no longer suspicious', revision = revision + 1
      where hub_id = p_hub and work_date = p_day and member_id = w.member_id and kind = 'over_take' and status = 'open';
    end if;
    if w.ok and w.done < w.assigned * 0.75 and exists (select 1 from private.data_entry_fairness_flags f
        where f.hub_id = p_hub and f.work_date = p_day and f.kind = 'over_take' and f.member_id <> w.member_id and f.status in ('open','confirmed')) then
      insert into private.data_entry_fairness_flags(hub_id, work_date, member_id, kind, status, detail)
      values (p_hub, p_day, w.member_id, 'under_assigned', 'info', jsonb_build_object('assigned', round(w.assigned), 'completed', w.done))
      on conflict (hub_id, work_date, member_id, kind) do nothing;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Daily performance + duty status of one worker
-- ---------------------------------------------------------------------------------------------------------
create function private.data_entry_perf_member(p_hub uuid, p_day date, p_member uuid, p_w jsonb, p_run jsonb, p_run_id bigint, p_closed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  zone uuid; cfg record; rules jsonb; res jsonb := '{}'::jsonb;
  att text := p_w->>'attendance'; confirmed boolean;
  assigned numeric; done numeric; ratio numeric; st text;
  unrev integer; rev_rows integer; last_att integer; last_ok integer;
  t integer; a integer; c integer;
  chk_load private.data_entry_duty_checks%rowtype; chk_dep private.data_entry_duty_checks%rowtype;
  flag_open boolean; flag_conf boolean; other_open boolean; other_conf boolean; ledger_prot boolean := false;
  pend jsonb := '[]'::jsonb; row_status text; v_score numeric; num numeric := 0; den numeric := 0; delta numeric := 0;
  duty text; duty_why jsonb := '[]'::jsonb; need_vehicle boolean; protected boolean := coalesce((p_w->>'protected_from_negative_eval')::boolean, false);
  under boolean := coalesce((p_w->>'under_assigned')::boolean, false);
  f record; old private.data_entry_daily_performance%rowtype;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  select * into cfg from private.data_entry_perf_cfg(zone);
  select jsonb_object_agg(r.factor, to_jsonb(r)) into rules from private.data_entry_perf_rules_for(zone) r;
  confirmed := att in ('present','late','half_day');

  select count(*) filter (where reviewed_at is null), count(*) filter (where reviewed_at is not null)
    into unrev, rev_rows from private.data_entry_shift_reports r
    where r.hub_id = p_hub and r.work_date = p_day and r.member_id = p_member;
  select r.attempted, r.correct into last_att, last_ok from private.data_entry_shift_reports r
    where r.hub_id = p_hub and r.work_date = p_day and r.member_id = p_member and r.reviewed_at is not null order by r.slot desc limit 1;

  -- ---- attendance / on time
  if att in ('leave','off') then
    res := private.data_entry_perf_put(res, rules, 'attendance', 'na', 0, 'অনুমোদিত ছুটি/অফ — গণনার বাইরে', 'Approved leave or day off — not counted');
  elsif confirmed then
    res := private.data_entry_perf_put(res, rules, 'attendance', 'met', 1, 'হাজিরা দিয়েছেন', 'Attended');
  elsif att = 'absent' then
    res := private.data_entry_perf_put(res, rules, 'attendance', 'missed', 0, 'অনুপস্থিত', 'Absent');
  else
    res := private.data_entry_perf_put(res, rules, 'attendance', 'pending', 0, 'হাজিরা এখনো নিশ্চিত নয়', 'Attendance not confirmed yet');
  end if;
  if att = 'present' then
    res := private.data_entry_perf_put(res, rules, 'on_time', 'met', 1, 'সময়মতো কাজ শুরু', 'Started on time');
  elsif att = 'late' then
    res := private.data_entry_perf_put(res, rules, 'on_time', 'missed', 0, 'দেরিতে কাজ শুরু', 'Started late');
  else
    res := private.data_entry_perf_put(res, rules, 'on_time', 'na', 0, 'প্রযোজ্য নয়', 'Not applicable');
  end if;

  if att not in ('leave','off') then
    select coalesce(bool_or(status = 'open'), false), coalesce(bool_or(status = 'confirmed'), false)
      into flag_open, flag_conf from private.data_entry_fairness_flags
      where hub_id = p_hub and work_date = p_day and member_id = p_member and kind = 'over_take';
    -- Part 02 hub-day: the allocation ledger and the Zonal Manager's queue decide extra work. Rejected = taken without
    -- approval; waiting = pending; approved or dismissed = nothing to answer for. A worker who received less because
    -- of others (shortfall_by_others) is protected.
    if exists (select 1 from private.data_entry_alloc x where x.hub_id = p_hub and x.work_date = p_day) then
      flag_conf := flag_conf or exists (select 1 from private.data_entry_alloc x where x.hub_id = p_hub and x.work_date = p_day and x.member_id = p_member and x.rule_break);
      flag_open := flag_open or exists (select 1 from private.data_entry_alloc x where x.hub_id = p_hub and x.work_date = p_day and x.member_id = p_member and x.excess > 0 and not x.rule_break)
        or exists (select 1 from private.data_entry_queue q where q.hub_id = p_hub and q.work_date = p_day and q.member_id = p_member and q.kind = 'allocation_excess' and q.status = 'open');
      ledger_prot := exists (select 1 from private.data_entry_alloc x where x.hub_id = p_hub and x.work_date = p_day and x.member_id = p_member and x.shortfall_by_others > 0);
    end if;
    -- ---- assigned work done: ratio of verified work to what was assigned, so a small hub volume never lowers it
    select b.assigned into assigned from private.data_entry_assigned_basis(p_hub, p_day, p_run) b where b.member_id = p_member;
    done := coalesce((p_w->>'completed')::numeric, 0);
    select coalesce(bool_or(o.status = 'open'), false), coalesce(bool_or(o.status = 'confirmed'), false) into other_open, other_conf
      from private.data_entry_fairness_flags o
      where o.hub_id = p_hub and o.work_date = p_day and o.kind = 'over_take' and o.member_id <> p_member;
    other_conf := other_conf or exists (select 1 from private.data_entry_alloc x where x.hub_id = p_hub and x.work_date = p_day and x.member_id <> p_member and x.rule_break);
    other_open := other_open or exists (select 1 from private.data_entry_alloc x where x.hub_id = p_hub and x.work_date = p_day and x.member_id <> p_member and x.excess > 0 and not x.rule_break);
    if not confirmed or assigned is null or assigned <= 0 then
      res := private.data_entry_perf_put(res, rules, 'assigned_done', 'na', 0, 'এই দিনে বরাদ্দ ছিল না — গণনার বাইরে', 'Nothing was assigned — not counted');
    elsif unrev > 0 then
      res := private.data_entry_perf_put(res, rules, 'assigned_done', 'pending', 0, 'রিপোর্ট যাচাইয়ের অপেক্ষায়', 'Reports waiting for verification');
    elsif not p_closed then
      res := private.data_entry_perf_put(res, rules, 'assigned_done', 'pending', 0, 'শিফট চলছে', 'Shift still running');
    else
      ratio := least(1, done / assigned);
      st := private.data_entry_perf_judge(ratio, cfg.met_pct, cfg.miss_pct);
      if st = 'missed' and (other_conf or ledger_prot) then
        res := private.data_entry_perf_put(res, rules, 'assigned_done', 'protected', ratio,
          'অন্যের অননুমোদিত গ্রহণে কম পার্সেল পেয়েছেন — শাস্তি নেই', 'Received fewer parcels because someone else took them — no penalty');
      elsif st = 'missed' and other_open then
        res := private.data_entry_perf_put(res, rules, 'assigned_done', 'pending', ratio,
          'বণ্টন যাচাইয়ের অপেক্ষায় (জোনাল ম্যানেজার)', 'Waiting for the Zonal Manager''s distribution decision');
      elsif st = 'missed' and (protected or under) then
        res := private.data_entry_perf_put(res, rules, 'assigned_done', 'protected', ratio,
          'কম বরাদ্দ পাওয়ায় সুরক্ষিত — শাস্তি নেই', 'Protected: received a smaller share — no penalty');
      elsif flag_conf then
        res := private.data_entry_perf_put(res, rules, 'assigned_done', 'neutral', ratio,
          'অননুমোদিত বাড়তি কাজ — এর জন্য পুরস্কার নেই', 'Unapproved extra work — earns no reward');
      else
        res := private.data_entry_perf_put(res, rules, 'assigned_done', st, ratio,
          'বরাদ্দের ' || round(ratio * 100) || '% যাচাইকৃত সম্পন্ন', round(ratio * 100) || '% of the assigned work verified');
      end if;
    end if;

    -- ---- report accuracy
    if unrev > 0 then
      res := private.data_entry_perf_put(res, rules, 'report_accuracy', 'pending', 0, 'রিপোর্ট যাচাইয়ের অপেক্ষায়', 'Reports waiting for verification');
    elsif last_att is null or last_att = 0 then
      res := private.data_entry_perf_put(res, rules, 'report_accuracy', 'na', 0, 'যাচাইকৃত রিপোর্ট নেই', 'No verified report');
    else
      ratio := last_ok::numeric / last_att;
      st := private.data_entry_perf_judge(ratio, cfg.met_pct, cfg.miss_pct);
      res := private.data_entry_perf_put(res, rules, 'report_accuracy', st, ratio,
        'রিপোর্টের যথার্থতা ' || round(ratio * 100) || '%', 'Report accuracy ' || round(ratio * 100) || '%');
    end if;

    -- ---- duty factors from assigned duties (extra entry is never negative and has no factor)
    for f in select * from (values ('daily_duties','other'),('big_parcel','big_parcel'),('team_support','assist')) v(factor, kind) loop
      select count(*), count(*) filter (where d.approved_at is not null),
             count(*) filter (where d.completed_at is not null and d.approved_at is null)
        into t, a, c from private.data_entry_extra_duties d
        where d.hub_id = p_hub and d.work_date = p_day and d.member_id = p_member
          and case f.factor when 'daily_duties' then d.kind = 'other'
                            when 'big_parcel' then d.kind = 'big_parcel'
                            else d.kind in ('assist','training','senior') end;
      if f.factor = 'daily_duties' then   -- Part 02 duties (daily, weekday, one-time) count here too
        select t + count(*), a + count(*) filter (where i.status = 'verified'), c + count(*) filter (where i.status = 'submitted')
          into t, a, c from private.data_entry_duty_items i
          where i.hub_id = p_hub and i.work_date = p_day and i.member_id = p_member and i.status <> 'cancelled';
      end if;
      if t = 0 then
        res := private.data_entry_perf_put(res, rules, f.factor, 'na', 0, 'এই দায়িত্ব ছিল না', 'No such duty');
      elsif c > 0 then
        res := private.data_entry_perf_put(res, rules, f.factor, 'pending', 0, 'দায়িত্ব যাচাইয়ের অপেক্ষায়', 'Duty waiting for verification');
      elsif a = t then
        res := private.data_entry_perf_put(res, rules, f.factor, 'met', 1, 'দায়িত্ব সম্পন্ন ও অনুমোদিত', 'Duty completed and approved');
      elsif f.factor = 'team_support' then
        res := private.data_entry_perf_put(res, rules, f.factor, case when a > 0 then 'met' else 'na' end, a::numeric / t,
          'অনুমোদিত সহযোগিতা', 'Approved support');
      elsif not p_closed then
        res := private.data_entry_perf_put(res, rules, f.factor, 'pending', 0, 'শিফট চলছে', 'Shift still running');
      else
        ratio := a::numeric / t;
        res := private.data_entry_perf_put(res, rules, f.factor, private.data_entry_perf_judge(ratio, cfg.met_pct, cfg.miss_pct), ratio,
          'দায়িত্ব অসম্পূর্ণ (' || a || '/' || t || ')', 'Duty incomplete (' || a || '/' || t || ')');
      end if;
    end loop;

    -- ---- vehicle load until departure
    select * into chk_load from private.data_entry_duty_checks k where k.hub_id = p_hub and k.work_date = p_day and k.member_id = p_member and k.kind = 'vehicle_load';
    select * into chk_dep from private.data_entry_duty_checks k where k.hub_id = p_hub and k.work_date = p_day and k.member_id = p_member and k.kind = 'vehicle_departure';
    select count(*), count(*) filter (where d.approved_at is not null) into t, a from private.data_entry_extra_duties d
      where d.hub_id = p_hub and d.work_date = p_day and d.member_id = p_member and d.kind = 'loading';
    need_vehicle := t > 0 or chk_load.member_id is not null or chk_dep.member_id is not null or cfg.need_vehicle;
    if not need_vehicle then
      res := private.data_entry_perf_put(res, rules, 'vehicle_load', 'na', 0, 'গাড়ি লোডের দায়িত্ব ছিল না', 'No vehicle duty');
    elsif chk_load.done is false or chk_dep.done is false then
      res := private.data_entry_perf_put(res, rules, 'vehicle_load', 'missed', 0, 'গাড়ি লোড/ছাড়া পর্যন্ত দায়িত্ব পালন যাচাইয়ে হয়নি', 'Vehicle load/departure duty was checked as not done');
    elsif chk_load.done is true or (t > 0 and a = t) then
      res := private.data_entry_perf_put(res, rules, 'vehicle_load', 'met', 1, 'গাড়ি লোড পর্যন্ত দায়িত্ব পালন', 'Stayed until the vehicle was loaded');
    else
      res := private.data_entry_perf_put(res, rules, 'vehicle_load', 'pending', 0, 'গাড়ি লোডের যাচাই বাকি', 'Vehicle duty waiting for verification');
    end if;

    -- ---- fair distribution: only a confirmed Zonal Manager decision can miss; an open flag only holds the day back
    if flag_conf then
      res := private.data_entry_perf_put(res, rules, 'fair_distribution', 'missed', 0,
        'অন্যের বরাদ্দ অননুমোদিতভাবে নেওয়া জোনাল ম্যানেজার নিশ্চিত করেছেন', 'Zonal Manager confirmed taking others'' assignment without approval');
    elsif flag_open then
      res := private.data_entry_perf_put(res, rules, 'fair_distribution', 'pending', 0, 'বণ্টন যাচাইয়ের অপেক্ষায় (জোনাল ম্যানেজার)', 'Distribution check waiting for the Zonal Manager');
    elsif confirmed then
      res := private.data_entry_perf_put(res, rules, 'fair_distribution', 'met', 1, 'ন্যায্য বণ্টন মেনেছেন', 'Followed fair distribution');
    else
      res := private.data_entry_perf_put(res, rules, 'fair_distribution', 'na', 0, 'প্রযোজ্য নয়', 'Not applicable');
    end if;
  end if;

  -- ---- totals
  select coalesce(jsonb_agg(key), '[]'::jsonb) into pend from jsonb_each(res) where value->>'state' = 'pending';
  for f in select key, value from jsonb_each(res) loop
    delta := delta + (f.value->>'delta')::numeric;
    if f.value->>'state' in ('met','neutral','missed') then
      num := num + (f.value->>'weight')::numeric * (f.value->>'ratio')::numeric;
      den := den + (f.value->>'weight')::numeric;
    end if;
  end loop;
  v_score := case when den > 0 then round(100 * num / den, 1) end;
  -- a worker who received a smaller share never loses target because of it
  if under and delta < 0 then delta := 0; end if;

  row_status := case when att in ('leave','off') then 'excused'
                     when not p_closed then 'running'
                     when jsonb_array_length(pend) > 0 then 'incomplete'
                     else 'final' end;

  -- ---- daily duty completion by the Zonal Manager's rule
  select count(*), count(*) filter (where d.approved_at is not null), count(*) filter (where d.completed_at is not null and d.approved_at is null)
    into t, a, c from private.data_entry_extra_duties d
    where d.hub_id = p_hub and d.work_date = p_day and d.member_id = p_member and d.kind <> 'extra_entry';
  select t + count(*), a + count(*) filter (where i.status = 'verified'), c + count(*) filter (where i.status = 'submitted')
    into t, a, c from private.data_entry_duty_items i
    where i.hub_id = p_hub and i.work_date = p_day and i.member_id = p_member and i.status <> 'cancelled';
  duty := 'completed';
  if att in ('leave','off') then duty := 'excused'; duty_why := '["leave_or_off"]';
  else
    if not p_closed then duty := 'pending'; duty_why := duty_why || '"shift_running"'; end if;
    if cfg.need_attendance and not confirmed then
      if att = 'absent' then duty := 'incomplete'; duty_why := duty_why || '"absent"';
      elsif duty = 'completed' then duty := 'pending'; duty_why := duty_why || '"attendance_pending"'; end if;
    end if;
    if rev_rows < cfg.min_reports then
      if unrev > 0 then if duty = 'completed' then duty := 'pending'; end if; duty_why := duty_why || '"reports_waiting_verification"';
      elsif p_closed then duty := 'incomplete'; duty_why := duty_why || '"report_missing"'; end if;
    end if;
    if cfg.need_duties_approved and t > 0 and a < t then
      if c > 0 then if duty = 'completed' then duty := 'pending'; end if; duty_why := duty_why || '"duty_waiting_verification"';
      elsif p_closed then duty := 'incomplete'; duty_why := duty_why || '"duty_not_done"'; end if;
    end if;
    if need_vehicle then
      if chk_load.done is false or chk_dep.done is false then duty := 'incomplete'; duty_why := duty_why || '"vehicle_not_done"';
      elsif not (chk_load.done is true or (t > 0 and exists (select 1 from private.data_entry_extra_duties d where d.hub_id = p_hub and d.work_date = p_day and d.member_id = p_member and d.kind = 'loading' and d.approved_at is not null))) then
        if duty = 'completed' then duty := 'pending'; end if; duty_why := duty_why || '"vehicle_waiting_verification"';
      end if;
    end if;
    if exists (select 1 from jsonb_each(res) where key = 'fair_distribution' and value->>'state' = 'pending') then
      if duty = 'completed' then duty := 'pending'; end if; duty_why := duty_why || '"fairness_waiting_decision"';
    end if;
  end if;

  select * into old from private.data_entry_daily_performance where member_id = p_member and hub_id = p_hub and work_date = p_day;
  if not found then
    insert into private.data_entry_daily_performance(member_id, hub_id, work_date, status, score, delta_raw, components, pending,
      duty_status, duty_detail, run_id)
    values (p_member, p_hub, p_day, row_status, case when row_status <> 'excused' then v_score end, case when row_status = 'final' then delta else 0 end,
      res, pend, duty, jsonb_build_object('why', duty_why), p_run_id);
  elsif (old.status, old.score, old.delta_raw, old.components, old.pending, old.duty_status, old.duty_detail, old.run_id)
        is distinct from (row_status, case when row_status <> 'excused' then v_score end, case when row_status = 'final' then delta else 0 end,
                          res, pend, duty, jsonb_build_object('why', duty_why), p_run_id) then
    update private.data_entry_daily_performance set status = row_status, score = case when row_status <> 'excused' then v_score end,
      delta_raw = case when row_status = 'final' then delta else 0 end, components = res, pending = pend, duty_status = duty,
      duty_detail = jsonb_build_object('why', duty_why), run_id = p_run_id, revision = revision + 1, computed_at = clock_timestamp()
    where member_id = p_member and hub_id = p_hub and work_date = p_day;
  end if;
  perform private.data_entry_duty_day_sync(p_member, p_day);
  perform private.data_entry_weight_chain(p_member, p_day);
end $$;

-- A worker's duty day: counted once however many hubs, reports or corrections.
create function private.data_entry_duty_day_sync(p_member uuid, p_day date)
returns void language plpgsql security definer set search_path = '' as $$
declare st text; old private.data_entry_duty_days%rowtype;
begin
  select case when bool_or(duty_status = 'completed') then 'completed' when bool_or(duty_status = 'pending') then 'pending'
              when bool_or(duty_status = 'incomplete') then 'incomplete' else 'excused' end into st
  from private.data_entry_daily_performance where member_id = p_member and work_date = p_day;
  if st is null then return; end if;
  select * into old from private.data_entry_duty_days where member_id = p_member and work_date = p_day;
  if not found then
    insert into private.data_entry_duty_days(member_id, work_date, status, counted) values (p_member, p_day, st, st = 'completed');
  elsif old.status <> st then
    update private.data_entry_duty_days set status = st, counted = (st = 'completed'), revision = revision + 1, updated_at = clock_timestamp()
    where member_id = p_member and work_date = p_day;
  end if;
end $$;

create function private.data_entry_duty_count(p_employee uuid, p_from date, p_to date)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from private.data_entry_duty_days d
  join public.data_entry_team_members m on m.id = d.member_id
  where m.employee_id = p_employee and d.counted and d.work_date between p_from and p_to
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 5. Next-day Target Weight chain
-- ---------------------------------------------------------------------------------------------------------
create function private.data_entry_weight_chain(p_member uuid, p_from date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  zone uuid; cfg record; d record; base numeric; applied numeric; nxt numeric; cap text; v_reasons jsonb;
  old private.data_entry_target_weights%rowtype; changed boolean; profile uuid;
begin
  select m.zone_id into zone from public.data_entry_team_members m where m.id = p_member;
  select * into cfg from private.data_entry_perf_cfg(zone);
  for d in
    select p.work_date,
           bool_or(p.status = 'incomplete') as waiting, bool_or(p.status = 'running') as running,
           bool_or(p.status = 'final') as has_final,
           coalesce(sum(p.delta_raw) filter (where p.status = 'final'), 0) as delta,
           jsonb_agg(p.components) filter (where p.status = 'final') as comps
    from private.data_entry_daily_performance p
    where p.member_id = p_member and p.work_date >= p_from group by p.work_date order by p.work_date
  loop
    base := private.data_entry_target_weight(p_member, d.work_date);
    cap := null; v_reasons := '[]'::jsonb;
    if d.waiting or d.running or not d.has_final then
      applied := 0;
      v_reasons := jsonb_build_array(jsonb_build_object('factor','—','delta',0,
        'bn', case when d.has_final or d.waiting or d.running then 'যাচাই সম্পূর্ণ না হওয়া পর্যন্ত টার্গেট অপরিবর্তিত' else 'এই দিনে কোনো পরিবর্তন নেই' end,
        'en', case when d.has_final or d.waiting or d.running then 'Target unchanged until verification is complete' else 'No change for this day' end));
    else
      select coalesce(jsonb_agg(jsonb_build_object('factor', f.key, 'delta', (f.value->>'delta')::numeric,
          'state', f.value->>'state', 'bn', f.value->>'bn', 'en', f.value->>'en') order by f.key), '[]'::jsonb)
        into v_reasons from (select e.key, e.value from jsonb_array_elements(d.comps) c, jsonb_each(c) e
          where (e.value->>'delta')::numeric <> 0 or e.value->>'state' = 'protected') f;
      applied := least(cfg.max_daily_step, greatest(-cfg.max_daily_step, d.delta));
      if applied <> d.delta then cap := 'daily_step'; end if;
    end if;
    nxt := least(cfg.max_weight, greatest(cfg.min_weight, base + applied));
    if nxt <> base + applied then cap := 'range'; end if;

    select * into old from private.data_entry_target_weights where member_id = p_member and effective_day = d.work_date + 1;
    if not found then
      -- nothing to store for an unchanged weight with no news
      if nxt = base and applied = 0 and jsonb_array_length(v_reasons) = 0 then continue; end if;
      insert into private.data_entry_target_weights(member_id, effective_day, source_day, prior_weight, weight, delta_raw, delta_applied, capped, reasons)
      values (p_member, d.work_date + 1, d.work_date, base, nxt, d.delta, nxt - base, cap, v_reasons);
      changed := true;
    else
      changed := (old.prior_weight, old.weight, old.delta_raw, old.delta_applied, old.capped, old.reasons)
        is distinct from (base, nxt, d.delta, nxt - base, cap, v_reasons);
      if changed then
        update private.data_entry_target_weights set prior_weight = base, weight = nxt, delta_raw = d.delta, delta_applied = nxt - base,
          capped = cap, reasons = v_reasons, revision = revision + 1, updated_at = clock_timestamp()
        where member_id = p_member and effective_day = d.work_date + 1;
      end if;
    end if;
    if changed then
      insert into private.data_entry_target_weight_log(member_id, effective_day, source_day, revision, prior_weight, weight, capped, reasons)
      select p_member, w.effective_day, w.source_day, w.revision, w.prior_weight, w.weight, w.capped, w.reasons
      from private.data_entry_target_weights w where w.member_id = p_member and w.effective_day = d.work_date + 1;
      if nxt <> base then
        select e.profile_id into profile from public.data_entry_team_members m join public.employees e on e.id = m.employee_id where m.id = p_member;
        perform private.notify(profile,
          case when nxt > base then 'আগামী কার্যদিবসে আপনার টার্গেট বাড়ছে' else 'আগামী কার্যদিবসে আপনার টার্গেট কমছে' end,
          'টার্গেট ওয়েট ' || base || '% → ' || nxt || '%। কারণ দেখতে "আমার টার্গেট" খুলুন।', '/app', 'data_entry');
      end if;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 6. Compute a hub day, lazily or on the one-minute tick
-- ---------------------------------------------------------------------------------------------------------
create function private.data_entry_perf_compute(p_hub uuid, p_day date)
returns integer language plpgsql security definer set search_path = '' as $$
declare run jsonb; run_id bigint; closed boolean; n integer := 0; w record;
begin
  if not private.data_entry_perf_on(p_hub, p_day) then return 0; end if;
  -- a verification made after the shift moved on refreshes only the new day: settle this day's figures first
  perform private.data_entry_target_refresh(p_hub, p_day, 'performance_settle');
  select r.id, r.snapshot into run_id, run from private.data_entry_target_runs r
    where r.hub_id = p_hub and r.work_date = p_day order by r.id desc limit 1;
  if run is null then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('perf/' || p_hub::text || '/' || p_day::text, 0));
  closed := private.data_entry_shift_closed(p_hub, p_day);
  perform private.data_entry_fairness_scan(p_hub, p_day, run);
  for w in select key::uuid as member_id, value as j from jsonb_each(run->'workers') loop
    perform private.data_entry_perf_member(p_hub, p_day, w.member_id, w.j, run, run_id, closed);
    n := n + 1;
  end loop;
  return n;
end $$;

-- True when a hub day has no fresh, settled performance rows yet.
create function private.data_entry_perf_needs(p_hub uuid, p_day date)
returns boolean language sql stable set search_path = '' as $$
  select private.data_entry_perf_on(p_hub, p_day)
    and exists (select 1 from private.data_entry_target_runs r where r.hub_id = p_hub and r.work_date = p_day)
    and (not exists (select 1 from private.data_entry_daily_performance p where p.hub_id = p_hub and p.work_date = p_day)
      or exists (select 1 from private.data_entry_daily_performance p where p.hub_id = p_hub and p.work_date = p_day and p.status in ('running','incomplete'))
      or exists (select 1 from private.data_entry_daily_performance p where p.hub_id = p_hub and p.work_date = p_day
         and p.run_id is distinct from (select max(r.id) from private.data_entry_target_runs r where r.hub_id = p_hub and r.work_date = p_day)))
$$;

create function private.data_entry_perf_tick()
returns integer language plpgsql security definer set search_path = '' as $$
declare hub record; d date; n integer := 0;
begin
  for hub in select cfg.hub_id from private.data_entry_target_hubs cfg
    join public.hubs h on h.id = cfg.hub_id and h.status = 'active' and h.archived_at is null
    where cfg.enabled order by cfg.hub_id
  loop
    for d in select g::date from generate_series(private.wf_today() - 3, private.wf_today(), interval '1 day') g loop
      begin
        if private.data_entry_perf_needs(hub.hub_id, d) then n := n + private.data_entry_perf_compute(hub.hub_id, d); end if;
      exception when others then
        raise warning 'Data Entry performance for hub % failed [%]', hub.hub_id, sqlstate;
      end;
    end loop;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 7. Replaced functions (same body as before + the marked DE-S03 addition)
-- ---------------------------------------------------------------------------------------------------------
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
           ), 1.0) end as rank_multiplier,
           -- DE-S03: the worker's Daily Target Weight (100 % unless performance moved it); Basic Target is untouched
           private.data_entry_target_weight(t.member_id, p_day) / 100.0 as target_weight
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
          else forecast_capacity * rank_multiplier * target_weight end
        )) from weights), '[]'::jsonb)) as plan,
      private.data_entry_target_split(s.outstanding,
        case m.distribution_mode when 'equal'
          then (select count(*) from weights where (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) > 0)
          else s.points * s.outstanding / nullif(s.parcels, 0) end, coalesce((
        select jsonb_agg(jsonb_build_object('member', member_id, 'capacity',
          case m.distribution_mode when 'equal'
            then case when (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) > 0 then 1 else 0 end
          else (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) * rank_multiplier * target_weight end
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
      'target_weight_pct', round(target_weight * 100, 2),
      'effective_forecast_capacity', round(forecast_capacity * rank_multiplier * target_weight, 4),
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

-- ---------------------------------------------------------------------------------------------------------
-- 8. Public functions (all SECURITY DEFINER, empty search_path, signed-in only, every call checks the role itself)
-- ---------------------------------------------------------------------------------------------------------
create function public.data_entry_perf_settings_get(p_zone uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_zone is null or not private.has_permission('data_entry.team.edit', p_zone, null) then
    raise exception 'Zone manager access is required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(c) from private.data_entry_perf_cfg(p_zone) c),
    'rules', (select coalesce(jsonb_agg(to_jsonb(r) order by r.sort), '[]'::jsonb) from private.data_entry_perf_rules_for(p_zone) r));
end $$;

-- The Zonal Manager changes rules, weights, rewards, penalties, target range and the duty rule of the zone.
create function public.data_entry_perf_settings_save(p_zone uuid, p_values jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare cur record; s jsonb := coalesce(p_values->'settings', '{}'::jsonb); r jsonb; mn numeric; mx numeric; st numeric; me numeric; mi numeric;
begin
  if auth.uid() is null or p_zone is null or not private.has_permission('data_entry.team.edit', p_zone, null) then
    raise exception 'Zone manager access is required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.zones z where z.id = p_zone and z.status = 'active' and z.archived_at is null) then
    raise exception 'Zone not found' using errcode = '22023';
  end if;
  select * into cur from private.data_entry_perf_cfg(p_zone);
  begin
    mn := coalesce((s->>'min_weight')::numeric, cur.min_weight); mx := coalesce((s->>'max_weight')::numeric, cur.max_weight);
    st := coalesce((s->>'max_daily_step')::numeric, cur.max_daily_step);
    me := coalesce((s->>'met_pct')::numeric, cur.met_pct); mi := coalesce((s->>'miss_pct')::numeric, cur.miss_pct);
    if mn not between 10 and 100 or mx not between 100 and 300 or mn > mx then raise exception 'bad range'; end if;
    if st not between 0 and 50 or me not between 1 and 100 or mi not between 0 and 99 or mi >= me then raise exception 'bad values'; end if;
    insert into private.data_entry_perf_settings(zone_id, enabled, enabled_since, min_weight, max_weight, max_daily_step, met_pct, miss_pct,
      min_reports, need_attendance, need_duties_approved, need_vehicle, updated_by, updated_at)
    values (p_zone, coalesce((s->>'enabled')::boolean, cur.enabled),
      case when coalesce((s->>'enabled')::boolean, cur.enabled) then coalesce(cur.enabled_since, private.wf_today()) end,
      mn, mx, st, me, mi,
      coalesce((s->>'min_reports')::integer, cur.min_reports), coalesce((s->>'need_attendance')::boolean, cur.need_attendance),
      coalesce((s->>'need_duties_approved')::boolean, cur.need_duties_approved), coalesce((s->>'need_vehicle')::boolean, cur.need_vehicle),
      auth.uid(), now())
    on conflict (zone_id) do update set enabled = excluded.enabled,
      -- switching on again after a pause starts from that day; an unchanged switch keeps its day
      enabled_since = case when excluded.enabled and not private.data_entry_perf_settings.enabled then private.wf_today()
                           when excluded.enabled then private.data_entry_perf_settings.enabled_since end,
      min_weight = excluded.min_weight, max_weight = excluded.max_weight,
      max_daily_step = excluded.max_daily_step, met_pct = excluded.met_pct, miss_pct = excluded.miss_pct,
      min_reports = excluded.min_reports, need_attendance = excluded.need_attendance,
      need_duties_approved = excluded.need_duties_approved, need_vehicle = excluded.need_vehicle,
      updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    for r in select * from jsonb_array_elements(coalesce(p_values->'rules', '[]'::jsonb)) loop
      if not exists (select 1 from private.data_entry_perf_factors() f where f.factor = r->>'factor') then raise exception 'unknown factor'; end if;
      insert into private.data_entry_perf_factor_rules(zone_id, factor, enabled, weight, reward, penalty, updated_by, updated_at)
      select p_zone, e.factor, coalesce((r->>'enabled')::boolean, e.enabled), coalesce((r->>'weight')::numeric, e.weight),
             coalesce((r->>'reward')::numeric, e.reward), coalesce((r->>'penalty')::numeric, e.penalty), auth.uid(), now()
      from private.data_entry_perf_rules_for(p_zone) e where e.factor = r->>'factor'
      on conflict (zone_id, factor) do update set enabled = excluded.enabled, weight = excluded.weight, reward = excluded.reward,
        penalty = excluded.penalty, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    end loop;
  exception when raise_exception or invalid_text_representation or numeric_value_out_of_range or check_violation or invalid_parameter_value then
    raise exception 'Invalid performance settings' using errcode = '22023';
  end;
end $$;

-- Zonal Manager: recompute one hub day (after a correction, or to settle a day) and the target chain behind it.
create function public.data_entry_perf_refresh(p_hub uuid, p_day date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if auth.uid() is null or p_hub is null or not private.data_entry_is_zone_owner(p_hub) then
    raise exception 'Zone manager access is required' using errcode = '42501';
  end if;
  if p_day is null or p_day not between private.wf_today() - 60 and private.wf_today() then
    raise exception 'Choose a day within the last 60 days' using errcode = '22023';
  end if;
  if not private.data_entry_perf_on(p_hub, p_day) then
    raise exception 'Smart Performance is switched off for this zone, or the day is before the switch day' using errcode = '22023';
  end if;
  n := private.data_entry_perf_compute(p_hub, p_day);
  return jsonb_build_object('hub_id', p_hub, 'day', p_day, 'workers', n);
end $$;

-- Zonal Manager / responsible worker: the team's performance, duty status, target weights and fairness flags.
create function public.data_entry_perf_overview(p_hub uuid, p_days integer default 7)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare days integer := greatest(1, least(coalesce(p_days, 7), 31)); today date := private.wf_today(); d date; result jsonb;
begin
  if auth.uid() is null or p_hub is null or not private.data_entry_owner_or_head(p_hub, 'read') then
    raise exception 'Permission to read performance is required' using errcode = '42501';
  end if;
  for d in select g::date from generate_series(today - days + 1, today, interval '1 day') g loop
    if private.data_entry_perf_needs(p_hub, d) then perform private.data_entry_perf_compute(p_hub, d); end if;
  end loop;
  select jsonb_build_object(
    'hub_id', p_hub, 'today', today, 'from', today - days + 1, 'is_owner', private.data_entry_is_zone_owner(p_hub),
    'self_member', private.data_entry_my_member(p_hub),
    'settings', (select to_jsonb(c) from private.data_entry_perf_cfg((select zone_id from public.hubs where id = p_hub)) c),
    'rules', (select coalesce(jsonb_agg(to_jsonb(r) order by r.sort), '[]'::jsonb)
      from private.data_entry_perf_rules_for((select zone_id from public.hubs where id = p_hub)) r),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('member_id', t.member_id, 'name', e.full_name, 'code', e.employee_code,
        'level', m.level, 'weight_today', private.data_entry_target_weight(t.member_id, today),
        'duty_days_month', private.data_entry_duty_count(t.employee_id, date_trunc('month', today)::date, today)) order by e.full_name), '[]'::jsonb)
      from private.data_entry_target_team(p_hub) t join public.employees e on e.id = t.employee_id
      join public.data_entry_team_members m on m.id = t.member_id),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('member_id', p.member_id, 'work_date', p.work_date, 'status', p.status,
        'score', p.score, 'delta', p.delta_raw, 'duty_status', p.duty_status, 'duty_why', p.duty_detail->'why', 'pending', p.pending,
        'components', p.components) order by p.work_date desc, p.member_id), '[]'::jsonb)
      from private.data_entry_daily_performance p where p.hub_id = p_hub and p.work_date between today - days + 1 and today),
    'weights', (select coalesce(jsonb_agg(jsonb_build_object('member_id', w.member_id, 'effective_day', w.effective_day, 'source_day', w.source_day,
        'prior_weight', w.prior_weight, 'weight', w.weight, 'capped', w.capped, 'reasons', w.reasons) order by w.effective_day desc), '[]'::jsonb)
      from private.data_entry_target_weights w where w.effective_day between today - days + 1 and today + 1
        and w.member_id in (select member_id from private.data_entry_target_team(p_hub))),
    'flags', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'work_date', f.work_date, 'member_id', f.member_id, 'name', e.full_name,
        'kind', f.kind, 'status', f.status, 'detail', f.detail, 'note', f.decision_note, 'decided_at', f.decided_at, 'revision', f.revision)
        order by f.work_date desc, f.created_at desc), '[]'::jsonb)
      from private.data_entry_fairness_flags f join public.data_entry_team_members m on m.id = f.member_id
      join public.employees e on e.id = m.employee_id
      where f.hub_id = p_hub and f.work_date between today - days + 1 and today),
    'checks', (select coalesce(jsonb_agg(jsonb_build_object('work_date', k.work_date, 'member_id', k.member_id, 'kind', k.kind, 'done', k.done, 'note', k.note)), '[]'::jsonb)
      from private.data_entry_duty_checks k where k.hub_id = p_hub and k.work_date between today - days + 1 and today)
  ) into result;
  return result;
end $$;

-- Zonal Manager decides a flagged distribution. Heads and the worker himself never can.
create function public.data_entry_fairness_decide(p_flag uuid, p_decision text, p_note text, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
declare f private.data_entry_fairness_flags%rowtype; actor uuid := auth.uid(); note text := btrim(coalesce(p_note, ''));
begin
  if actor is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into f from private.data_entry_fairness_flags where id = p_flag for update;
  if not found or not private.data_entry_is_zone_owner(f.hub_id) then
    raise exception 'Zone manager access is required' using errcode = '42501';
  end if;
  if exists (select 1 from public.data_entry_team_members m join public.employees e on e.id = m.employee_id
      where m.id = f.member_id and e.profile_id = actor) then
    raise exception 'Nobody decides a case about their own work' using errcode = '42501';
  end if;
  if f.kind <> 'over_take' or p_decision not in ('confirmed','dismissed') or char_length(note) not between 3 and 500 then
    raise exception 'Choose confirmed or dismissed and write a reason' using errcode = '22023';
  end if;
  if p_revision is distinct from f.revision then raise exception 'The flag changed; reload and try again' using errcode = '40001'; end if;
  if f.work_date not between private.wf_today() - 60 and private.wf_today() then
    raise exception 'This flag is too old to change' using errcode = '22023';
  end if;
  update private.data_entry_fairness_flags set status = p_decision, decided_by = actor, decided_at = clock_timestamp(),
    decision_note = note, revision = revision + 1 where id = p_flag;
  -- performance and the target chain are recomputed from the decision; one flag can never be penalised twice
  perform private.data_entry_perf_compute(f.hub_id, f.work_date);
end $$;

-- A Head or the Zonal Manager verifies the vehicle load / departure duty. Never one's own; a team leader's only by the Zonal Manager.
create function public.data_entry_duty_check(p_hub uuid, p_day date, p_member uuid, p_kind text, p_done boolean, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare self uuid := private.data_entry_my_member(p_hub); actor uuid := auth.uid(); owner boolean := private.data_entry_is_zone_owner(p_hub);
begin
  if actor is null or not private.data_entry_owner_or_head(p_hub, 'duties') then
    raise exception 'Permission to verify duties is required' using errcode = '42501';
  end if;
  if self is not null and self = p_member then raise exception 'Nobody verifies their own duty' using errcode = '42501'; end if;
  if private.data_entry_member_is_leader(p_member) and not owner then
    raise exception 'A team leader''s work is verified by the Zonal Manager' using errcode = '42501';
  end if;
  if p_kind not in ('vehicle_load','vehicle_departure') or p_done is null
     or p_day is null or p_day not between private.wf_today() - 7 and private.wf_today()
     or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id = p_member) then
    raise exception 'Choose a worker of this hub, a duty and a day within the last seven days' using errcode = '22023';
  end if;
  if not private.data_entry_perf_on(p_hub, p_day) then
    raise exception 'Smart Performance is switched off for this zone, or the day is before the switch day' using errcode = '22023';
  end if;
  insert into private.data_entry_duty_checks(hub_id, work_date, member_id, kind, done, note, checked_by)
  values (p_hub, p_day, p_member, p_kind, p_done, left(coalesce(p_note, ''), 250), actor)
  on conflict (hub_id, work_date, member_id, kind) do update set done = excluded.done, note = excluded.note,
    checked_by = excluded.checked_by, checked_at = clock_timestamp();
  perform private.data_entry_perf_compute(p_hub, p_day);
end $$;

-- Staff: my own performance, duty days, target weight and why it changed. Scoped by the signed-in employee only.
create function public.data_entry_perf_mine(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid; days integer := greatest(1, least(coalesce(p_days, 7), 31)); today date := private.wf_today(); emp uuid;
begin
  select m.id, m.employee_id into me, emp from public.data_entry_team_members m
    join public.employees e on e.id = m.employee_id
    where e.profile_id = auth.uid() and e.status = 'active' and e.archived_at is null and m.is_active;
  if auth.uid() is null or me is null then
    return jsonb_build_object('member_id', null, 'rows', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'member_id', me, 'today', today, 'from', today - days + 1,
    'weight_today', private.data_entry_target_weight(me, today),
    'weight', (select to_jsonb(w) - 'member_id' from private.data_entry_target_weights w
      where w.member_id = me and w.effective_day <= today order by w.effective_day desc limit 1),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('effective_day', l.effective_day, 'source_day', l.source_day,
        'prior_weight', l.prior_weight, 'weight', l.weight, 'capped', l.capped, 'reasons', l.reasons, 'revision', l.revision) order by l.id desc), '[]'::jsonb)
      from (select * from private.data_entry_target_weight_log where member_id = me order by id desc limit 8) l),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('work_date', p.work_date, 'hub_id', p.hub_id, 'hub_name', coalesce(h.name_bn, h.name),
        'status', p.status, 'score', p.score, 'duty_status', p.duty_status, 'duty_why', p.duty_detail->'why', 'pending', p.pending,
        'components', p.components) order by p.work_date desc), '[]'::jsonb)
      from private.data_entry_daily_performance p join public.hubs h on h.id = p.hub_id
      where p.member_id = me and p.work_date between today - days + 1 and today),
    'duty_days_month', private.data_entry_duty_count(emp, date_trunc('month', today)::date, today),
    'flags_open', (select count(*) from private.data_entry_fairness_flags f where f.member_id = me and f.kind = 'over_take' and f.status = 'open'));
end $$;

revoke all on function public.data_entry_perf_settings_get(uuid), public.data_entry_perf_settings_save(uuid, jsonb),
  public.data_entry_perf_refresh(uuid, date), public.data_entry_perf_overview(uuid, integer),
  public.data_entry_fairness_decide(uuid, text, text, integer), public.data_entry_duty_check(uuid, date, uuid, text, boolean, text),
  public.data_entry_perf_mine(integer) from public, anon;
grant execute on function public.data_entry_perf_settings_get(uuid), public.data_entry_perf_settings_save(uuid, jsonb),
  public.data_entry_perf_refresh(uuid, date), public.data_entry_perf_overview(uuid, integer),
  public.data_entry_fairness_decide(uuid, text, text, integer), public.data_entry_duty_check(uuid, date, uuid, text, boolean, text),
  public.data_entry_perf_mine(integer) to authenticated;

do $private$
declare fn record;
begin
  for fn in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname in ('data_entry_perf_factors','data_entry_perf_cfg','data_entry_perf_on','data_entry_perf_rules_for',
      'data_entry_target_weight','data_entry_perf_judge','data_entry_perf_put','data_entry_shift_closed','data_entry_fairness_scan',
      'data_entry_perf_member','data_entry_assigned_basis','data_entry_scan_rows','data_entry_duty_day_sync','data_entry_duty_count','data_entry_weight_chain','data_entry_perf_compute',
      'data_entry_perf_needs','data_entry_perf_tick','data_entry_log_append_only')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn.sig);
  end loop;
end $private$;

-- Settles finished days automatically. Without pg_cron (CI, staging) the first overview of the day does the same.
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('data-entry-performance', '* * * * *', 'select private.data_entry_perf_tick()');
  end if;
end $cron$;
