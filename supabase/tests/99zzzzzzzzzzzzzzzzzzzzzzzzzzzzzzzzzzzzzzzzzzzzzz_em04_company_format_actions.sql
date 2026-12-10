-- EM-04: Company Format & Employee Action management.
--  A real change only · B format only (nothing in the database changes) · C both.
--  Company Format is for the zonal manager only, scoped to the zone, and sensitive data keeps its rules.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values
  ('a1_emp',  tests.active_employee('A1 Rider',  '701', tests.id('hub_a1'), '01711000701', '7010101010', 12000, tests.make_user('a1.rider@test.local', 'A1 Rider'))),
  ('a2_emp',  tests.active_employee('A2 Rider',  '702', tests.id('hub_a2'), '01711000702', '7020202020')),
  ('b1_emp',  tests.active_employee('B1 Rider',  '703', tests.id('hub_b1'), '01711000703', '7030303030')),
  ('zm2',     tests.make_user('zonal.a2@test.local', 'Second Zonal A'));
select tests.grant_role(tests.id('zm2'), 'zonal_manager', 'zone', tests.id('zone_a'));
-- the second zonal manager's own employee row: a zone-level post, no hub
insert into public.positions (department_id, code, name, name_bn, level)
select id, 'ZMGR', 'Zonal Manager', 'জোনাল ম্যানেজার', 'zone' from public.departments where code = 'OPS';
insert into public.employees (employee_code, full_name, mobile, zone_id, department_id, position_id, joining_date, status, status_since, profile_id)
select 'ZM-9', 'Second Zonal A', '01711000799', tests.id('zone_a'), tests.id('dept_ops'), p.id, current_date - 100, 'active', current_date - 100, tests.id('zm2')
  from public.positions p where p.code = 'ZMGR';
insert into tests.ids select 'zm2_emp', id from public.employees where employee_code = 'ZM-9';
select tests.grant_role((select profile_id from public.employees where id = tests.id('a1_emp')), 'rider', 'hub', null, tests.id('hub_a1'));
insert into tests.ids select 'a1_login', profile_id from public.employees where id = tests.id('a1_emp');
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

-- a company-wide sheet and a zone B only layout
insert into public.employee_formats (zone_id, name, purpose, columns, is_default) values
  (null, 'EM04 company list', 'both', '[{"field":"employee_code","label":"ID"},{"field":"full_name","label":"Name"}]', false),
  (tests.id('zone_b'), 'EM04 zone B list', 'both', '[{"field":"employee_code","label":"ID"},{"field":"full_name","label":"Name"}]', false);

-- A state snapshot: everything a Format Only must NOT touch
create function pg_temp.snap() returns jsonb language sql as $$
  select jsonb_build_object(
    'employees',        (select md5(coalesce(string_agg(e::text, '|' order by e.id), '')) from public.employees e),
    'sensitive',        (select md5(coalesce(string_agg(x::text, '|' order by x.employee_id), '')) from public.employee_sensitive x),
    'assignments',      (select count(*) from public.employee_assignments),
    'status_history',   (select count(*) from public.employee_status_history),
    'profiles',         (select md5(coalesce(string_agg(p::text, '|' order by p.id), '')) from public.profiles p),
    'user_roles',       (select md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.user_roles r),
    'role_permissions', (select count(*) from public.role_permissions),
    'overrides',        (select count(*) from public.user_permission_overrides),
    'attendance',       (select count(*) from public.attendance_records) + (select count(*) from public.attendance_self_marks),
    'routes',           (select count(*) from public.rider_routes) + (select count(*) from public.route_day_riders),
    'duties',           (select count(*) from public.job_duties),
    'requests',         (select count(*) from public.hr_requests),
    'request_events',   (select count(*) from public.hr_request_events),
    'record_files',     (select count(*) from public.hr_record_files),
    'notifications',    (select count(*) from public.notifications),
    'applications',     (select count(*) from public.employee_applications),
    'auth_users',       (select count(*) from auth.users))
$$;
grant execute on function pg_temp.snap() to authenticated;

-- ---------- 1. Format Only changes nothing ----------
create temp table snaps (k text primary key, j jsonb); grant all on snaps to authenticated;
insert into snaps select 'before', pg_temp.snap();

