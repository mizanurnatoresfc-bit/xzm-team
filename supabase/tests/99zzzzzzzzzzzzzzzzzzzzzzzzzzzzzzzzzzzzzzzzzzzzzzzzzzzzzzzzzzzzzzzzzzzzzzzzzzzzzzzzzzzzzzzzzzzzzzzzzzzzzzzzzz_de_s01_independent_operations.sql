-- DE-S01 (Smart Data Entry 2.0 · Part 01) — Independent Smart Operations. DEMO hub end-to-end, rolled back.
--  A. Shift opening at the hub's own Asia/Dhaka start time, once, per hub.
--  B. Independent attendance: the general register, the morning register and HR leave are ignored; self-mark,
--     Head and Zonal Manager decisions are the only source; legacy states are adopted when a hub switches.
--  C. Assignment, 1-2 Heads, removal.
--  D. Team leader rules: works, never verifies own work, Zonal Manager verifies the leader.
--  E. Basic Target: level default, person override, clear.
--  F. Own volume before the pickup register.
--  G. Hub isolation and unauthorized Manager access.
begin;
set local time zone 'Asia/Dhaka';
create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $clock$
  select (current_date + coalesce(nullif(current_setting('tests.data_entry_clock', true), ''), '21:00')::time) at time zone 'Asia/Dhaka' $clock$;
-- The test clock above decides what is open; the database still stamps a mark with the real clock. Between midnight and the office
-- start (10:00 Bangladesh time) the real stamp is "before the office start" and the mark is not counted, so this file failed for those
-- hours. Stamp the mark with the test clock too (this trigger lives only inside this rolled-back transaction).
create function tests.s1_stamp() returns trigger language plpgsql as $stamp$ begin new.marked_at := private.data_entry_shift_now(); return new; end $stamp$;
create trigger s1_stamp before insert or update on private.data_entry_attendance for each row execute function tests.s1_stamp();


-- Read-only helpers that read the private tables as the database owner, so assertions can run while signed in.
create function tests.s1_att(p_member uuid) returns text language sql security definer set search_path = '' as $$
  select state||'/'||source from private.data_entry_attendance
  where hub_id = tests.id('hub_a1') and member_id = p_member and work_date = current_date $$;
create function tests.s1_att_n(p_member uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_attendance where hub_id = tests.id('hub_a1') and member_id = p_member $$;
create function tests.s1_snap(p_member uuid, p_key text) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'workers'->p_member::text->>p_key $$;
create function tests.s1_top(p_key text) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->>p_key $$;
create function tests.s1_shifts() returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_shifts $$;
create function tests.s1_heads() returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.data_entry_heads where hub_id = tests.id('hub_a1') and active $$;
create function tests.s1_report(p_member uuid, p_col text) returns text language sql security definer set search_path = '' as $$
  select to_jsonb(r)->>p_col from private.data_entry_shift_reports r
  where r.hub_id = tests.id('hub_a1') and r.member_id = p_member and r.slot = 1 and r.work_date = current_date $$;
create function tests.s1_snap_prev(p_member uuid, p_key text) returns text language sql security definer set search_path = '' as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), current_date - 1)->'workers'->p_member::text->>p_key $$;
create function tests.s1_head_assign(p_employee uuid) returns boolean language sql security definer set search_path = '' as $$
  select assign_duties from private.data_entry_heads where hub_id = tests.id('hub_a1') and employee_id = p_employee and active $$;
create function tests.s1_independent(p_hub uuid) returns boolean language sql security definer set search_path = '' as $$
  select private.data_entry_independent(p_hub) $$;
grant execute on all functions in schema tests to public;

select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values
  ('s1_j_user', tests.make_user('s1.junior@test.local', 'S1 Junior')),
  ('s1_s_user', tests.make_user('s1.senior@test.local', 'S1 Senior')),
  ('s1_l_user', tests.make_user('s1.leader@test.local', 'S1 Leader')),
  ('s1_w_user', tests.make_user('s1.worker@test.local', 'S1 Worker')),
  ('s1_k_user', tests.make_user('s1.other@test.local', 'S1 Other Hub'));
