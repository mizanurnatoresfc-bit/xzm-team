-- DE-S03 (Smart Data Entry 2.0 · Part 03) — Smart Performance & Final Release. DEMO hub end-to-end, rolled back.
--  A. Rules and settings (Zonal Manager only; validation; defaults).
--  B. A settled day: verified facts -> score, duty status; pending verification never punishes or finalises.
--  C. Next-day Target Weight: Basic Target untouched, step cap, range cap, reasons, chain over several days.
--  D. Fairness: flag, Zonal Manager decision, double-penalty guard, correction recomputes.
--  E. Duty completion rule, vehicle load / departure checks, nobody verifies their own work.
--  F. Low hub volume and protected workers are never penalised for it.
--  G. Monthly duty count in the existing hub register (one number, one day = one count, read-only).
--  H. Staff panel, overview, tick; security (roles, RLS, grants, audit, append-only).
begin;
set local time zone 'Asia/Dhaka';
create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $clock$
  select coalesce(nullif(current_setting('tests.de_now', true), '')::timestamptz, now()) $clock$;

-- Owner-role helpers (the API roles cannot read the private tables, so assertions read them here).
create function tests.s3_perf(p_member uuid, p_day date, p_col text) returns text language sql security definer set search_path = '' as $$
  select coalesce(to_jsonb(p)->>p_col, case when p_col = 'duty_why' then p.duty_detail->>'why' end) from private.data_entry_daily_performance p
  where p.member_id = p_member and p.hub_id = tests.id('hub_a1') and p.work_date = p_day $$;
create function tests.s3_comp(p_member uuid, p_day date, p_factor text, p_key text) returns text language sql security definer set search_path = '' as $$
  select p.components->p_factor->>p_key from private.data_entry_daily_performance p
  where p.member_id = p_member and p.hub_id = tests.id('hub_a1') and p.work_date = p_day $$;
create function tests.s3_weight(p_member uuid, p_day date) returns numeric language sql security definer set search_path = '' as $$
  select private.data_entry_target_weight(p_member, p_day) $$;
create function tests.s3_wrow(p_member uuid, p_day date, p_col text) returns text language sql security definer set search_path = '' as $$
  select to_jsonb(w)->>p_col from private.data_entry_target_weights w where w.member_id = p_member and w.effective_day = p_day $$;
create function tests.s3_wlog(p_member uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_target_weight_log where member_id = p_member $$;
create function tests.s3_flag(p_member uuid, p_day date, p_kind text, p_col text) returns text language sql security definer set search_path = '' as $$
  select to_jsonb(f)->>p_col from private.data_entry_fairness_flags f
  where f.member_id = p_member and f.work_date = p_day and f.kind = p_kind and f.hub_id = tests.id('hub_a1') $$;
create function tests.s3_flag_id(p_member uuid, p_day date) returns uuid language sql security definer set search_path = '' as $$
  select id from private.data_entry_fairness_flags where member_id = p_member and work_date = p_day and kind = 'over_take' $$;
create function tests.s3_flags(p_day date) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_fairness_flags where work_date = p_day $$;
create function tests.s3_dutydays(p_member uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_duty_days where member_id = p_member and counted $$;
-- The staff panel counts the duty days of THIS month only; on the first days of a month the fixture's D-1..D-3 are in the month before.
create function tests.s3_dutydays_month(p_member uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_duty_days where member_id = p_member and counted
    and work_date between date_trunc('month', current_date)::date and current_date $$;
create function tests.s3_duty(p_member uuid, p_day date) returns text language sql security definer set search_path = '' as $$
  select status from private.data_entry_duty_days where member_id = p_member and work_date = p_day $$;
create function tests.s3_snap(p_member uuid, p_day date, p_key text) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), p_day)->'workers'->p_member::text->>p_key $$;
create function tests.s3_snap2(p_member uuid, p_day date, p_a text, p_b text) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), p_day)->'workers'->p_member::text->p_a->>p_b $$;
create function tests.s3_rule_row(p_member uuid) returns text language sql security definer set search_path = '' as $$
  select working_minutes||'/'||break_minutes||'/'||initial_parcels_per_hour from private.data_entry_target_rules where member_id = p_member $$;