select tests.login(tests.id('zonal_a'));
-- Active / Inactive / Transfer format only: auto-fill the people, read the layouts and the forms
select tests.ok((select count(*) = 2 from jsonb_object_keys(public.hr_sheet_people(array[tests.id('a1_emp'), tests.id('a2_emp')], array['employee_code','full_name','mobile','position_name','hub_name','joining_date']))),
  'Active / Inactive / Transfer format only: two people auto-filled from the system');
select tests.ok((select count(*) >= 4 from public.hr_request_formats where kind in ('id_create','id_transfer','id_active','id_inactive')), 'the four action forms are readable');
select tests.ok((select count(*) >= 3 from public.company_sheets where archived_at is null), 'the company layouts are readable (ID Create from the staff record, two Transfer layouts)');
select tests.ok(jsonb_array_length(public.hr_export_rows(array['employee_code','full_name'], tests.id('zone_a'))) = 2, 'a zone-wide staff sheet fills with the two people the Zonal Manager may see');
select tests.logout();
insert into snaps select 'after', pg_temp.snap();
select tests.ok((select b.j - 'auth_users' = a.j - 'auth_users' from snaps b, snaps a where b.k = 'before' and a.k = 'after'),
  'Format Only (people auto-fill, layouts, forms, zone sheet) changed no employee, status, hub, login, permission, attendance, route, duty, request or file');
select tests.ok((select (b.j ->> 'auth_users') = (a.j ->> 'auth_users') from snaps b, snaps a where b.k = 'before' and a.k = 'after'), 'and created no account');
select tests.ok((select (b.j ->> 'notifications') = (a.j ->> 'notifications') from snaps b, snaps a where b.k = 'before' and a.k = 'after'), 'and sent nobody a notification');

-- ---------- 2. Add New format only: no account, no applicant ----------
select tests.login(tests.id('zonal_a'));
select tests.ok((select f.fields is not null from public.hr_request_formats f where f.kind = 'id_create' limit 1), 'the Add New form says which boxes the company file needs');
select tests.logout();
insert into snaps select 'after_add', pg_temp.snap();
select tests.ok((select a.j = b.j from snaps a, snaps b where a.k = 'after_add' and b.k = 'after'), 'Add New format only: no employee, applicant, application or login appears');

-- ---------- 3. Company Format is for zonal management only ----------
select tests.login(tests.id('a1_login'));
select tests.throws($$select public.hr_sheet_people(array[tests.id('a1_emp')], array['full_name'])$$, 'a rider cannot build a company file', '42501');
select tests.throws($$select public.hr_export_rows(array['full_name'])$$, 'nor export through a layout', '42501');
select tests.throws($$select public.hr_change_register(null, current_date - 30, current_date)$$, 'nor read the change register that feeds the company file', '42501');
select tests.ok((select count(*) = 0 from public.company_sheets) and (select count(*) = 0 from public.employee_formats) and (select count(*) = 0 from public.hr_record_files),
  'nor see layouts, sheets or record files');
select tests.logout();
select tests.login(tests.id('hub_mgr'));
select tests.throws($$select public.hr_change_register(null, current_date - 30, current_date)$$, 'a Manager cannot read the change register', '42501');
select tests.ok((select count(*) = 0 from public.hr_record_files), 'nor the record files');
select tests.logout();

-- an approver without Company Format must not read the record files either
insert into public.roles (code, name, description, is_system) values ('approver_only', 'Approver only', 'test', false);
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r, public.permissions p where r.code = 'approver_only' and p.code in ('hr.request.approve', 'hr.request.view', 'hr.employee.view');
insert into tests.ids values ('appr', tests.make_user('approver@test.local', 'Approver Only'));
select tests.grant_role(tests.id('appr'), 'approver_only', 'zone', tests.id('zone_a'));
insert into public.hr_record_files (employee_id, kind, employee_status, employee_name, zone_id, hub_id, action_date, title, file_name, heads, cells)
values (tests.id('a1_emp'), 'transfer', 'active', 'A1 Rider', tests.id('zone_a'), tests.id('hub_a1'), current_date, 'Transfer File', 'x.xlsx', '["SL"]', '[1]');
select tests.login(tests.id('appr'));
select tests.ok((select count(*) = 0 from public.hr_record_files), 'a request approver without the Company Format right does not read record files');
select tests.throws($$select public.hr_sheet_people(array[tests.id('a1_emp')], array['full_name'])$$, 'nor build a company file', '42501');
select tests.logout();
select tests.login(tests.id('zonal_a'));
select tests.ok((select count(*) = 1 from public.hr_record_files), 'the Zonal Manager reads the record files of the zone');
select tests.logout();

