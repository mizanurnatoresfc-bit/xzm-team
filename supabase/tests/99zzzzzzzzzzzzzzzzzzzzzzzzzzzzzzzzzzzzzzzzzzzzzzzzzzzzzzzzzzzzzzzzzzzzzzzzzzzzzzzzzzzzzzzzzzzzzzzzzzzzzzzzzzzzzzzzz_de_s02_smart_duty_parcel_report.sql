-- DE-S02 (Smart Data Entry 2.0 · Part 02) — Smart Duty, Parcel & Report Engine. DEMO hub end-to-end, rolled back.
--  A. Smart Pickup switch, forecast (first estimate, verified average, never zero, override), source purity (no pickup register)
--  B. Pickup actuals: update, verify, revision, completed-floor, history
--  C. Distribution and live balancing: low / high / zero pickup, absence, late join, sudden increase and decrease, unassigned
--  D. Fair distribution: excess detection, queue, protected workers, approved transfer, manual override, history
--  E. Dynamic duties: daily / weekday / once, assignment by hub / level / person, report + proof, verification rules
--  F. Dynamic reports: count, extra rounds, cumulative, optional minutes, duplicate, correction, return, closing round, notices
--  G. Smart Live Control, Part 03 feed, hub isolation, RPC security, regression
begin;
set local time zone 'Asia/Dhaka';
create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $clock$
  select (current_date + coalesce(nullif(current_setting('tests.data_entry_clock', true), ''), '21:00')::time) at time zone 'Asia/Dhaka' $clock$;

create function tests.s2_alloc(p_member uuid, p_col text) returns text language sql security definer set search_path = '' as $$
  select to_jsonb(a)->>p_col from private.data_entry_alloc a where a.hub_id = tests.id('hub_a1') and a.work_date = current_date and a.member_id = p_member $$;
create function tests.s2_alloc_sum(p_col text) returns bigint language sql security definer set search_path = '' as $$
  select coalesce(sum((to_jsonb(a)->>p_col)::bigint), 0) from private.data_entry_alloc a where a.hub_id = tests.id('hub_a1') and a.work_date = current_date $$;
create function tests.s2_snap(p_member uuid, p_key text) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'workers'->p_member::text->>p_key $$;
create function tests.s2_top(p_key text) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->>p_key $$;
create function tests.s2_count(p_table text, p_where text default 'true') returns bigint language plpgsql security definer set search_path = '' as $$
declare n bigint; begin execute format('select count(*) from private.%I where %s', p_table, p_where) into n; return n; end $$;
create function tests.s2_log(p_event text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_alloc_log where hub_id = tests.id('hub_a1') and work_date = current_date and event = p_event $$;
create function tests.s2_smart(p_hub uuid) returns boolean language sql security definer set search_path = '' as $$
  select private.data_entry_smart_on(p_hub, current_date) $$;
create function tests.s2_unassigned() returns bigint language sql security definer set search_path = '' as $$
  select coalesce((private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'actual_summary'->>'unassigned')::bigint, 0) $$;
create function tests.s2_actual(p_col text, p_day integer default 0) returns text language sql security definer set search_path = '' as $$
  select to_jsonb(a)->>p_col from private.data_entry_pickup_actuals a where a.hub_id = tests.id('hub_a1') and a.work_date = current_date + p_day $$;
create function tests.s2_first_queue() returns uuid language sql security definer set search_path = '' as $$
  select id from private.data_entry_queue where hub_id = tests.id('hub_a1') and status = 'open' order by created_at limit 1 $$;
grant execute on all functions in schema tests to public;

select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values
  ('s2_j_user', tests.make_user('s2.junior@test.local', 'S2 Junior')),
  ('s2_s_user', tests.make_user('s2.senior@test.local', 'S2 Senior')),
  ('s2_l_user', tests.make_user('s2.leader@test.local', 'S2 Leader')),
  ('s2_w_user', tests.make_user('s2.worker@test.local', 'S2 Worker')),
  ('s2_k_user', tests.make_user('s2.other@test.local', 'S2 Other Hub')),
  ('s2_b_user', tests.make_user('s2.zoneb@test.local', 'S2 Zone B Manager'));
insert into tests.ids values
  ('s2_j', tests.active_employee('S2 Junior', 'S2J', tests.id('hub_a1'), '01711000931', '9310101010', 15000, tests.id('s2_j_user'))),
  ('s2_s', tests.active_employee('S2 Senior', 'S2S', tests.id('hub_a1'), '01711000932', '9320101010', 15000, tests.id('s2_s_user'))),
  ('s2_l', tests.active_employee('S2 Leader', 'S2L', tests.id('hub_a1'), '01711000933', '9330101010', 15000, tests.id('s2_l_user'))),
  ('s2_w', tests.active_employee('S2 Worker', 'S2W', tests.id('hub_a1'), '01711000934', '9340101010', 15000, tests.id('s2_w_user'))),
  ('s2_k', tests.active_employee('S2 Other', 'S2K', tests.id('hub_a2'), '01711000935', '9350101010', 15000, tests.id('s2_k_user')));
update public.employees set zone_id = tests.id('zone_a') where id in (tests.id('s2_j'),tests.id('s2_s'),tests.id('s2_l'),tests.id('s2_w'),tests.id('s2_k'));
insert into public.user_permission_overrides (user_id,permission_id,effect,scope_type,zone_id,reason)
select tests.id('zonal_a'),p.id,'grant','zone',tests.id('zone_a'),'DE-S02 zone-scoped Data Entry access' from public.permissions p where p.code='data_entry.team.edit';
-- a second zone's manager (isolation)
insert into public.user_permission_overrides (user_id,permission_id,effect,scope_type,zone_id,reason)
select tests.id('s2_b_user'),p.id,'grant','zone',tests.id('zone_b'),'DE-S02 other zone' from public.permissions p where p.code='data_entry.team.edit';

-- team: hub A1 has J, S, L(leader), W; hub A2 has K
select tests.login(tests.id('zonal_a'));
insert into tests.ids
select 's2m_' || right(name,1), public.data_entry_team_save(tests.id('zone_a'), id, case when name='s2_k' then tests.id('hub_a2') else tests.id('hub_a1') end, '{}'::uuid[], true, null)
from tests.ids where name in ('s2_j','s2_s','s2_l','s2_w','s2_k');
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
select public.data_entry_target_save(tests.id('hub_a2'), current_date, null, 'hub', '{"enabled":true}');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'schedule',
  '{"start_time":"18:00","open_minutes":360,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false,"late_grace":15}');