create function tests.s3_wlog_all() returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_target_weight_log $$;
create function tests.s3_month_duty(p_member uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_duty_days d where d.member_id = p_member and d.counted and d.work_date >= date_trunc('month', current_date) $$;
create function tests.s3_since(p_day date) returns void language sql security definer set search_path = '' as $$
  update private.data_entry_perf_settings set enabled_since = p_day where zone_id = tests.id('zone_a') $$;
create function tests.s3_on(p_day date) returns boolean language sql security definer set search_path = '' as $$
  select private.data_entry_perf_on(tests.id('hub_a1'), p_day) $$;
create function tests.s3_tick() returns integer language sql security definer set search_path = '' as $$
  select private.data_entry_perf_tick() $$;
create function tests.s3_perf_rows() returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_daily_performance $$;
create function tests.s3_count(p_table text) returns bigint language plpgsql security definer set search_path = '' as $$
declare n bigint; begin execute format('select count(*) from private.%I', p_table) into n; return n; end $$;
create function tests.s3_audit(p_table text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.audit_logs where module = 'data_entry' and table_name = p_table $$;

-- Stage one finished shift: day volume, general-register attendance, a start-of-day calculation (so the day's
-- assignment is recorded), then the reports (slot 3) and what the reviewer verified, then the final calculation.
-- rows: [{"e": employee, "m": member, "att": "present", "a": entered, "c": verified|null (null = not reviewed yet)}]
create function tests.s3_stage(p_day date, p_parcels integer, p_rows jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare r jsonb; hub uuid := tests.id('hub_a1'); boss uuid := tests.id('zonal_a');
begin
  insert into private.data_entry_seed_pickups values (hub, p_day, p_parcels, greatest(1, p_parcels / 10), boss)
    on conflict (hub_id, work_date) do update set parcels = excluded.parcels, merchants = excluded.merchants;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.attendance_records(employee_id, work_date, status, source)
    select (r->>'e')::uuid, p_day, coalesce(r->>'att', 'present'), 'manual'
    where not exists (select 1 from public.attendance_records x where x.employee_id = (r->>'e')::uuid and x.work_date = p_day);
  end loop;
  perform private.data_entry_target_refresh(hub, p_day, 'start');
  for r in select * from jsonb_array_elements(p_rows) loop
    if r->>'a' is not null then
      insert into private.data_entry_shift_reports(hub_id, work_date, member_id, slot, attempted, merchants, entry_minutes, note, correct, reviewed_by, reviewed_at)
      values (hub, p_day, (r->>'m')::uuid, 3, (r->>'a')::integer, 5, 240, '', (r->>'c')::integer,
              case when r->>'c' is not null then boss end, case when r->>'c' is not null then now() end);
      if r->>'c' is not null then
        insert into private.data_entry_target_observations(member_id, hub_id, work_date, entry_minutes, attempted, correct, merchants, verified_by)
        values ((r->>'m')::uuid, hub, p_day, 240, (r->>'a')::integer, (r->>'c')::integer, 5, boss);
      end if;
    end if;
  end loop;
  perform private.data_entry_target_refresh(hub, p_day, 'verified');
end $$;
-- Mark every pending report of a worker verified (what the reviewer does), then refresh.
create function tests.s3_verify(p_day date, p_member uuid, p_correct integer) returns void language plpgsql security definer set search_path = '' as $$
declare rep private.data_entry_shift_reports%rowtype;
begin
  select * into rep from private.data_entry_shift_reports where hub_id = tests.id('hub_a1') and work_date = p_day and member_id = p_member and slot = 3;
  update private.data_entry_shift_reports set correct = p_correct, reviewed_by = tests.id('zonal_a'), reviewed_at = now()
    where hub_id = rep.hub_id and work_date = p_day and member_id = p_member and slot = 3;
  insert into private.data_entry_target_observations(member_id, hub_id, work_date, entry_minutes, attempted, correct, merchants, verified_by)
  values (p_member, rep.hub_id, p_day, 240, rep.attempted, p_correct, 5, tests.id('zonal_a'));
  perform private.data_entry_target_refresh(rep.hub_id, p_day, 'verified');
end $$;
grant execute on all functions in schema tests to public;

select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values
  ('s3_a_user', tests.make_user('s3.alpha@test.local', 'S3 Alpha')),
  ('s3_b_user', tests.make_user('s3.beta@test.local', 'S3 Beta')),
  ('s3_c_user', tests.make_user('s3.gamma@test.local', 'S3 Gamma')),
  ('s3_t_user', tests.make_user('s3.leader@test.local', 'S3 Leader')),
  ('s3_x_user', tests.make_user('s3.other@test.local', 'S3 Other Hub'));
insert into tests.ids values
  ('s3_a', tests.active_employee('S3 Alpha', 'S3A', tests.id('hub_a1'), '01711000931', '9310101010', 15000, tests.id('s3_a_user'))),
  ('s3_b', tests.active_employee('S3 Beta', 'S3B', tests.id('hub_a1'), '01711000932', '9320101010', 15000, tests.id('s3_b_user'))),
  ('s3_c', tests.active_employee('S3 Gamma', 'S3C', tests.id('hub_a1'), '01711000933', '9330101010', 15000, tests.id('s3_c_user'))),
  ('s3_t', tests.active_employee('S3 Leader', 'S3T', tests.id('hub_a1'), '01711000934', '9340101010', 15000, tests.id('s3_t_user'))),
  ('s3_x', tests.active_employee('S3 Other', 'S3X', tests.id('hub_a2'), '01711000935', '9350101010', 15000, tests.id('s3_x_user')));
update public.employees set zone_id = tests.id('zone_a') where id in (tests.id('s3_a'),tests.id('s3_b'),tests.id('s3_c'),tests.id('s3_t'),tests.id('s3_x'));
insert into public.user_permission_overrides (user_id,permission_id,effect,scope_type,zone_id,reason)
select tests.id('zonal_a'),p.id,'grant','zone',tests.id('zone_a'),'DE-S03 zone-scoped Data Entry access' from public.permissions p where p.code='data_entry.team.edit';

select tests.login(tests.id('zonal_a'));
insert into tests.ids
select 's3m_' || right(name,1), public.data_entry_team_save(tests.id('zone_a'), id, case when name='s3_x' then tests.id('hub_a2') else tests.id('hub_a1') end, '{}'::uuid[], true, null)
from tests.ids where name in ('s3_a','s3_b','s3_c','s3_t','s3_x');
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
select public.data_entry_target_save(tests.id('hub_a2'), current_date, null, 'hub', '{"enabled":true}');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'schedule',
  '{"start_time":"18:00","open_minutes":360,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false,"late_grace":15}');
select public.data_entry_member_level_set(tests.id('zone_a'), tests.id('s3m_t'), 'team_leader',
  (select (m->>'revision')::integer from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s3m_t')::text));
select tests.logout();

-- volume history (forecast base) and the clock: 03:00 today = every shift of the days before has closed
insert into private.data_entry_seed_pickups select tests.id('hub_a1'), current_date - g, 200, 20, tests.id('zonal_a') from generate_series(1,14) g;
select set_config('tests.de_now', (current_date + time '03:00')::text || '+06', true);

-- ===== A0. The switch: off for every zone until the Zonal Manager turns it on ===================================
select private.data_entry_target_refresh(tests.id('hub_a1'), current_date, 'start');
select tests.ok((select count(*) from private.data_entry_target_runs where hub_id = tests.id('hub_a1') and work_date = current_date) >= 1
  and not tests.s3_on(current_date) and tests.s3_tick() = 0 and tests.s3_perf_rows() = 0,
  'A0a Smart Performance is off by default: with a calculated day on file the tick computes nothing and no row exists');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_perf_refresh(%L,current_date-1)', tests.id('hub_a1')), 'A0b a recompute is refused while the zone is off', '22023');
select tests.ok(jsonb_array_length(public.data_entry_perf_overview(tests.id('hub_a1'), 7)->'rows') = 0
  and (public.data_entry_perf_overview(tests.id('hub_a1'), 7)->'settings'->>'enabled')::boolean = false,
  'A0c opening the overview while off calculates nothing and says the engine is off');
select tests.throws(format('select public.data_entry_duty_check(%L,current_date,%L,%L,true)', tests.id('hub_a1'), tests.id('s3m_a'), 'vehicle_load'),
  'A0d a vehicle check is refused while off', '22023');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"settings":{"enabled":true}}'),
  'A0e only the Zonal Manager can switch it on (Hub Manager refused)', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"enabled":true}}');
select tests.ok((public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'enabled')::boolean
  and (public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'enabled_since')::date = current_date,
  'A0f the Zonal Manager switches the zone on; it applies from the switch day');
select tests.throws(format('select public.data_entry_perf_refresh(%L,current_date-1)', tests.id('hub_a1')), 'A0g a day before the switch day is never judged', '22023');
select tests.logout();
select tests.ok(tests.s3_on(current_date) and not tests.s3_on(current_date - 1) and tests.s3_perf_rows() = 0, 'A0h on from today only; history untouched');
-- the rest of this file works on earlier days, so the switch day is moved back (owner role, test only)
select tests.s3_since(current_date - 30);
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"max_daily_step":2}}');
select tests.ok((public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'enabled_since')::date = current_date - 30,
  'A0i saving other settings keeps the switch and its day');
select tests.ok((public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'max_daily_step')::numeric = 2
  and (public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'min_weight')::numeric = 80
  and (public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'max_weight')::numeric = 120
  and jsonb_array_length(public.data_entry_perf_settings_get(tests.id('zone_a'))->'rules') = 9,
  'A1 a zone starts with defaults: nine factors, range 80-120, step 2');
select tests.ok((select string_agg(r->>'factor', ',' order by (r->>'sort')::int) from jsonb_array_elements(public.data_entry_perf_settings_get(tests.id('zone_a'))->'rules') r)
  = 'attendance,on_time,assigned_done,daily_duties,big_parcel,team_support,vehicle_load,report_accuracy,fair_distribution',
  'A2 the nine factors are exactly: attendance, on time, assigned work, daily duties, big parcels, team support, vehicle load, report accuracy, fair distribution');
