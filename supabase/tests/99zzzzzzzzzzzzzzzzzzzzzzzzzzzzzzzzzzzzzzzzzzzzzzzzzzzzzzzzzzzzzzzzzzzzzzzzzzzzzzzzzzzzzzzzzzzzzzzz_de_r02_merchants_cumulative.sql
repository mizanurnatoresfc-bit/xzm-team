-- DE-R02 — the distinct-merchant count of a check-in report is cumulative (never lower than an earlier check-in,
-- never higher than a later one); an empty count is not compared. Entries and minutes keep their own rule.
-- Deterministic Dhaka clock; everything is rolled back.
begin;
set local time zone 'Asia/Dhaka';
select tests.fixture();
select tests.hr_fixture();
create or replace function private.data_entry_shift_now() returns timestamptz
language sql stable set search_path='' as $$
  select (current_date+coalesce(nullif(current_setting('tests.data_entry_clock',true),''),'21:15')::time) at time zone 'Asia/Dhaka'
$$;
select set_config('tests.data_entry_clock','17:30',true);

insert into tests.ids values ('r02_user_a', tests.make_user('r02.a@test.local', 'R02 A'));
insert into tests.ids values ('r02_user_b', tests.make_user('r02.b@test.local', 'R02 B'));
insert into tests.ids values ('r02_a', tests.active_employee('R02 Worker A', 'R02A', tests.id('hub_a1'), '01711000931', '9310101010', 15000, tests.id('r02_user_a')));
insert into tests.ids values ('r02_b', tests.active_employee('R02 Worker B', 'R02B', tests.id('hub_a1'), '01711000932', '9320101010', 15000, tests.id('r02_user_b')));
update public.employees set zone_id = tests.id('zone_a') where id in (tests.id('r02_a'), tests.id('r02_b'));
insert into public.user_permission_overrides (user_id,permission_id,effect,scope_type,zone_id,reason)
select tests.id('zonal_a'),p.id,'grant','zone',tests.id('zone_a'),'DE-R02 zone-scoped Data Entry access' from public.permissions p where p.code='data_entry.team.edit';
with morning as (
  insert into public.wf_morning_subs(hub_id,zone_id,work_date,status,submit_mode,submitted_at)
  values(tests.id('hub_a1'),tests.id('zone_a'),current_date,'submitted','manager',now()) returning id
)
insert into public.wf_morning_lines(sub_id,employee_id,state)
select morning.id,tests.id(person.key),'present' from morning cross join unnest(array['r02_a','r02_b']) person(key);

select tests.login(tests.id('zonal_a'));
insert into tests.ids select 'r02_member_'||right(name,1), public.data_entry_team_save(tests.id('zone_a'),id,tests.id('hub_a1'),'{}'::uuid[],true,null)
from tests.ids where name in ('r02_a','r02_b');
select public.data_entry_shift_action(tests.id('hub_a1'),current_date-n,'seed_pickups','{"parcels":100,"merchants":2}') from generate_series(1,7) n;
select public.data_entry_shift_action(tests.id('hub_a1'),current_date,'schedule',
  '{"start_time":"18:00","open_minutes":480,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false}');
select public.data_entry_target_save(tests.id('hub_a1'),current_date,null,'hub','{"enabled":true}');
select tests.logout();

-- all three check-ins are open
select set_config('tests.data_entry_clock','21:30',true);

-- Worker A, in order
select tests.login(tests.id('r02_user_a'));
select public.data_entry_shift_action(tests.id('hub_a1'),current_date,'report','{"slot":1,"attempted":20,"merchants":10,"entry_minutes":20}');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)',tests.id('hub_a1'),'report','{"slot":2,"attempted":30,"merchants":3,"entry_minutes":30}'),
  'second check-in with fewer merchants than the first is refused','22023');
select tests.logout();
select tests.ok(not exists (select 1 from private.data_entry_shift_reports where member_id=tests.id('r02_member_a') and slot=2), 'the refused report was not stored');
select tests.login(tests.id('r02_user_a'));
select public.data_entry_shift_action(tests.id('hub_a1'),current_date,'report','{"slot":2,"attempted":30,"merchants":10,"entry_minutes":30}');
select tests.logout();
select tests.ok((select merchants from private.data_entry_shift_reports where member_id=tests.id('r02_member_a') and slot=2)=10, 'an equal merchant count is accepted');
select tests.login(tests.id('r02_user_a'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)',tests.id('hub_a1'),'report','{"slot":3,"attempted":40,"merchants":9,"entry_minutes":40}'),
  'closing check-in with fewer merchants than the second is refused','22023');
select public.data_entry_shift_action(tests.id('hub_a1'),current_date,'report','{"slot":3,"attempted":40,"merchants":12,"entry_minutes":40}');
select tests.logout();
select tests.ok((select count(*) from private.data_entry_shift_reports where member_id=tests.id('r02_member_a'))=3, 'a growing merchant count (10, 10, 12) is accepted for all three check-ins');
select tests.login(tests.id('r02_user_a'));

-- Worker B, out of order and with empty counts
select tests.login(tests.id('r02_user_b'));
select public.data_entry_shift_action(tests.id('hub_a1'),current_date,'report','{"slot":3,"attempted":40,"merchants":8,"entry_minutes":40}');
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)',tests.id('hub_a1'),'report','{"slot":1,"attempted":10,"merchants":9,"entry_minutes":10}'),
  'an earlier check-in submitted late cannot have more merchants than the closing one','22023');
select public.data_entry_shift_action(tests.id('hub_a1'),current_date,'report','{"slot":1,"attempted":10,"merchants":4,"entry_minutes":10}');
select public.data_entry_shift_action(tests.id('hub_a1'),current_date,'report','{"slot":2,"attempted":20,"entry_minutes":20}');
select tests.logout();
select tests.ok((select merchants is null from private.data_entry_shift_reports where member_id=tests.id('r02_member_b') and slot=2), 'an empty merchant count is accepted and stays empty (unknown is not zero)');
select tests.login(tests.id('r02_user_b'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)',tests.id('hub_a1'),'report','{"slot":2,"attempted":20,"entry_minutes":20}'),
  'a check-in is still submitted only once','23505');

-- entries and minutes keep their own rule
select tests.login(tests.id('r02_user_a'));
select tests.throws(format('select public.data_entry_shift_action(%L,current_date,%L,%L)',tests.id('hub_a1'),'report','{"slot":2,"attempted":5,"merchants":10,"entry_minutes":30}'),
  'entries rule is unchanged (fewer entries than the first check-in is still refused)','22023');
select tests.logout();
rollback;
