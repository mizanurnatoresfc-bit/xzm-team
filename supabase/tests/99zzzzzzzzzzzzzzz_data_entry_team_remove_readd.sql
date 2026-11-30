-- DE-UI-02: Add -> Assign -> Remove -> Re-add on an isolated DEMO hub, through the existing data_entry_team_save only.
-- Remove must cancel only the Data Entry duty: employee, attendance and old reports stay; today's targets re-split safely.
begin;
set local time zone 'Asia/Dhaka';
create or replace function private.data_entry_shift_now() returns timestamptz
language sql stable set search_path='' as $clock$ select (current_date + time '21:00') at time zone 'Asia/Dhaka' $clock$;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values
  ('rr_a', tests.active_employee('DEMO Remove A', '721', tests.id('hub_a1'), '01711000721', '7210101010')),
  ('rr_b', tests.active_employee('DEMO Remove B', '722', tests.id('hub_a1'), '01711000722', '7220101010'));

select tests.login(tests.id('zonal_a'));
-- ADD
insert into tests.ids select 'rr_member_a', public.data_entry_team_save(tests.id('zone_a'), tests.id('rr_a'), tests.id('hub_a1'), '{}', true, null);
insert into tests.ids select 'rr_member_b', public.data_entry_team_save(tests.id('zone_a'), tests.id('rr_b'), tests.id('hub_a1'), '{}', true, null);
select tests.ok((select count(*) = 2 and bool_and(is_active) from jsonb_to_recordset(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') as m(is_active boolean)),
  'both added members are active in the roster');
-- ASSIGN: a rank and an extra hub
select public.data_entry_rank_seed_defaults(tests.id('zone_a'));
select public.data_entry_rank_assign(tests.id('zone_a'), tests.id('rr_member_b'),
  (select id from public.data_entry_rank_list(tests.id('zone_a')) where rank_number = 3));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('rr_b'), tests.id('hub_a1'), array[tests.id('hub_a2')], true,
  (select (m->>'revision')::int from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('rr_member_b')::text));
select public.data_entry_target_save(tests.id('hub_a1'), current_date, tests.id('rr_member_a'), 'rule', '{"working_minutes":90,"break_minutes":30,"initial_parcels_per_hour":150,"initial_points_per_hour":300}');
select public.data_entry_target_save(tests.id('hub_a1'), current_date, tests.id('rr_member_b'), 'rule', '{"working_minutes":90,"break_minutes":30,"initial_parcels_per_hour":150,"initial_points_per_hour":300}');
select tests.logout();

insert into public.merchants(code, name, hub_id) values ('RR1', 'DEMO Merchant RR', tests.id('hub_a1'));
with morning as (
  insert into public.wf_morning_subs(hub_id, zone_id, work_date, status, submit_mode, submitted_at)
  values (tests.id('hub_a1'), tests.id('zone_a'), private.wf_today(), 'submitted', 'manager', now()) returning id)
insert into public.wf_morning_lines(sub_id, employee_id, state)
select morning.id, tests.id('rr_' || tag), 'present' from morning cross join unnest(array['a','b']) tag;
insert into public.pickup_consolidations (pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count, cod_amount, collection_amount, accepted_submission_id, submission_count, had_conflict, approved_by)
select private.wf_today() - d, tests.id('hub_a1'), tests.id('zone_a'), (select id from public.merchants where code = 'RR1'), 1, 400, 0, 0, gen_random_uuid(), 1, false, tests.id('zonal_a')
from generate_series(1, 7) d;
select tests.login(tests.id('zonal_a'));
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
select tests.logout();

insert into private.data_entry_shift_reports(hub_id, work_date, member_id, slot, attempted, merchants, entry_minutes, note, correct, reviewed_at)
values (tests.id('hub_a1'), current_date, tests.id('rr_member_b'), 1, 40, 2, 30, 'DEMO old report', 38, now());
create temp table rr_before as select
  (select count(*) from private.data_entry_shift_reports where member_id = tests.id('rr_member_b')) as reports,
  (select count(*) from public.employees where id in (tests.id('rr_a'), tests.id('rr_b'))) as employees,
  (select count(*) from public.wf_morning_lines where employee_id = tests.id('rr_b')) as attendance;

select tests.ok((private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'workers') ? tests.id('rr_member_b')::text, 'before removal the second member carries a share of today''s target');

-- PERMISSION: a hub manager, another zone's manager and anonymous cannot remove
select tests.login(tests.id('hub_mgr'));
select tests.throws(format('select public.data_entry_team_save(%L,%L,%L,%L::uuid[],false,2)', tests.id('zone_a'), tests.id('rr_b'), tests.id('hub_a1'), '{}'), 'hub manager cannot remove a member', '42501');
select tests.login(tests.id('zonal_b'));
select tests.throws(format('select public.data_entry_team_save(%L,%L,%L,%L::uuid[],false,2)', tests.id('zone_a'), tests.id('rr_b'), tests.id('hub_a1'), '{}'), 'another zone''s manager cannot remove a member', '42501');
select tests.logout();
select tests.login_anon();
select tests.throws(format('select public.data_entry_team_save(%L,%L,%L,%L::uuid[],false,2)', tests.id('zone_a'), tests.id('rr_b'), tests.id('hub_a1'), '{}'), 'anonymous cannot remove a member', '42501');
select tests.logout();

-- REMOVE (zonal manager of the zone)
select tests.login(tests.id('zonal_a'));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('rr_b'), tests.id('hub_a1'), array[tests.id('hub_a2')], false,
  (select (m->>'revision')::int from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('rr_member_b')::text));