select public.data_entry_perf_settings_save(tests.id('zone_a'),
  '{"settings":{"max_daily_step":3},"rules":[{"factor":"team_support","weight":8,"reward":0.5,"penalty":0}]}');
select tests.ok((public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'max_daily_step')::numeric = 3
  and (select (r->>'weight')::numeric from jsonb_array_elements(public.data_entry_perf_settings_get(tests.id('zone_a'))->'rules') r where r->>'factor' = 'team_support') = 8,
  'A3 the Zonal Manager changes a weight, a reward and the daily step');
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"settings":{"min_weight":120,"max_weight":110}}'),
  'A4 an impossible target range is refused', '22023');
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"settings":{"met_pct":50,"miss_pct":60}}'),
  'A5 a miss threshold above the met threshold is refused', '22023');
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"rules":[{"factor":"luck","weight":5}]}'),
  'A6 an unknown factor is refused', '22023');
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"rules":[{"factor":"attendance","weight":500}]}'),
  'A7 a weight above 100 is refused', '22023');
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"max_daily_step":2},"rules":[{"factor":"team_support","weight":5,"reward":0.25,"penalty":0}]}');
select tests.logout();
select tests.login(tests.id('hub_mgr'));
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"settings":{"max_daily_step":10}}'),
  'A8 an unappointed Hub Manager cannot change rules', '42501');
select tests.throws(format('select public.data_entry_perf_settings_get(%L)', tests.id('zone_a')), 'A9 nor read them', '42501');
select tests.login(tests.id('s3_a_user'));
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"settings":{"max_daily_step":10}}'),
  'A10 a worker cannot change rules', '42501');
select tests.logout();

-- ===== B. A settled day ==========================================================================================
-- D-1: 200 parcels, four workers (assignment 50 each). Alpha 50/50, Beta 20/20, Gamma 90/90 (took Beta's work), Leader 40/40.
select tests.s3_stage(current_date - 1, 200, jsonb_build_array(
  jsonb_build_object('e', tests.id('s3_a'), 'm', tests.id('s3m_a'), 'a', 50, 'c', 50),
  jsonb_build_object('e', tests.id('s3_b'), 'm', tests.id('s3m_b'), 'a', 20, 'c', 20),
  jsonb_build_object('e', tests.id('s3_c'), 'm', tests.id('s3m_c'), 'a', 90, 'c', 90),
  jsonb_build_object('e', tests.id('s3_t'), 'm', tests.id('s3m_t'), 'a', 40, 'c', 40)));
-- while the shift still runs nothing is final
select set_config('tests.de_now', ((current_date - 1) + time '21:00')::text || '+06', true);
select tests.login(tests.id('zonal_a'));
select tests.ok((public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1)->>'workers')::int = 4, 'B1 the Zonal Manager can settle a day');
select tests.logout();
select tests.ok(tests.s3_perf(tests.id('s3m_a'), current_date - 1, 'status') = 'running'
  and tests.s3_duty(tests.id('s3m_a'), current_date - 1) = 'pending'
  and (select count(*) from private.data_entry_target_weights where weight <> prior_weight) = 0,
  'B2 while the shift runs the day is "running", the duty is pending and no target weight moves');
select set_config('tests.de_now', (current_date + time '03:00')::text || '+06', true);
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_perf(tests.id('s3m_a'), current_date - 1, 'status') = 'final'
  and tests.s3_perf(tests.id('s3m_a'), current_date - 1, 'score')::numeric = 100
  and tests.s3_comp(tests.id('s3m_a'), current_date - 1, 'assigned_done', 'state') = 'met'
  and tests.s3_comp(tests.id('s3m_a'), current_date - 1, 'attendance', 'state') = 'met'
  and tests.s3_comp(tests.id('s3m_a'), current_date - 1, 'report_accuracy', 'state') = 'met',
  'B3 a worker with everything verified gets a final score from verified facts');
select tests.ok(tests.s3_perf(tests.id('s3m_t'), current_date - 1, 'status') = 'final'
  and tests.s3_comp(tests.id('s3m_t'), current_date - 1, 'assigned_done', 'state') = 'neutral'
  and tests.s3_perf(tests.id('s3m_t'), current_date - 1, 'score')::numeric < 100,
  'B4 80 % of the assignment is neutral: it lowers the score a little but earns and costs nothing');
select tests.ok(tests.s3_perf(tests.id('s3m_c'), current_date - 1, 'status') = 'incomplete'
  and tests.s3_perf(tests.id('s3m_c'), current_date - 1, 'pending') like '%fair_distribution%'
  and tests.s3_perf(tests.id('s3m_c'), current_date - 1, 'delta_raw')::numeric = 0,
  'B5 a worker with an open fairness flag is "incomplete": no final performance and no target change');
select tests.ok(tests.s3_perf(tests.id('s3m_b'), current_date - 1, 'status') = 'incomplete'
  and tests.s3_comp(tests.id('s3m_b'), current_date - 1, 'assigned_done', 'state') = 'pending'
  and tests.s3_duty(tests.id('s3m_b'), current_date - 1) = 'completed',
  'B6 a colleague who ended far below the assignment is not punished on a pending decision (but his duty day still counts)');
select tests.ok(tests.s3_duty(tests.id('s3m_c'), current_date - 1) = 'pending' and tests.s3_dutydays(tests.id('s3m_c')) = 0,
  'B7 a pending duty is shown separately and is not counted as a duty day');

-- ===== C. Next-day Target Weight ==================================================================================
select tests.ok(tests.s3_weight(tests.id('s3m_a'), current_date) = 102
  and tests.s3_wrow(tests.id('s3m_a'), current_date, 'capped') = 'daily_step'
  and tests.s3_wrow(tests.id('s3m_a'), current_date, 'delta_raw')::numeric = 2.75,
  'C1 Alpha earned +2.75 but the daily step stops it at +2: weight 102 from the next working day, "daily_step" recorded');
select tests.ok(tests.s3_weight(tests.id('s3m_t'), current_date) = 101.75
  and tests.s3_weight(tests.id('s3m_c'), current_date) = 100 and tests.s3_weight(tests.id('s3m_b'), current_date) = 100
  and tests.s3_wrow(tests.id('s3m_c'), current_date, 'delta_applied')::numeric = 0
  and tests.s3_wrow(tests.id('s3m_c'), current_date, 'reasons') like '%Target unchanged until verification%',
  'C2 pending days move nothing: Beta and Gamma keep 100 and the stored reason says "unchanged until verification is complete"; the Leader moved by his verified +1.75');
select tests.ok(tests.s3_weight(tests.id('s3m_a'), current_date - 1) = 100, 'C3 the day itself keeps its own weight: only later days change');
select tests.ok(tests.s3_rule_row(tests.id('s3m_a')) = '480/60/60.00' and tests.s3_rule_row(tests.id('s3m_a')) is not null,
  'C4 Basic Target (the stored rule) is untouched by performance');
select tests.ok(jsonb_array_length((select reasons from private.data_entry_target_weights where member_id = tests.id('s3m_a') and effective_day = current_date)) = 5
  and (select reasons->0->>'bn' is not null and reasons->0->>'en' is not null from private.data_entry_target_weights where member_id = tests.id('s3m_a') and effective_day = current_date),
  'C5 every change stores its detailed reasons in Bangla and English');