-- ---------- 4. Zone isolation on every format surface ----------
select tests.login(tests.id('zonal_a'));
select tests.ok(not (public.hr_sheet_people(array[tests.id('b1_emp')], array['full_name']) ? tests.id('b1_emp')::text), 'sheet people: another zone''s employee is not returned');
select tests.ok(jsonb_array_length(public.hr_export_rows(array['full_name'], tests.id('zone_b'))) = 0, 'staff sheet: asking for zone B returns nobody');
select tests.ok(not exists (select 1 from jsonb_array_elements(public.hr_export_rows(array['full_name'])) x where x ->> 'full_name' = 'B1 Rider'), 'and a zone-less ask still leaves zone B out');
select tests.ok((select count(*) = 0 from public.employee_formats where name = 'EM04 zone B list'), 'another zone''s own layout is not readable');
select tests.ok((select count(*) = 1 from public.employee_formats where name = 'EM04 company list'), 'a company-wide layout is');
select tests.throws(format($$insert into public.employee_formats (zone_id, name, purpose, columns) values (%L, 'EM04 hijack', 'both', '[{"field":"full_name","label":"N"}]')$$, tests.id('zone_b')),
  'a layout cannot be written for another zone', '42501');
select tests.ok(not exists (select 1 from public.hr_change_register(tests.id('zone_b'), current_date - 30, current_date)), 'the change register shows nothing of zone B');
select tests.logout();

-- ---------- 5. Sensitive data keeps its rules; the profile privacy rule holds on the company paths ----------
select tests.login(tests.id('zonal_a'));
-- EM-358 (owner, 2026-12-09): the Zonal Manager role now holds the NID right in the own zone; a Manager still does not (see the em358 test).
select tests.ok((public.hr_sheet_people(array[tests.id('a1_emp')], array['full_name', 'nid_number', 'date_of_birth']) -> tests.id('a1_emp')::text) ? 'nid_number', 'NID comes with the NID right, in the own zone (EM-358)');
select tests.ok((select count(*) = 0 from public.employees where id = tests.id('zm2_emp')), 'precondition: another zonal manager''s profile is hidden from this zonal manager');
select tests.ok(not (public.hr_sheet_people(array[tests.id('zm2_emp')], array['full_name']) ? tests.id('zm2_emp')::text), 'and the company file does not reveal it either');
select tests.ok(not exists (select 1 from jsonb_array_elements(public.hr_export_rows(array['full_name'])) x where x ->> 'full_name' = 'Second Zonal A'), 'nor does the staff sheet');
select tests.logout();
select tests.login(tests.id('super'));
select tests.ok((public.hr_sheet_people(array[tests.id('zm2_emp')], array['full_name']) ? tests.id('zm2_emp')::text), 'a Super Admin still sees every profile');
select tests.logout();