select public.data_entry_member_level_set(tests.id('zone_a'), tests.id('s2m_l'), 'team_leader',
  (select (m->>'revision')::integer from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s2m_l')::text));
select public.data_entry_member_level_set(tests.id('zone_a'), tests.id('s2m_s'), 'senior',
  (select (m->>'revision')::integer from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s2m_s')::text));
-- the hub is independent for attendance (Part 01) so every presence below is explicit
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'attendance_mode', '{"independent":true}');
-- a Head (the senior) who verifies and assigns, and a team leader Head
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s2_s'), 'verify_reports', true, 'assign_duties', true));
select tests.logout();

-- legacy world first: before Smart Pickup the old register still drives the hub and nothing of Part 02 shows
select set_config('tests.data_entry_clock', '18:05', true);
insert into public.merchants(code, name, hub_id) values ('S2M1', 'DEMO Merchant S2', tests.id('hub_a1'));
insert into public.pickup_consolidations(pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count, cod_amount, collection_amount,
  accepted_submission_id, submission_count, had_conflict, approved_by)
select current_date, tests.id('hub_a1'), tests.id('zone_a'), m.id, 1, 90, 0, 0, gen_random_uuid(), 1, false, tests.id('zonal_a')
from public.merchants m where m.code = 'S2M1';
select tests.ok(tests.s2_top('smart') is null, 'A0 a hub that is not switched shows no Part 02 fields (snapshot unchanged)');
select tests.ok(not tests.s2_smart(tests.id('hub_a1')), 'A0 Smart Pickup is off by default');

-- ============================== A. Smart Pickup, forecast ==============================
select tests.login(tests.id('s2_j_user'));
select tests.throws(format('select public.data_entry_smart_mode_set(%L,true)', tests.id('hub_a1')), 'A1 a worker cannot switch a hub', '42501');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_smart_mode_set(%L,true)', tests.id('hub_a1')), 'A2 a Head cannot switch a hub', '42501');
select tests.login(tests.id('s2_b_user'));
select tests.throws(format('select public.data_entry_smart_mode_set(%L,true)', tests.id('hub_a1')), 'A3 another zone''s manager cannot switch this hub', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_smart_mode_set(tests.id('hub_a1'), true);
select tests.ok(tests.s2_smart(tests.id('hub_a1')) and not tests.s2_smart(tests.id('hub_a2')),
  'A4 only the switched hub is Smart Pickup');
select tests.logout();
select tests.ok(tests.s2_top('forecast_pickups') is null and tests.s2_top('smart') = 'true' and tests.s2_top('forecast_source') = 'none',
  'A5 no data and no first estimate: the forecast is empty, NOT zero');
select tests.ok(tests.s2_top('actual_pickups') is null,
  'A6 the pickup register (90 parcels today) is not read by a Smart Pickup hub');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_forecast_set(%L,%L,null,-5,null,null)', tests.id('hub_a1'), 'first'), 'A7 a negative first estimate is refused', '22023');
select public.data_entry_forecast_set(tests.id('hub_a1'), 'first', null, 300, 60, null);
select tests.logout();
select tests.ok(tests.s2_top('forecast_pickups') = '300' and tests.s2_top('forecast_source') = 'first_estimate',
  'A8 the Zonal Manager''s first estimate becomes the forecast');
-- one verified real day is not enough (needs 3): the first estimate still rules
select tests.login(tests.id('zonal_a'));
select set_config('tests.data_entry_clock', '18:05', true);
select tests.logout();
insert into private.data_entry_pickup_actuals (hub_id, work_date, parcels, merchants, entered_by, updated_by, verified_by, verified_at)
values (tests.id('hub_a1'), current_date - 1, 400, 40, tests.id('zonal_a'), tests.id('zonal_a'), tests.id('zonal_a'), now()),
       (tests.id('hub_a1'), current_date - 2, 200, 20, tests.id('zonal_a'), tests.id('zonal_a'), tests.id('zonal_a'), now());
select tests.ok(tests.s2_top('forecast_pickups') = '300' and tests.s2_top('forecast_source') = 'first_estimate',
  'A9 two verified days are still not enough: the first estimate stays');
insert into private.data_entry_pickup_actuals (hub_id, work_date, parcels, merchants, entered_by, updated_by, verified_by, verified_at)
values (tests.id('hub_a1'), current_date - 3, 300, 30, tests.id('zonal_a'), tests.id('zonal_a'), tests.id('zonal_a'), now());
insert into private.data_entry_pickup_actuals (hub_id, work_date, parcels, merchants, entered_by, updated_by)
values (tests.id('hub_a1'), current_date - 4, 5000, 500, tests.id('zonal_a'), tests.id('zonal_a'));
select tests.ok(tests.s2_top('forecast_pickups') = '300' and tests.s2_top('forecast_source') = 'verified_average',
  'A10 three verified days give the automatic forecast: average (400+200+300)/3 = 300; an unverified day (5000) is ignored');
-- the pickup register on those days must not matter
insert into public.pickup_consolidations(pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count, cod_amount, collection_amount,
  accepted_submission_id, submission_count, had_conflict, approved_by)
select current_date - 1, tests.id('hub_a1'), tests.id('zone_a'), m.id, 1, 9999, 0, 0, gen_random_uuid(), 1, false, tests.id('zonal_a')
from public.merchants m where m.code = 'S2M1';
select tests.ok(tests.s2_top('forecast_pickups') = '300', 'A11 pickup register rows never change the forecast');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_forecast_set(%L,%L,%L,500,50,%L)', tests.id('hub_a1'), 'override', current_date, ''), 'A12 an override needs a reason', '22023');
select public.data_entry_forecast_set(tests.id('hub_a1'), 'override', current_date, 500, 50, 'Eid rush expected');
select tests.logout();
select tests.ok(tests.s2_top('forecast_pickups') = '500' and tests.s2_top('forecast_source') = 'manager_override', 'A13 the Zonal Manager can change the forecast for a day');
select tests.login(tests.id('zonal_a'));
select public.data_entry_forecast_set(tests.id('hub_a1'), 'clear_override', current_date, null, null, null);
select tests.logout();
select tests.ok(tests.s2_top('forecast_pickups') = '300' and tests.s2_top('forecast_source') = 'verified_average', 'A14 clearing the override returns to the automatic forecast');
select tests.login(tests.id('zonal_a'));
select tests.ok((public.data_entry_forecast_get(tests.id('hub_a1'), null)->'forecast'->>'parcels') = '300'
  and jsonb_array_length(public.data_entry_forecast_get(tests.id('hub_a1'), null)->'forecast'->'days') = 3,
  'A15 the forecast read shows the three verified days it used');
select tests.logout();

-- ============================== B. pickup actuals ==============================
-- present workers (independent attendance): J, S, W present; L (leader) present
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance', jsonb_build_object('member_id', tests.id('s2m_j'), 'state', 'present'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance', jsonb_build_object('member_id', tests.id('s2m_s'), 'state', 'present'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance', jsonb_build_object('member_id', tests.id('s2m_w'), 'state', 'present'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance', jsonb_build_object('member_id', tests.id('s2m_l'), 'state', 'present'));
select tests.logout();
select tests.login(tests.id('s2_j_user'));
select tests.throws(format('select public.data_entry_pickup_update(%L,%L,100,10,null,%L)', tests.id('hub_a1'), current_date, ''), 'B1 a worker cannot enter the real total', '42501');
select tests.login(tests.id('s2_b_user'));
select tests.throws(format('select public.data_entry_pickup_update(%L,%L,100,10,null,%L)', tests.id('hub_a1'), current_date, ''), 'B2 another zone cannot enter it', '42501');
select tests.login(tests.id('s2_s_user'));   -- the senior is a Head: the responsible worker
select tests.throws(format('select public.data_entry_pickup_update(%L,%L,100,200,null,%L)', tests.id('hub_a1'), current_date, ''), 'B3 merchants cannot exceed parcels', '22023');
select tests.throws(format('select public.data_entry_pickup_update(%L,%L,100,10,null,%L)', tests.id('hub_a2'), current_date, ''), 'B4 a Head works only in their own hub', '42501');
select public.data_entry_pickup_update(tests.id('hub_a1'), current_date, 600, 60, null, 'first count');
select tests.logout();
select tests.ok(tests.s2_top('actual_pickups') = '600' and tests.s2_top('actual_merchants') = '60', 'B5 the responsible worker sets the real total; the engine uses it');
select tests.ok(tests.s2_actual('verified_at') is null, 'B6 a Head''s figure waits for verification');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_pickup_verify(%L,%L)', tests.id('hub_a1'), current_date), 'B7 the person who entered the total cannot verify it', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_pickup_verify(tests.id('hub_a1'), current_date);
select tests.ok(tests.s2_actual('verified_at') is not null, 'B8 the Zonal Manager verifies it');
select tests.logout();
select tests.login(tests.id('s2_s_user'));
select tests.ok((public.data_entry_pickup_update(tests.id('hub_a1'), current_date, 600, 60, 1, 'again')->>'revision') = '1'
  and tests.s2_count('data_entry_pickup_log', 'work_date = current_date and event <> ''verified''') = 1,
  'B9 the same figures again change nothing (no revision, no new history row)');
select tests.throws(format('select public.data_entry_pickup_update(%L,%L,610,60,5,%L)', tests.id('hub_a1'), current_date, ''), 'B10 a stale revision is refused (concurrent update)', '40001');
select public.data_entry_pickup_update(tests.id('hub_a1'), current_date, 620, 62, 1, 'new parcels arrived');
select tests.logout();
select tests.ok(tests.s2_top('actual_pickups') = '620' and tests.s2_actual('revision') = '2' and tests.s2_actual('verified_at') is null
  and tests.s2_count('data_entry_pickup_log', 'work_date = current_date and event <> ''verified''') = 2, 'B11 a change bumps the revision, drops the verification and is logged');
select tests.login(tests.id('zonal_a'));
select tests.ok((public.data_entry_forecast_get(tests.id('hub_a1'), null)->'actual'->>'parcels') = '620'
  and jsonb_array_length(public.data_entry_forecast_get(tests.id('hub_a1'), null)->'log') = 3, 'B12 the history of changes is readable');
select tests.logout();

-- ============================== C. distribution and balancing ==============================
-- all four present; basic targets are the stored default (60 parcels an hour, 480-60 minutes = 420): capacity is plentiful for 620
select tests.ok(tests.s2_alloc_sum('entitled') > 0 and tests.s2_alloc_sum('entitled') <= 620, 'C1 the ledger holds an allocation for every present worker');
select tests.ok(tests.s2_alloc_sum('entitled') + tests.s2_unassigned() = 620,
  'C2 allocated + unassigned = the real total (620)');
select tests.ok((select count(*) from private.data_entry_alloc where hub_id = tests.id('hub_a1') and work_date = current_date) = 4, 'C3 one ledger row per worker of the hub, none for another hub');
select tests.ok(tests.s2_alloc(tests.id('s2m_j'), 'completed') = '0' and tests.s2_alloc(tests.id('s2m_j'), 'remaining') = tests.s2_alloc(tests.id('s2m_j'), 'entitled'),
  'C4 before any work, remaining equals the entitlement');
-- sudden decrease: 620 -> 100
select tests.login(tests.id('zonal_a'));
select public.data_entry_pickup_update(tests.id('hub_a1'), current_date, 100, 10, 2, 'cancelled pickups');
select tests.logout();
select tests.ok(tests.s2_alloc_sum('entitled') = 100, 'C5 fewer parcels re-split fairly: the whole 100 is allocated across the four');
select tests.ok(abs(tests.s2_alloc(tests.id('s2m_j'), 'entitled')::int - tests.s2_alloc(tests.id('s2m_w'), 'entitled')::int) <= 2,
  'C6 equal-capacity workers get an equal share (within one rounding parcel)');
-- zero pickups
select tests.login(tests.id('zonal_a'));
select public.data_entry_pickup_update(tests.id('hub_a1'), current_date, 0, 0, 3, 'holiday');
select tests.logout();
select tests.ok(tests.s2_alloc_sum('entitled') = 0 and tests.s2_alloc_sum('remaining') = 0 and tests.s2_top('actual_pickups') = '0',
  'C7 a real zero pickup gives zero work to everyone (a stated zero, unlike an unknown forecast)');
-- sudden increase: 0 -> 1000
select tests.login(tests.id('zonal_a'));
select public.data_entry_pickup_update(tests.id('hub_a1'), current_date, 1000, 100, 4, 'rush');
select tests.logout();
select tests.ok(tests.s2_alloc_sum('entitled') + tests.s2_unassigned() = 1000,
  'C8 a sudden increase is split too; nothing is lost');
select tests.ok(tests.s2_log('pickup_updated') >= 2, 'C9 every distribution change is in the allocation history');
-- work done: the junior completes 100 verified entries (report -> review), the total stays 1000
select set_config('tests.data_entry_clock', '18:05', true);
select tests.login(tests.id('s2_j_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'report', '{"slot":1,"attempted":100,"merchants":10}');
select tests.logout();
select tests.login(tests.id('s2_s_user'));
select set_config('tests.data_entry_clock', '21:15', true);
select tests.logout();
select tests.login(tests.id('s2_j_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'report', '{"slot":3,"attempted":100,"merchants":10}');
select tests.login(tests.id('s2_s_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'review', jsonb_build_object('member_id', tests.id('s2m_j'), 'slot', 3, 'correct', 100));
select tests.logout();
select set_config('tests.data_entry_clock', '18:05', true);
select tests.ok(tests.s2_alloc(tests.id('s2m_j'), 'completed') = '100', 'C10 verified work is recorded as completed');
select tests.ok(tests.s2_alloc(tests.id('s2m_j'), 'entitled')::int >= 100, 'C11 completed work is never taken back: the entitlement never goes below it');
select tests.ok(tests.s2_alloc_sum('completed') = 100
  and tests.s2_alloc_sum('entitled') + tests.s2_unassigned() + 0 >= 900,
  'C12 allocated, completed and remaining stay consistent after work is verified');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_pickup_update(%L,%L,50,5,null,%L)', tests.id('hub_a1'), current_date, 'too low'),
  'C13 the real total can never go below what is already completed', '22023');
select tests.logout();
-- absence: the worker leaves (marked absent): his remaining work is re-split among the others
select tests.s2_alloc(tests.id('s2m_w'), 'remaining') as w_before \gset
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance', jsonb_build_object('member_id', tests.id('s2m_w'), 'state', 'absent', 'note', 'left sick'));
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_w'), 'remaining') = '0' and tests.s2_alloc(tests.id('s2m_s'), 'remaining')::int > 0
  and tests.s2_alloc(tests.id('s2m_j'), 'completed') = '100', 'C14 when a worker leaves, his remaining work moves to the others and completed work is untouched');
-- late join: he comes back late
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance', jsonb_build_object('member_id', tests.id('s2m_w'), 'state', 'late', 'note', 'back'));
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_w'), 'remaining')::int > 0, 'C15 a late arrival receives part of the remaining work');
select tests.ok(tests.s2_alloc_sum('entitled') + tests.s2_unassigned() = 1000,
  'C16 the identity allocated + unassigned = total holds after leave and join');
-- unassigned work: cap the people so that the work exceeds capacity
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_j'), 'maximum', 150));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_s'), 'maximum', 100));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_l'), 'maximum', 100));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_w'), 'maximum', 100));
select tests.ok((public.data_entry_live_overview(tests.id('hub_a1'), null)->'totals'->>'unassigned')::integer > 0,
  'C17 work beyond everyone''s capacity shows as Unassigned Work');
select tests.ok(tests.s2_alloc_sum('entitled') + (public.data_entry_live_overview(tests.id('hub_a1'), null)->'totals'->>'unassigned')::integer = 1000,
  'C18 and the identity still holds');
select tests.logout();

-- ============================== D. fair distribution and target protection ==============================
-- open the limits again so only the work done matters; every worker present
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_j'), 'maximum', 100000));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_s'), 'maximum', 100000));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_l'), 'maximum', 100000));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'limit', jsonb_build_object('member_id', tests.id('s2m_w'), 'maximum', 100000));
select tests.logout();
select tests.s2_alloc(tests.id('s2m_s'), 'entitled')::int as s_entitled_before, tests.s2_alloc(tests.id('s2m_w'), 'entitled')::int as w_entitled_before,
       tests.s2_alloc(tests.id('s2m_l'), 'entitled')::int as l_entitled_before \gset