select tests.ok(tests.s3_snap(tests.id('s3m_a'), current_date, 'target_weight_pct')::numeric = 102
  and tests.s3_snap(tests.id('s3m_b'), current_date, 'target_weight_pct')::numeric = 100
  and tests.s3_snap2(tests.id('s3m_a'), current_date, 'forecast', 'parcels')::int >= tests.s3_snap2(tests.id('s3m_b'), current_date, 'forecast', 'parcels')::int,
  'C6 the engine uses the Daily Target Weight: Alpha is planned at 102 %, Beta at 100 %, Alpha never gets less than Beta');
select tests.ok(tests.s3_snap(tests.id('s3m_a'), current_date - 1, 'target_weight_pct')::numeric = 100,
  'C7 an earlier day is still calculated with its own weight (history does not change)');
-- the Live Target is separate: a worker's live remaining work moves with verification, the weight does not
select tests.ok(tests.s3_snap2(tests.id('s3m_a'), current_date - 1, 'actual_remaining', 'parcels') is not null,
  'C8 Daily Target (weight) and Live Target (actual_remaining) are separate fields of the engine');

-- ===== D. Fairness ================================================================================================
select tests.ok(tests.s3_flag(tests.id('s3m_c'), current_date - 1, 'over_take', 'status') = 'open'
  and (tests.s3_flag(tests.id('s3m_c'), current_date - 1, 'over_take', 'detail')::jsonb->>'entered')::int = 90
  and tests.s3_flag(tests.id('s3m_b'), current_date - 1, 'under_assigned', 'status') = 'info',
  'D1 the suspicious distribution is flagged (Gamma 90 entered vs 50 assigned while Beta fell short) and Beta is marked as the colleague who received less');
select tests.ok(tests.s3_flags(current_date - 1) = 2, 'D2 only two flags exist: more entries alone flag nobody else (Alpha 50 and the Leader 40 are not flagged)');
select tests.login(tests.id('s3_t_user'));
select tests.throws(format('select public.data_entry_fairness_decide(%L,%L,%L,1)', tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'confirmed', 'taken without approval'),
  'D3 a team leader cannot decide a fairness case', '42501');
select tests.login(tests.id('s3_a_user'));
select tests.throws(format('select public.data_entry_fairness_decide(%L,%L,%L,1)', tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'confirmed', 'taken without approval'),
  'D4 a worker cannot decide a fairness case', '42501');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_fairness_decide(%L,%L,%L,1)', tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'confirmed', ''),
  'D5 a decision needs a written reason', '22023');
select tests.throws(format('select public.data_entry_fairness_decide(%L,%L,%L,7)', tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'confirmed', 'stale view'),
  'D6 a stale revision is refused', '40001');
select tests.throws(format('select public.data_entry_fairness_decide(%L,%L,%L,1)', tests.s3_flag_id(tests.id('s3m_b'), current_date - 1) , 'confirmed', 'x y z'),
  'D7 a decision on a missing flag is refused', '42501');
select public.data_entry_fairness_decide(tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'confirmed', 'took the colleague''s share without permission', 1);
select tests.logout();
select tests.ok(tests.s3_flag(tests.id('s3m_c'), current_date - 1, 'over_take', 'status') = 'confirmed'
  and tests.s3_perf(tests.id('s3m_c'), current_date - 1, 'status') = 'final'
  and tests.s3_comp(tests.id('s3m_c'), current_date - 1, 'fair_distribution', 'state') = 'missed'
  and tests.s3_comp(tests.id('s3m_c'), current_date - 1, 'assigned_done', 'state') = 'neutral',
  'D8 a confirmed decision makes Gamma final: fair distribution missed, and the extra work earns no reward');
select tests.ok(tests.s3_weight(tests.id('s3m_c'), current_date) = 99.5 and tests.s3_wrow(tests.id('s3m_c'), current_date, 'delta_raw')::numeric = -0.5,
  'D9 Gamma''s target goes down by 0.5 (rewards 1.5 minus the 2 penalty) from the next working day');
select tests.ok(tests.s3_comp(tests.id('s3m_b'), current_date - 1, 'assigned_done', 'state') = 'protected'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 1, 'status') = 'final'
  and tests.s3_weight(tests.id('s3m_b'), current_date) > 100,
  'D10 Beta, who got less because of the confirmed taking, is protected: no penalty, his target does not fall (it rises by his verified good parts)');
select tests.ok(tests.s3_duty(tests.id('s3m_c'), current_date - 1) = 'completed' and tests.s3_dutydays(tests.id('s3m_c')) = 1,
  'D11 once the decision is made Gamma''s duty day is counted');
-- the same incident can never be penalised twice
select tests.login(tests.id('zonal_a'));
select public.data_entry_fairness_decide(tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'confirmed', 'confirmed again after a second look', 2);
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_weight(tests.id('s3m_c'), current_date) = 99.5 and tests.s3_flags(current_date - 1) = 2
  and tests.s3_wlog(tests.id('s3m_c')) = 2,
  'D12 confirming again and recomputing twice leaves ONE penalty: weight 99.5, two flags, and no extra log entry (the log holds the waiting and the confirmed version)');
-- a wrong decision is corrected and everything is recomputed
select tests.login(tests.id('zonal_a'));
select public.data_entry_fairness_decide(tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'dismissed', 'Gamma had approval from the Head; the first decision was wrong', 3);
select tests.logout();
select tests.ok(tests.s3_comp(tests.id('s3m_c'), current_date - 1, 'fair_distribution', 'state') = 'met'
  and tests.s3_comp(tests.id('s3m_c'), current_date - 1, 'assigned_done', 'state') = 'met'
  and tests.s3_weight(tests.id('s3m_c'), current_date) = 102,
  'D13 a corrected decision recomputes Gamma: penalty gone, reward back, weight 102 (not 99.5 and not twice counted)');
select tests.ok(tests.s3_comp(tests.id('s3m_b'), current_date - 1, 'assigned_done', 'state') = 'missed'
  and tests.s3_weight(tests.id('s3m_b'), current_date) < 100,
  'D14 and Beta is judged on his own 40 % again (no protection once the taking is dismissed), so his target goes down');
select tests.ok(tests.s3_wlog(tests.id('s3m_c')) = 3 and tests.s3_audit('data_entry_fairness_flags') >= 4
  and tests.s3_audit('data_entry_target_weights') >= 4,
  'D15 every change is in the history: the weight log keeps every version and the audit log records the flag and weight changes');
select tests.login(tests.id('zonal_a'));
select public.data_entry_fairness_decide(tests.s3_flag_id(tests.id('s3m_c'), current_date - 1), 'confirmed', 'final answer after the audit meeting', 4);
select tests.logout();
select tests.ok(tests.s3_weight(tests.id('s3m_c'), current_date) = 99.5 and tests.s3_wlog(tests.id('s3m_c')) = 4,
  'D16 flipping back works and still counts one penalty (99.5), with a fourth log entry');

