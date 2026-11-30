-- DE-UI-03: per-hub office start. Attendance given before it does not count for the Data Entry target. DEMO hub only.
begin;
set local time zone 'Asia/Dhaka';
create or replace function private.data_entry_shift_now() returns timestamptz
language sql stable set search_path='' as $clock$ select (current_date + time '21:00') at time zone 'Asia/Dhaka' $clock$;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values
  ('os_a', tests.active_employee('DEMO Office A', '731', tests.id('hub_a1'), '01711000731', '7310101010')),
  ('os_b', tests.active_employee('DEMO Office B', '732', tests.id('hub_a1'), '01711000732', '7320101010')),
  ('os_c', tests.active_employee('DEMO Office C', '733', tests.id('hub_a1'), '01711000733', '7330101010')),
  ('os_d', tests.active_employee('DEMO Office D', '734', tests.id('hub_a1'), '01711000734', '7340101010'));

select tests.login(tests.id('zonal_a'));
insert into tests.ids
select 'osm_' || right(name,1), public.data_entry_team_save(tests.id('zone_a'), id, tests.id('hub_a1'), '{}', true, null)
from tests.ids where name in ('os_a','os_b','os_c','os_d');
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
select tests.logout();

-- A: early self-mark (08:00). B: later self-mark (11:00). C and D: morning submission, first at 09:30.
insert into public.attendance_self_marks(employee_id, hub_id, work_date, kind, marked_at)
values (tests.id('os_a'), tests.id('hub_a1'), current_date, 'present', (current_date + time '08:00') at time zone 'Asia/Dhaka'),
       (tests.id('os_b'), tests.id('hub_a1'), current_date, 'present', (current_date + time '11:00') at time zone 'Asia/Dhaka');
with sub as (
  insert into public.wf_morning_subs(hub_id, zone_id, work_date, status, submit_mode, submitted_at)
  values (tests.id('hub_a1'), tests.id('zone_a'), current_date, 'submitted', 'manager', (current_date + time '09:30') at time zone 'Asia/Dhaka')
  returning id)
insert into public.wf_morning_lines(sub_id, employee_id, state)
select sub.id, tests.id('os_' || t), 'present' from sub cross join unnest(array['c','d']) t;

create function pg_temp.att(p text) returns text language sql stable as $$
  select private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'workers'->(tests.id('osm_' || p))::text->>'attendance' $$;

select tests.ok(pg_temp.att('a') = 'present' and pg_temp.att('b') = 'present' and pg_temp.att('c') = 'present',
  'with no office start (the default) every attendance counts, as before');

-- PERMISSION and range
select tests.login(tests.id('hub_mgr'));
select tests.throws(format('select public.data_entry_shift_office_start(%L, %L)', tests.id('hub_a1'), '10:00'), 'hub manager cannot set the office start', '42501');
select tests.login(tests.id('zonal_b'));
select tests.throws(format('select public.data_entry_shift_office_start(%L, %L)', tests.id('hub_a1'), '10:00'), 'another zone''s manager cannot set it', '42501');
select tests.logout();
select tests.login_anon();
select tests.throws(format('select public.data_entry_shift_office_start(%L, %L)', tests.id('hub_a1'), '10:00'), 'anonymous cannot set it', '42501');
select tests.logout();
select tests.login(tests.id('zonal_a'));
select tests.throws(format('select public.data_entry_shift_office_start(%L, %L)', tests.id('hub_a1'), '04:00'), 'office start earlier than 05:00 is refused', '22023');
select tests.throws(format('select public.data_entry_shift_office_start(%L, %L)', tests.id('hub_a1'), '17:00'), 'office start later than 16:00 is refused', '22023');

-- SET 10:00 for this hub
select public.data_entry_shift_office_start(tests.id('hub_a1'), '10:00');
select tests.ok(public.data_entry_shift_timing(tests.id('hub_a1'))->>'office_start' = '10:00', 'the timing payload returns the office start');
select tests.logout();
select tests.ok(pg_temp.att('a') = 'pending', 'a self-mark at 08:00 (before 10:00) does not count');
select tests.ok(pg_temp.att('b') = 'present', 'a self-mark at 11:00 counts');
select tests.ok(pg_temp.att('c') = 'pending' and pg_temp.att('d') = 'pending', 'a morning submission at 09:30 does not count for its staff');
update public.wf_morning_subs set submitted_at = (current_date + time '10:30') at time zone 'Asia/Dhaka' where hub_id = tests.id('hub_a1') and work_date = current_date;
select tests.ok(pg_temp.att('c') = 'present' and pg_temp.att('d') = 'present', 'the same submission at 10:30 counts');

-- register row entered by the manager before / after the start
alter table public.attendance_records disable trigger user;
insert into public.attendance_records(employee_id, work_date, status, updated_at)
values (tests.id('os_a'), current_date, 'present', (current_date + time '09:00') at time zone 'Asia/Dhaka');
select tests.ok(pg_temp.att('a') = 'pending', 'a register row recorded at 09:00 does not count');
update public.attendance_records set updated_at = (current_date + time '12:00') at time zone 'Asia/Dhaka' where employee_id = tests.id('os_a') and work_date = current_date;
select tests.ok(pg_temp.att('a') = 'present', 'the same register row recorded at 12:00 counts');
alter table public.attendance_records enable trigger user;

-- absent is never cut, and another hub is not affected
update public.attendance_records set status = 'absent', updated_at = (current_date + time '06:00') at time zone 'Asia/Dhaka' where employee_id = tests.id('os_a') and work_date = current_date;
select tests.ok(pg_temp.att('a') = 'absent', 'an absent row entered early still shows absent');
select tests.ok(private.data_entry_office_started(tests.id('hub_a2'), current_date, (current_date + time '06:00') at time zone 'Asia/Dhaka'), 'a hub with no setting has no cut-off');

-- CLEAR restores the old behaviour
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_office_start(tests.id('hub_a1'), null);
select tests.ok(public.data_entry_shift_timing(tests.id('hub_a1'))->>'office_start' is null, 'clearing removes the office start');
select tests.logout();
update public.wf_morning_subs set submitted_at = (current_date + time '08:00') at time zone 'Asia/Dhaka' where hub_id = tests.id('hub_a1') and work_date = current_date;
select tests.ok(pg_temp.att('c') = 'present', 'with the office start cleared an early submission counts again');
select tests.ok((select count(*) >= 1 from public.audit_logs where module = 'data_entry'), 'the change is in the audit log');
rollback;