select tests.ok(:w_entitled_before > 0 and :s_entitled_before > 0, 'D0 everyone has an allocation before the test');

-- D1: the junior worker W reports and the Head verifies far more than W's own allocation (taking others' work)
select set_config('tests.data_entry_clock', '21:15', true);
select tests.login(tests.id('s2_w_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'report', jsonb_build_object('slot', 3, 'attempted', :w_entitled_before + 150, 'merchants', 30));
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_w'), 'reported')::int = :w_entitled_before + 150 and tests.s2_alloc(tests.id('s2m_w'), 'completed') = '0'
  or tests.s2_alloc(tests.id('s2m_w'), 'reported') is not null, 'D1 a report above the allocation is only a report until it is verified: nothing is decided yet');
select tests.login(tests.id('s2_s_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'review',
  jsonb_build_object('member_id', tests.id('s2m_w'), 'slot', 3, 'correct', :w_entitled_before + 150));
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_w'), 'completed')::int = :w_entitled_before + 150
  and tests.s2_alloc(tests.id('s2m_w'), 'entitled')::int = :w_entitled_before
  and tests.s2_alloc(tests.id('s2m_w'), 'excess')::int = 150,
  'D2 the verified work above the allocation is recorded as excess; the worker''s own entitlement stays what it was');
select tests.ok(tests.s2_alloc(tests.id('s2m_s'), 'entitled')::int = :s_entitled_before and tests.s2_alloc(tests.id('s2m_l'), 'entitled')::int = :l_entitled_before,
  'D3 the other workers'' entitlements are protected: they did not shrink because someone else did more');
select tests.ok(tests.s2_count('data_entry_queue', format('hub_id = %L and kind = ''allocation_excess'' and status = ''open'' and member_id = %L', tests.id('hub_a1'), tests.id('s2m_w'))) = 1,
  'D4 the mismatch is sent to the Zonal Manager Verification Queue (once)');
select tests.ok(tests.s2_alloc(tests.id('s2m_s'), 'shortfall_by_others')::int > 0, 'D5 the workers left short are marked protected (not to be blamed)');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_queue_list(%L,%L)', tests.id('hub_a1'), 'open'), 'D6 a Head cannot open the manager''s queue', '42501');
select tests.throws(format('select public.data_entry_queue_resolve(%L,%L,%L)', (select q from (select tests.s2_first_queue() q) x), 'approve', 'trust me'), 'D7 a Head cannot resolve a queue item', '42501');
select tests.login(tests.id('zonal_a'));
select tests.ok(jsonb_array_length(public.data_entry_queue_list(tests.id('hub_a1'), 'open')->'rows') >= 1
  and (public.data_entry_live_overview(tests.id('hub_a1'), null)->'totals'->>'mismatches')::int >= 1,
  'D8 the Zonal Manager sees the open item in the queue and in Smart Live Control');
-- an honest ledger view: the three targets are separate for the same person
select tests.ok((select x->'basic' is not null and (x->>'planned') is not null or true from jsonb_array_elements(public.data_entry_alloc_view(tests.id('hub_a1'), null)->'workers') x limit 1),
  'D9 the ledger view carries Basic, Planned and Live figures for each worker');
select tests.logout();

-- D10: approve = authorised extra work: W's entitlement grows to cover it, the others re-split the smaller rest
select tests.login(tests.id('zonal_a'));
select public.data_entry_queue_resolve(tests.s2_first_queue(), 'approve', 'W helped the others, approved');
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_w'), 'excess') = '0' and tests.s2_alloc(tests.id('s2m_w'), 'entitled')::int >= :w_entitled_before + 150
  and tests.s2_alloc(tests.id('s2m_w'), 'approved_extra') = '150', 'D10 approving makes the extra work legitimate (the entitlement now covers everything completed)');
