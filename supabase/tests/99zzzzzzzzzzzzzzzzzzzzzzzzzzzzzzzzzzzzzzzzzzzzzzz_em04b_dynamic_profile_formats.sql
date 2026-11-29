-- EM-04B: One Employee Profile, many Company Formats.
-- Everything below is DATA and the existing functions: a new field, a new format, a data collection and a filled file need no code,
-- no migration and no app update. Staff and Manager never see a Company Format.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into public.positions (department_id, code, name, level, employee_category)
select id, 'OFFMGR', 'Office Manager', 'hub', 'official' from public.departments where code = 'OPS';
insert into tests.ids values
  ('a1_rider',  tests.active_employee('A1 Rider',  '801', tests.id('hub_a1'), '01711000801', '8010101010', 12000, tests.make_user('a1.rider2@test.local', 'A1 Rider'))),
  ('a1_mate',   tests.active_employee('A1 Mate',   '802', tests.id('hub_a1'), '01711000802', '8020202020')),
  ('a2_rider',  tests.active_employee('A2 Rider',  '803', tests.id('hub_a2'), '01711000803', '8030303030')),
  ('b1_rider',  tests.active_employee('B1 Rider',  '804', tests.id('hub_b1'), '01711000804', '8040404040')),
  ('a1_office', tests.active_employee('A1 Office', '805', tests.id('hub_a1'), '01711000805', '8050505050'));
update public.employees set position_id = (select id from public.positions where code = 'OFFMGR') where id = tests.id('a1_office');
select tests.grant_role((select profile_id from public.employees where id = tests.id('a1_rider')), 'rider', 'hub', null, tests.id('hub_a1'));
insert into tests.ids select 'a1_login', profile_id from public.employees where id = tests.id('a1_rider');
create temp table t (k text primary key, v uuid); grant all on t to authenticated;
insert into public.employee_field_sections (code, name) values ('extra', 'Extra') on conflict do nothing;

-- ---------- 1. The zonal manager adds a profile box (data only) ----------
select tests.login(tests.id('zonal_a'));
insert into public.employee_custom_fields (section_id, code, label, label_bn, field_type, zone_id, applies_to)
  select id, 'due_check', 'Due check', 'বকেয়া যাচাই', 'text', tests.id('zone_a'), array['staff'] from public.employee_field_sections where code = 'extra';
insert into public.employee_custom_fields (section_id, code, label, label_bn, field_type, zone_id, options)
  select id, 'tshirt', 'T-shirt size', 'টি-শার্টের মাপ', 'dropdown', tests.id('zone_a'), '[{"value":"m","label":"M"},{"value":"l","label":"L"}]' from public.employee_field_sections where code = 'extra';
insert into public.employee_custom_fields (section_id, code, label, label_bn, field_type, zone_id)
  select id, 'joined_on_paper', 'Paper join date', 'কাগজে যোগদান', 'date', tests.id('zone_a') from public.employee_field_sections where code = 'extra';
select tests.ok((select count(*) = 3 from public.employee_custom_fields where zone_id = tests.id('zone_a')), 'a zonal manager adds Bangla + English boxes of several types for the own zone');
select tests.throws(format($$insert into public.employee_custom_fields (section_id, code, label, field_type, zone_id) select id, 'dup_blood', 'Blood group', 'text', %L from public.employee_field_sections where code = 'extra'$$, tests.id('zone_a')),
  'a box that already exists is refused (Blood group)', '23505');
select tests.throws(format($$insert into public.employee_custom_fields (section_id, code, label, field_type, zone_id) select id, 'phone2', 'Mobile Number', 'text', %L from public.employee_field_sections where code = 'extra'$$, tests.id('zone_a')),
  'a standard field is refused (Mobile Number)', '23505');
select tests.throws(format($$insert into public.employee_custom_fields (section_id, code, label, label_bn, field_type, zone_id) select id, 'dob2', 'Birth day', 'জন্ম তারিখ', 'date', %L from public.employee_field_sections where code = 'extra'$$, tests.id('zone_a')),
  'the Bangla name is checked too (জন্ম তারিখ)', '23505');
select tests.ok(public.profile_field_match('Mobile') ->> 'code' = 'mobile' and public.profile_field_match('রক্তের গ্রুপ') ->> 'kind' = 'custom'
                and public.profile_field_match('Due check') ->> 'code' = 'due_check' and public.profile_field_match('Some New Thing') is null,
  'a new format''s heading is matched to the standard profile, an existing box, or reported missing');