select tests.ok((select not (m->>'is_active')::boolean from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('rr_member_b')::text),
  'removed member stays in the roster as inactive (counted and named)');
select tests.ok((select count(*) filter (where (m->>'is_active')::boolean) = 1 and count(*) filter (where not (m->>'is_active')::boolean) = 1
  from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m), 'one active and one removed');
select tests.ok((select m->>'rank_number' = '3' from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('rr_member_b')::text),
  'the removed member keeps their rank');
select tests.logout();

select tests.ok(not ((private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'workers') ? tests.id('rr_member_b')::text),
  'today''s target no longer assigns anything to the removed member');
select tests.ok((private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'workers') ? tests.id('rr_member_a')::text,
  'the remaining member carries the whole target');
select tests.ok((select employees = (select count(*) from public.employees where id in (tests.id('rr_a'), tests.id('rr_b'))) and attendance = (select count(*) from public.wf_morning_lines where employee_id = tests.id('rr_b')) from rr_before),
  'employee records and attendance are untouched by removal');
select tests.ok((select reports = (select count(*) from private.data_entry_shift_reports where member_id = tests.id('rr_member_b') and correct = 38) from rr_before), 'the removed member''s old reviewed report is untouched');
select tests.ok((select status = 'active' and archived_at is null from public.employees where id = tests.id('rr_b')), 'the employee account stays active');

-- RE-ADD
select tests.login(tests.id('zonal_a'));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('rr_b'), tests.id('hub_a1'), array[tests.id('hub_a2')], true,
  (select (m->>'revision')::int from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('rr_member_b')::text));
select tests.ok((select (m->>'is_active')::boolean and m->>'rank_number' = '3' and m->'additional_hubs' @> to_jsonb(array[tests.id('hub_a2')])
  from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m where m->>'id' = tests.id('rr_member_b')::text),
  're-added member is active again with the same rank and extra hub');
select tests.ok((select count(*) = 2 from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members')), 're-adding does not create a duplicate member');
select tests.logout();
select tests.ok((private.data_entry_target_snapshot(tests.id('hub_a1'), current_date)->'workers') ? tests.id('rr_member_b')::text, 'the re-added member gets a target share again');
select tests.ok((select count(*) >= 3 from public.audit_logs where module = 'data_entry'), 'add, remove and re-add are in the audit log');
rollback;