-- ---------- 6. A real change and a company file together (C) ----------
select tests.login(tests.id('zonal_a'));
-- before the change, take what the company file needs to show as the old state
select tests.ok(((public.hr_sheet_people(array[tests.id('a2_emp')], array['full_name', 'hub_name']) -> tests.id('a2_emp')::text) ->> 'hub_name') = 'Hub A2', 'the old hub is read before the move');
select public.hr_transfer_employee(tests.id('a2_emp'), tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'), null, current_date, 'Need staff at A1');
select tests.ok(((public.hr_sheet_people(array[tests.id('a2_emp')], array['hub_name']) -> tests.id('a2_emp')::text) ->> 'hub_name') = 'Hub A1', 'after the move the same call shows the new hub');
select tests.ok((select count(*) = 1 and bool_and(from_hub = 'Hub A2' and to_hub = 'Hub A1' and reason = 'Need staff at A1')
                   from public.hr_change_register(tests.id('zone_a'), current_date, current_date) where source = 'system' and kind = 'transfer' and employee_id = tests.id('a2_emp')),
  'the change register keeps old hub, new hub and reason, so the company file can be built again later');
select public.hr_change_status(tests.id('a1_emp'), 'inactive', current_date, 'Long absence');
select tests.ok((select count(*) = 1 and bool_and(to_status = 'inactive') from public.hr_change_register(tests.id('zone_a'), current_date, current_date) where kind = 'status' and employee_id = tests.id('a1_emp')),
  'a status change is on the register too');
select public.hr_change_status(tests.id('a1_emp'), 'active', current_date, 'Back');
select tests.ok((select status = 'active' from public.employees where id = tests.id('a1_emp')), 'Active again');
select tests.logout();

-- through a request, the approval does the change AND files the company record
select tests.login(tests.id('hub_mgr'));
insert into t select 'leave', public.hr_staff_leave_request(tests.id('a1_emp'), 'Left for abroad');
select tests.logout();
select tests.login(tests.id('zonal_a'));
select public.hr_request_decide((select v from t where k = 'leave'), true, 'ok', '{"exit_type":"resigned"}');
select tests.ok((select status = 'resigned' from public.employees where id = tests.id('a1_emp')), 'approval changed the employee');
select tests.ok((select count(*) = 1 from public.hr_record_files where request_id = (select v from t where k = 'leave') and kind = 'exit'), 'and filed the company record');
select tests.logout();

-- ---------- 6b. The Manager's new-staff form keeps its boxes, without seeing any layout ----------
insert into public.employee_formats (zone_id, name, purpose, columns, is_default) values
  (tests.id('zone_a'), 'EM04 zone A staff form', 'both', '[{"field":"full_name","label":"Name"},{"field":"mobile","label":"Mobile"},{"field":"nid_number","label":"NID"},{"field":"date_of_birth","label":"Birth date"}]', true);
select tests.login(tests.id('hub_mgr'));
select tests.ok((select jsonb_array_length(public.hr_join_form(tests.id('hub_a1')) -> 'columns') = 4 and (public.hr_join_form(tests.id('hub_a1')) -> 'columns' -> 3 ->> 'field') = 'date_of_birth'),
  'the Manager gets the boxes of the zone''s staff form for the own hub');
select tests.ok(not (public.hr_join_form(tests.id('hub_a1')) ? 'name') and not (public.hr_join_form(tests.id('hub_a1')) ? 'id'), 'and not the layout''s name or id');
select tests.throws(format($$select public.hr_join_form(%L)$$, tests.id('hub_a2')), 'not for another hub', '42501');
select tests.throws(format($$select public.hr_join_form(%L)$$, tests.id('hub_b1')), 'nor another zone''s', '42501');
select tests.ok((select count(*) = 0 from public.employee_formats), 'while the layouts themselves stay closed to the Manager');
select tests.logout();
select tests.login(tests.id('a1_login'));
select tests.throws(format($$select public.hr_join_form(%L)$$, tests.id('hub_a1')), 'a rider cannot ask for it', '42501');
select tests.logout();
select tests.login(tests.id('zonal_a'));
select tests.ok(jsonb_array_length(public.hr_join_form(tests.id('hub_a2')) -> 'columns') = 4, 'the Zonal Manager gets the same boxes for any hub of the zone');
select tests.throws(format($$select public.hr_join_form(%L)$$, tests.id('hub_b1')), 'but not for another zone', '42501');
select tests.logout();

-- ---------- 7. Everything else still answers ----------
select tests.login(tests.id('zonal_a'));
select tests.ok((select count(*) >= 0 from public.hr_request_inbox(null, null)), 'the zonal inbox still answers');
select tests.ok((select count(*) >= 0 from public.hr_profile_gaps(null, null)), 'profile gaps still answer');
select tests.ok(private.can_company_format(), 'the Zonal Manager keeps Company Format');
select tests.logout();
rollback;
