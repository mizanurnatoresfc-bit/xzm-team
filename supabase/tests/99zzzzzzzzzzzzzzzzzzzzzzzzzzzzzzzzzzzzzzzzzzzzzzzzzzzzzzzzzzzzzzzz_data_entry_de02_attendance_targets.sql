-- DE-02: attendance evidence feeds the Data Entry target. DEMO Hub fixtures only, rolled back.
--  * a worker whose attendance is not recorded yet is EXPECTED in the forecast (no hub-wide zero target)
--  * absent and approved-leave workers get no forecast and no actual work
--  * an online self-mark counts without manager approval and the staff panel shows it live
--  * a valid report from a worker with no other attendance evidence makes them present; a worker on leave is refused
--  * senior rank, personal capacity and extra duty minutes change the share fairly
begin;
set local time zone 'Asia/Dhaka';
select tests.fixture();
select tests.hr_fixture();
create or replace function private.data_entry_shift_now() returns timestamptz
language sql stable set search_path='' as $$
  select (current_date+coalesce(nullif(current_setting('tests.data_entry_clock',true),''),'18:05')::time) at time zone 'Asia/Dhaka'
$$;
select set_config('tests.data_entry_clock','18:05',true);
insert into tests.ids values
  ('d2_login_e', tests.make_user('d2.e@test.local', 'DE02 E')),
  ('d2_login_f', tests.make_user('d2.f@test.local', 'DE02 F')),
  ('d2_login_d', tests.make_user('d2.d@test.local', 'DE02 D'));
insert into tests.ids values
  ('d2_a', tests.active_employee('DEMO DE02 A', '741', tests.id('hub_a1'), '01741000741', '7410101010')),
  ('d2_b', tests.active_employee('DEMO DE02 B', '742', tests.id('hub_a1'), '01741000742', '7420101010')),
  ('d2_c', tests.active_employee('DEMO DE02 C', '743', tests.id('hub_a1'), '01741000743', '7430101010')),
  ('d2_d', tests.active_employee('DEMO DE02 D', '744', tests.id('hub_a1'), '01741000744', '7440101010', 15000, tests.id('d2_login_d'))),
  ('d2_e', tests.active_employee('DEMO DE02 E', '745', tests.id('hub_a1'), '01741000745', '7450101010', 15000, tests.id('d2_login_e'))),
  ('d2_f', tests.active_employee('DEMO DE02 F', '746', tests.id('hub_a1'), '01741000746', '7460101010', 15000, tests.id('d2_login_f')));
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r cross join public.permissions p
where r.code = 'zonal_manager' and p.code = 'data_entry.team.edit' on conflict do nothing;

select tests.login(tests.id('zonal_a'));
insert into tests.ids
select 'd2m_' || right(name,1), public.data_entry_team_save(tests.id('zone_a'), id, tests.id('hub_a1'), '{}', true, null)
from tests.ids where name in ('d2_a','d2_b','d2_c','d2_d','d2_e','d2_f');
-- Same capacity for everyone: 90 gross - 30 break = 60 entry minutes at 150 parcels / 300 points an hour.
select public.data_entry_target_save(tests.id('hub_a1'), current_date, id, 'rule',
  '{"working_minutes":90,"break_minutes":30,"initial_parcels_per_hour":150,"initial_points_per_hour":300}')
from tests.ids where name like 'd2m_%';
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'schedule',
  '{"start_time":"18:00","open_minutes":480,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false}');
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
select tests.logout();

insert into public.merchants(code, name, hub_id) values ('D2M', 'DEMO Merchant DE02', tests.id('hub_a1'));
insert into public.pickup_consolidations (pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count,
  cod_amount, collection_amount, accepted_submission_id, submission_count, had_conflict, approved_by)
select private.wf_today() - n, tests.id('hub_a1'), tests.id('zone_a'), (select id from public.merchants where code = 'D2M'),
  1, 600, 0, 0, gen_random_uuid(), 1, false, tests.id('zonal_a')
from generate_series(1, 7) n;

-- The snapshot is expensive, so each phase takes it once into a temp table and the checks read that copy.
create temp table d2s(j jsonb);
create function pg_temp.refresh() returns void language sql as $$
  delete from d2s; insert into d2s select private.data_entry_target_snapshot(tests.id('hub_a1'), private.wf_today()) $$;
