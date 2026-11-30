-- DE-R01 task 3 — Data Entry assignment rules (Hub + Person + Permission), using only the existing functions
-- (data_entry_team_save, data_entry_shift_action appoint_head / revoke_head). Proves, as the signed-in person:
--   1. Only an ASSIGNED worker gets the Data Entry benefit, and only for the assigned hub.
--   2. A Manager post alone gives no Data Entry access (no team, no control, no own-panel Head entry).
--   3. An appointed Head (hub + person + permission flags) gets exactly that hub and those flags, nothing else.
--   4. Revoking / removing takes the access away at once.
-- Rolled back at the end.
begin;
set local time zone 'Asia/Dhaka';
create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $clock$
  select (current_date + time '21:00') at time zone 'Asia/Dhaka' $clock$;

select tests.fixture();
select tests.hr_fixture();
-- hub manager of A1 as an employee (so he can be appointed), one assigned worker with a login, one never-assigned colleague
insert into tests.ids values ('r01_mgr_emp', tests.active_employee('R01 Hub Manager', 'R01M', tests.id('hub_a1'), '01711000901', '9010101010', 25000, tests.id('hub_mgr')));
insert into tests.ids values ('r01_staff_user', tests.make_user('r01.staff@test.local', 'R01 Staff'));
insert into tests.ids values ('r01_staff_emp', tests.active_employee('R01 Staff', 'R01S', tests.id('hub_a1'), '01711000902', '9020101010', 15000, tests.id('r01_staff_user')));
insert into tests.ids values ('r01_other_user', tests.make_user('r01.other@test.local', 'R01 Other'));
insert into tests.ids values ('r01_other_emp', tests.active_employee('R01 Other', 'R01O', tests.id('hub_a1'), '01711000903', '9030101010', 15000, tests.id('r01_other_user')));
update public.employees set zone_id = tests.id('zone_a') where id in (tests.id('r01_mgr_emp'), tests.id('r01_staff_emp'), tests.id('r01_other_emp'));
insert into public.user_permission_overrides (user_id,permission_id,effect,scope_type,zone_id,reason)
select tests.id('zonal_a'),p.id,'grant','zone',tests.id('zone_a'),'DE-R01 zone-scoped Data Entry access' from public.permissions p where p.code='data_entry.team.edit';

-- the Zone Manager assigns ONE worker to hub A1
select tests.login(tests.id('zonal_a'));
insert into tests.ids select 'r01_member', public.data_entry_team_save(tests.id('zone_a'), tests.id('r01_staff_emp'), tests.id('hub_a1'), '{}'::uuid[], true, null);
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
select tests.logout();

-- 1. only the assigned worker has the benefit, and only for the assigned hub
select tests.login(tests.id('r01_staff_user'));
select tests.ok(jsonb_array_length(public.data_entry_shift_mine()->'hubs') = 1 and public.data_entry_shift_mine()#>>'{hubs,0,id}' = tests.id('hub_a1')::text,
  'the assigned worker sees exactly the assigned hub (A1)');
select tests.ok(jsonb_array_length(public.data_entry_shift_mine()->'heads') = 0, 'an assigned worker is not a Head');
select tests.throws(format('select public.data_entry_shift_control(%L,null)', tests.id('hub_a2')), 'the assigned worker has no control over another hub (A2)', '42501');
select tests.throws(format('select public.data_entry_team_save(%L,%L,%L,%L,true,null)', tests.id('zone_a'), tests.id('r01_other_emp'), tests.id('hub_a1'), '{}'), 'a worker cannot assign people', '42501');
select tests.login(tests.id('r01_other_user'));
select tests.ok(jsonb_array_length(public.data_entry_shift_mine()->'hubs') = 0 and jsonb_array_length(public.data_entry_shift_mine()->'heads') = 0,
  'a colleague who was never assigned gets no Data Entry hub and no Head entry');

-- 2. a Manager post alone gives nothing
select tests.login(tests.id('hub_mgr'));
select tests.ok(jsonb_array_length(public.data_entry_shift_mine()->'hubs') = 0 and jsonb_array_length(public.data_entry_shift_mine()->'heads') = 0,
  'a Hub Manager who was not appointed has no Data Entry entry on his own panel');
select tests.ok((select count(*) from public.data_entry_team_zones()) = 0, 'a Hub Manager has no Data Entry zone to manage');
select tests.throws(format('select public.data_entry_shift_control(%L,null)', tests.id('hub_a1')), 'a Hub Manager has no Data Entry control by his post', '42501');
select tests.throws(format('select public.data_entry_team_save(%L,%L,%L,%L,true,null)', tests.id('zone_a'), tests.id('r01_other_emp'), tests.id('hub_a1'), '{}'), 'a Hub Manager cannot assign Data Entry workers', '42501');
select tests.throws(format('select public.data_entry_shift_action(%L,%L::date,%L,%L)', tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('r01_mgr_emp'), 'verify_reports', true, 'assign_duties', true)::text), 'a Hub Manager cannot appoint himself', '42501');

-- 3. the Zone Manager appoints him Head of A1 (verify reports only): hub + person + permission
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'appoint_head',
  jsonb_build_object('employee_id', tests.id('r01_mgr_emp'), 'verify_reports', true, 'assign_duties', false));
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.data_entry_shift_mine()#>>'{heads,0,id}' = tests.id('hub_a1')::text and jsonb_array_length(public.data_entry_shift_mine()->'heads') = 1,
  'the appointed Head sees exactly one Head entry: hub A1');
select tests.ok(public.data_entry_shift_control(tests.id('hub_a1'),null)->>'can_review' = 'true' and public.data_entry_shift_control(tests.id('hub_a1'),null)->>'can_assign' = 'false',
  'the Head has exactly the permission flags he was given (verify yes, assign duties no)');
select tests.throws(format('select public.data_entry_shift_control(%L,null)', tests.id('hub_a2')), 'the appointment covers hub A1 only, not A2', '42501');
select tests.throws(format('select public.data_entry_team_save(%L,%L,%L,%L,true,null)', tests.id('zone_a'), tests.id('r01_other_emp'), tests.id('hub_a1'), '{}'), 'a Head still cannot assign or remove Data Entry workers', '42501');
select tests.ok((select count(*) from public.data_entry_team_zones()) = 0, 'a Head still has no zone-level Data Entry pages');

-- 4. revoke and remove take the access away at once
select tests.login(tests.id('zonal_a'));
select public.data_entry_shift_action(tests.id('hub_a1'), current_date, 'revoke_head', '{}');
select tests.login(tests.id('hub_mgr'));
select tests.ok(jsonb_array_length(public.data_entry_shift_mine()->'heads') = 0, 'after revoking, the Head entry is gone');
select tests.throws(format('select public.data_entry_shift_control(%L,null)', tests.id('hub_a1')), 'after revoking, the control call is refused', '42501');
select tests.login(tests.id('zonal_a'));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('r01_staff_emp'), tests.id('hub_a1'), '{}'::uuid[], false, 1);
select tests.login(tests.id('r01_staff_user'));
select tests.ok(jsonb_array_length(public.data_entry_shift_mine()->'hubs') = 0, 'after removal from Data Entry the worker has no hub entry');
select tests.logout();
rollback;