-- ===== F. Low hub volume =========================================================================================
-- D-2: only 40 parcels came to the hub (forecast was 200). Everybody did their 10.
select tests.s3_stage(current_date - 2, 40, jsonb_build_array(
  jsonb_build_object('e', tests.id('s3_a'), 'm', tests.id('s3m_a'), 'a', 10, 'c', 10),
  jsonb_build_object('e', tests.id('s3_b'), 'm', tests.id('s3m_b'), 'a', 10, 'c', 10),
  jsonb_build_object('e', tests.id('s3_c'), 'm', tests.id('s3m_c'), 'a', 10, 'c', 10),
  jsonb_build_object('e', tests.id('s3_t'), 'm', tests.id('s3m_t'), 'a', 10, 'c', 10)));
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 2);
select tests.logout();
select tests.ok(tests.s3_perf(tests.id('s3m_a'), current_date - 2, 'status') = 'final'
  and tests.s3_comp(tests.id('s3m_a'), current_date - 2, 'assigned_done', 'state') = 'met'
  and tests.s3_comp(tests.id('s3m_b'), current_date - 2, 'assigned_done', 'state') = 'met'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 2, 'score')::numeric = 100,
  'F1 fewer parcels at the hub than forecast do not lower anybody''s performance (judged against what was really assigned)');
select tests.ok(tests.s3_flags(current_date - 2) = 0, 'F2 and nothing is flagged on a quiet day');
-- chain over days: D-2 gives +2 for Alpha from D-1; D-1 then adds its own +2 on top of 102
select tests.ok(tests.s3_weight(tests.id('s3m_a'), current_date - 1) = 102 and tests.s3_weight(tests.id('s3m_a'), current_date) = 104,
  'F3 weights chain over working days: 100 -> 102 (from D-1) -> 104 (from today), each day capped at the step');
select tests.ok(tests.s3_weight(tests.id('s3m_a'), current_date - 2) = 100, 'F4 and the day before the first change still reads 100');

-- Range caps: the Zonal Manager narrows the range; the change also recomputes
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"min_weight":99,"max_weight":103}}');
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 2);
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_weight(tests.id('s3m_a'), current_date) = 103 and tests.s3_wrow(tests.id('s3m_a'), current_date, 'capped') = 'range',
  'F5 the Zonal Manager''s maximum stops growth: Alpha cannot pass 103 and "range" is recorded');
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"min_weight":80,"max_weight":120}}');
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 2);
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_weight(tests.id('s3m_a'), current_date) = 104, 'F6 restoring the range recomputes the chain back to 104');
-- a disabled factor stops counting; reward/penalty change takes effect on recompute
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"rules":[{"factor":"attendance","enabled":false},{"factor":"on_time","enabled":false}]}');
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 2);
select tests.logout();
select tests.ok(tests.s3_comp(tests.id('s3m_a'), current_date - 2, 'attendance', 'state') is null
  and tests.s3_wrow(tests.id('s3m_a'), current_date - 1, 'delta_raw')::numeric = 2.0,
  'F7 a factor the Zonal Manager switches off no longer counts (D-2 now earns 1 + 0.75 + 0.25 = 2.0)');
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"rules":[{"factor":"attendance","enabled":true},{"factor":"on_time","enabled":true}]}');
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 2);
select tests.logout();

-- ===== E. Duty completion rule and vehicle duty ====================================================================
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s3_a'), 'verify_reports', true, 'assign_duties', true));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s3_t'), 'verify_reports', true, 'assign_duties', true));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"need_vehicle":true}}');
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_duty(tests.id('s3m_b'), current_date - 1) = 'pending'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 1, 'duty_why') like '%vehicle_waiting_verification%'
  and tests.s3_comp(tests.id('s3m_b'), current_date - 1, 'vehicle_load', 'state') = 'pending'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 1, 'status') = 'incomplete',
  'E1 when the zone requires the vehicle duty, a day without its verification is pending and cannot be final');
select tests.ok(tests.s3_dutydays(tests.id('s3m_b')) = 1, 'E2 the duty count dropped back (only D-2 counts) while the vehicle check is missing');
select tests.login(tests.id('s3_a_user'));
select public.data_entry_duty_check(tests.id('hub_a1'), current_date - 1, tests.id('s3m_b'), 'vehicle_load', true, 'stayed until the van left');
select tests.throws(format('select public.data_entry_duty_check(%L,%L,%L,%L,true)', tests.id('hub_a1'), current_date - 1, tests.id('s3m_a'), 'vehicle_load'),
  'E3 a Head cannot verify their own vehicle duty', '42501');
select tests.throws(format('select public.data_entry_duty_check(%L,%L,%L,%L,true)', tests.id('hub_a1'), current_date - 1, tests.id('s3m_t'), 'vehicle_load'),
  'E4 a Head cannot verify a team leader''s duty', '42501');
select tests.throws(format('select public.data_entry_duty_check(%L,%L,%L,%L,true)', tests.id('hub_a1'), current_date - 9, tests.id('s3m_b'), 'vehicle_load'),
  'E5 a verification older than seven days is refused', '22023');
select tests.throws(format('select public.data_entry_duty_check(%L,%L,%L,%L,true)', tests.id('hub_a1'), current_date - 1, tests.id('s3m_b'), 'wash_the_van'),
  'E6 an unknown duty kind is refused', '22023');
select tests.login(tests.id('s3_t_user'));
select tests.throws(format('select public.data_entry_duty_check(%L,%L,%L,%L,true)', tests.id('hub_a1'), current_date - 1, tests.id('s3m_t'), 'vehicle_load'),
  'E7 a team leader cannot verify their own work', '42501');
select tests.login(tests.id('s3_b_user'));
select tests.throws(format('select public.data_entry_duty_check(%L,%L,%L,%L,true)', tests.id('hub_a1'), current_date - 1, tests.id('s3m_a'), 'vehicle_load'),
  'E8 a worker who is not a Head cannot verify duties', '42501');
select tests.login(tests.id('s3_x_user'));
select tests.throws(format('select public.data_entry_duty_check(%L,%L,%L,%L,true)', tests.id('hub_a1'), current_date - 1, tests.id('s3m_b'), 'vehicle_load'),
  'E9 a worker of another hub cannot verify here', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_duty_check(tests.id('hub_a1'), current_date - 1, tests.id('s3m_t'), 'vehicle_load', true, 'Zonal Manager verified the leader');
select public.data_entry_duty_check(tests.id('hub_a1'), current_date - 1, tests.id('s3m_a'), 'vehicle_load', true, '');
select public.data_entry_duty_check(tests.id('hub_a1'), current_date - 1, tests.id('s3m_c'), 'vehicle_load', true, '');
select tests.logout();
select tests.ok(tests.s3_duty(tests.id('s3m_b'), current_date - 1) = 'completed'
  and tests.s3_comp(tests.id('s3m_b'), current_date - 1, 'vehicle_load', 'state') = 'met'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 1, 'status') = 'final',
  'E10 once the vehicle duty is verified the duty is completed and the day can be final');
