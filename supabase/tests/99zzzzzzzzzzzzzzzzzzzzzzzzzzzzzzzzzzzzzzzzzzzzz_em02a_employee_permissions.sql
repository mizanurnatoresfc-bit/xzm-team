-- EM-02A: the employee permissions of Manager (own hub) and Zonal Manager (own zone), proven against real scope,
-- with Staff and Manager kept out of Company Format. Also runs the permission migration on a production-shaped role.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values
  ('a1_staff', tests.active_employee('A1 Staff',  '601', tests.id('hub_a1'), '01711000601', '6010101010', 12000, tests.make_user('a1.staff@test.local', 'A1 Staff'))),
  ('a1_mate',  tests.active_employee('A1 Mate',   '602', tests.id('hub_a1'), '01711000602', '6020202020')),
  ('a2_staff', tests.active_employee('A2 Staff',  '603', tests.id('hub_a2'), '01711000603', '6030303030')),
  ('a2_mistake', tests.active_employee('A2 Mistake', '604', tests.id('hub_a2'), '01711000604', '6040404040')),
  ('b1_staff', tests.active_employee('B1 Staff',  '605', tests.id('hub_b1'), '01711000605', '6050505050'));
select tests.grant_role((select profile_id from public.employees where id = tests.id('a1_staff')), 'staff', 'hub', null, tests.id('hub_a1'));
insert into tests.ids select 'a1_login', profile_id from public.employees where id = tests.id('a1_staff');
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

-- ---------- 1. what each role holds (floor) ----------
select tests.ok((select bool_and(exists (select 1 from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
                                          where rp.role_id = r.id and p.code = c))
                   from public.roles r, unnest(array['hr.employee.view','hr.request.view','hr.request.create','hr.application.create','hr.referral.view']) c
                  where r.code = 'hub_manager'), 'Manager role holds the five employee permissions it needs');
select tests.ok((select bool_and(exists (select 1 from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
                                          where rp.role_id = r.id and p.code = c))
                   from public.roles r, unnest(array['hr.employee.view','hr.request.view','hr.request.approve','hr.request.create','hr.application.create','hr.application.view',
                        'hr.application.approve','hr.status.edit','hr.transfer.edit','hr.employee.archive','hr.referral.view','hr.referral.edit','hr.company_format.view']) c
                  where r.code = 'zonal_manager'), 'Zonal role holds what Add New, Active/Inactive, Transfer, Delete and approvals need');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                             where r.code in ('hub_manager', 'staff', 'rider')
                               and p.code in ('hr.company_format.view', 'hr.profile_field.configure', 'hr.request.configure', 'hr.employee.export')),
  'Company Format and list export are on no Staff, Rider or Manager role');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                             where r.code = 'staff' and p.code like 'hr.%'), 'the Staff role holds no employee permission at all');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                             where r.code in ('hub_manager', 'zonal_manager') and p.code in ('hr.employee.edit', 'hr.employee_sensitive.edit', 'hr.compensation.approve')),
  'nothing beyond the need was handed out (no edit-all, no sensitive edit, no pay approval)');

-- ---------- 2. Manager controls the OWN HUB only ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 2 and bool_and(hub_id = tests.id('hub_a1')) from public.employees where status = 'active'), 'the Manager sees the own hub''s staff and nobody else');
select tests.ok((select count(*) = 0 from public.employees where id in (tests.id('a2_staff'), tests.id('b1_staff'))), 'not the same-zone hub, not another zone');
insert into t select 'leave', public.hr_staff_leave_request(tests.id('a1_mate'), 'Left for abroad');
select tests.throws(format($$select public.hr_staff_leave_request(%L, 'x')$$, tests.id('a2_staff')), 'cannot ask an exit for another hub''s person', '42501');
select tests.throws(format($$select public.hr_staff_leave_request(%L, 'x')$$, tests.id('b1_staff')), 'nor another zone''s', '42501');
insert into t select 'join', public.hr_staff_join_request(tests.id('hub_a1'), tests.id('pos_rider'), '{"full_name":"New Own","mobile":"01711000611"}');
select tests.throws(format($$select public.hr_staff_join_request(%L, %L, '{"full_name":"Far","mobile":"01711000612"}')$$, tests.id('hub_a2'), tests.id('pos_rider')),
  'cannot add new staff to another hub', '42501');