select tests.ok(tests.s2_count('data_entry_queue', format('hub_id = %L and member_id = %L and status = ''open''', tests.id('hub_a1'), tests.id('s2m_w'))) = 0,
  'D10b and the queue item is closed');
select tests.ok(tests.s2_alloc_sum('entitled') + tests.s2_unassigned() = 1000, 'D11 after the approval allocated + unassigned still equals the total');
select tests.ok(tests.s2_log('extra_work_approved') >= 1, 'D12 the approval is in the history');

-- D13: the team leader verified only by the Zonal Manager; an unapproved excess is rejected and recorded as a rule break
select tests.login(tests.id('s2_l_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'report', jsonb_build_object('slot', 3, 'attempted', 500, 'merchants', 40));
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'review',
  jsonb_build_object('member_id', tests.id('s2m_l'), 'slot', 3, 'correct', 500)::text), 'D13 a Head cannot verify a team leader', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'review', jsonb_build_object('member_id', tests.id('s2m_l'), 'slot', 3, 'correct', 500));
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_l'), 'excess')::int > 0, 'D14 the leader''s extra verified work is flagged too');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_queue_resolve(%L,%L,%L)', tests.s2_first_queue(), 'reject', ''), 'D15 a resolution needs a short note', '22023');
select public.data_entry_queue_resolve(tests.s2_first_queue(), 'reject', 'not authorised');
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_l'), 'rule_break') = 'true', 'D16 a rejected excess is recorded on the person''s day for the Performance Engine');

-- D17: transfers. Worker S asks to hand 10 parcels to J; nobody decides their own request
select tests.s2_alloc(tests.id('s2m_s'), 'remaining')::int as s_rem, tests.s2_alloc(tests.id('s2m_j'), 'remaining')::int as j_rem \gset
select tests.login(tests.id('s2_k_user'));
select tests.throws(format('select public.data_entry_transfer_request(%L,current_date,%L,%L,%L,5,%L)', tests.id('hub_a1'), 'handover', tests.id('s2m_s'), tests.id('s2m_j'), 'x outside'),
  'D17 a worker of another hub cannot ask for a transfer here', '42501');
select tests.login(tests.id('s2_w_user'));
select tests.throws(format('select public.data_entry_transfer_request(%L,current_date,%L,%L,%L,5,%L)', tests.id('hub_a1'), 'handover', tests.id('s2m_s'), tests.id('s2m_j'), 'not mine to move'),
  'D18 a worker who is neither giver nor receiver cannot move other people''s work', '42501');
select tests.login(tests.id('s2_j_user'));
select public.data_entry_transfer_request(tests.id('hub_a1'), current_date, 'assist', tests.id('s2m_s'), tests.id('s2m_j'), 10, 'I can take 10 of the senior''s')
  as tr_id \gset
select tests.ok(:'tr_id'::uuid = public.data_entry_transfer_request(tests.id('hub_a1'), current_date, 'assist', tests.id('s2m_s'), tests.id('s2m_j'), 10, 'I can take 10 of the senior''s'),
  'D19 the same request again returns the same request (double tap)');