select tests.ok(tests.s3_duty(tests.id('s3m_t'), current_date - 1) = 'completed', 'E11 only the Zonal Manager could verify the leader, and it counted');
-- the verifier marks a duty not done: duty incomplete, a penalty, one count less
select tests.login(tests.id('s3_a_user'));
select public.data_entry_duty_check(tests.id('hub_a1'), current_date - 1, tests.id('s3m_b'), 'vehicle_departure', false, 'left before the van departed');
select tests.logout();
select tests.ok(tests.s3_duty(tests.id('s3m_b'), current_date - 1) = 'incomplete'
  and tests.s3_comp(tests.id('s3m_b'), current_date - 1, 'vehicle_load', 'state') = 'missed'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 1, 'duty_why') like '%vehicle_not_done%',
  'E12 a failed vehicle departure check makes the duty incomplete and is shown separately from pending');
select tests.login(tests.id('s3_a_user'));
select public.data_entry_duty_check(tests.id('hub_a1'), current_date - 1, tests.id('s3m_b'), 'vehicle_departure', true, 'corrected: he did stay');
select tests.logout();
select tests.ok(tests.s3_duty(tests.id('s3m_b'), current_date - 1) = 'completed', 'E13 a corrected check restores the duty day');
-- the Zonal Manager's counting rule: two verified reports are required
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"need_vehicle":false,"min_reports":2}}');
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_duty(tests.id('s3m_a'), current_date - 1) = 'incomplete'
  and tests.s3_perf(tests.id('s3m_a'), current_date - 1, 'duty_why') like '%report_missing%',
  'E14 the Zonal Manager''s duty rule is applied: with two verified reports required, one report leaves the day incomplete');
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"min_reports":1}}');
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_duty(tests.id('s3m_a'), current_date - 1) = 'completed', 'E15 back to one report: completed');

-- pending verification never punishes: a report still waiting for the reviewer
select tests.s3_stage(current_date - 3, 200, jsonb_build_array(
  jsonb_build_object('e', tests.id('s3_a'), 'm', tests.id('s3m_a'), 'a', 50, 'c', 50),
  jsonb_build_object('e', tests.id('s3_b'), 'm', tests.id('s3m_b'), 'a', 5, 'c', null),
  jsonb_build_object('e', tests.id('s3_c'), 'm', tests.id('s3m_c'), 'a', 50, 'c', 50),
  jsonb_build_object('e', tests.id('s3_t'), 'm', tests.id('s3m_t'), 'a', 50, 'c', 50)));
select tests.ok((select private.data_entry_perf_tick()) >= 4, 'H1 the tick settles days that have no fresh performance yet');
select tests.ok(tests.s3_perf(tests.id('s3m_b'), current_date - 3, 'status') = 'incomplete'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 3, 'score') is not null
  and tests.s3_wrow(tests.id('s3m_b'), current_date - 2, 'delta_applied')::numeric = 0
  and tests.s3_duty(tests.id('s3m_b'), current_date - 3) = 'pending',
  'H2 a report waiting for verification: the day is incomplete, the target does not move, the duty is pending');
select set_config('tests.logn', tests.s3_wlog_all()::text, true);
select private.data_entry_perf_tick();
select private.data_entry_perf_tick();
select tests.ok(tests.s3_wlog_all()::text = current_setting('tests.logn') and tests.s3_perf(tests.id('s3m_b'), current_date - 3, 'status') = 'incomplete',
  'H3 running the tick again and again changes nothing: no extra history, a pending day stays pending');
select tests.s3_verify(current_date - 3, tests.id('s3m_b'), 5);
select tests.ok((select private.data_entry_perf_tick()) >= 4 and tests.s3_perf(tests.id('s3m_b'), current_date - 3, 'status') = 'final'
  and tests.s3_duty(tests.id('s3m_b'), current_date - 3) = 'completed',
  'H4 after verification the next tick makes the day final and the duty day counted');

-- ===== G. Monthly duty count in the existing hub register ============================================================
select tests.login(tests.id('super'));
select tests.ok((select (p->>'de_duty_days')::int from jsonb_array_elements(public.att_month_sheet(tests.id('hub_a1'), current_date)->'people') p where p->>'code' = 'S3A')
   = tests.s3_month_duty(tests.id('s3m_a')),
  'G1 the register shows the worker''s data entry duty days for the month (a number, matching the module)');
select tests.logout();
select tests.ok(tests.s3_dutydays(tests.id('s3m_a')) = 3, 'G2 Alpha has three duty days (D-1, D-2, D-3); three reports... one day = one count');
-- several reports on one day still count once
insert into private.data_entry_shift_reports(hub_id, work_date, member_id, slot, attempted, merchants, entry_minutes, note, correct, reviewed_by, reviewed_at)
select tests.id('hub_a1'), current_date - 1, tests.id('s3m_a'), s, 10 * s, 3, 60 * s, '', 10 * s, tests.id('zonal_a'), now() from generate_series(1,2) s;
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_refresh(tests.id('hub_a1'), current_date - 1);
select tests.logout();
select tests.ok(tests.s3_dutydays(tests.id('s3m_a')) = 3 and (select count(*) from private.data_entry_duty_days where member_id = tests.id('s3m_a') and work_date = current_date - 1) = 1,
  'G3 three reports on one day are still ONE duty day');
-- a corrected, verified duty adjusts the monthly number
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"need_vehicle":true}}');
select public.data_entry_duty_check(tests.id('hub_a1'), current_date - 1, tests.id('s3m_a'), 'vehicle_load', false, 'Head reported he left early');
select tests.logout();
select tests.login(tests.id('super'));
select tests.ok((select (p->>'de_duty_days')::int from jsonb_array_elements(public.att_month_sheet(tests.id('hub_a1'), current_date)->'people') p where p->>'code' = 'S3A')
   = tests.s3_month_duty(tests.id('s3m_a'))
  and (select (p->>'de_duty_days')::int from jsonb_array_elements(public.att_month_sheet(tests.id('hub_a1'), current_date)->'people') p where p->>'code' = 'S3A') < 3,
  'G4 a correction of a verified duty lowers the register''s number at once');
select tests.ok(not (select p ?| array['target','performance','score','report','parcels','vehicle','weight'] from jsonb_array_elements(public.att_month_sheet(tests.id('hub_a1'), current_date)->'people') p limit 1),
  'G5 the register carries only the duty day count: no parcels, target, performance, report or vehicle data');
select tests.logout();
select tests.ok(not exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname like 'att\_%' and t.tgfoid::regproc::text like '%data_entry%'),
  'G6 nothing in the attendance register can trigger or change Data Entry');
select tests.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and p.proname like 'data\_entry\_%' and p.prosrc ~ '(att_day_sheets|att_day_lines|att_month_sheet)'
      and p.proname not in ('data_entry_target_snapshot','data_entry_report_gate')),
  'G7 no Data Entry function reads the hub monthly register');

-- ===== H. Staff panel, overview, security ==============================================================================
select tests.login(tests.id('s3_a_user'));
select tests.ok((public.data_entry_perf_mine(7)->>'member_id') = tests.id('s3m_a')::text
  and (public.data_entry_perf_mine(7)->>'weight_today')::numeric = tests.s3_weight(tests.id('s3m_a'), current_date)
  and jsonb_array_length(public.data_entry_perf_mine(7)->'rows') >= 3
  and (public.data_entry_perf_mine(7)->'history'->0->'reasons') is not null
  and (public.data_entry_perf_mine(7)->>'duty_days_month')::int = tests.s3_dutydays_month(tests.id('s3m_a')),
  'H5 the staff panel shows own rows, today''s weight, the reasons of the last change and the month''s duty days');
