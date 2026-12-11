-- EM-358 Phase 2: the New ID draft opened at step 1 with only the hub (20261211140000) — one blank draft per preparer and hub,
-- scope as before, the NID duplicate caught at step 1, a placeholder name can never be sent, abandoned drafts closed and their private row deleted.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values ('u_staff', tests.make_user('em358d.staff@test.local', 'EM358D Staff'));
select tests.grant_role(tests.id('u_staff'), 'staff', 'hub', null, tests.id('hub_a1'));
insert into tests.ids values ('boss', tests.active_employee('A1 Boss D', '702', tests.id('hub_a1'), '01711000702', '7020202020'));
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

-- ---------- 1. opening at step 1 ----------
select tests.login(tests.id('hub_mgr'));
insert into t select 'd1', public.hr_new_id_draft(tests.id('hub_a1'));
select tests.ok((select full_name = private.new_id_placeholder() and mobile is null and status = 'applicant' and hub_id = tests.id('hub_a1') and created_by = tests.id('hub_mgr')
                   from public.employees where id = (select v from t where k = 'd1')), 'a draft with only the hub: placeholder name, no phone, the preparer''s own');
select tests.ok((select status = 'draft' from public.employee_applications where employee_id = (select v from t where k = 'd1')), 'with a draft application');
select tests.ok(public.hr_new_id_draft(tests.id('hub_a1')) = (select v from t where k = 'd1'), 'opening the wizard again reuses the blank draft (no duplicate)');
select tests.throws(format($$select public.hr_new_id_draft(%L)$$, tests.id('hub_a2')), 'a Manager cannot open one for another hub', '42501');
select tests.throws(format($$select public.hr_new_id_draft(%L)$$, tests.id('hub_b1')), 'nor for another zone', '42501');
select tests.throws(format($$select public.hr_new_id_draft(%L)$$, gen_random_uuid()), 'an unknown hub is refused', 'P0002');
select tests.login(tests.id('u_staff'));
select tests.throws(format($$select public.hr_new_id_draft(%L)$$, tests.id('hub_a1')), 'Staff cannot open one', '42501');
select tests.login_anon();
select tests.throws(format($$select public.hr_new_id_draft(%L)$$, tests.id('hub_a1')), 'nor someone not signed in', '42501');

-- ---------- 2. step 1 saved on the server: NID number and card pictures ----------
select tests.login(tests.id('hub_mgr'));
insert into public.employee_sensitive (employee_id, nid_number) values ((select v from t where k = 'd1'), '7300000001');
select tests.ok(private.can_upload_employee_object('employee/' || (select v from t where k = 'd1') || '/nid_front.jpg'), 'card pictures may go to the private bucket at step 1');
insert into public.employee_documents (employee_id, doc_type, storage_path, file_name, mime_type, size_bytes)
values ((select v from t where k = 'd1'), 'nid_front', 'employee/' || (select v from t where k = 'd1') || '/nid_front.jpg', 'nid_front.jpg', 'image/jpeg', 2048);
select tests.ok((select nid_number = '7300000001' from public.employee_sensitive where employee_id = (select v from t where k = 'd1')), 'resume: the preparer reads the number back from the server');
insert into t select 'd2', public.hr_new_id_draft(tests.id('hub_a1'));
select tests.ok((select v from t where k = 'd2') <> (select v from t where k = 'd1'), 'a draft with saved work is not handed out as blank');
select tests.throws(format($$insert into public.employee_sensitive (employee_id, nid_number) values (%L, '7300000001')$$, (select v from t where k = 'd2')),
  'the same NID is refused already at step 1', '23505');
select tests.throws(format($$insert into public.employee_sensitive (employee_id, nid_number) values (%L, '7020202020')$$, (select v from t where k = 'd2')),
  'also when an employee holds it', '23505');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok((select count(*) = 0 from public.employees where id = (select v from t where k = 'd1')), 'another hub''s Manager does not see the early draft');
select tests.ok((select count(*) = 0 from public.employee_sensitive where employee_id = (select v from t where k = 'd1')), 'nor its number');

-- ---------- 3. a placeholder name is never sent ----------
select tests.logout();
select tests.throws(format($$update public.employee_applications set status = 'submitted' where employee_id = %L$$, (select v from t where k = 'd1')),
  'an application still carrying the placeholder name cannot be sent', '23514');
update public.employees set full_name = 'Early Draft Rider', mobile = '01711000795' where id = (select v from t where k = 'd1');
update public.employee_applications set status = 'submitted' where employee_id = (select v from t where k = 'd1');
select tests.ok((select status = 'submitted' from public.employee_applications where employee_id = (select v from t where k = 'd1')), 'with a real name the guard lets it go');
update public.employee_applications set status = 'draft' where employee_id = (select v from t where k = 'd1');

-- ---------- 4. abandoned drafts ----------
select tests.login(tests.id('hub_mgr'));
select tests.throws($$select public.hr_purge_stale_new_id_drafts(30)$$, 'a Manager cannot purge', '42501');
select tests.login(tests.id('super'));
select tests.throws($$select public.hr_purge_stale_new_id_drafts(1)$$, 'fewer than 7 days is refused', '22023');
select tests.ok(public.hr_purge_stale_new_id_drafts(30) = 0, 'fresh drafts are kept');
select tests.logout();
set local session_replication_role = replica;     -- age the first draft without the stamping triggers
update public.employees set updated_at = now() - interval '40 days' where id = (select v from t where k = 'd1');
update public.employee_applications set updated_at = now() - interval '40 days' where employee_id = (select v from t where k = 'd1');
update public.employee_sensitive set updated_at = now() - interval '40 days' where employee_id = (select v from t where k = 'd1');
update public.employee_documents set created_at = now() - interval '40 days' where employee_id = (select v from t where k = 'd1');
set local session_replication_role = origin;
select tests.login(tests.id('super'));
select tests.ok(public.hr_purge_stale_new_id_drafts(30) = 1, 'the 40-day-old draft is closed, the new one kept');
select tests.logout();
select tests.ok((select nid_number is null and date_of_birth is null and permanent_address is null and present_address is null from public.employee_sensitive where employee_id = (select v from t where k = 'd1')),
  'its NID, date of birth and addresses are emptied');
select tests.ok(not exists (select 1 from public.audit_logs where table_name = 'employee_sensitive' and record_id = (select v::text from t where k = 'd1') and new_data::text like '%7300000001%'),
  'the audit of that change keeps no number');
select tests.ok((select bool_and(archived_at is not null) from public.employee_documents where employee_id = (select v from t where k = 'd1')), 'its papers are archived');
select tests.ok(not private.can_read_employee_object('employee/' || (select v from t where k = 'd1') || '/nid_front.jpg'), 'and no link can be signed for them');
select tests.ok((select e.status = 'rejected' and a.status = 'rejected' and a.review_note like 'Abandoned%' from public.employees e join public.employee_applications a on a.employee_id = e.id
                  where e.id = (select v from t where k = 'd1')), 'the draft is closed as abandoned');
select tests.ok((select count(*) = 1 from public.audit_logs where action = 'PURGE_DRAFT' and record_id = (select v::text from t where k = 'd1')), 'one audit row');
select tests.ok((select status = 'draft' from public.employee_applications where employee_id = (select v from t where k = 'd2')), 'the fresh draft is untouched');
insert into public.employee_sensitive (employee_id, nid_number) values ((select v from t where k = 'd2'), '7300000001');
select tests.ok(true, 'the number of an abandoned draft can be used again');
select tests.ok(public.hr_purge_stale_new_id_drafts(30) = 0, 'the scheduler (no user) may run it; nothing more to close');
rollback;