select tests.throws(format($$insert into public.employee_custom_fields (section_id, code, label, field_type, zone_id) select id, 'other_zone_box', 'Other zone box', 'text', %L from public.employee_field_sections where code = 'extra'$$, tests.id('zone_b')),
  'but not a box of another zone', '42501');
select tests.logout();

select tests.login(tests.id('hub_mgr'));
select tests.throws($$insert into public.employee_custom_fields (section_id, code, label, field_type) select id, 'mgr_box', 'Manager box', 'text' from public.employee_field_sections where code = 'extra'$$,
  'a Manager cannot add a box', '42501');
select tests.logout();

-- ---------- 2. The zonal manager makes a company format (data only), with versions ----------
select tests.login(tests.id('zonal_a'));
insert into public.company_sheets (zone_id, name, source, kind, action, title, columns, is_default) values
  (tests.id('zone_a'), 'Due check list', 'staff', null, 'employee_list', 'Due Check',
   '[{"head":"SL","src":"sl"},{"head":"Name","src":"emp:full_name"},{"head":"Hub","src":"emp:hub_name"},{"head":"Due check","src":"emp:cf:due_check"},{"head":"Reason","src":"input:reason","type":"text"}]', true);
select tests.ok((select version = 1 and action = 'employee_list' from public.company_sheets where name = 'Due check list'), 'the format is saved as version 1, tagged with the action it serves');
update public.company_sheets set columns = columns || '[{"head":"Size","src":"emp:cf:tshirt"}]'::jsonb where name = 'Due check list';
select tests.ok((select version = 2 and jsonb_array_length(columns) = 6 from public.company_sheets where name = 'Due check list'), 'changing a column makes version 2');
update public.company_sheets set title = title where name = 'Due check list';
select tests.ok((select version = 2 from public.company_sheets where name = 'Due check list'), 'saving without a change does not make a version');
select tests.ok((select count(*) = 2 from public.company_sheet_versions v join public.company_sheets s on s.id = v.sheet_id where s.name = 'Due check list'), 'both versions are kept');
select tests.ok(public.company_sheet_restore((select id from public.company_sheets where name = 'Due check list'), 1, 'back to the first layout') = 3, 'an old version is made current again as a new version');
select tests.ok((select jsonb_array_length(columns) = 5 and version = 3 from public.company_sheets where name = 'Due check list'), 'with the old columns');
select tests.throws($$update public.company_sheets set zone_id = null where name = 'Due check list'$$, 'a sheet cannot move to another owner', '22023');
-- a company-wide sheet is not the zonal manager's to change
with u as (update public.company_sheets set title = 'hacked' where zone_id is null returning 1)
select tests.ok((select count(*) = 0 from u), 'a company-wide sheet is read only for a zonal manager');
select tests.throws($$insert into public.company_sheets (name, source, kind, columns) values ('Company wide mine', 'requests', 'id_active', '[{"head":"SL","src":"sl"}]')$$, 'and a new company-wide one cannot be added', '42501');
select tests.throws(format($$insert into public.company_sheets (zone_id, name, source, kind, columns) values (%L, 'Zone B sheet', 'requests', 'id_active', '[{"head":"SL","src":"sl"}]')$$, tests.id('zone_b')), 'nor a sheet for another zone', '42501');
select tests.logout();

select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 0 from public.company_sheets where name = 'Due check list') and (select count(*) = 0 from public.company_sheet_versions), 'a Manager sees neither the format nor its versions');
select tests.throws(format($$select public.company_sheet_restore(%L, 1)$$, (select id from public.company_sheets limit 1)), 'and cannot restore one', 'P0002');
select tests.logout();
select tests.login(tests.id('a1_login'));
select tests.ok((select count(*) = 0 from public.company_sheets) and (select count(*) = 0 from public.company_sheet_versions), 'a rider sees none either');
select tests.logout();
-- another zone's zonal manager does not see this zone's format
insert into tests.ids values ('zonal_b', tests.make_user('zonal.b@test.local', 'Zonal B'));
select tests.grant_role(tests.id('zonal_b'), 'zonal_manager', 'zone', tests.id('zone_b'));
select tests.login(tests.id('zonal_b'));
select tests.ok((select count(*) = 0 from public.company_sheets where name = 'Due check list'), 'another zone''s zonal manager does not see it');
select tests.ok((select count(*) = 0 from public.employee_custom_fields where zone_id = tests.id('zone_a')), 'nor this zone''s boxes');
select tests.logout();