insert into tests.ids values
  ('s1_j', tests.active_employee('S1 Junior', 'S1J', tests.id('hub_a1'), '01711000921', '9210101010', 15000, tests.id('s1_j_user'))),
  ('s1_s', tests.active_employee('S1 Senior', 'S1S', tests.id('hub_a1'), '01711000922', '9220101010', 15000, tests.id('s1_s_user'))),
  ('s1_l', tests.active_employee('S1 Leader', 'S1L', tests.id('hub_a1'), '01711000923', '9230101010', 15000, tests.id('s1_l_user'))),
  ('s1_w', tests.active_employee('S1 Worker', 'S1W', tests.id('hub_a1'), '01711000924', '9240101010', 15000, tests.id('s1_w_user'))),
  ('s1_k', tests.active_employee('S1 Other', 'S1K', tests.id('hub_a2'), '01711000925', '9250101010', 15000, tests.id('s1_k_user')));
update public.employees set zone_id = tests.id('zone_a') where id in (tests.id('s1_j'),tests.id('s1_s'),tests.id('s1_l'),tests.id('s1_w'),tests.id('s1_k'));
insert into public.user_permission_overrides (user_id,permission_id,effect,scope_type,zone_id,reason)
select tests.id('zonal_a'),p.id,'grant','zone',tests.id('zone_a'),'DE-S01 zone-scoped Data Entry access' from public.permissions p where p.code='data_entry.team.edit';

-- Zonal Manager builds the team: assignment (hub + person), levels, enabled hubs, schedule 18:00 / 6h, office start 10:00
select tests.login(tests.id('zonal_a'));
insert into tests.ids
select 's1m_' || right(name,1), public.data_entry_team_save(tests.id('zone_a'), id, case when name='s1_k' then tests.id('hub_a2') else tests.id('hub_a1') end, '{}'::uuid[], true, null)
from tests.ids where name in ('s1_j','s1_s','s1_l','s1_w','s1_k');
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
select public.data_entry_target_save(tests.id('hub_a2'), current_date, null, 'hub', '{"enabled":true}');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'schedule',
  '{"start_time":"18:00","open_minutes":360,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false,"late_grace":15}');
