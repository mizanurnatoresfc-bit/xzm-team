-- EM-02: Employee Management restructure (backend contract).
--  category on positions · company format = zonal only · access contract · prospects for any hub · HR label gone ·
--  nothing the other modules rely on was removed.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into public.positions (department_id, code, name, level, employee_category)
select id, 'OFFMGR', 'Office Manager', 'hub', 'official' from public.departments where code = 'OPS';
insert into tests.ids values
  ('staff_emp', tests.active_employee('Staff One', '501', tests.id('hub_a1'), '01711000501', '5010101010')),
  ('mate',      tests.active_employee('Staff Mate', '502', tests.id('hub_a1'), '01711000502', '5020202020')),
  ('b_emp',     tests.active_employee('Zone B Person', '503', tests.id('hub_b1'), '01711000503', '5030303030')),
  ('official_emp', tests.active_employee('Hub Office Manager', '504', tests.id('hub_a1'), '01711000504', '5040404040')),
  ('staff_usr', tests.make_user('staff.one@test.local', 'Staff One'));
update public.employees set position_id = (select id from public.positions where code = 'OFFMGR') where id = tests.id('official_emp');
update public.employees set profile_id = tests.id('staff_usr') where id = tests.id('staff_emp');
select tests.grant_role(tests.id('staff_usr'), 'staff', 'hub', null, tests.id('hub_a1'));

-- ---------- 1. Staff / Official ----------
select tests.ok((select employee_category = 'staff' from public.positions where code = 'RIDER'), 'a position is Staff unless set otherwise');
select tests.ok((select employee_category = 'official' from public.positions where code = 'OFFMGR'), 'a position can be Official');
select tests.throws($$update public.positions set employee_category = 'boss' where code = 'RIDER'$$, 'only staff / official are allowed', '23514');
select tests.ok((select count(*) = 2 from public.employees e join public.positions p on p.id = e.position_id
                  where e.hub_id = tests.id('hub_a1') and p.employee_category = 'staff')
                and (select count(*) = 1 from public.employees e join public.positions p on p.id = e.position_id
                  where e.hub_id = tests.id('hub_a1') and p.employee_category = 'official'), 'an employee takes the category of the position held now');

-- ---------- 2. Company Format is zonal management only ----------
insert into public.employee_formats (name, purpose, columns, is_default) values
  ('Company list', 'both', '[{"field":"employee_code","label":"Employee ID"},{"field":"full_name","label":"Name"}]', true);
insert into public.company_sheets (name, source, kind, columns) values ('EM sheet', 'requests', 'id_active', '[{"head":"SL","src":"sl"}]');

select tests.login(tests.id('staff_usr'));
select tests.ok((select count(*) = 0 from public.employee_formats), 'staff cannot read the company layouts');
select tests.ok((select count(*) = 0 from public.company_sheets), 'nor the company sheets');
select tests.throws($$select public.hr_export_rows(array['full_name'])$$, 'staff cannot export through a company format', '42501');
select tests.throws(format($$select public.hr_sheet_people(array[%L::uuid], array['full_name'])$$, tests.id('mate')), 'staff cannot build a company sheet', '42501');
select tests.logout();

select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 0 from public.employee_formats), 'a manager cannot read the company layouts');
select tests.ok((select count(*) = 0 from public.company_sheets), 'nor the company sheets');
select tests.throws($$select public.hr_export_rows(array['full_name'])$$, 'a manager cannot export through a company format', '42501');
select tests.ok((select count(*) >= 1 from public.hr_request_formats), 'but the request forms stay readable for the request flow');
select tests.ok(not private.can_company_format(), 'the capability check says no');
select tests.logout();

select tests.login(tests.id('zonal_a'));
select tests.ok((select count(*) >= 1 from public.employee_formats where name = 'Company list'), 'a zonal manager reads the layouts');
select tests.ok((select count(*) = 1 from public.company_sheets where name = 'EM sheet'), 'and the company sheets');
select tests.ok(jsonb_array_length(public.hr_export_rows(array['full_name'])) >= 2, 'and exports through them');
select tests.ok(private.can_company_format(), 'the capability check says yes');
select tests.logout();
select tests.login(tests.id('admin'));
select tests.ok((select count(*) >= 1 from public.employee_formats where name = 'Company list'), 'an admin reads the layouts');
select tests.logout();
select tests.login(tests.id('super'));
select tests.ok(private.can_company_format(), 'a Super Admin always may');
select tests.logout();

select tests.ok((select count(*) = 0 from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
                    and p.prosrc like '%public.hr_sheet_people(%' and p.proname <> 'hr_sheet_people'),
  'server-side callers use the core, not the gated download function');
select tests.ok(not has_function_privilege('authenticated', 'private.hr_export_rows_core(text[], uuid, uuid, text, text)', 'execute')
                and not has_function_privilege('authenticated', 'private.hr_sheet_people_core(uuid[], text[])', 'execute'),
  'the cores cannot be called around the gate');