-- ---------- 3. What is missing from the profile is found, then collected once ----------
select tests.login(tests.id('zonal_a'));
select tests.ok(not ((public.hr_sheet_people(array[tests.id('a1_rider'), tests.id('a1_mate')], array['full_name', 'cf:due_check']) -> tests.id('a1_rider')::text) ? 'cf:due_check'),
  'a person with no value for the box is shown as missing in the auto fill');
-- ask: the whole hub, the box applies to staff only, plus one named person
insert into t select 'ask', public.pulse_create(tests.id('zone_a'), null, 'দয়া করে দিন', 'yes_no', array[tests.id('hub_a1')], '{}', null,
  (select id from public.employee_custom_fields where code = 'due_check'), '{}', true);
select tests.logout();
select tests.ok((select kind = 'field' and required and title = 'বকেয়া যাচাই' from public.pulse_questions where id = (select v from t where k = 'ask')), 'the collection is a Pulse question tied to the box, titled from the box');
select tests.ok((select count(*) = 2 from private.pulse_targets((select v from t where k = 'ask'))), 'it goes to the staff of the hub (two), not to the office manager the box does not apply to');
select tests.ok((select count(*) = 1 from public.notifications where profile_id = (select profile_id from public.employees where id = tests.id('a1_rider')) and title = 'নতুন তথ্য দিন'), 'a notification goes out');
select tests.login(tests.id('zonal_a'));
insert into t select 'ask2', public.pulse_create(tests.id('zone_a'), 'টি-শার্টের মাপ দিন', null, 'yes_no', '{}', '{}', null,
  (select id from public.employee_custom_fields where code = 'tshirt'), array[tests.id('a1_mate'), tests.id('a2_rider')], false);
select tests.logout();
select tests.ok((select count(*) = 2 from private.pulse_targets((select v from t where k = 'ask2'))), 'chosen people can be asked');
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.pulse_create(%L, 'Question', null, 'yes_no', '{}', '{}', null, null, array[%L::uuid])$$, tests.id('zone_a'), tests.id('b1_rider')), 'a person of another zone cannot be chosen', '22023');
select tests.logout();

select tests.login(tests.id('a1_login'));
select tests.ok((select jsonb_array_length(public.pulse_mine()) = 1 and (public.pulse_mine() -> 0 -> 'field' ->> 'code') = 'due_check' and (public.pulse_mine() -> 0 ->> 'required')::boolean), 'the staff member sees the new box to fill, with its type');
select public.pulse_answer((select v from t where k = 'ask'), 'Cleared');
select tests.ok(jsonb_array_length(public.pulse_mine()) = 0, 'once answered it does not come back');
select tests.throws(format($$select public.pulse_answer(%L, 'x')$$, (select v from t where k = 'ask2')), 'and a question meant for others is not found', 'P0002');
select tests.logout();
select tests.ok((select value #>> '{}' = 'Cleared' from public.employee_custom_field_values v join public.employee_custom_fields f on f.id = v.field_id
                  where f.code = 'due_check' and v.employee_id = tests.id('a1_rider')), 'the answer is stored once, in the profile');
select tests.ok((select note = 'profile' from public.pulse_answers where question_id = (select v from t where k = 'ask') and employee_id = tests.id('a1_rider')), 'the question holds no copy of the value');