select public.data_entry_shift_office_start(tests.id('hub_a1'), '10:00');
select public.data_entry_member_level_set(tests.id('zone_a'), tests.id('s1m_s'), 'senior',
  (select (m->>'revision')::integer from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s1m_s')::text));
select public.data_entry_member_level_set(tests.id('zone_a'), tests.id('s1m_l'), 'team_leader',
  (select (m->>'revision')::integer from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s1m_l')::text));
select tests.ok((select m->>'level' from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s1m_l')::text) = 'team_leader'
  and (select m->>'level' from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s1m_j')::text) = 'junior',
  'team levels: new members are junior, the Zonal Manager sets senior and team leader');
select tests.throws(format('select public.data_entry_member_level_set(%L,%L,%L,1)', tests.id('zone_a'), tests.id('s1m_j'), 'boss'),
  'an unknown level is refused', '22023');
select tests.logout();

-- legacy world (before the switch): the general register and an approved leave exist
insert into public.attendance_records(employee_id, work_date, status, source) values
  (tests.id('s1_j'), current_date, 'present', 'manual'), (tests.id('s1_j'), current_date - 1, 'present', 'manual');
insert into public.leave_requests(employee_id, leave_type_id, from_date, to_date, reason, status, decided_by, decided_at)
select tests.id('s1_l'), id, current_date, current_date, 'DEMO legacy leave', 'approved', tests.id('zonal_a'), now() from public.leave_types where code = 'casual';
-- The hub's office start is 10:00 and a mark recorded before it is not counted (DE-UI-03): put the mark at noon, so this file gives the same
-- answer whatever the hour it runs at (it used to fail between midnight and 10:00 Bangladesh time).
set local session_replication_role = replica;
update public.attendance_records set updated_at = (work_date + time '12:00') at time zone 'Asia/Dhaka' where employee_id = tests.id('s1_j');
set local session_replication_role = origin;

select set_config('tests.data_entry_clock', '18:05', true);
select tests.ok(tests.s1_snap(tests.id('s1m_j'),'attendance') = 'present'
  and tests.s1_snap(tests.id('s1m_l'),'attendance') = 'leave',
  'before the switch a hub still reads the general register and HR leave (old behaviour kept)');

-- A. shift opening, once per hub, at the hub's own start time (Asia/Dhaka, not the session time zone)
select set_config('tests.data_entry_clock', '17:59', true);
select tests.ok(private.data_entry_open_shifts() = 0, 'A1 no shift opens before the hub start time');
select tests.ok((select count(*) from private.data_entry_shifts) = 0, 'A1 and no shift record exists before the hub start time');
select set_config('tests.data_entry_clock', '18:00', true);
select tests.ok(private.data_entry_open_shifts() = 2, 'A2 both enabled hubs open at 18:00');
select tests.ok((select count(*) from private.data_entry_shifts where work_date = current_date) = 2, 'A2 one shift record per hub for today');
select tests.ok(private.data_entry_open_shifts() = 0, 'A3 opening is idempotent (nothing opens twice)');
select tests.ok((select count(*) from private.data_entry_shifts) = 2, 'A3 and still one record per hub');
select tests.ok((select opened_by = 'auto' and start_time = time '18:00' and open_minutes = 360 from private.data_entry_shifts where hub_id = tests.id('hub_a1')),
  'A4 the shift record keeps the hub start and length, opened by the schedule');
select tests.ok(private.data_entry_target_tick() >= 0, 'A5 the one-minute tick runs');
select tests.ok((select count(*) from private.data_entry_shifts) = 2, 'A5 and keeps the same shifts');
select set_config('tests.data_entry_clock', '23:59', true);
select tests.ok(private.data_entry_open_shifts() = 0, 'A6 a closed shift (after 6 hours) is not reopened');
select set_config('tests.data_entry_clock', '18:05', true);

-- B. Zonal Manager switches hub A1 to its own attendance; legacy states are adopted, other hub unchanged
select tests.login(tests.id('s1_j_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attend', '{}'),
  'B1 own attendance is refused while the hub still uses the general register', '22023');
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'attendance_mode', '{"independent":true}');
select tests.logout();
select tests.ok(tests.s1_independent(tests.id('hub_a1')) and not tests.s1_independent(tests.id('hub_a2')),
  'B2 only the switched hub is independent');
select tests.ok(tests.s1_att(tests.id('s1m_j')) = 'present/legacy'
  and tests.s1_att(tests.id('s1m_l')) = 'leave/legacy'
  and tests.s1_snap_prev(tests.id('s1m_j'),'attendance') = 'present',
  'B3 switching carries today over, and earlier days keep their old sources (yesterday is still present from the register)');
-- after the switch the general sources are ignored
insert into public.attendance_records(employee_id, work_date, status, source) values (tests.id('s1_s'), current_date, 'present', 'manual');
insert into public.leave_requests(employee_id, leave_type_id, from_date, to_date, reason, status, decided_by, decided_at)
select tests.id('s1_w'), id, current_date, current_date, 'DEMO leave after switch', 'approved', tests.id('zonal_a'), now() from public.leave_types where code = 'casual';
select tests.ok(tests.s1_snap(tests.id('s1m_s'),'attendance') = 'pending',
  'B4 the general attendance register no longer counts in an independent hub');
select tests.ok(tests.s1_snap(tests.id('s1m_w'),'attendance') = 'pending',
  'B5 HR leave no longer counts in an independent hub');
select tests.ok(tests.s1_snap(tests.id('s1m_s'),'independent') = 'true'
  and tests.s1_snap(tests.id('s1m_s'),'level') = 'senior',
  'B6 the engine reports the mode and the level of each worker');

-- self attendance windows: nothing before the office start (10:00), present within the grace, late after it
select set_config('tests.data_entry_clock', '09:30', true);
select tests.login(tests.id('s1_s_user'));
select tests.ok((public.data_entry_shift_mine()#>>'{hubs,0,can_attend}') = 'false', 'B7 the button is closed before the office start');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attend', '{}'),
  'B8 attendance before the office start is refused', '42501');
select set_config('tests.data_entry_clock', '10:30', true);
select tests.ok((public.data_entry_shift_mine()#>>'{hubs,0,can_attend}') = 'true', 'B9 from the office start the button is open (before the shift starts)');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'attend', '{}');
select tests.ok(tests.s1_att(tests.id('s1m_s')) = 'present/self',
  'B10 early self attendance is present');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'attend', '{}');
select tests.ok(tests.s1_att_n(tests.id('s1m_s')) = 1, 'B11 tapping twice keeps one row');
select tests.ok(tests.s1_snap(tests.id('s1m_s'),'attendance') = 'present'
  and (public.data_entry_shift_mine()#>>'{hubs,0,attendance}') = 'present' and (public.data_entry_shift_mine()#>>'{hubs,0,attendance_source}') = 'self',
  'B12 the engine and the own panel show the self attendance');
select set_config('tests.data_entry_clock', '18:20', true);
select tests.login(tests.id('s1_j_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'attend', '{}');
select tests.ok(tests.s1_att(tests.id('s1m_j')) = 'late/self',
  'B13 self attendance 20 minutes after the start is late and replaces the adopted legacy row');
select set_config('tests.data_entry_clock', '18:05', true);
-- opened by the first action? the schedule already opened it
select tests.ok(tests.s1_shifts() = 2, 'B14 attendance never creates a second shift record per hub');

-- C. Heads: 1-2 per hub
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s1_s'), 'verify_reports', true, 'assign_duties', true));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s1_l'), 'verify_reports', true, 'assign_duties', false));
select tests.ok(jsonb_array_length(public.data_entry_shift_control(tests.id('hub_a1'), null)->'heads') = 2, 'C1 a hub can have two responsible workers');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s1_j'), 'verify_reports', true, 'assign_duties', false)::text),
  'C2 a third responsible worker is refused', '22023');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s1_s'), 'verify_reports', true, 'assign_duties', false));
select tests.ok(tests.s1_heads() = 2
  and tests.s1_head_assign(tests.id('s1_s')) = false,
  'C3 re-appointing the same person updates the permission, it does not take a second place');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'revoke_head', jsonb_build_object('employee_id', tests.id('s1_l')));
select tests.ok(tests.s1_heads() = 1 and tests.s1_head_assign(tests.id('s1_s')) is not null,
  'C4 one Head can be removed on their own');
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('s1_l'), 'verify_reports', true, 'assign_duties', false));
select tests.ok(jsonb_array_length(public.data_entry_shift_control(tests.id('hub_a1'), null)->'heads') = 2, 'C5 after a removal the place can be given again');

-- B (cont.) Head and Zonal Manager decide attendance
select tests.login(tests.id('s1_s_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance',
  jsonb_build_object('member_id', tests.id('s1m_w'), 'state', 'leave', 'note', 'approved by head'));
select tests.ok(tests.s1_att(tests.id('s1m_w')) = 'leave/head'
  and tests.s1_snap(tests.id('s1m_w'),'attendance') = 'leave',
  'B15 a Head records leave in the module itself');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'mark_attendance',
  jsonb_build_object('member_id', tests.id('s1m_s'), 'state', 'present')::text),
  'B16 a Head cannot decide their own attendance', '42501');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'mark_attendance',
  jsonb_build_object('member_id', tests.id('s1m_w'), 'state', 'sleeping')::text),
  'B17 an unknown attendance state is refused', '22023');