select tests.ok(not has_function_privilege('anon', 'public.hr_export_rows(text[], uuid, uuid, text, text)', 'execute'), 'a visitor cannot call the export');

-- ---------- 3. The access contract ----------
select tests.login(tests.id('staff_usr'));
select tests.ok((select a ->> 'view' = 'staff' and (a -> 'pages' ->> 'staff_self')::boolean
                    and not (a -> 'pages' ->> 'manager_staff')::boolean and not (a -> 'pages' ->> 'zonal_staff')::boolean
                    and (a ->> 'employee_id')::uuid = tests.id('staff_emp') and (a -> 'can' ->> 'bring_people')::boolean
                    and not (a -> 'can' ->> 'company_format')::boolean and not (a -> 'can' ->> 'view_list')::boolean
                   from public.employee_mgmt_access() a),
  'Staff Employee: own profile only, no list, no company format');
-- staff really sees only themself
select tests.ok((select count(*) = 1 and bool_and(id = tests.id('staff_emp')) from public.employees), 'a staff login reads only its own employee row');
select tests.logout();

select tests.login(tests.id('hub_mgr'));
select tests.ok((select a ->> 'view' = 'manager' and (a -> 'pages' ->> 'manager_staff')::boolean and (a -> 'pages' ->> 'manager_official')::boolean
                    and not (a -> 'pages' ->> 'zonal_staff')::boolean and not (a -> 'pages' ->> 'zonal_official')::boolean
                    and (a -> 'can' ->> 'view_list')::boolean and (a -> 'can' ->> 'request_new')::boolean and (a -> 'can' ->> 'request_exit')::boolean
                    and not (a -> 'can' ->> 'transfer')::boolean and not (a -> 'can' ->> 'decide_requests')::boolean
                    and not (a -> 'can' ->> 'delete_wrong_entry')::boolean and not (a -> 'can' ->> 'company_format')::boolean
                    and not (a -> 'can' ->> 'add_new_direct')::boolean
                   from public.employee_mgmt_access() a),
  'Manager: two pages, requests only, no company format');
select tests.ok((select jsonb_array_length(a -> 'scope' -> 'hubs') = 1 and a -> 'scope' -> 'hubs' -> 0 ->> 'id' = tests.id('hub_a1')::text
                    and not (a -> 'scope' ->> 'global')::boolean
                   from public.employee_mgmt_access() a), 'Manager scope is the own hub only');
select tests.logout();

select tests.login(tests.id('zonal_a'));
select tests.ok((select a ->> 'view' = 'zonal' and (a -> 'pages' ->> 'zonal_staff')::boolean and (a -> 'pages' ->> 'zonal_official')::boolean
                    and not (a -> 'pages' ->> 'manager_staff')::boolean
                    and (a -> 'can' ->> 'transfer')::boolean and (a -> 'can' ->> 'decide_requests')::boolean and (a -> 'can' ->> 'change_status')::boolean
                    and (a -> 'can' ->> 'company_format')::boolean
                   from public.employee_mgmt_access() a),
  'Zonal Manager: two pages, decides requests, transfers, company format');
select tests.ok((select jsonb_array_length(a -> 'scope' -> 'hubs') = 2 and not (a -> 'scope' ->> 'global')::boolean
                    and a -> 'scope' -> 'zone_ids' ->> 0 = tests.id('zone_a')::text
                   from public.employee_mgmt_access() a), 'Zonal scope is the own zone (both hubs), not the company');
select tests.logout();

select tests.login(tests.id('super'));
select tests.ok((select a ->> 'view' = 'zonal' and (a -> 'scope' ->> 'global')::boolean and jsonb_array_length(a -> 'scope' -> 'hubs') = 3
                    and (a -> 'can' ->> 'delete_wrong_entry')::boolean and (a -> 'can' ->> 'company_format')::boolean
                   from public.employee_mgmt_access() a), 'Super Admin: everything, every hub');
select tests.logout();

select tests.login(tests.id('noroles'));
select tests.ok((select a ->> 'view' = 'staff' and a ->> 'employee_id' is null and not (a -> 'pages' ->> 'staff_self')::boolean
                   from public.employee_mgmt_access() a), 'a login without an employee profile gets no surface');
select tests.logout();
select tests.login_anon();
select tests.throws($$select public.employee_mgmt_access()$$, 'a visitor cannot ask', '42501');
select tests.logout();

-- ---------- 4. আমার লোক for any hub ----------
select tests.login(tests.id('staff_usr'));
insert into public.referral_prospects (referrer_id, full_name, mobile, target_hub_id)
values (tests.id('staff_emp'), 'Own Hub Person', '01712345601', tests.id('hub_a1')),
       (tests.id('staff_emp'), 'Other Hub Person', '01712345602', tests.id('hub_a2')),
       (tests.id('staff_emp'), 'Other Zone Hub Person', '01712345603', tests.id('hub_b1')),
       (tests.id('staff_emp'), 'Any Hub Person', '01712345604', null);