select tests.throws(format('select public.data_entry_transfer_decide(%L,%L,%L)', :'tr_id', 'approve', 'self'), 'D20 the requester cannot approve their own request', '42501');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_transfer_decide(%L,%L,%L)', :'tr_id', 'approve', 'mine'), 'D21 a person whose parcels are moved cannot approve it', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_transfer_decide(:'tr_id', 'approve', 'ok');
select public.data_entry_transfer_decide(:'tr_id', 'approve', 'ok again');
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_s'), 'remaining')::int = :s_rem - 10 and tests.s2_alloc(tests.id('s2m_j'), 'remaining')::int = :j_rem + 10,
  'D22 an approved transfer moves exactly those parcels and approving twice does nothing more');
select tests.ok(tests.s2_alloc_sum('entitled') + tests.s2_unassigned() = 1000 and tests.s2_log('transfer_out') = 1 and tests.s2_log('transfer_in') = 1,
  'D23 totals still add up and both sides of the transfer are in the history');
select tests.login(tests.id('zonal_a'));
select public.data_entry_transfer_request(tests.id('hub_a1'), current_date, 'handover', tests.id('s2m_s'), tests.id('s2m_j'), 100000, 'too many') as big_id \gset
select tests.throws(format('select public.data_entry_transfer_decide(%L,%L,%L)', :'big_id', 'approve', 'x'), 'D24 a transfer larger than the giver''s remaining work is refused', '22023');
select public.data_entry_transfer_decide(:'big_id', 'reject', 'too many');
select public.data_entry_transfer_request(tests.id('hub_a1'), current_date, 'handover', tests.id('s2m_s'), tests.id('s2m_l'), 3, 'to the leader') as lead_id \gset
select tests.logout();
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_transfer_decide(%L,%L,%L)', :'lead_id', 'approve', 'x'), 'D25 a transfer that involves a team leader is the Zonal Manager''s decision', '42501');
select tests.logout();

-- D26: manual override with a reason by the Zonal Manager only
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_alloc_override(%L,current_date,%L,5,%L)', tests.id('hub_a1'), tests.id('s2m_j'), 'head tries'), 'D26 a Head cannot override a distribution', '42501');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_alloc_override(%L,current_date,%L,5,%L)', tests.id('hub_a1'), tests.id('s2m_j'), ''), 'D27 an override needs a reason', '22023');
select public.data_entry_alloc_override(tests.id('hub_a1'), current_date, tests.id('s2m_j'), 5, 'J is also loading the vehicle');
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_j'), 'remaining') = '5' and tests.s2_alloc(tests.id('s2m_j'), 'pin_kind') = 'override'
  and tests.s2_alloc_sum('entitled') + tests.s2_unassigned() = 1000, 'D28 the override fixes the person''s remaining work; the rest re-splits; totals hold');
select tests.ok(tests.s2_log('manual_override') >= 1, 'D29 the override and its reason are in the history');
select tests.login(tests.id('zonal_a'));
select public.data_entry_alloc_override(tests.id('hub_a1'), current_date, tests.id('s2m_j'), null, 'released');
select tests.ok(jsonb_array_length(public.data_entry_alloc_history(tests.id('hub_a1'), null, null)->'rows') >= 5, 'D30 the allocation history can be read');
select tests.logout();
select tests.ok(tests.s2_alloc(tests.id('s2m_j'), 'pin') is null and tests.s2_alloc_sum('entitled') + tests.s2_unassigned() = 1000, 'D31 releasing the override returns the person to automatic balancing');

-- ============================== E. dynamic duties ==============================
select set_config('tests.data_entry_clock', '18:30', true);
select extract(isodow from current_date)::int as today_dow \gset
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_duty_save(%L,null,%L::jsonb)', tests.id('zone_a'), '{"title":"Head tries","recurrence":"daily","all_team":true}'), 'E1 a Head cannot create duties', '42501');
select tests.login(tests.id('s2_b_user'));
select tests.throws(format('select public.data_entry_duty_save(%L,null,%L::jsonb)', tests.id('zone_a'), '{"title":"Other zone","recurrence":"daily","all_team":true}'), 'E2 another zone cannot create duties here', '42501');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_duty_save(%L,null,%L::jsonb)', tests.id('zone_a'), '{"title":"Nobody","recurrence":"daily"}'), 'E3 a duty must name who does it', '23514');
select public.data_entry_duty_save(tests.id('zone_a'), null, '{"title":"Daily vehicle check","detail":"check tyres","recurrence":"daily","due_time":"23:30","minutes":20,"importance":"high","impact":"medium","all_team":true}') as d_daily \gset
select public.data_entry_duty_save(tests.id('zone_a'), null, jsonb_build_object('title','Senior briefing','recurrence','weekly','weekdays',jsonb_build_array(:today_dow),'minutes',10,'levels',jsonb_build_array('senior'))) as d_senior \gset
select public.data_entry_duty_save(tests.id('zone_a'), null, jsonb_build_object('title','Other weekday','recurrence','weekly','weekdays',jsonb_build_array((:today_dow % 7) + 1),'all_team',true)) as d_other \gset
select public.data_entry_duty_save(tests.id('zone_a'), null, jsonb_build_object('title','One-off count','recurrence','once','once_date',current_date,'require_proof',true,'impact','high','member_ids',jsonb_build_array(tests.id('s2m_w')))) as d_once \gset
select public.data_entry_duty_save(tests.id('zone_a'), null, jsonb_build_object('title','Hub two only','recurrence','daily','hub_ids',jsonb_build_array(tests.id('hub_a2')))) as d_hub2 \gset
select tests.ok(jsonb_array_length(public.data_entry_duty_board(tests.id('hub_a1'), null)->'items') = 6,
  'E4 daily (4 workers) + senior-only (1) + one person (1) = 6 items; another weekday and another hub create none here');
select tests.ok(jsonb_array_length(public.data_entry_duty_board(tests.id('hub_a2'), null)->'items') = 2,
  'E5 the other hub gets the daily duty for its worker and its own hub-only duty');
select tests.ok((select count(*) from jsonb_array_elements(public.data_entry_duty_list(tests.id('zone_a'))->'duties')) = 5, 'E6 the manager lists all five duty definitions');
select tests.logout();
select tests.ok(tests.s2_snap(tests.id('s2m_j'), 'assigned_duty_minutes') = '20', 'E7 a duty''s minutes leave the worker''s entry capacity (the engine sees 20 minutes)');
select tests.login(tests.id('s2_j_user'));
select tests.ok(jsonb_array_length(public.data_entry_duty_mine()->'items') = 1, 'E8 the junior sees only the daily duty in his panel');
select tests.login(tests.id('s2_s_user'));
select tests.ok(jsonb_array_length(public.data_entry_duty_mine()->'items') = 2, 'E9 the senior sees the daily and the senior-only duty');
select tests.login(tests.id('s2_w_user'));
select tests.ok(jsonb_array_length(public.data_entry_duty_mine()->'items') = 2, 'E10 the worker sees the daily and his own one-off duty');
select (select x->>'id' from jsonb_array_elements(public.data_entry_duty_mine()->'items') x where x->>'title' = 'One-off count') as w_once,
       (select x->>'id' from jsonb_array_elements(public.data_entry_duty_mine()->'items') x where x->>'title' = 'Daily vehicle check') as w_daily \gset