select tests.login(tests.id('s1_w_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attend', '{}'),
  'B18 a worker whose attendance a manager decided cannot overwrite it', '22023');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'report', '{"slot":1,"attempted":5}'),
  'B19 leave given in the module blocks the due report', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance',
  jsonb_build_object('member_id', tests.id('s1m_w'), 'state', 'present', 'note', 'back from leave'));
select tests.ok(tests.s1_att(tests.id('s1m_w')) = 'present/zonal',
  'B20 the Zonal Manager can change a Head decision');
select tests.login(tests.id('s1_s_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'mark_attendance',
  jsonb_build_object('member_id', tests.id('s1m_w'), 'state', 'absent')::text),
  'B21 a Head cannot override a Zonal Manager decision', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'mark_attendance', jsonb_build_object('member_id', tests.id('s1m_l'), 'state', 'present'));

-- D. Team leader: does data entry, never verifies own work; the Zonal Manager verifies the leader
select tests.login(tests.id('s1_l_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'report', '{"slot":1,"attempted":20,"merchants":2,"entry_minutes":30}');
select tests.ok(tests.s1_report(tests.id('s1m_l'),'attempted') = '20',
  'D1 a team leader submits a data entry report like any worker');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'review',
  jsonb_build_object('member_id', tests.id('s1m_l'), 'slot', 1, 'correct', 20)::text),
  'D2 a team leader (also a Head) cannot verify their own report', '42501');