select tests.ok((select bool_and(r->>'work_date' >= (current_date - 6)::text) from jsonb_array_elements(public.data_entry_perf_mine(7)->'rows') r),
  'H6 the chart covers the last seven days');
select tests.ok(not exists (select 1 from jsonb_array_elements(public.data_entry_perf_mine(31)->'rows') r where (r->>'hub_id')::uuid <> tests.id('hub_a1')),
  'H7 only own rows are returned');
select tests.login(tests.id('s3_x_user'));
select tests.ok((public.data_entry_perf_mine(7)->>'member_id') = tests.id('s3m_x')::text
  and not exists (select 1 from jsonb_array_elements(public.data_entry_perf_mine(7)->'rows') r where (r->>'hub_id')::uuid = tests.id('hub_a1')),
  'H8 a worker of another hub sees only his own rows, none of Alpha''s');
select tests.login(tests.id('noroles'));
select tests.ok((public.data_entry_perf_mine(7)->>'member_id') is null, 'H9 a user outside the team gets an empty answer');
select tests.login(tests.id('s3_a_user'));
select tests.ok((public.data_entry_perf_overview(tests.id('hub_a1'), 7)->>'is_owner')::boolean = false
  and jsonb_array_length(public.data_entry_perf_overview(tests.id('hub_a1'), 7)->'members') = 4,
  'H10 a responsible worker (Head) can read the team overview but is not the owner');
select tests.throws(format('select public.data_entry_perf_refresh(%L,current_date-1)', tests.id('hub_a1')), 'H11 a Head cannot settle or recompute days', '42501');
select tests.throws(format('select public.data_entry_perf_settings_save(%L,%L)', tests.id('zone_a'), '{"settings":{"max_daily_step":9}}'), 'H12 a Head cannot change rules', '42501');
select tests.login(tests.id('s3_b_user'));
select tests.throws(format('select public.data_entry_perf_overview(%L,7)', tests.id('hub_a1')), 'H13 a worker who is not a Head cannot read the team overview', '42501');
select tests.login(tests.id('s3_x_user'));
select tests.throws(format('select public.data_entry_perf_overview(%L,7)', tests.id('hub_a1')), 'H14 a worker of another hub cannot read it', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format('select public.data_entry_perf_overview(%L,7)', tests.id('hub_a1')), 'H15 an unappointed Hub Manager cannot read it', '42501');
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format('select public.data_entry_perf_overview(%L,7)', tests.id('hub_a1')), 'H16 a manager of another zone cannot read it', '42501');
select tests.throws(format('select public.data_entry_perf_refresh(%L,current_date-1)', tests.id('hub_a1')), 'H17 nor settle days', '42501');
select tests.login(tests.id('zonal_a'));
select tests.ok((public.data_entry_perf_overview(tests.id('hub_a1'), 7)->>'is_owner')::boolean
  and jsonb_array_length(public.data_entry_perf_overview(tests.id('hub_a1'), 7)->'flags') = 2
  and jsonb_array_length(public.data_entry_perf_overview(tests.id('hub_a1'), 7)->'rules') = 9
  and jsonb_array_length(public.data_entry_perf_overview(tests.id('hub_a1'), 7)->'rows') >= 12,
  'H18 the Zonal Manager sees rows, weights, flags, checks and rules in one call');
select tests.throws(format('select public.data_entry_perf_refresh(%L,current_date-100)', tests.id('hub_a1')), 'H19 recomputing a day older than 60 days is refused', '22023');
select tests.logout();
select tests.login_anon();
select tests.throws('select public.data_entry_perf_mine(7)', 'H20 anonymous callers are refused (mine)');
select tests.throws(format('select public.data_entry_perf_overview(%L,7)', tests.id('hub_a1')), 'H21 anonymous callers are refused (overview)');
select tests.throws(format('select public.data_entry_perf_settings_get(%L)', tests.id('zone_a')), 'H22 anonymous callers are refused (settings)');
select tests.logout();
-- raw tables and private functions are closed to the API
select tests.login(tests.id('zonal_a'));
select tests.throws('select * from private.data_entry_daily_performance', 'H23 the performance table is not readable through the API', '42501');
select tests.throws('select * from private.data_entry_target_weights', 'H24 nor the weights', '42501');
select tests.throws('select * from private.data_entry_fairness_flags', 'H25 nor the flags', '42501');
select tests.throws('select * from private.data_entry_duty_days', 'H26 nor the duty days', '42501');
select tests.throws('select private.data_entry_perf_compute(null, current_date)', 'H27 the compute function is not callable from the API', '42501');
select tests.logout();
select tests.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('data_entry_perf_settings_get','data_entry_perf_settings_save','data_entry_perf_refresh','data_entry_perf_overview',
      'data_entry_fairness_decide','data_entry_duty_check','data_entry_perf_mine')
      and (not p.prosecdef or p.proconfig is null or not (array_to_string(p.proconfig, ',') like '%search_path=""%')
        or has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute'))),
  'H28 all seven new public functions are SECURITY DEFINER with an empty search path, closed to anonymous callers');
select tests.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname in ('data_entry_perf_compute','data_entry_perf_member','data_entry_weight_chain','data_entry_fairness_scan',
      'data_entry_duty_day_sync','data_entry_duty_count','data_entry_perf_tick','data_entry_target_weight','data_entry_assigned_basis')
      and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),
  'H29 the private engine functions are not executable by API roles');
select tests.ok(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private' and c.relname in ('data_entry_perf_settings','data_entry_perf_factor_rules','data_entry_daily_performance','data_entry_target_weights',
      'data_entry_target_weight_log','data_entry_fairness_flags','data_entry_duty_checks','data_entry_duty_days')
      and (has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'insert'))),
  'H30 the eight new tables grant nothing to API roles');
select tests.throws('delete from private.data_entry_daily_performance', 'H31 performance rows can never be deleted');
select tests.throws('delete from private.data_entry_fairness_flags', 'H32 flags can never be deleted');
select tests.throws('update private.data_entry_target_weight_log set weight = 1', 'H33 the weight log is append-only', '42501');
select tests.ok(tests.s3_audit('data_entry_perf_settings') >= 1 and tests.s3_audit('data_entry_perf_factor_rules') >= 1 and tests.s3_audit('data_entry_duty_checks') >= 1,
  'H34 rule changes and duty checks are in the audit log');
select tests.ok(tests.s3_count('data_entry_target_hubs') = 2 and tests.s3_count('data_entry_target_runs') > 0, 'H35 the existing engine tables are intact');

-- switching off stops everything; nothing already recorded is lost
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"enabled":false}}');
select tests.throws(format('select public.data_entry_perf_refresh(%L,current_date-1)', tests.id('hub_a1')), 'H36 after switching off a recompute is refused', '22023');
select tests.logout();
select set_config('tests.rows', tests.s3_perf_rows()::text, true);
select tests.ok(tests.s3_tick() = 0 and tests.s3_perf_rows()::text = current_setting('tests.rows') and tests.s3_weight(tests.id('s3m_a'), current_date) <> 100,
  'H37 switched off: the tick does nothing, recorded rows stay, and weights already earned keep applying');
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"enabled":true}}');
select tests.ok((public.data_entry_perf_settings_get(tests.id('zone_a'))->'settings'->>'enabled_since')::date = current_date,
  'H38 switching on again starts from that day');