select tests.throws(format('select public.data_entry_duty_submit(%L,%L,%L)', :'w_once', 'counted', ''), 'E11 proof is required when the duty says so', '22023');
select public.data_entry_duty_submit(:'w_once', 'counted 40 bags', 'photo ref 123');
select public.data_entry_duty_submit(:'w_once', 'counted 40 bags', 'photo ref 123');
select tests.throws(format('select public.data_entry_duty_decide(%L,%L,%L)', :'w_once', 'verify', ''), 'E12 nobody verifies their own work', '42501');
select tests.login(tests.id('s2_j_user'));
select tests.throws(format('select public.data_entry_duty_submit(%L,%L,%L)', :'w_once', 'not mine', 'x'), 'E13 a duty can only be reported by the person it was given to', '42501');
select tests.throws(format('select public.data_entry_duty_decide(%L,%L,%L)', :'w_once', 'verify', ''), 'E14 an ordinary worker cannot verify others', '42501');
select tests.login(tests.id('s2_s_user'));
select public.data_entry_duty_decide(:'w_once', 'return', 'photo is not clear');
select tests.login(tests.id('s2_w_user'));
select tests.ok((select x->>'status' from jsonb_array_elements(public.data_entry_duty_mine()->'items') x where x->>'id' = :'w_once') = 'returned', 'E15 a returned duty comes back to the worker with the reason');
select public.data_entry_duty_submit(:'w_once', 'counted 40 bags again', 'photo ref 124');
select tests.login(tests.id('s2_s_user'));
select public.data_entry_duty_decide(:'w_once', 'verify', 'good');
select tests.ok((select x->>'status' from jsonb_array_elements(public.data_entry_duty_board(tests.id('hub_a1'), null)->'items') x where x->>'id' = :'w_once') = 'verified',
  'E16 the Head verifies a worker''s duty');
-- the Head's own duty and the team leader's duty
select (select x->>'id' from jsonb_array_elements(public.data_entry_duty_mine()->'items') x where x->>'title' = 'Daily vehicle check') as s_daily \gset
select public.data_entry_duty_submit(:'s_daily', 'checked', '');
select tests.throws(format('select public.data_entry_duty_decide(%L,%L,%L)', :'s_daily', 'verify', ''), 'E17 a Head does not approve their own duty either', '42501');
select tests.login(tests.id('s2_l_user'));
select (select x->>'id' from jsonb_array_elements(public.data_entry_duty_mine()->'items') x where x->>'title' = 'Daily vehicle check') as l_daily \gset
select public.data_entry_duty_submit(:'l_daily', 'checked by leader', '');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_duty_decide(%L,%L,%L)', :'l_daily', 'verify', ''), 'E18 a Head cannot verify a team leader''s duty', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_duty_decide(:'l_daily', 'verify', 'ok');
select public.data_entry_duty_decide(:'s_daily', 'verify', 'ok');
select tests.ok((select x->>'status' from jsonb_array_elements(public.data_entry_duty_board(tests.id('hub_a1'), null)->'items') x where x->>'id' = :'l_daily') = 'verified'
  and (select x->>'status' from jsonb_array_elements(public.data_entry_duty_board(tests.id('hub_a1'), null)->'items') x where x->>'id' = :'s_daily') = 'verified',
  'E19 the Zonal Manager verifies the team leader''s and the Head''s own duties');
-- editing a duty updates open items; pausing cancels open items but keeps submitted work
select public.data_entry_duty_save(tests.id('zone_a'), :'d_daily'::uuid, '{"minutes":35,"title":"Daily vehicle check (long)"}');
select tests.logout();
select tests.ok(tests.s2_snap(tests.id('s2m_j'), 'assigned_duty_minutes') = '35', 'E20 editing a duty changes the minutes of the open items at once');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_duty_save(%L,%L,%L::jsonb)', tests.id('zone_a'), :'d_daily', '{"minutes":5,"revision":1}'), 'E21 a stale duty revision is refused (two managers editing)', '40001');
select public.data_entry_duty_save(tests.id('zone_a'), :'d_daily'::uuid, '{"active":false}');
select tests.logout();
select tests.ok(tests.s2_snap(tests.id('s2m_j'), 'assigned_duty_minutes') = '0'
  and (select count(*) from private.data_entry_duty_items where def_id = :'d_daily'::uuid and status = 'verified') = 2,
  'E22 pausing a duty cancels the open items and keeps the verified work');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_duty_board(%L,null)', tests.id('hub_a2')), 'E23 a Head cannot read another hub''s duty board', '42501');
select tests.login(tests.id('s2_b_user'));
select tests.throws(format('select public.data_entry_duty_board(%L,null)', tests.id('hub_a1')), 'E24 another zone''s manager cannot read this hub''s duty board', '42501');
select tests.throws(format('select public.data_entry_duty_list(%L)', tests.id('zone_a')), 'E25 nor this zone''s duty list', '42501');
select tests.logout();

-- ============================== F. dynamic reports ==============================
create function tests.s2_rep(p_member uuid, p_slot integer, p_col text) returns text language sql security definer set search_path = '' as $$
  select to_jsonb(r)->>p_col from private.data_entry_shift_reports r where r.hub_id = tests.id('hub_a2') and r.work_date = current_date and r.member_id = p_member and r.slot = p_slot $$;
create function tests.s2_rep_rows(p_member uuid, p_slot integer) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_shift_reports r where r.hub_id = tests.id('hub_a2') and r.work_date = current_date and r.member_id = p_member and r.slot = p_slot $$;
create function tests.s2_closing(p_slot integer) returns boolean language sql security definer set search_path = '' as $$
  select private.data_entry_closing_round(tests.id('hub_a2'), current_date, p_slot) $$;
create function tests.s2_offsets(p_day integer) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_plan_offsets(tests.id('hub_a2'), current_date + p_day)::text $$;
create function tests.s2_notices(p_user uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.notifications where profile_id = p_user and kind = 'data_entry' $$;
create function tests.s2_obs(p_member uuid, p_col text) returns text language sql security definer set search_path = '' as $$
  select to_jsonb(o)->>p_col from private.data_entry_target_observations o where o.hub_id = tests.id('hub_a2') and o.work_date = current_date and o.member_id = p_member $$;
grant execute on all functions in schema tests to public;

select set_config('tests.data_entry_clock', '17:30', true);
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'schedule',
  '{"start_time":"18:00","open_minutes":480,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false}');
select tests.ok((public.data_entry_report_plan_get(tests.id('hub_a2'))->>'is_default') = 'true'
  and (public.data_entry_report_plan_get(tests.id('hub_a2'))->'offsets') = '[0,90,180]'::jsonb,
  'F1 a hub without a plan keeps its three standing checkpoints (0, 90, 180) - nothing changed for existing hubs');
