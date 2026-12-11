-- EM-358 Priority Release 01: the New ID flow on the existing application / request / document paths, with the
-- role permissions, profile boxes and 25-column sheet of migration 20261209120000.
-- Roles: Staff (none), Hub Manager (own hub), another hub's Manager, Zonal Manager (own zone), Super Admin.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values ('boss', tests.active_employee('A1 Boss', '701', tests.id('hub_a1'), '01711000701', '7010101010'));
insert into tests.ids values ('u_staff', tests.make_user('em358.staff@test.local', 'EM358 Staff'));
select tests.grant_role(tests.id('u_staff'), 'staff', 'hub', null, tests.id('hub_a1'));
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;
create temp table j (k text primary key, v jsonb);
grant all on j to authenticated;

-- ---------- 1. role permissions: what was added, and what was not ----------
select tests.ok((select bool_and(exists (select 1 from public.role_permissions rp join public.permissions p on p.id = rp.permission_id where rp.role_id = r.id and p.code = c))
                   from public.roles r, unnest(array['hr.employee.view','hr.request.view','hr.request.create','hr.application.create','hr.application.view','hr.document.view']) c
                  where r.code = 'hub_manager'), 'Manager holds what the New ID application needs');
select tests.ok((select bool_and(exists (select 1 from public.role_permissions rp join public.permissions p on p.id = rp.permission_id where rp.role_id = r.id and p.code = c))
                   from public.roles r, unnest(array['hr.request.approve','hr.application.approve','hr.company_format.view','hr.document.view','hr.employee_sensitive.view','hr.compensation.view']) c
                  where r.code = 'zonal_manager'), 'Zonal Manager holds approval, company format, and the read of identity papers and pay');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                             where r.code in ('hub_manager', 'manager', 'staff', 'rider') and p.code in ('hr.employee_sensitive.view', 'hr.employee_sensitive.edit', 'hr.company_format.view', 'hr.request.approve')),
  'no identity-paper read, company format or approval on Manager, Staff or Rider');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                             where r.code = 'zonal_manager' and p.code in ('hr.employee_sensitive.edit', 'hr.employee.edit', 'hr.employee.export', 'hr.compensation.approve')),
  'Zonal Manager may read private details, not edit them, not export the list, not approve pay');
select tests.ok(not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                             where r.code in ('staff', 'rider') and p.code in ('hr.application.create', 'hr.application.view', 'hr.document.view', 'hr.employee.view', 'hr.request.approve')),
  'Staff and Rider got no employee-management permission');

-- ---------- 2. the seven profile boxes and the 25-column sheet ----------
select tests.ok((select count(*) = 7 from public.employee_custom_fields where archived_at is null and not is_required
                   and code in ('phn_bill','pick_drop','return_com','weight_bonus','entry_com','new_id_reason','new_id_remarks')), 'seven optional profile boxes exist');
select tests.ok((select jsonb_array_length(columns) = 25 from public.company_sheets where name = 'New Admin & Rider ID Creat Information'), 'the New ID sheet has the company''s 25 columns');
select tests.ok((select jsonb_agg(c ->> 'head' order by ord) = '["SL","Name","Phone Number","Alternative Phone Number","Hub Name","Designation","Gmail Only for Admin","Blood Group","Date Of Birth","Permament Address","Raferance Name & ID","NID/ Birth Certificate Number","Employee Picture","NID Front Picture","NID Back Picture","Basic","Phn bill","Conveyance","Commission","Pick & Drop","Return","Weight Bonus","Entry Com.","Reason","Remarks"]'::jsonb
                   from public.company_sheets s, jsonb_array_elements(s.columns) with ordinality x(c, ord) where s.name = 'New Admin & Rider ID Creat Information'),
  'the headings and their order are the company''s own, letter for letter');
select tests.ok((select count(*) = 0 from public.company_sheets s, jsonb_array_elements(s.columns) c where s.name = 'New Admin & Rider ID Creat Information' and c ->> 'src' = 'blank'),
  'no column is left blank');