create function pg_temp.snap() returns jsonb language sql stable as $$ select j from d2s $$;
create function pg_temp.w(p text) returns jsonb language sql stable as $$ select j->'workers'->(tests.id('d2m_' || p))::text from d2s $$;
create function pg_temp.fc(p text) returns integer language sql stable as $$ select coalesce((pg_temp.w(p)#>>'{forecast,parcels}')::integer, 0) $$;
create function pg_temp.ar(p text) returns integer language sql stable as $$ select coalesce((pg_temp.w(p)#>>'{actual_remaining,parcels}')::integer, 0) $$;

-- 1. NOTHING IS RECORDED YET: every worker is pending. The forecast must not be zero for the whole hub.
select pg_temp.refresh();
select tests.ok((select bool_and(w.value->>'attendance' = 'pending') from jsonb_each(pg_temp.snap()->'workers') w),
  'no evidence yet: everyone is pending');
select tests.ok(pg_temp.snap()->>'forecast_pickups' = '600' and (pg_temp.snap()#>>'{forecast_summary,assignable}')::numeric = 600,
  'pending workers are expected: the whole 600-parcel forecast is assigned, not zero');
select tests.ok((select bool_and(pg_temp.fc(t) = 100) from unnest(array['a','b','c','d','e','f']) t),
  'six equal pending workers share the forecast 100 each');
select tests.ok((select bool_and((w.value->>'attendance_confirmed')::boolean = false and (w.value->>'planned_minutes')::integer = 60 and (w.value->>'entry_minutes')::integer = 0)
  from jsonb_each(pg_temp.snap()->'workers') w),
  'pending is flagged unconfirmed: 60 planned minutes, 0 confirmed minutes');

-- 2. EVIDENCE. a: nothing (stays pending). b: register absent. c: approved leave. d: nothing yet.
--    e: ONLINE self-mark that no manager has approved. f: nothing yet (will submit a report).
insert into public.attendance_records(employee_id, work_date, status, source) values (tests.id('d2_b'), private.wf_today(), 'absent', 'manual');
insert into public.leave_requests(employee_id, leave_type_id, from_date, to_date, reason, status, decided_by, decided_at)
select tests.id('d2_c'), id, private.wf_today(), private.wf_today(), 'DEMO approved leave', 'approved', tests.id('zonal_a'), now()
from public.leave_types where code = 'casual';
insert into public.attendance_self_marks(employee_id, hub_id, work_date, kind) values (tests.id('d2_e'), tests.id('hub_a1'), private.wf_today(), 'present');

select pg_temp.refresh();
select tests.ok(pg_temp.w('b')->>'attendance' = 'absent' and pg_temp.w('c')->>'attendance' = 'leave', 'absent and leave are recognised');
select tests.ok(pg_temp.w('e')->>'attendance' = 'present', 'an online self-mark counts at once without waiting for the manager');
select tests.ok(pg_temp.fc('b') = 0 and pg_temp.fc('c') = 0, 'absent and on-leave workers are left out of the forecast');
select tests.ok(pg_temp.fc('a') = 150 and pg_temp.fc('d') = 150 and pg_temp.fc('e') = 150 and pg_temp.fc('f') = 150,
  'the four expected workers share the 600-parcel forecast 150 each');
select tests.ok((pg_temp.snap()#>>'{forecast_summary,assignable}')::numeric = 600 and (pg_temp.snap()#>>'{forecast_summary,unassigned}')::numeric = 0,
  'nothing is lost: every forecast parcel is assigned');

-- 3. ACTUAL pickups arrive (200 approved parcels today, within one worker's 300-point capacity). Only CONFIRMED attendance receives actual work.
insert into public.pickup_consolidations (pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count,
  cod_amount, collection_amount, accepted_submission_id, submission_count, had_conflict, approved_by)
values (private.wf_today(), tests.id('hub_a1'), tests.id('zone_a'), (select id from public.merchants where code = 'D2M'),
  1, 200, 0, 0, gen_random_uuid(), 1, false, tests.id('zonal_a'));
select pg_temp.refresh();
select tests.ok(pg_temp.ar('e') = 200 and pg_temp.ar('a') = 0 and pg_temp.ar('b') = 0 and pg_temp.ar('c') = 0 and pg_temp.ar('d') = 0 and pg_temp.ar('f') = 0,
  'actual pickups go only to the worker whose attendance is confirmed; absent, leave and unconfirmed workers get none');

-- 4. STAFF PANEL IS LIVE. e opens the own panel and own target report: present, with a real (non-zero) target.
select tests.login(tests.id('d2_login_e'));
select tests.ok(public.data_entry_shift_mine()#>>'{hubs,0,attendance}' = 'present',
  'own panel shows the online self-mark as present (live, not from the cached run)');
select tests.ok((public.data_entry_target_mine(null)#>>'{0,worker,forecast,parcels}')::integer = 150
  and public.data_entry_target_mine(null)#>>'{0,worker,attendance}' = 'present',
  'own target report shows the live forecast target, not a stale or zero one');
select tests.logout();
select tests.login(tests.id('d2_login_d'));
select tests.ok(public.data_entry_shift_mine()#>>'{hubs,0,attendance}' = 'pending' and (public.data_entry_target_mine(null)#>>'{0,worker,forecast,parcels}')::integer = 150,
  'a pending worker sees "attendance pending" but still has an expected target');
select tests.logout();

-- 5. VALID REPORT. f has no other evidence. The report opens (slot 1 is due at 18:05) and makes f present.
select tests.login(tests.id('d2_login_f'));
select tests.ok(public.data_entry_shift_mine()#>>'{hubs,0,attendance}' = 'pending', 'f starts unconfirmed');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'report', '{"slot":1,"attempted":0}');
select tests.logout();
select pg_temp.refresh();
select tests.ok(pg_temp.w('f')->>'attendance' = 'present', 'a valid submitted report identifies the worker as present');
select tests.ok(pg_temp.ar('e') + pg_temp.ar('f') = 200 and pg_temp.ar('f') = 100, 'actual work is now split between the two confirmed workers');
-- Leave blocks the report; the register does not.
insert into public.leave_requests(employee_id, leave_type_id, from_date, to_date, reason, status, decided_by, decided_at)
select tests.id('d2_d'), id, private.wf_today(), private.wf_today(), 'DEMO approved leave', 'approved', tests.id('zonal_a'), now()
from public.leave_types where code = 'casual';
select tests.login(tests.id('d2_login_d'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'report', '{"slot":1,"attempted":0}'),
  'a worker on approved leave cannot submit a report', '42501');
select tests.logout();
select pg_temp.refresh();
select tests.ok(pg_temp.w('d')->>'attendance' = 'leave' and pg_temp.fc('d') = 0, 'approved leave takes the worker out of the forecast');

-- 6. FAIR SHARE. Rank 1 (110%) vs rank 6 (100%), and 30 senior-duty minutes out of 60 entry minutes.
update public.leave_requests set status = 'cancelled' where employee_id in (tests.id('d2_c'), tests.id('d2_d'));
update public.attendance_records set status = 'present' where employee_id = tests.id('d2_b');
select tests.login(tests.id('zonal_a'));
select public.data_entry_rank_seed_defaults(tests.id('zone_a'));
select public.data_entry_rank_assign(tests.id('zone_a'), tests.id('d2m_a'), (select id from public.data_entry_rank_list(tests.id('zone_a')) where rank_number = 1));
select public.data_entry_rank_assign(tests.id('zone_a'), tests.id('d2m_b'), (select id from public.data_entry_rank_list(tests.id('zone_a')) where rank_number = 6));
select tests.logout();
-- All six are expected again (leave cancelled, b now present); a and b differ only by senior rank.
select pg_temp.refresh();
select tests.ok((pg_temp.w('a')->>'rank_multiplier_pct')::numeric = 110 and (pg_temp.w('b')->>'rank_multiplier_pct')::numeric = 100,
  'senior rank 1 carries 110%, rank 6 carries 100%');
select tests.ok(pg_temp.fc('a') - pg_temp.fc('b') between 8 and 11,
  'the higher senior rank gets a proportionally larger forecast share (about 110 : 100)');
select tests.ok((select sum(pg_temp.fc(t)) from unnest(array['a','b','c','d','e','f']) t) = 600, 'rank weighting still assigns exactly the whole forecast');
select tests.login(tests.id('zonal_a'));
select public.data_entry_target_save(tests.id('hub_a1'), current_date, tests.id('d2m_c'), 'observation',
  '{"senior_minutes":30,"loading_minutes":0,"big_parcel_minutes":0,"training_minutes":0,"other_minutes":0,"entry_minutes":0,"attempted":0,"correct":0}');
select tests.logout();
select pg_temp.refresh();
select tests.ok(abs(pg_temp.fc('c') * 2 - pg_temp.fc('d')) <= 3, 'a worker with an extra 30-minute duty (half of 60 entry minutes) gets about half the share of an equal worker without one');

rollback;