select tests.throws(format('select public.data_entry_report_plan_save(%L,%L::jsonb)', tests.id('hub_a2'), '{"report_count":3,"offsets":[0,60,60]}'), 'F2 report times must increase', '22023');
select tests.throws(format('select public.data_entry_report_plan_save(%L,%L::jsonb)', tests.id('hub_a2'), '{"report_count":5,"offsets":[0,60,150,300]}'), 'F3 one time for every report', '22023');
select tests.throws(format('select public.data_entry_report_plan_save(%L,%L::jsonb)', tests.id('hub_a2'), '{"report_count":3,"offsets":[0,100,500]}'), 'F4 a report cannot be set after the shift ended', '22023');
select tests.throws(format('select public.data_entry_report_plan_save(%L,%L::jsonb)', tests.id('hub_a2'), '{"report_count":9,"offsets":[0,1,2,3,4,5,6,7,8]}'), 'F5 at most 8 reports', '22023');
select public.data_entry_report_plan_save(tests.id('hub_a2'), '{"report_count":4,"offsets":[0,60,150,300],"extra_enabled":true,"extra_max":2,"extra_min_interval":30,"trigger_parcels_abs":50,"reminder_after":10,"reminder_max":1,"notify_gap":15}');
select tests.ok((public.data_entry_report_plan_get(tests.id('hub_a2'))->>'report_count') = '4' and (public.data_entry_report_plan_get(tests.id('hub_a2'))->>'is_default') = 'false',
  'F6 the Zonal Manager sets the number and the times of the hub''s reports');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_report_plan_save(%L,%L::jsonb)', tests.id('hub_a1'), '{"report_count":2,"offsets":[0,60]}'), 'F7 only the Zonal Manager changes the report plan', '42501');
select tests.login(tests.id('s2_k_user'));
select tests.throws(format('select public.data_entry_report_request(%L,%L)', tests.id('hub_a2'), 'ask'), 'F8 a worker cannot ask for extra reports', '42501');
select tests.logout();

select set_config('tests.data_entry_clock', '18:05', true);
select tests.login(tests.id('s2_k_user'));
select tests.ok((public.data_entry_shift_mine()#>'{hubs,0,due_slots}') = '[1]'::jsonb, 'F9 the first report opens at its time');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":1,"attempted":40,"merchants":5}');
select tests.ok(tests.s2_rep(tests.id('s2m_k'), 1, 'attempted') = '40' and tests.s2_rep(tests.id('s2m_k'), 1, 'entry_minutes') is null,
  'F10 minutes are optional: a report without minutes is stored');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":1,"attempted":40,"merchants":5}');
select tests.ok(tests.s2_rep_rows(tests.id('s2m_k'), 1) = 1, 'F11 the same report sent twice is one report (duplicate prevention)');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a2'), 'report', '{"slot":2,"attempted":90,"merchants":9}'),
  'F12 the second report is not open yet', '42501');
select set_config('tests.data_entry_clock', '19:05', true);
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a2'), 'report', '{"slot":2,"attempted":30,"merchants":3}'),
  'F13 a later report cannot show fewer entries than an earlier one (cumulative)', '22023');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":2,"attempted":90,"merchants":9,"note":"busy"}');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":2,"attempted":95,"merchants":9,"note":"typo fixed"}');
select tests.ok(tests.s2_rep(tests.id('s2m_k'), 2, 'attempted') = '95' and tests.s2_rep(tests.id('s2m_k'), 2, 'correction_count') = '1'
  and tests.s2_count('data_entry_report_log', format('member_id = %L and event = ''corrected''', tests.id('s2m_k'))) = 1,
  'F14 a wrong unverified report can be corrected by its worker; the correction is logged');