select tests.login(tests.id('s1_s_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'review',
  jsonb_build_object('member_id', tests.id('s1m_l'), 'slot', 1, 'correct', 20)::text),
  'D3 a Head cannot verify a team leader''s report', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'review', jsonb_build_object('member_id', tests.id('s1m_l'), 'slot', 1, 'correct', 19));
select tests.ok(tests.s1_report(tests.id('s1m_l'),'correct') = '19',
  'D4 the Zonal Manager verifies the team leader''s report');
select tests.login(tests.id('s1_w_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'report', '{"slot":1,"attempted":10,"merchants":1,"entry_minutes":20}');
select tests.login(tests.id('s1_l_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'review', jsonb_build_object('member_id', tests.id('s1m_w'), 'slot', 1, 'correct', 10));
select tests.ok(tests.s1_report(tests.id('s1m_w'),'correct') = '10',
  'D5 a team leader who is a Head verifies other workers');
select tests.login(tests.id('s1_s_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'review',
  jsonb_build_object('member_id', tests.id('s1m_s'), 'slot', 1, 'correct', 1)::text),
  'D6 a senior Head cannot verify their own report either', '42501');

-- E. Basic Target: level default, person override, clear
select tests.login(tests.id('zonal_a'));
select public.data_entry_basic_target_save(tests.id('zone_a'), 'level', 'junior', null,
  '{"working_minutes":300,"break_minutes":30,"initial_parcels_per_hour":50,"initial_points_per_hour":100}');
select public.data_entry_basic_target_save(tests.id('zone_a'), 'level', 'team_leader', null,
  '{"working_minutes":200,"break_minutes":20,"initial_parcels_per_hour":40,"initial_points_per_hour":80}');
select tests.logout();
select tests.ok(tests.s1_snap(tests.id('s1m_j'),'working_minutes') = '300'
  and tests.s1_snap(tests.id('s1m_j'),'parcel_rate') = '50.00'
  and tests.s1_snap(tests.id('s1m_l'),'working_minutes') = '200',
  'E1 junior and team leader use their level Basic Target');
select tests.ok(tests.s1_snap(tests.id('s1m_s'),'working_minutes') = '480',
  'E2 a level with no default keeps the stored rule (senior stays 480)');
select tests.login(tests.id('zonal_a'));
select public.data_entry_basic_target_save(tests.id('zone_a'), 'person', null, tests.id('s1m_j'),
  '{"working_minutes":240,"break_minutes":0,"initial_parcels_per_hour":80,"initial_points_per_hour":160}');
select tests.logout();
select tests.ok(tests.s1_snap(tests.id('s1m_j'),'working_minutes') = '240',
  'E3 a person override beats the level default');
select tests.login(tests.id('zonal_a'));
select tests.ok((select p->>'source' from jsonb_array_elements(public.data_entry_basic_target_list(tests.id('zone_a'))->'people') p where p->>'member_id' = tests.id('s1m_j')::text) = 'person'
  and (select p->>'source' from jsonb_array_elements(public.data_entry_basic_target_list(tests.id('zone_a'))->'people') p where p->>'member_id' = tests.id('s1m_w')::text) = 'level',
  'E4 the list says where each person''s target comes from');
select public.data_entry_basic_target_save(tests.id('zone_a'), 'person_clear', null, tests.id('s1m_j'), '{}');
select tests.logout();
select tests.ok(tests.s1_snap(tests.id('s1m_j'),'working_minutes') = '300',
  'E5 clearing the override returns the person to the level default');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_basic_target_save(%L,%L,%L,null,%L)', tests.id('zone_a'), 'level', 'junior',
  '{"working_minutes":0,"break_minutes":0,"initial_parcels_per_hour":50,"initial_points_per_hour":100}'),
  'E6 a Basic Target without working minutes is refused', '22023');
select public.data_entry_target_save(tests.id('hub_a1'), current_date, tests.id('s1m_w'), 'rule',
  '{"working_minutes":120,"break_minutes":10,"initial_parcels_per_hour":70,"initial_points_per_hour":140}');
select tests.logout();
select tests.ok(tests.s1_snap(tests.id('s1m_w'),'working_minutes') = '120',
  'E7 the existing per-person rule editor still pins that person (old Targets page keeps working)');

-- F. own volume before the pickup register
with m as (insert into public.merchants(code, name, hub_id) values ('S1M1', 'S1 Merchant', tests.id('hub_a1')) returning id)
insert into public.pickup_consolidations(pickup_date,hub_id,zone_id,merchant_id,trip_no,parcel_count,cod_amount,collection_amount,
  accepted_submission_id,submission_count,had_conflict,approved_by)
select current_date, tests.id('hub_a1'), tests.id('zone_a'), m.id, 1, 120, 0, 0, gen_random_uuid(), 1, false, tests.id('zonal_a') from m;
select tests.ok(tests.s1_top('actual_pickups') = '120', 'F1 with no own volume the pickup register is used');
select tests.login(tests.id('s1_s_user'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'volume', '{"parcels":90,"merchants":3}');
select tests.logout();
select tests.ok(tests.s1_top('actual_pickups') = '90'
  and tests.s1_top('actual_merchants') = '3',
  'F2 a Head''s own volume is used before the pickup register');
select tests.login(tests.id('s1_j_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'volume', '{"parcels":50,"merchants":2}'),
  'F3 an ordinary worker cannot enter the hub volume', '42501');

-- G. hub isolation and unauthorized Manager access
select tests.login(tests.id('s1_k_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attend', '{}'),
  'G1 a worker of another hub cannot give attendance here', '42501');
select tests.throws(format('select public.data_entry_shift_control(%L,null)', tests.id('hub_a1')), 'G2 a worker of another hub has no control here', '42501');
select tests.login(tests.id('s1_s_user'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a2'), 'mark_attendance',
  jsonb_build_object('member_id', tests.id('s1m_k'), 'state', 'present')::text),
  'G3 a Head of hub A1 cannot decide attendance in hub A2', '42501');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a2'), 'volume', '{"parcels":5,"merchants":1}'),
  'G4 a Head of hub A1 cannot enter volume for hub A2', '42501');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attendance_mode', '{"independent":false}'),
  'G5 a Head cannot switch the attendance mode (Zonal Manager only)', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'mark_attendance',
  jsonb_build_object('member_id', tests.id('s1m_j'), 'state', 'present')::text),
  'G6 an unappointed Hub Manager cannot record attendance', '42501');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attendance_mode', '{"independent":true}'),
  'G7 an unappointed Hub Manager cannot switch the attendance mode', '42501');