select tests.logout();
select tests.s3_since(current_date - 30);

-- ===== I. Built on Part 02 (allocation ledger, duty items, queue) =========================================================
-- D-5: a Part 02 hub-day. The ledger says: Alpha entitled 50 / completed 50; Beta entitled 50 / completed 20 and received less because of
-- others (shortfall_by_others); Gamma entitled 50 / completed 90 with an extra-work question still open; the Leader entitled 50 / completed 50.
create function tests.s3_p2_stage(p_day date) returns void language plpgsql security definer set search_path = '' as $$
declare hub uuid := tests.id('hub_a1'); def uuid;
begin
  perform tests.s3_stage(p_day, 200, jsonb_build_array(
    jsonb_build_object('e', tests.id('s3_a'), 'm', tests.id('s3m_a'), 'a', 50, 'c', 50),
    jsonb_build_object('e', tests.id('s3_b'), 'm', tests.id('s3m_b'), 'a', 20, 'c', 20),
    jsonb_build_object('e', tests.id('s3_c'), 'm', tests.id('s3m_c'), 'a', 90, 'c', 90),
    jsonb_build_object('e', tests.id('s3_t'), 'm', tests.id('s3m_t'), 'a', 50, 'c', 50)));
  insert into private.data_entry_alloc(hub_id, work_date, member_id, entitled, completed, remaining, excess, shortfall_by_others)
  values (hub, p_day, tests.id('s3m_a'), 50, 50, 0, 0, 0), (hub, p_day, tests.id('s3m_b'), 50, 20, 30, 0, 30),
         (hub, p_day, tests.id('s3m_c'), 50, 90, 0, 40, 0), (hub, p_day, tests.id('s3m_t'), 50, 50, 0, 0, 0);
  insert into private.data_entry_queue(hub_id, work_date, kind, member_id, details)
  values (hub, p_day, 'allocation_excess', tests.id('s3m_c'), '{}'::jsonb);
  insert into private.data_entry_duty_defs(zone_id, title, recurrence, once_date, created_by, all_team)
  values (tests.id('zone_a'), 'Clean the sorting table', 'once', p_day, tests.id('zonal_a'), true) returning id into def;
  insert into private.data_entry_duty_items(def_id, hub_id, work_date, member_id, title, importance, impact, status)
  values (def, hub, p_day, tests.id('s3m_a'), 'Clean the sorting table', 'normal', 'low', 'verified'),
         (def, hub, p_day, tests.id('s3m_t'), 'Clean the sorting table', 'normal', 'low', 'submitted'),
         (def, hub, p_day, tests.id('s3m_b'), 'Clean the sorting table', 'normal', 'low', 'open');
  perform private.data_entry_perf_compute(hub, p_day);
end $$;
grant execute on function tests.s3_p2_stage(date) to public;
select tests.login(tests.id('zonal_a'));
select public.data_entry_perf_settings_save(tests.id('zone_a'), '{"settings":{"need_vehicle":false}}');
select tests.logout();
select tests.s3_p2_stage(current_date - 5);
select tests.ok(tests.s3_flags(current_date - 5) = 0, 'I1 a Part 02 hub-day makes no second set of flags: the allocation ledger and queue are the one mechanism');
select tests.ok(tests.s3_comp(tests.id('s3m_a'), current_date - 5, 'assigned_done', 'state') = 'met'
  and tests.s3_comp(tests.id('s3m_b'), current_date - 5, 'assigned_done', 'state') = 'protected'
  and tests.s3_comp(tests.id('s3m_b'), current_date - 5, 'assigned_done', 'ratio')::numeric = 0.4,
  'I2 the ledger''s entitlement is the assignment: Alpha 50/50 met; Beta 20/50 (the ledger says he received less because of others) is protected at once, not punished');
select tests.ok(tests.s3_perf(tests.id('s3m_c'), current_date - 5, 'status') = 'incomplete'
  and tests.s3_perf(tests.id('s3m_c'), current_date - 5, 'pending') like '%fair_distribution%',
  'I3 extra work still waiting in the Zonal Manager''s queue keeps Gamma''s day incomplete (no penalty, no target change)');
select tests.ok(tests.s3_comp(tests.id('s3m_a'), current_date - 5, 'daily_duties', 'state') = 'met'
  and tests.s3_comp(tests.id('s3m_t'), current_date - 5, 'daily_duties', 'state') = 'pending'
  and tests.s3_perf(tests.id('s3m_t'), current_date - 5, 'status') = 'incomplete'
  and tests.s3_duty(tests.id('s3m_t'), current_date - 5) = 'pending',
  'I4 Part 02 duties count: a verified duty is met, a submitted one is waiting for verification (day incomplete, duty pending)');
select tests.ok(tests.s3_comp(tests.id('s3m_b'), current_date - 5, 'daily_duties', 'state') = 'missed'
  and tests.s3_duty(tests.id('s3m_b'), current_date - 5) = 'incomplete'
  and tests.s3_perf(tests.id('s3m_b'), current_date - 5, 'duty_why') like '%duty_not_done%',
  'I5 an open Part 02 duty after the shift is a missed duty and the duty day is incomplete');
-- the Zonal Manager rejects the extra work in the Part 02 queue: Part 03 sees it
create function tests.s3_p2_reject(p_day date) returns void language plpgsql security definer set search_path = '' as $$
begin
  update private.data_entry_alloc set rule_break = true where hub_id = tests.id('hub_a1') and work_date = p_day and member_id = tests.id('s3m_c');
  update private.data_entry_queue set status = 'resolved', resolution = 'reject' where hub_id = tests.id('hub_a1') and work_date = p_day;
  perform private.data_entry_perf_compute(tests.id('hub_a1'), p_day);
end $$;
grant execute on function tests.s3_p2_reject(date) to public;
select tests.s3_p2_reject(current_date - 5);
select tests.ok(tests.s3_comp(tests.id('s3m_c'), current_date - 5, 'fair_distribution', 'state') = 'missed'
  and tests.s3_comp(tests.id('s3m_c'), current_date - 5, 'assigned_done', 'state') = 'neutral'
  and tests.s3_perf(tests.id('s3m_c'), current_date - 5, 'status') = 'final',
  'I6 a rejected extra-work case (Part 02 queue) is a confirmed unapproved taking: penalty once, no reward for the extra work');
select tests.ok(tests.s3_wrow(tests.id('s3m_c'), current_date - 4, 'delta_raw')::numeric < 0 and tests.s3_weight(tests.id('s3m_c'), current_date - 4) < 100,
  'I7 and Gamma''s next-day target goes down');
select tests.ok(tests.s3_flags(current_date - 5) = 0 and tests.s3_wlog(tests.id('s3m_c')) >= 1, 'I8 still no second flag table entry; the weight log shows the change');
rollback;