select tests.login(tests.id('zonal_a'));
select tests.ok(((public.hr_sheet_people(array[tests.id('a1_rider')], array['full_name', 'cf:due_check']) -> tests.id('a1_rider')::text) ->> 'cf:due_check') = 'Cleared', 'every later format fills it automatically');
insert into t select 'ask3', public.pulse_create(tests.id('zone_a'), null, null, 'yes_no', array[tests.id('hub_a1')], '{}', null, (select id from public.employee_custom_fields where code = 'due_check'));
select tests.logout();
select tests.ok((select count(*) = 1 and bool_and(employee_id = tests.id('a1_mate')) from private.pulse_targets((select v from t where k = 'ask3'))), 'asking again skips who already gave it');
select tests.login(tests.id('zonal_a'));
select tests.ok((select (r ->> 'answered_at') is not null from jsonb_array_elements(public.pulse_results((select v from t where k = 'ask'))) r where r ->> 'employee_code' = '801'), 'the zonal manager sees who answered');
select tests.ok((select (x ->> 'targets')::int = 2 and (x ->> 'answered')::int = 1 from jsonb_array_elements(public.pulse_list(tests.id('zone_a'))) x where x ->> 'id' = (select v::text from t where k = 'ask')), 'and how many are still open');
select tests.logout();

-- a number box, converted from what a person types
select tests.login(tests.id('zonal_a'));
insert into public.employee_custom_fields (section_id, code, label, label_bn, field_type, zone_id, validation)
  select id, 'bike_km', 'Bike odometer', 'বাইকের কিলোমিটার', 'number', tests.id('zone_a'), '{"min":0,"max":500000}' from public.employee_field_sections where code = 'extra';
select tests.logout();