select tests.throws(format('select public.data_entry_basic_target_list(%L)', tests.id('zone_a')), 'G8 an unappointed Hub Manager cannot read Basic Targets', '42501');
select tests.throws(format('select public.data_entry_basic_target_save(%L,%L,%L,null,%L)', tests.id('zone_a'), 'level', 'junior',
  '{"working_minutes":300,"break_minutes":30,"initial_parcels_per_hour":50,"initial_points_per_hour":100}'),
  'G9 an unappointed Hub Manager cannot save Basic Targets', '42501');
select tests.throws(format('select public.data_entry_member_level_set(%L,%L,%L,1)', tests.id('zone_a'), tests.id('s1m_j'), 'senior'),
  'G10 an unappointed Hub Manager cannot change a level', '42501');
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_basic_target_list(%L)', tests.id('zone_b')), 'G11 a zone manager cannot read another zone', '42501');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_b1'), 'attendance_mode', '{"independent":true}'),
  'G11 a zone manager cannot switch another zone''s hub', '42501');
select tests.logout();
select tests.login_anon();
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attend', '{}'),
  'G12 anonymous callers are refused', '42501');
select tests.logout();
-- the raw tables are closed to API roles
select tests.login(tests.id('s1_j_user'));
select tests.throws('select * from private.data_entry_attendance', 'G13 the attendance table is not readable through the API', '42501');
select tests.logout();

-- H. removal takes the Data Entry access away at once (Hub + Person)
select tests.login(tests.id('zonal_a'));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('s1_w'), tests.id('hub_a1'), '{}'::uuid[], false,
  (select (m->>'revision')::integer from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('s1m_w')::text));
select tests.login(tests.id('s1_w_user'));
select tests.ok(jsonb_array_length(public.data_entry_shift_mine()->'hubs') = 0, 'H1 a removed worker has no hub entry');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)', tests.id('hub_a1'), 'attend', '{}'),
  'H2 a removed worker cannot give attendance', '42501');
select tests.logout();
rollback;