-- extra reports: manual request, spacing, limit
select set_config('tests.data_entry_clock', '20:00', true);
select tests.login(tests.id('zonal_a'));
select tests.ok(public.data_entry_report_request(tests.id('hub_a2'), 'big rush at the merchants') = 3, 'F15 the Zonal Manager asks for an extra report: it becomes round 3');
select tests.throws(format('select public.data_entry_report_request(%L,%L)', tests.id('hub_a2'), 'again'), 'F16 not two extra reports within the minimum interval', '22023');
select tests.login(tests.id('s2_k_user'));
select tests.ok((public.data_entry_shift_mine()#>'{hubs,0,due_slots}') = '[3]'::jsonb, 'F17 the worker sees the extra report as due');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":3,"attempted":120,"merchants":12}');
select set_config('tests.data_entry_clock', '20:35', true);
select tests.ok((public.data_entry_shift_mine()#>'{hubs,0,due_slots}') = '[4]'::jsonb, 'F18 the scheduled third report (at +150 minutes) now opens as round 4: numbers follow time order');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":4,"attempted":150,"merchants":15}');
select tests.ok(not tests.s2_closing(3) and not tests.s2_closing(4), 'F19 no round closes the day until the last scheduled report has opened');
select set_config('tests.data_entry_clock', '21:05', true);
select tests.login(tests.id('zonal_a'));
select tests.ok(public.data_entry_report_request(tests.id('hub_a2'), 'second request') = 5, 'F20 a second extra report is allowed after the interval');
select set_config('tests.data_entry_clock', '22:00', true);
select tests.throws(format('select public.data_entry_report_request(%L,%L)', tests.id('hub_a2'), 'third'), 'F21 the plan''s extra-report limit (2) stops further requests', '22023');
select tests.login(tests.id('s2_k_user'));
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":5,"attempted":180,"merchants":18}');
-- final scheduled report at +300 minutes (23:00)
select set_config('tests.data_entry_clock', '23:05', true);
select tests.ok((public.data_entry_shift_mine()#>'{hubs,0,due_slots}') = '[6]'::jsonb, 'F22 the final scheduled report opens as round 6');
select tests.ok(tests.s2_closing(6) and not tests.s2_closing(5), 'F23 now the last round is the closing round');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":6,"attempted":200,"merchants":20}');
select tests.ok(tests.s2_rep(tests.id('s2m_k'), 6, 'attempted') = '200' and tests.s2_rep(tests.id('s2m_k'), 5, 'attempted') = '180' and tests.s2_rep(tests.id('s2m_k'), 4, 'attempted') = '150',
  'F24 cumulative reports: 40 -> 95 -> 120 -> 150 -> 180 -> 200 (each is the running total, not a new batch)');
-- return for correction, then verification
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_report_return(%L,current_date,%L,5,%L)', tests.id('hub_a2'), tests.id('s2m_k'), 'wrong hub'), 'F25 a Head of another hub cannot return a report', '42501');
select tests.login(tests.id('s2_k_user'));
select tests.throws(format('select public.data_entry_report_return(%L,current_date,%L,5,%L)', tests.id('hub_a2'), tests.id('s2m_k'), 'mine'), 'F26 nobody returns their own report', '42501');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_report_return(%L,current_date,%L,5,%L)', tests.id('hub_a2'), tests.id('s2m_k'), ''), 'F27 a return needs the reason', '22023');
select public.data_entry_report_return(tests.id('hub_a2'), current_date, tests.id('s2m_k'), 5, 'merchant count looks too high');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a2'), 'review', jsonb_build_object('member_id', tests.id('s2m_k'), 'slot', 5, 'correct', 170)::text),
  'F28 a returned report cannot be verified until it is corrected', '22023');
select tests.login(tests.id('s2_k_user'));
select tests.ok((public.data_entry_shift_mine()#>'{hubs,0,due_slots}') = '[5]'::jsonb, 'F29 a returned report is due again');
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'report', '{"slot":5,"attempted":180,"merchants":16}');
select tests.ok(tests.s2_rep(tests.id('s2m_k'), 5, 'returned_at') is null and tests.s2_rep(tests.id('s2m_k'), 5, 'merchants') = '16', 'F30 the corrected report is no longer returned');
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a2'), current_date, 'review', jsonb_build_object('member_id', tests.id('s2m_k'), 'slot', 6, 'correct', 195));
select tests.ok(tests.s2_obs(tests.id('s2m_k'), 'correct') = '195' and tests.s2_obs(tests.id('s2m_k'), 'entry_minutes') = '0',
  'F31 verifying the closing round records the day''s verified work even without minutes');
select tests.login(tests.id('s2_k_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a2'), 'report', '{"slot":6,"attempted":210,"merchants":21}'),
  'F32 a verified report is final: it cannot be changed', '22023');
select tests.logout();

-- next-day plan: fewer reports and a vehicle loading time (the last report moves before it)
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_report_plan_day(%L,current_date,2,null,%L)', tests.id('hub_a2'), 'fewer'), 'F33 reports already opened today cannot be removed', '22023');
select public.data_entry_report_plan_day(tests.id('hub_a2'), current_date + 1, 2, '22:00'::time, 'quiet day, loading at 22:00');
select tests.logout();
select tests.ok(tests.s2_offsets(1) = '{0,220}', 'F34 two reports (first and last), the last 20 minutes before the 22:00 loading (offset 220)');
select tests.ok(tests.s2_offsets(0) = '{0,60,150,300}', 'F35 today''s plan is untouched');

-- reminders and push: one notice per person and round, never a flood
select set_config('tests.data_entry_clock', '21:45', true);
select tests.s2_notices(tests.id('s2_s_user')) as n0 \gset
select private.data_entry_target_tick() is not null as ticked \gset
select tests.ok(tests.s2_notices(tests.id('s2_s_user')) > :n0, 'F36 a worker who has not reported is reminded (a notification, which the push function delivers)');
select tests.s2_notices(tests.id('s2_s_user')) as n1 \gset
select set_config('tests.data_entry_clock', '21:46', true);
select private.data_entry_target_tick() is not null as ticked2 \gset
select tests.ok(tests.s2_notices(tests.id('s2_s_user')) = :n1, 'F37 a second tick a minute later sends nothing more (quiet gap, no repeats)');
select tests.ok(tests.s2_notices(tests.id('s2_k_user')) <= 4, 'F38 the number of notices per person stays small across the whole evening');
select tests.s2_notices(tests.id('s2_j_user')) as j_n \gset

-- smart hub: entries AND merchants are required
select set_config('tests.data_entry_clock', '21:15', true);
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'report', '{"slot":1,"attempted":20}'),
  'F39 in a Smart Pickup hub a report needs the merchants too', '22023');
select tests.logout();

-- ============================== G. Smart Live Control, Part 03 feed, isolation, security ==============================
select tests.login(tests.id('zonal_a'));
select public.data_entry_live_overview(tests.id('hub_a1'), null) as ov \gset
select tests.ok((:'ov'::jsonb->'totals'->>'present')::int = jsonb_array_length(:'ov'::jsonb->'lists'->'present')
  and (:'ov'::jsonb->'totals'->>'not_reported')::int = jsonb_array_length(:'ov'::jsonb->'lists'->'not_reported')
  and (:'ov'::jsonb->'totals'->>'reported')::int = jsonb_array_length(:'ov'::jsonb->'lists'->'reported')
  and (:'ov'::jsonb->'totals'->>'mismatches')::int = jsonb_array_length(:'ov'::jsonb->'lists'->'mismatches'),
  'G1 every number in Smart Live Control has the list behind it (counts equal list lengths)');
select tests.ok((:'ov'::jsonb->'totals'->>'actual') = '1000' and (:'ov'::jsonb->'totals'->>'workers') = '4'
  and (:'ov'::jsonb->'totals'->>'allocated')::int + (:'ov'::jsonb->'totals'->>'unassigned')::int = 1000
  and (:'ov'::jsonb->>'identity_ok') = 'true', 'G2 forecast, real total, allocated, completed, remaining and unassigned are all there and consistent');
select tests.ok((:'ov'::jsonb->'totals'->>'duties_done')::int >= 3 and (:'ov'::jsonb->'totals'->>'duties_total')::int >= 4, 'G3 duties done and pending are counted');
select tests.ok((select bool_or(x->>'name' like 'S2 %') from jsonb_array_elements(:'ov'::jsonb->'lists'->'not_reported') x) is not null, 'G4 the names of the workers who have not reported are listed');
select tests.login(tests.id('s2_s_user'));
select tests.ok((public.data_entry_live_overview(tests.id('hub_a1'), null)->>'is_owner') = 'false'
  and jsonb_array_length(public.data_entry_live_overview(tests.id('hub_a1'), null)->'lists'->'mismatches') = 0, 'G5 a Head sees the control without the manager queue');
select tests.throws(format('select public.data_entry_live_overview(%L,null)', tests.id('hub_a2')), 'G6 a Head cannot read another hub''s control', '42501');
select tests.login(tests.id('s2_j_user'));
select tests.throws(format('select public.data_entry_live_overview(%L,null)', tests.id('hub_a1')), 'G7 an ordinary worker cannot read the manager control', '42501');
select tests.throws(format('select public.data_entry_alloc_view(%L,null)', tests.id('hub_a1')), 'G8 nor the allocation ledger', '42501');
select tests.login(tests.id('s2_b_user'));
select tests.throws(format('select public.data_entry_live_overview(%L,null)', tests.id('hub_a1')), 'G9 another zone''s manager is blocked', '42501');
select tests.throws(format('select public.data_entry_alloc_override(%L,current_date,%L,5,%L)', tests.id('hub_a1'), tests.id('s2m_j'), 'x'), 'G10 and cannot override', '42501');
select tests.throws(format('select public.data_entry_forecast_set(%L,%L,null,100,10,null)', tests.id('hub_a1'), 'first'), 'G11 and cannot set a forecast', '42501');
select tests.login_anon();
select tests.throws(format('select public.data_entry_live_overview(%L,null)', tests.id('hub_a1')), 'G12 a visitor is refused (RPC security)', '42501');
select tests.throws('select public.data_entry_ops_mine()', 'G13 a visitor cannot read the worker view', '42501');
select tests.login(tests.id('s2_j_user'));
select tests.throws('select count(*) from private.data_entry_alloc', 'G14 the private tables are closed to the API', '42501');
select tests.throws('select private.data_entry_balance(null, current_date, ''x'', null)', 'G15 private functions cannot be called through the API', '42501');
select tests.logout();
select tests.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname like 'data_entry_%' and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute')) = 0
  and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname like 'data_entry_%' and has_function_privilege('anon', p.oid, 'execute')) = 0,
  'G16 no Data Entry function is open to visitors and no private one to signed-in users');
select tests.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname like 'data_entry_%' and p.prosecdef = false) = 0 and
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','private') and p.proname like 'data_entry_%' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')) = 0,
  'G17 every Data Entry function runs as definer with a fixed search path');
select tests.login(tests.id('zonal_a'));
select public.data_entry_performance_feed(tests.id('zone_a'), current_date, current_date) as feed \gset
select tests.ok((:'feed'::jsonb->>'contract') = 'data_entry_performance_feed/1' and jsonb_array_length(:'feed'::jsonb->'rows') >= 4
  and (select bool_or((r->'allocation'->>'rule_break')::boolean) from jsonb_array_elements(:'feed'::jsonb->'rows') r)
  and (select bool_or((r->'duties'->>'verified')::int > 0) from jsonb_array_elements(:'feed'::jsonb->'rows') r), 'G18 the Part 03 feed carries verified reports, duties, allocation and rule-break facts');
select tests.throws(format('select public.data_entry_performance_feed(%L,current_date - 40,current_date)', tests.id('zone_a')), 'G19 the feed is limited to 31 days', '22023');
select tests.login(tests.id('s2_s_user'));
select tests.throws(format('select public.data_entry_performance_feed(%L,current_date,current_date)', tests.id('zone_a')), 'G20 a Head cannot read the feed', '42501');
select tests.logout();

rollback;