-- ---------- 4. A manager fills and corrects the own hub's people; staff fill their own ----------
select tests.login(tests.id('hub_mgr'));
select public.hr_hub_profile_save(tests.id('a1_mate'), '{"due_check": "Pending 500", "tshirt": "L"}'::jsonb);
select tests.ok((select count(*) = 2 from public.employee_custom_field_values where employee_id = tests.id('a1_mate')), 'a Manager fills any active box of an own-hub employee through the profile form');
select tests.throws(format($$select public.hr_hub_profile_save(%L, '{"due_check": "x"}'::jsonb)$$, tests.id('a2_rider')), 'but not of another hub', '42501');
select tests.throws(format($$select public.hr_hub_profile_save(%L, '{"due_check": "x"}'::jsonb)$$, tests.id('a1_office')), 'nor a box that does not apply to an office employee', 'P0001');
select public.hr_hub_profile_save(tests.id('a1_mate'), '{"due_check": ""}'::jsonb);
select tests.ok((select value #>> '{}' = 'Pending 500' from public.employee_custom_field_values v join public.employee_custom_fields f on f.id = v.field_id where f.code = 'due_check' and v.employee_id = tests.id('a1_mate')), 'an empty value never wipes what is on file');
select tests.throws(format($$select public.hr_hub_profile_save(%L, '{"bike_km": "many"}'::jsonb)$$, tests.id('a1_mate')), 'a value that does not fit the box is refused', '22023');
select public.hr_hub_profile_save(tests.id('a1_mate'), '{"bike_km": "12500"}'::jsonb);
select tests.ok((select jsonb_typeof(value) = 'number' and (value #>> '{}')::int = 12500 from public.employee_custom_field_values v join public.employee_custom_fields f on f.id = v.field_id where f.code = 'bike_km' and v.employee_id = tests.id('a1_mate')), 'a number is stored as a number');
select tests.logout();
select tests.login(tests.id('a1_login'));
select public.hr_hub_profile_save(tests.id('a1_rider'), '{"tshirt": "M"}'::jsonb);
select tests.ok((select count(*) = 1 from public.employee_custom_field_values v join public.employee_custom_fields f on f.id = v.field_id where f.code = 'tshirt' and v.employee_id = tests.id('a1_rider')), 'a staff member fills their own new box');
select tests.throws(format($$select public.hr_hub_profile_save(%L, '{"tshirt": "L"}'::jsonb)$$, tests.id('a1_mate')), 'but not a colleague''s', '42501');
select tests.logout();

-- a restricted box: only those with the permission
select tests.login(tests.id('zonal_a'));
insert into public.employee_custom_fields (section_id, code, label, label_bn, field_type, zone_id, view_permission, edit_permission)
  select id, 'salary_note', 'Salary note', 'বেতনের নোট', 'text', tests.id('zone_a'), 'hr.compensation.view', 'hr.compensation.approve' from public.employee_field_sections where code = 'extra';
select tests.logout();
select tests.login(tests.id('a1_login'));
select tests.throws(format($$select public.hr_hub_profile_save(%L, '{"salary_note": "mine"}'::jsonb)$$, tests.id('a1_rider')), 'a staff member cannot fill a restricted box', '42501');
select tests.logout();

-- ---------- 5. Format Only with action-specific data changes no profile and no record ----------
create function pg_temp.snap() returns jsonb language sql as $$
  select jsonb_build_object(
    'employees',   (select md5(coalesce(string_agg(e::text, '|' order by e.id), '')) from public.employees e),
    'values',      (select md5(coalesce(string_agg(v::text, '|' order by v.employee_id, v.field_id), '')) from public.employee_custom_field_values v),
    'fields',      (select count(*) from public.employee_custom_fields),
    'sensitive',   (select md5(coalesce(string_agg(x::text, '|' order by x.employee_id), '')) from public.employee_sensitive x),
    'assignments', (select count(*) from public.employee_assignments), 'history', (select count(*) from public.employee_status_history),
    'requests',    (select count(*) from public.hr_requests), 'records', (select count(*) from public.hr_record_files),
    'pulse',       (select count(*) from public.pulse_questions) + (select count(*) from public.pulse_answers),
    'sheets',      (select count(*) from public.company_sheets), 'notifications', (select count(*) from public.notifications))
$$;
grant execute on function pg_temp.snap() to authenticated;
create temp table snaps (k text primary key, j jsonb); grant all on snaps to authenticated;
insert into snaps select 'before', pg_temp.snap();
select tests.login(tests.id('zonal_a'));
-- the typed action data (a transfer reason, a due check, a salary payment) lives only in the file being made
select tests.ok(jsonb_array_length((select jsonb_agg(x) from jsonb_each(public.hr_sheet_people(array[tests.id('a1_rider'), tests.id('a1_mate')], array['full_name', 'hub_name', 'cf:due_check', 'cf:tshirt', 'basic_salary'])) x)) = 2,
  'the selected people auto-fill from the profile (permanent), the position and hub (current)');
select tests.ok(exists (select 1 from public.company_sheets where name = 'Due check list' and columns @> '[{"src":"input:reason"}]'), 'and a column fed by typed action data (input:reason) is part of the format');
select tests.logout();
insert into snaps select 'after', pg_temp.snap();
select tests.ok((select b.j = a.j from snaps b, snaps a where b.k = 'before' and a.k = 'after'), 'Format Only changes nothing: no profile value, employee, request, record, field, sheet, question or notification');

-- ---------- 6. Another zone is closed, the Official page is not mixed with Staff ----------
insert into tests.ids select 'due_field', id from public.employee_custom_fields where code = 'due_check';
select tests.login(tests.id('zonal_b'));
select tests.ok((select count(*) = 0 from public.employee_custom_field_values where employee_id = tests.id('a1_rider')), 'another zone''s zonal manager reads no values of this zone');
select tests.ok((select count(*) = 0 from public.employee_custom_fields where code = 'due_check'), 'nor even sees this zone''s box');
select tests.throws(format($$select public.pulse_create(%L, 'Question', null, 'yes_no', '{}', '{}', null, %L)$$, tests.id('zone_b'), tests.id('due_field')), 'nor can he ask with this zone''s box', '42501');
select tests.logout();
-- ---------- 7. The access contract says who manages what (no guessing from permission names) ----------
select tests.login(tests.id('zonal_a'));
select tests.ok((select (a -> 'can' ->> 'manage_formats')::boolean and (a -> 'can' ->> 'manage_fields')::boolean and (a -> 'can' ->> 'collect_data')::boolean from public.employee_mgmt_access() a), 'a Zonal Manager may manage formats, boxes and collections');
select tests.logout();
select tests.login(tests.id('hub_mgr'));
select tests.ok((select not (a -> 'can' ->> 'manage_formats')::boolean and not (a -> 'can' ->> 'manage_fields')::boolean and not (a -> 'can' ->> 'collect_data')::boolean and (a -> 'can' ->> 'edit_profile')::boolean from public.employee_mgmt_access() a), 'a Manager may not, but may fill and correct profiles');
select tests.logout();
select tests.login(tests.id('a1_login'));
select tests.ok((select not (a -> 'can' ->> 'manage_formats')::boolean and not (a -> 'can' ->> 'manage_fields')::boolean and not (a -> 'can' ->> 'collect_data')::boolean and not (a -> 'can' ->> 'company_format')::boolean from public.employee_mgmt_access() a), 'a staff member may do none of it');
select tests.logout();

rollback;