select tests.throws(format($$select public.hr_change_status(%L, 'inactive', current_date, 'x')$$, tests.id('a1_staff')), 'cannot switch Active/Inactive directly', '42501');
select tests.throws(format($$select public.hr_transfer_employee(%L, %L, null, null, null, current_date, 'x')$$, tests.id('a1_staff'), tests.id('hub_a2')), 'cannot transfer directly', '42501');
select tests.throws(format($$select public.hr_staff_transfer(%L, %L, current_date, 'x')$$, tests.id('a1_staff'), tests.id('hub_a2')), 'cannot transfer through the decision path', '42501');
select tests.throws(format($$select public.hr_remove_wrong_entry(%L, 'x')$$, tests.id('a1_mate')), 'cannot delete', '42501');
select tests.throws(format($$select public.hr_request_decide(%L, true)$$, (select v from t where k = 'leave')), 'cannot decide a request', '42501');
select tests.throws(format($$select public.hr_approve_application(%L, 'XYZ-999')$$, tests.id('a1_staff')), 'cannot issue an Employee ID', '42501');
select tests.logout();

-- ---------- 3. Zonal Manager controls the OWN ZONE only ----------
select tests.login(tests.id('zonal_a'));
select tests.ok((select count(*) = 4 and bool_and(hub_id in (tests.id('hub_a1'), tests.id('hub_a2'))) from public.employees where status = 'active'),
  'the Zonal Manager sees both hubs of the zone');
select tests.ok((select count(*) = 0 from public.employees where id = tests.id('b1_staff')), 'but not another zone');
select public.hr_request_decide((select v from t where k = 'leave'), true, 'ok', '{"exit_type":"resigned"}');
select tests.ok((select status = 'resigned' from public.employees where id = tests.id('a1_mate')), 'a Manager''s exit request is decided and applied');
select public.hr_request_decide((select v from t where k = 'join'), true);
select tests.ok(exists (select 1 from public.employees where full_name = 'New Own' and hub_id = tests.id('hub_a1')), 'a Manager''s new-staff request is approved');
select public.hr_change_status(tests.id('a2_staff'), 'inactive', current_date, 'Long absence');
select tests.ok((select status = 'inactive' from public.employees where id = tests.id('a2_staff')), 'Inactive works in the own zone');
select public.hr_change_status(tests.id('a2_staff'), 'active', current_date, 'Back');
select tests.ok((select status = 'active' from public.employees where id = tests.id('a2_staff')), 'and Active again');
select tests.throws(format($$select public.hr_change_status(%L, 'inactive', current_date, 'x')$$, tests.id('b1_staff')), 'not in another zone', '42501');
select public.hr_transfer_employee(tests.id('a1_staff'), tests.id('hub_a2'), tests.id('dept_ops'), tests.id('pos_rider'), null, current_date, 'Need staff there');
select tests.ok((select hub_id = tests.id('hub_a2') from public.employees where id = tests.id('a1_staff')), 'Transfer works between hubs of the own zone');
select tests.throws(format($$select public.hr_transfer_employee(%L, %L, null, null, null, current_date, 'x')$$, tests.id('a2_staff'), tests.id('hub_b1')),
  'but not out to another zone', '42501');
select tests.throws(format($$select public.hr_transfer_employee(%L, %L, null, null, null, current_date, 'x')$$, tests.id('b1_staff'), tests.id('hub_a1')),
  'nor in from another zone', '42501');