select tests.ok((select jsonb_object_agg(c ->> 'head', c ->> 'src') @> '{"Phn bill":"emp:cf:phn_bill","Pick & Drop":"emp:cf:pick_drop","Return":"emp:cf:return_com","Weight Bonus":"emp:cf:weight_bonus","Entry Com.":"emp:cf:entry_com","Reason":"emp:cf:new_id_reason","Remarks":"emp:cf:new_id_remarks","NID Front Picture":"doc:nid_front|doc:birth_certificate"}'::jsonb
                   from public.company_sheets s, jsonb_array_elements(s.columns) c where s.name = 'New Admin & Rider ID Creat Information'), 'the seven columns read their profile boxes');
select tests.ok((select count(*) >= 1 from public.company_sheet_versions v join public.company_sheets s on s.id = v.sheet_id
                  where s.name = 'New Admin & Rider ID Creat Information' and jsonb_array_length(v.snapshot -> 'columns') = 26), 'the sheet as it was (26 columns) is kept as a version');

-- ---------- 3. who may open an application ----------
select tests.login(tests.id('u_staff'));
select tests.throws(format($$select public.hr_start_application('EM358 By Staff', '01711000711', %L, %L, %L)$$, tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider')), 'Staff cannot open an application', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.hr_start_application('EM358 Other Hub', '01711000712', %L, %L, %L)$$, tests.id('hub_a2'), tests.id('dept_ops'), tests.id('pos_rider')), 'a Manager cannot open one for another hub', '42501');
select tests.throws(format($$select public.hr_start_application('EM358 Other Zone', '01711000713', %L, %L, %L)$$, tests.id('hub_b1'), tests.id('dept_ops'), tests.id('pos_rider')), 'nor for another zone', '42501');

-- ---------- 4. the draft: opened, saved step by step, read back by its preparer only ----------
insert into t select 'emp', public.hr_start_application('EM358 Rider', '01711000720', tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'));
update public.employees set joining_date = current_date, reporting_manager_id = tests.id('boss'), emergency_contact_phone = '01811000720', reference_info = 'A1 Boss (ID: 701)'
 where id = (select v from t where k = 'emp');
insert into public.employee_sensitive (employee_id, nid_number, date_of_birth, permanent_address) values ((select v from t where k = 'emp'), '7200000001', '2000-01-01', 'Test village');
insert into public.employee_custom_field_values (employee_id, field_id, value)
select (select v from t where k = 'emp'), f.id,
       case f.code::text when 'alt_mobile' then to_jsonb('01811000720'::text) when 'blood_group' then to_jsonb('a_pos'::text)
            when 'new_id_reason' then to_jsonb('New route'::text) when 'new_id_remarks' then to_jsonb('ok'::text)
            when 'phn_bill' then to_jsonb(0) else to_jsonb(500) end
  from public.employee_custom_fields f where f.code in ('alt_mobile', 'blood_group', 'new_id_reason', 'new_id_remarks', 'phn_bill', 'weight_bonus');
select tests.ok((select nid_number = '7200000001' from public.employee_sensitive where employee_id = (select v from t where k = 'emp')), 'the preparer reads the own draft''s private boxes back (resume)');
select tests.ok(private.can_upload_employee_object('employee/' || (select v from t where k = 'emp') || '/photo.jpg'), 'photos may be put under the own draft');
select tests.ok(not private.can_upload_employee_object('employee/' || gen_random_uuid() || '/photo.jpg'), 'but not under a person outside the own hub');
insert into public.employee_documents (employee_id, doc_type, storage_path, file_name, mime_type, size_bytes)
select (select v from t where k = 'emp'), d, 'employee/' || (select v from t where k = 'emp') || '/' || d || '.jpg', d || '.jpg', 'image/jpeg', 2048 from unnest(array['photo', 'nid_front', 'nid_back']) d;
select tests.ok(public.hr_application_missing_fields((select v from t where k = 'emp')) = array['basic_salary'], 'with the three photos only the salary is still asked');
select tests.throws(format($$select public.hr_submit_application(%L)$$, (select v from t where k = 'emp')), 'an incomplete application is refused by the database', '23514');
select public.hr_propose_compensation((select v from t where k = 'emp'), current_date, 0, 0, 0, '[]'::jsonb, 'New ID application');
select tests.throws(format($$select public.hr_propose_compensation(%L, current_date, 5, 0, 0, '[]'::jsonb, 'again')$$, (select v from t where k = 'emp')), 'a second salary proposal is refused (a retry cannot double it)', 'P0001');

select tests.login(tests.id('hub_b_mgr'));
select tests.ok((select count(*) = 0 from public.employees where id = (select v from t where k = 'emp')), 'another hub''s Manager does not see the applicant');
select tests.ok((select count(*) = 0 from public.employee_sensitive where employee_id = (select v from t where k = 'emp')), 'nor the private boxes');
select tests.ok((select count(*) = 0 from public.employee_documents where employee_id = (select v from t where k = 'emp')), 'nor the papers');

-- ---------- 5. sending: the request, then the application ----------
select tests.login(tests.id('hub_mgr'));
insert into t select 'req', public.hr_request_submit((select id from public.hr_request_formats where kind = 'id_create' and archived_at is null order by sort_order limit 1),
  (select v from t where k = 'emp'), tests.id('hub_a1'), '{"full_name":"EM358 Rider","mobile":"01711000720","position":"Rider","reason":"New route"}'::jsonb, 'New route', null, 'A1 Boss', '701');
select public.hr_submit_application((select v from t where k = 'emp'));
select tests.ok((select status = 'submitted' from public.employee_applications where employee_id = (select v from t where k = 'emp')), 'the application is sent');
select tests.ok((select status = 'submitted' from public.employee_applications where employee_id = (select v from t where k = 'emp')), 'the Manager still sees its status after sending (hr.application.view)');
with u as (update public.employees set full_name = 'Changed After Sending' where id = (select v from t where k = 'emp') returning 1)
select tests.ok((select count(*) = 0 from u), 'after sending, the preparer can no longer change the application');
select tests.ok((select count(*) = 0 from public.employee_sensitive where employee_id = (select v from t where k = 'emp')), 'and no longer reads its private boxes (no identity permission on a Manager)');
select tests.ok((select count(*) = 1 and bool_and(doc_type = 'photo') from public.employee_documents where employee_id = (select v from t where k = 'emp')), 'of the papers the Manager now sees the photo only, not the NID');

-- ---------- 6. duplicates: phone and NID ----------
select tests.throws(format($$select public.hr_start_application('EM358 Same Phone', '01711000720', %L, %L, %L)$$, tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider')), 'the same phone cannot open a second application', '23505');
insert into t select 'dup', public.hr_start_application('EM358 Same NID', '01711000721', tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'));
select tests.throws(format($$insert into public.employee_sensitive (employee_id, nid_number) values (%L, '7200000001')$$, (select v from t where k = 'dup')), 'the same NID / birth-certificate number is refused', '23505');
select tests.throws(format($$insert into public.employee_sensitive (employee_id, nid_number) values (%L, '7010101010')$$, (select v from t where k = 'dup')), 'also when it belongs to an existing employee', '23505');

-- ---------- 7. approval: maker-checker, scope, official ID ----------
select tests.throws(format($$select public.hr_request_decide(%L, true, 'self', '{}'::jsonb)$$, (select v from t where k = 'req')), 'the Manager cannot approve', '42501');
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select public.hr_request_decide(%L, true, 'x', '{}'::jsonb)$$, (select v from t where k = 'req')), 'nor another hub''s Manager', '42501');
select tests.login(tests.id('u_staff'));
select tests.throws(format($$select public.hr_request_decide(%L, true, 'x', '{}'::jsonb)$$, (select v from t where k = 'req')), 'nor Staff', '42501');

select tests.login(tests.id('zonal_a'));
select tests.ok((select (x -> 'missing') = '[]'::jsonb and not (x ->> 'own')::boolean from jsonb_array_elements(public.hr_request_inbox(null, 'open') -> 'rows') x where x ->> 'id' = (select v::text from t where k = 'req')),
  'the Zonal Manager finds it in the inbox, complete');
select tests.ok((select count(*) = 3 from public.employee_documents where employee_id = (select v from t where k = 'emp')), 'and can open all three papers, identity papers included');
select tests.ok((select bool_and(not private.can_read_employee_object(storage_path)) from public.employee_documents where employee_id = (select v from t where k = 'emp') and doc_type <> 'photo'),
  'the private bucket signs no identity-paper link before the view is logged (20261211120000)');
select tests.ok((select bool_and(public.hr_document_access(storage_path, 'view')) from public.employee_documents where employee_id = (select v from t where k = 'emp')), 'the Zonal Manager logs each view');
select tests.ok((select bool_and(private.can_read_employee_object(storage_path)) from public.employee_documents where employee_id = (select v from t where k = 'emp')), 'and then the private bucket agrees');
select tests.throws(format($$select public.hr_request_decide(%L, true, 'taken', '{"employee_code":"701"}'::jsonb)$$, (select v from t where k = 'req')), 'an official ID that is already used is refused', '23505');
insert into j select 'done', public.hr_request_decide((select v from t where k = 'req'), true, 'Approved', '{"employee_code":"720"}'::jsonb);
select tests.ok((select v ->> 'status' = 'done' and v ->> 'result' = '720' from j where k = 'done'), 'approved with the official ID');
select tests.ok((select status = 'active' and employee_code = '720' and profile_id is null from public.employees where id = (select v from t where k = 'emp')), 'the employee is active with that ID, and no login was made');
select tests.ok((select count(*) = 1 from public.employees where employee_code = '720'), 'one employee per official ID');
select tests.throws(format($$select public.hr_request_decide(%L, true, 'again', '{}'::jsonb)$$, (select v from t where k = 'req')), 'the same request cannot be approved twice', 'P0001');

-- ---------- 8. Employees Files: the joining file by itself, and the company Excel's row ----------
select tests.ok((select count(*) = 1 from public.hr_record_files where employee_id = (select v from t where k = 'emp') and kind = 'joining' and request_id = (select v from t where k = 'req')),
  'the joining file was written on approval and the Zonal Manager can read it');
insert into j select 'row', public.hr_sheet_people(array[(select v from t where k = 'emp')],
  array['full_name','mobile','hub_name','position_name','emergency_contact_phone','email','date_of_birth','permanent_address','nid_number','basic_salary','transport_allowance','commission',
        'cf:alt_mobile','cf:blood_group','cf:phn_bill','cf:pick_drop','cf:return_com','cf:weight_bonus','cf:entry_com','cf:new_id_reason','cf:new_id_remarks',
        'doc:photo','doc:nid_front','doc:nid_back','doc:birth_certificate']) -> (select v::text from t where k = 'emp');
select tests.ok((select v @> '{"full_name":"EM358 Rider","mobile":"01711000720","hub_name":"Hub A1","nid_number":"7200000001","permanent_address":"Test village","cf:alt_mobile":"01811000720","cf:new_id_reason":"New route","cf:new_id_remarks":"ok","doc:photo":true,"doc:nid_front":true,"doc:nid_back":true}'::jsonb
                   and (v ->> 'basic_salary')::numeric = 0 and (v ->> 'cf:phn_bill')::numeric = 0 and (v ->> 'cf:weight_bonus')::numeric = 500 and v ->> 'date_of_birth' = '2000-01-01'
                   from j where k = 'row'), 'the company Excel''s row is filled for the Zonal Manager: identity, pay, the seven boxes, the three photos');
select tests.ok((select not (v ? 'cf:pick_drop') from j where k = 'row'), 'a box nobody filled stays empty (not turned into 0)');
select tests.ok((select status = 'active' and employee_code = '720' from public.employees where id = (select v from t where k = 'emp'))
                and (select count(*) = 1 from public.hr_requests where employee_id = (select v from t where k = 'emp')), 'reading the company Excel changed nothing');

select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 0 from public.hr_record_files where employee_id = (select v from t where k = 'emp')), 'the Manager reads no company-format file');
select tests.ok((select count(*) = 0 from public.company_sheets), 'and no company layout');
select tests.throws(format($$select public.hr_sheet_people(array[%L::uuid], array['full_name','nid_number','date_of_birth','permanent_address','basic_salary','doc:nid_front'])$$, (select v from t where k = 'emp')),
  'and cannot read the company Excel''s rows at all (private and pay columns included)', '42501');
select tests.ok((select status = 'approved' from public.employee_applications where employee_id = (select v from t where k = 'emp')), 'the Manager sees that it was approved');

-- ---------- 9. two-person rule for a Zonal Manager's own application ----------
select tests.login(tests.id('zonal_a'));
insert into t select 'own', public.hr_start_application('EM358 Zonal Own', '01711000730', tests.id('hub_a2'), tests.id('dept_ops'), tests.id('pos_rider'));
update public.employees set joining_date = current_date, reporting_manager_id = tests.id('boss'), emergency_contact_phone = '01811000730', reference_info = 'A1 Boss (ID: 701)' where id = (select v from t where k = 'own');
insert into public.employee_sensitive (employee_id, nid_number, date_of_birth, permanent_address) values ((select v from t where k = 'own'), '7300000001', '2000-01-01', 'Test village');
insert into public.employee_custom_field_values (employee_id, field_id, value)
select (select v from t where k = 'own'), f.id, case f.code::text when 'alt_mobile' then to_jsonb('01811000730'::text) else to_jsonb('o_pos'::text) end
  from public.employee_custom_fields f where f.code in ('alt_mobile', 'blood_group');
insert into public.employee_documents (employee_id, doc_type, storage_path, file_name, mime_type, size_bytes)
select (select v from t where k = 'own'), d, 'employee/' || (select v from t where k = 'own') || '/' || d || '.jpg', d || '.jpg', 'image/jpeg', 2048 from unnest(array['photo', 'birth_certificate']) d;
select public.hr_propose_compensation((select v from t where k = 'own'), current_date, 9000, 0, 0, '[]'::jsonb, 'New ID application');
select tests.ok(public.hr_application_missing_fields((select v from t where k = 'own')) = '{}'::text[], 'a birth certificate stands in for the two NID photos');
insert into t select 'ownreq', public.hr_request_submit((select id from public.hr_request_formats where kind = 'id_create' and archived_at is null order by sort_order limit 1),
  (select v from t where k = 'own'), tests.id('hub_a2'), '{"full_name":"EM358 Zonal Own","mobile":"01711000730","position":"Rider","reason":"x"}'::jsonb, 'x');
select tests.throws(format($$select public.hr_request_decide(%L, true, 'early', '{"employee_code":"730"}'::jsonb)$$, (select v from t where k = 'ownreq')), 'a request whose application was not sent yet cannot be approved', 'P0001');
select public.hr_submit_application((select v from t where k = 'own'));
select tests.throws(format($$select public.hr_request_decide(%L, true, 'mine', '{"employee_code":"730"}'::jsonb)$$, (select v from t where k = 'ownreq')), 'whoever sent an application cannot approve it', '42501');
select tests.ok((select status = 'applicant' and employee_code is null from public.employees where id = (select v from t where k = 'own')), 'it stays an applicant without an ID');
insert into j select 'rej', public.hr_request_decide((select v from t where k = 'ownreq'), false, 'Wrong hub', '{}'::jsonb);
select tests.ok((select status = 'rejected' and decision_note = 'Wrong hub' from public.hr_requests where id = (select v from t where k = 'ownreq')), 'a rejection keeps its reason');
select tests.ok((select count(*) = 0 from public.hr_record_files where employee_id = (select v from t where k = 'own')), 'and writes no file');
rollback;