select tests.ok((select count(*) = 4 from public.referral_prospects), 'a staff member lists people for their own hub, other hubs, another zone and no hub');
select tests.throws(format($$insert into public.referral_prospects (referrer_id, full_name, target_hub_id) values (%L, 'Ghost Hub', gen_random_uuid())$$, tests.id('staff_emp')),
  'a hub that does not exist is refused', '22023');
select tests.logout();
select tests.login(tests.id('hub_b_mgr'));
select tests.ok((select count(*) = 1 and min(full_name) = 'Other Zone Hub Person' from public.referral_prospects),
  'the manager of the destination hub sees what was meant for their hub, nothing else');
select tests.logout();
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 4 from public.referral_prospects), 'the referrer''s own hub manager keeps seeing the whole list (unchanged)');
select tests.logout();
select tests.login(tests.id('hub_b_mgr'));
with u as (update public.referral_prospects set note = 'changed by destination' where full_name = 'Other Zone Hub Person' returning 1)
select tests.ok((select count(*) = 0 from u), 'a destination manager only reads: the entry stays the referrer''s');
select tests.logout();

-- ---------- 5. The HR label ----------
select tests.ok((select name = 'Employee Management Admin' and name_bn = 'কর্মী ব্যবস্থাপনা অ্যাডমিন' from public.roles where code = 'hr_manager'), 'the role no longer says HR (the code stays)');
select tests.ok((select pg_get_expr(adbin, adrelid) like '%''EM-''%' from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
                  where d.adrelid = 'public.hr_requests'::regclass and a.attname = 'request_no'), 'new request numbers start with EM-');
select tests.ok((select prosrc not like '%HR workflow functions%' from pg_proc where proname = 'employees_guard' and pronamespace = 'private'::regnamespace),
  'a guard message no longer names HR');

-- ---------- 6. Nothing other modules rely on was removed ----------
select tests.ok(bool_and(to_regprocedure(f) is not null), 'the employee lifecycle functions are all still there')
  from unnest(array[
    'public.hr_change_status(uuid, text, date, text)', 'public.hr_transfer_employee(uuid, uuid, uuid, uuid, uuid, date, text, text)',
    'public.hr_staff_transfer(uuid, uuid, date, text)', 'public.hr_remove_wrong_entry(uuid, text)', 'public.hr_archive_employee(uuid, text)',
    'public.hr_staff_join_request(uuid, uuid, jsonb)', 'public.hr_staff_leave_request(uuid, text, date, text)',
    'public.hr_request_decide(uuid, boolean, text, jsonb)', 'public.hr_request_inbox(uuid, text)', 'public.hr_reference_many(uuid[], text, uuid, text)',
    'public.ref_zone_hubs()', 'public.ref_hub_people(uuid)', 'public.hr_export_rows(text[], uuid, uuid, text, text)',
    'public.hr_sheet_people(uuid[], text[])', 'public.staff_profile_get(uuid, date, date)']) f;
select tests.ok(bool_and(to_regclass(t) is not null), 'the tables other modules point at are all still there')
  from unnest(array['public.employees', 'public.employee_sensitive', 'public.employee_assignments', 'public.employee_status_history',
    'public.attendance_records', 'public.attendance_self_marks', 'public.leave_requests', 'public.job_duties', 'public.rider_routes',
    'public.route_day_riders', 'public.sorting_staff', 'public.data_entry_team_members', 'public.hub_ops_staff', 'public.cash_handovers',
    'public.salary_sheet_lines', 'public.issues', 'public.office_residents', 'public.vehicle_assignments', 'public.referral_prospects',
    'public.hr_requests', 'public.hr_record_files', 'public.employee_formats', 'public.company_sheets']) t;
select tests.ok(exists (select 1 from public.permissions where code = 'hr.employee.view') and exists (select 1 from public.permissions where code = 'hr.company_format.view'),
  'old keys stay and the company-format key exists');

-- ---------- 7. The Manager's request flow still works without any company-format right ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 3 from public.employees where hub_id = tests.id('hub_a1')), 'the manager lists their own hub (Staff and Official together; the app splits by category)');
select tests.ok((select count(*) = 2 from public.employees e join public.positions p on p.id = e.position_id
                  where p.employee_category = 'staff' and e.hub_id = tests.id('hub_a1') and e.status = 'active')
                and (select count(*) = 1 from public.employees e join public.positions p on p.id = e.position_id
                  where p.employee_category = 'official' and e.hub_id = tests.id('hub_a1')), 'the category filter works through the position');
select tests.ok((select (public.hr_staff_leave_request(tests.id('mate'), 'Left for abroad')) is not null), 'the manager can still ask for an exit');
select tests.logout();
rollback;