insert into t select 'newapp', public.hr_start_application('Direct Add', '01711000613', tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'));
select tests.ok(exists (select 1 from public.employee_applications where employee_id = (select v from t where k = 'newapp')), 'Add New directly opens an application');
update public.employees set mobile = mobile where id = tests.id('a2_mistake');
select public.hr_remove_wrong_entry(tests.id('a2_mistake'), 'duplicate entry');
select tests.ok((select archived_at is not null from public.employees where id = tests.id('a2_mistake')), 'Delete removes a mistaken entry (kept, archived)');
select tests.throws(format($$select public.hr_remove_wrong_entry(%L, 'x')$$, tests.id('b1_staff')), 'not in another zone', '42501');
select tests.ok(private.can_company_format(), 'the Zonal Manager has Company Format');
select tests.logout();

-- ---------- 4. Staff: own profile only, no Company Format ----------
select tests.login(tests.id('a1_login'));
select tests.ok((select count(*) = 1 and bool_and(id = tests.id('a1_staff')) from public.employees), 'a Staff login reads only its own row');
select tests.ok((select a ->> 'view' = 'staff' and not (a -> 'can' ->> 'company_format')::boolean from public.employee_mgmt_access() a), 'and the contract says staff, no Company Format');
select tests.throws(format($$select public.hr_staff_leave_request(%L, 'x')$$, tests.id('a2_staff')), 'Staff cannot ask for others', '42501');
select tests.throws(format($$select public.hr_change_status(%L, 'inactive', current_date, 'x')$$, tests.id('a2_staff')), 'nor change status', '42501');
select tests.throws($$select public.hr_start_application('Sneaky', '01711000699', (select hub_id from public.employees limit 1))$$, 'nor open an application', '42501');
select tests.logout();

-- ---------- 5. আমার লোক keeps working for every hub ----------
select tests.login(tests.id('a1_login'));
select tests.ok((select count(*) = 2 from public.ref_zone_hubs()) and (select bool_and(id in (tests.id('hub_a1'), tests.id('hub_a2'))) from public.ref_zone_hubs()),
  'a staff member can pick any hub of the zone');
select tests.ok((public.hr_reference_many(array[tests.id('a2_staff')], 'set', tests.id('a1_staff')) ->> 'waiting') = '1', 'a staff member brings a person of another hub: it waits for approval');
select tests.ok(not exists (select 1 from public.employees where referred_by_employee_id = tests.id('a1_staff')), 'nothing is applied before approval');
select tests.logout();
select tests.login(tests.id('zonal_a'));
select tests.ok(public.hr_reference_decide(array(select (x ->> 'id')::uuid from jsonb_array_elements(public.hr_reference_brought_pending(tests.id('a1_staff'))) x), true) = 1,
  'the Zonal Manager (not a separate HR role) approves it');
select tests.logout();
select tests.ok((select referred_by_employee_id = tests.id('a1_staff') from public.employees where id = tests.id('a2_staff')), 'and it is applied');
select tests.login(tests.id('a1_login'));
insert into public.referral_prospects (referrer_id, full_name, mobile, target_hub_id) values (tests.id('a1_staff'), 'For Other Zone', '01712345690', tests.id('hub_b1'));
select tests.ok((select count(*) = 1 from public.referral_prospects), 'and a person in hand can be meant for a hub of any zone');
select tests.logout();

-- ---------- 5b. "লোক লাগবে": the Manager asks, the Zonal Manager decides or sets it himself ----------
select tests.login(tests.id('hub_mgr'));
insert into t select 'mp_mgr', public.mp_submit(tests.id('hub_a1'), tests.id('pos_rider'), 3, 'Volume grew');
select tests.throws(format($$select public.mp_submit(%L, %L, 2, 'Not my hub')$$, tests.id('hub_a2'), tests.id('pos_rider')), 'a Manager cannot ask for people for another hub', '42501');
select tests.throws(format($$select public.mp_decide(%L, 'approved')$$, (select v from t where k = 'mp_mgr')), 'and cannot approve his own ask', '42501');
select tests.ok((select status = 'submitted' and needed = 3 from public.manpower_requests where id = (select v from t where k = 'mp_mgr')), 'the ask waits for the Zonal Manager');
select tests.logout();
select tests.login(tests.id('zonal_a'));
select tests.ok(public.mp_decide((select v from t where k = 'mp_mgr'), 'approved') >= 0, 'the Zonal Manager approves a Manager''s ask');
-- the Zonal Manager sets a need for a hub by himself: position + number
insert into t select 'mp_zonal', public.mp_submit(tests.id('hub_a2'), tests.id('pos_rider'), 2, 'Planned expansion');
select tests.ok(public.mp_decide((select v from t where k = 'mp_zonal'), 'approved') >= 0, 'and sets one for any hub of the zone himself');
select tests.ok((select sum(needed) = 5 from public.hr_hub_post_matrix(tests.id('zone_a')) where position_id = tests.id('pos_rider')), 'both needs show beside the headcount until filled');
select tests.throws(format($$select public.mp_submit(%L, %L, 1, 'Other zone')$$, tests.id('hub_b1'), tests.id('pos_rider')), 'but not for a hub of another zone', '42501');
select public.mp_close((select v from t where k = 'mp_zonal'), 'filled', 2, 'Hired');
select tests.ok((select sum(needed) = 3 from public.hr_hub_post_matrix(tests.id('zone_a')) where position_id = tests.id('pos_rider')), 'a filled need leaves the matrix');
select tests.logout();

-- ---------- 6. the permission migration is safe on a production-shaped role ----------
insert into public.roles (code, name, name_bn, description, is_system) values ('manager', 'Manager', 'ম্যানেজার', 'production-style custom role', false);
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r, public.permissions p where r.code = 'manager' and p.code in ('hr.attendance.view', 'org.hub.view');
\ir ../migrations/20261129000200_em02a_employee_permissions.sql
select tests.ok((select count(*) = 7 from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.code = 'manager'),
  'a production-style Manager role gains exactly the five and keeps what it had');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                             where r.code = 'manager' and p.code in ('hr.company_format.view', 'hr.employee.edit', 'hr.employee.archive', 'hr.request.approve', 'hr.transfer.edit')),
  'and nothing a Manager must not do');
\ir ../migrations/20261129000200_em02a_employee_permissions.sql
select tests.ok((select count(*) = 7 from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.code = 'manager'), 'running it again changes nothing');
rollback;
