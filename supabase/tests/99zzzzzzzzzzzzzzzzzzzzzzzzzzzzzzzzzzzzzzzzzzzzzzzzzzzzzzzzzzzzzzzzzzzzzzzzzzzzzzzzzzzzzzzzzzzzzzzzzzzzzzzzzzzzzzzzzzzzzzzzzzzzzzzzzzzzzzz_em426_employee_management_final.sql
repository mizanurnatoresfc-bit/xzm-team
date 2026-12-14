-- EM-426 Employee Management final: referral → demand → pool → New ID → zonal approval → Operation Manager → company ID → joining,
-- reminders and the hub report. Roles: Staff (hub A1), Hub A1 Manager, Hub B1 Manager (other zone), Zonal A, Super Admin.
-- Synthetic people only.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values ('u_staff', tests.make_user('em426.staff@test.local', 'EM426 Staff'));
insert into tests.ids values ('u_staff_b', tests.make_user('em426.staffb@test.local', 'EM426 Staff B'));
insert into tests.ids values ('staff_emp', tests.active_employee('EM426 Referrer', '4261', tests.id('hub_a1'), '01712426001', '4260000001', 15000, tests.id('u_staff')));
insert into tests.ids values ('staff_b_emp', tests.active_employee('EM426 Referrer B', '4262', tests.id('hub_b1'), '01712426002', '4260000002', 15000, tests.id('u_staff_b')));
insert into tests.ids values ('leaver', tests.active_employee('EM426 Leaver', '4263', tests.id('hub_a1'), '01712426003', '4260000003'));
select tests.grant_role(tests.id('u_staff'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('u_staff_b'), 'staff', 'hub', null, tests.id('hub_b1'));
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;
create temp table j (k text primary key, v jsonb);
grant all on j to authenticated;

-- ---------- 1. referral: three inputs, server-resolved, de-duplicated ----------
select tests.login(tests.id('u_staff'));
insert into j select 'r1', public.ref_my_person_add('  EM426   Candidate One ', '+88 01812-426100', tests.id('pos_rider'));
insert into t select 'p1', (v ->> 'id')::uuid from j where k = 'r1';
select tests.ok((select p.referrer_id = tests.id('staff_emp') and p.target_hub_id = tests.id('hub_a1') and p.mobile = '01812426100'
                    and p.full_name = 'EM426 Candidate One' and p.status = 'available'
                    and p.extra -> 'em426' ->> 'zone_id' = tests.id('zone_a')::text and p.extra -> 'em426' ->> 'referrer_code' = '4261'
                   from public.referral_prospects p where p.id = (select v from t where k = 'p1')),
  'referrer, hub, zone, normalised mobile and availability come from the server');
select tests.ok((select (v ->> 'created_at_dhaka') ~ '^\d{4}-\d\d-\d\d \d\d:\d\d$' from j where k = 'r1'), 'the time is returned in Dhaka time');
select tests.ok((select (public.ref_my_person_add('EM426 Candidate One', '01812426100', tests.id('pos_rider')) ->> 'id')::uuid = (select v from t where k = 'p1')),
  'retry by the same referrer returns the same row (no duplicate)');
select tests.throws($$select public.ref_my_person_add('X', '01812426101', tests.id('pos_rider'))$$, 'a one-letter name is refused', '22023');
select tests.throws($$select public.ref_my_person_add('EM426 Bad', '12345', tests.id('pos_rider'))$$, 'a wrong mobile is refused', '22023');
select tests.throws($$select public.ref_my_person_add('EM426 Bad', '01812426102', null)$$, 'position is required', '22023');
select tests.throws($$select public.ref_my_person_add('EM426 Employee Dup', '01712426003', tests.id('pos_rider'))$$, 'an employee''s mobile is refused', '23505');
select tests.throws($$insert into public.referral_prospects (referrer_id, full_name, mobile) values (tests.id('staff_b_emp'), 'Spoof', '01812426199')$$,
  'staff cannot insert a referral under another referrer (spoofing)', '42501');
select tests.ok((select count(*) = 1 from public.ref_my_people()), 'staff sees only the own submissions');
select tests.throws($$select * from public.ref_people_scope()$$, 'staff cannot list other people''s referrals', '42501');
select tests.throws($$select * from public.em_hub_report(current_date - 30, current_date)$$, 'staff gets no hub report', '42501');

select tests.login(tests.id('u_staff_b'));
do $$ begin
  perform public.ref_my_person_add('EM426 Someone Else', '01812426100', tests.id('pos_rider'));
  raise exception 'FAIL: cross-referrer duplicate accepted';
exception when unique_violation then
  if sqlerrm ~* '(EM426|Referrer|4261|Hub A1)' then raise exception 'FAIL: the duplicate message discloses the holder: %', sqlerrm; end if;
  raise notice 'PASS: a second referrer is refused for the same mobile without being told who holds it';
end $$;
select tests.ok((select count(*) = 0 from public.ref_my_people()), 'the other staff sees none of hub A1''s referrals');
select tests.ok((select count(*) = 0 from public.referral_prospects), 'and cannot read them directly');
insert into j select 'rb', public.ref_my_person_add('EM426 Candidate B', '01812426200', tests.id('pos_rider'));

select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 1 and bool_and(hub_id = tests.id('hub_a1')) from public.ref_people_scope()), 'Hub A1 Manager sees the own hub''s referral only');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok((select count(*) = 1 and bool_and(hub_id = tests.id('hub_b1')) from public.ref_people_scope()), 'Hub B1 Manager sees only hub B1 (cross-hub denied)');
select tests.login(tests.id('zonal_a'));
select tests.ok((select count(*) = 1 from public.ref_people_scope()), 'Zonal A sees zone A only, not zone B');

-- ---------- 2. roles: only Super Admin gives roles ----------
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$insert into public.user_roles (user_id, role_id, scope_type, zone_id) select %L, id, 'zone', %L from public.roles where code = 'zonal_manager'$$,
  tests.id('u_staff'), tests.id('zone_a')), 'Zonal Manager cannot give a role', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$insert into public.user_roles (user_id, role_id, scope_type, hub_id) select %L, id, 'hub', %L from public.roles where code = 'hub_manager'$$,
  tests.id('u_staff'), tests.id('hub_a1')), 'Manager cannot give a role', '42501');
select tests.login(tests.id('super'));
select tests.ok(private.can_assign_role((select id from public.roles where code = 'hub_manager'), 'hub', null, tests.id('hub_a1')), 'Super Admin can');

-- ---------- 3. demand → zonal approval → pool → New ID prefill ----------
select tests.login(tests.id('hub_mgr'));
insert into t select 'mr', public.mp_submit(tests.id('hub_a1'), tests.id('pos_rider'), 2, 'EM426 two riders');
select tests.throws(format($$select public.mp_decide(%L, 'approved')$$, (select v from t where k = 'mr')), 'Manager cannot approve the own demand', '42501');
select tests.login(tests.id('zonal_a'));
select public.mp_decide((select v from t where k = 'mr'), 'approved');
insert into t select 'pe', public.mp_pool_add(tests.id('zone_a'), null, (select v from t where k = 'p1'));
select public.mp_pool_assign((select v from t where k = 'mr'), (select v from t where k = 'pe'));
select tests.ok((select open = 2 and assigned = 1 and joined = 0 from public.mp_vacancies(tests.id('zone_a')) where request_id = (select v from t where k = 'mr')),
  'an assignment does not close a vacancy (actual joins do)');

select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select public.mp_new_id_prefill(%L)$$, (select v from t where k = 'pe')), 'another hub cannot read the prefill', '42501');
select tests.throws(format($$select public.mp_start_new_id(%L)$$, (select v from t where k = 'pe')), 'nor open the New ID', '42501');
select tests.login(tests.id('hub_mgr'));
insert into j select 'pre', public.mp_new_id_prefill((select v from t where k = 'pe'));
select tests.ok((select v ->> 'full_name' = 'EM426 Candidate One' and v ->> 'mobile' = '01812426100' and v -> 'reference' ->> 'employee_code' = '4261'
                   and v ->> 'hub_id' = tests.id('hub_a1')::text from j where k = 'pre'), 'the New ID is prefilled with the person and the reference');
insert into t select 'emp', public.mp_start_new_id((select v from t where k = 'pe'));
select tests.ok(public.mp_start_new_id((select v from t where k = 'pe')) = (select v from t where k = 'emp'), 'retry returns the same draft');
select tests.ok((select status = 'applicant' and referred_by_employee_id = tests.id('staff_emp') and hub_id = tests.id('hub_a1')
                   from public.employees where id = (select v from t where k = 'emp')), 'the draft is an applicant with the referrer set');
select tests.throws(format($$select public.hr_start_application('EM426 Twin', '01812426100', %L, %L, %L)$$, tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider')),
  'the same mobile cannot be hired twice', '23505');
select tests.login(tests.id('u_staff'));
select tests.ok((select status = 'contacted' from public.ref_my_people() where id = (select v from t where k = 'p1')), 'the referrer sees the own person''s status move');

-- the request after zonal approval (made directly; the approval path itself is covered by the em358 tests)
select tests.logout();
update public.employees set employee_code = '4269', status = 'active', status_since = current_date, joining_date = current_date where id = (select v from t where k = 'emp');
with r as (
  insert into public.hr_requests (format_id, kind, employee_id, zone_id, hub_id, data, status, submitted_by, decided_by, decided_at, created_at)
  select f.id, 'id_create', (select v from t where k = 'emp'), tests.id('zone_a'), tests.id('hub_a1'), '{}'::jsonb, 'done', tests.id('hub_mgr'), tests.id('zonal_a'), now(), now() - interval '4 days'
    from public.hr_request_formats f where f.kind = 'id_create' limit 1 returning id)
insert into t select 'req', r.id from r;
with r as (
  insert into public.hr_requests (format_id, kind, employee_id, zone_id, hub_id, data, status, submitted_by)
  select f.id, 'id_active', tests.id('leaver'), tests.id('zone_a'), tests.id('hub_a1'), '{}'::jsonb, 'submitted', tests.id('hub_mgr')
    from public.hr_request_formats f where f.kind = 'id_active' limit 1 returning id)
insert into t select 'req_open', r.id from r;
with r as (
  insert into public.hr_requests (format_id, kind, employee_id, zone_id, hub_id, data, status, submitted_by, created_at)
  select f.id, 'id_transfer', tests.id('staff_b_emp'), tests.id('zone_b'), tests.id('hub_b1'), '{}'::jsonb, 'done', tests.id('hub_b_mgr'), now() - interval '1 day'
    from public.hr_request_formats f where f.kind = 'id_transfer' limit 1 returning id)
insert into t select 'req_b', r.id from r;

-- ---------- 4. Operation Manager handoff ----------
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.om_handoff(%L, 'OM Person', 'whatsapp')$$, (select v from t where k = 'req')), 'Manager cannot record the handoff', '42501');
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.om_handoff(%L, 'OM Person', 'whatsapp')$$, (select v from t where k = 'req_b')), 'Zonal A cannot touch zone B (cross-zone)', '42501');
select tests.throws(format($$select public.om_handoff(%L, 'OM Person', 'whatsapp')$$, (select v from t where k = 'req_open')), 'zonal approval comes first', '55000');
select tests.throws(format($$select public.om_handoff(%L, 'OM Person', 'pigeon')$$, (select v from t where k = 'req')), 'unknown channel refused', '22023');
select tests.throws(format($$select public.om_handoff(%L, 'OM Person', 'whatsapp', now() + interval '1 day')$$, (select v from t where k = 'req')), 'a future handoff time is refused', '22023');
insert into t select 'h1', public.om_handoff((select v from t where k = 'req'), 'OM Person', 'whatsapp', now() - interval '3 days', 'hr/em426/proof-1.jpg', 'sent the sheet', null, 'key-1');
select tests.ok(public.om_handoff((select v from t where k = 'req'), 'OM Person', 'whatsapp', now() - interval '3 days', 'hr/em426/proof-1.jpg', 'sent the sheet', null, 'key-1')
                = (select v from t where k = 'h1'), 'retry with the same client key returns the same handoff');
select tests.throws(format($$select public.om_handoff(%L, 'OM Person', 'email')$$, (select v from t where k = 'req')), 'a second live handoff is refused', '23505');
select tests.ok((select (public.om_tracking() -> 'rows') @> jsonb_build_array(jsonb_build_object('request_id', (select v from t where k = 'req'), 'stage', 'om_overdue'))),
  'three days without an answer shows as overdue');
select public.om_follow_up((select v from t where k = 'h1'), 'called the OM', 'phone');
select tests.ok((select (public.om_tracking() -> 'rows') @> jsonb_build_array(jsonb_build_object('request_id', (select v from t where k = 'req'), 'stage', 'with_om'))),
  'a follow-up restarts the clock');
select public.om_return((select v from t where k = 'h1'), 'photo unclear');
select public.om_return((select v from t where k = 'h1'), 'photo unclear');
select tests.logout();
select tests.ok((select state = 'returned' and return_reason = 'photo unclear' from public.hr_request_handoffs where id = (select v from t where k = 'h1')), 'returned with the reason (retry safe)');
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.om_complete(%L, 'C-1')$$, (select v from t where k = 'h1')), 'a returned handoff cannot be completed', '55000');
insert into t select 'h2', public.om_handoff((select v from t where k = 'req'), 'OM Person', 'email', null, 'hr/em426/proof-2.jpg', 'new photo');
select tests.logout();
select tests.ok((select attempt_no = 2 from public.hr_request_handoffs where id = (select v from t where k = 'h2')), 'resubmission is a second attempt; the first is kept');
select tests.ok((select count(*) = 1 from public.hr_request_handoff_events where handoff_id = (select v from t where k = 'h2') and action = 'resubmitted'), 'recorded as resubmitted');
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.om_cancel(%L, 'x')$$, (select v from t where k = 'h1')), 'cancellation needs a reason', '22023');
select public.om_cancel((select v from t where k = 'h1'), 'superseded by attempt 2');
select public.om_cancel((select v from t where k = 'h1'), 'superseded by attempt 2');
select tests.logout();
select tests.ok((select state = 'cancelled' and cancel_reason = 'superseded by attempt 2' from public.hr_request_handoffs where id = (select v from t where k = 'h1')),
  'a returned attempt can be cancelled (retry safe), never deleted');
select tests.ok((select count(*) = 1 from public.hr_request_handoff_events where handoff_id = (select v from t where k = 'h1') and action = 'returned'), 'its return stays in the history');
select tests.throws(format($$delete from public.hr_request_handoff_events where handoff_id = %L$$, (select v from t where k = 'h1')), 'history is append-only');

-- ---------- 5. reminders: 24/48/72 h, idempotent, in-app only ----------
select tests.logout();
update public.hr_request_handoffs set last_action_at = now() - interval '25 hours', sent_at = now() - interval '25 hours' where id = (select v from t where k = 'h2');
select tests.login(tests.id('hub_mgr'));
select tests.throws($$select public.om_reminders_run()$$, 'a Manager cannot run the reminders', '42501');
select tests.logout();
select tests.ok(public.om_reminders_run() = 1, '24 h reminder fires once');
select tests.ok(public.om_reminders_run() = 0, 'running again sends nothing (idempotent)');
update public.hr_request_handoffs set last_action_at = now() - interval '73 hours', sent_at = now() - interval '73 hours' where id = (select v from t where k = 'h2');
select tests.ok(public.om_reminders_run() = 2, '48 h and 72 h follow, each once');
select tests.ok((select count(*) >= 3 from public.notifications where kind = 'om_reminder' and profile_id = tests.id('zonal_a')), 'the zonal side is told in the app');
select tests.ok((select count(*) = 3 from public.hr_request_handoff_events where handoff_id = (select v from t where k = 'h2') and action = 'reminder'), 'each reminder is in the history');
update public.system_settings set value = '[1, 2]' where key = 'em426.om_reminder_hours';
select tests.ok(private.em426_reminder_hours() = array[1, 2], 'the hours are configurable');
update public.system_settings set value = '[24, 48, 72]' where key = 'em426.om_reminder_hours';

-- ---------- 6. delayed completion, company ID, joining ----------
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.om_complete(%L, 'C-426', null, null, now() - interval '10 days')$$, (select v from t where k = 'h2')), 'completion before the handoff is refused', '22023');
insert into j select 'done', public.om_complete((select v from t where k = 'h2'), ' c-426 ', 'hr/em426/evidence.pdf', 'created late', now() - interval '1 hour');
select tests.ok((select v ->> 'company_id' = 'C-426' and (v ->> 'company_id_differs')::boolean from j where k = 'done'), 'delayed completion keeps the company ID and flags it differs from the system code');
select tests.ok((public.om_complete((select v from t where k = 'h2'), 'C-426') ->> 'repeat')::boolean, 'completing again with the same ID is a no-op');
select tests.throws(format($$select public.om_complete(%L, 'C-999')$$, (select v from t where k = 'h2')), 'a different ID afterwards is refused', '23505');
select tests.logout();
select tests.ok(public.om_reminders_run() = 0, 'no reminder after completion');
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.om_cancel(%L, 'oops')$$, (select v from t where k = 'h2')), 'a completed handoff cannot be cancelled', '55000');
select tests.ok((select (public.om_tracking() -> 'rows') @> jsonb_build_array(jsonb_build_object('request_id', (select v from t where k = 'req'), 'stage', 'company_done'))),
  'company done is a stage of its own, before joining');
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select public.om_record_joining(%L, current_date)$$, (select v from t where k = 'req')), 'another hub cannot record the joining', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.om_record_joining(%L, current_date + 5)$$, (select v from t where k = 'req')), 'a future joining date is refused', '22023');
select public.om_record_joining((select v from t where k = 'req'), current_date);
select public.om_record_joining((select v from t where k = 'req'), current_date);
select tests.ok((select open = 1 and joined = 1 from public.mp_vacancies(tests.id('zone_a')) where request_id = (select v from t where k = 'mr')), 'the actual join closes one vacancy (retry safe)');
select tests.login(tests.id('u_staff'));
select tests.ok((select status = 'joined' from public.ref_my_people() where id = (select v from t where k = 'p1')), 'the referrer sees "joined"');

-- ---------- 7. what each side sees ----------
select tests.login(tests.id('hub_mgr'));
insert into j select 'mgr', public.om_tracking();
select tests.ok((select bool_and((x ->> 'own')::boolean) from j, jsonb_array_elements(v -> 'rows') x where k = 'mgr'), 'Manager sees only the own requests');
select tests.ok((select bool_and(x -> 'handoff' ->> 'proof_path' is null and x -> 'handoff' ->> 'evidence_path' is null)
                   from j, jsonb_array_elements(v -> 'rows') x where k = 'mgr' and x -> 'handoff' is not null and x -> 'handoff' <> 'null'::jsonb), 'Manager never gets proof or evidence paths');
select tests.ok((select (v -> 'rows') @> jsonb_build_array(jsonb_build_object('request_id', (select v from t where k = 'req'), 'stage', 'joined'))
                   from j where k = 'mgr'), 'Manager sees the joining');
select tests.throws($$select * from public.hr_request_handoffs$$, 'no direct read of the handoff table', '42501');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(not (public.om_tracking() -> 'rows') @> jsonb_build_array(jsonb_build_object('request_id', (select v from t where k = 'req'))), 'Hub B1 Manager does not see hub A1');
select tests.login(tests.id('zonal_a'));
select tests.ok((select x -> 'handoff' ->> 'evidence_path' = 'hr/em426/evidence.pdf' from jsonb_array_elements(public.om_tracking() -> 'rows') x
                  where x ->> 'request_id' = (select v from t where k = 'req')::text), 'Zonal sees the evidence path');
select tests.ok(not (public.om_tracking() -> 'rows') @> jsonb_build_array(jsonb_build_object('request_id', (select v from t where k = 'req_b'))), 'Zonal A does not see zone B');

-- ---------- 8. replacement draft, exit history kept ----------
select tests.logout();
update public.employees set status = 'resigned', status_since = current_date where id = tests.id('leaver');
insert into public.employee_status_history (employee_id, from_status, to_status, effective_date, reason) values (tests.id('leaver'), 'active', 'resigned', current_date, 'EM426 test');
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select public.mp_replacement_draft(%L)$$, tests.id('leaver')), 'another hub cannot draft the replacement', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.mp_replacement_draft(%L)$$, tests.id('staff_emp')), 'no replacement for someone still active', '55000');
insert into t select 'draft', public.mp_replacement_draft(tests.id('leaver'));
select tests.ok(public.mp_replacement_draft(tests.id('leaver')) = (select v from t where k = 'draft'), 'retry returns the same draft');
select tests.ok((select status = 'draft' and replaces_employee_id = tests.id('leaver') from public.manpower_requests where id = (select v from t where k = 'draft')), 'a draft, not sent');
select public.mp_draft_submit((select v from t where k = 'draft'));
select public.mp_draft_submit((select v from t where k = 'draft'));
select tests.ok((select status = 'submitted' from public.manpower_requests where id = (select v from t where k = 'draft')), 'sent once (retry safe)');
select tests.ok((select count(*) = 1 from public.employee_status_history where employee_id = tests.id('leaver')), 'the exit history is kept');

-- ---------- 9. hub report: authorised totals ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) > 0 and bool_and(hub_id = tests.id('hub_a1')) from public.em_hub_report(current_date - 30, current_date)), 'Manager: own hub only');
select tests.login(tests.id('zonal_a'));
select tests.ok((select bool_and(zone_id = tests.id('zone_a')) from public.em_hub_report(current_date - 30, current_date)), 'Zonal: own zone only');
select tests.ok((select sum(handoffs) = 2 and sum(confirmed_ids) = 1 and sum(om_overdue) = 0 and sum(exits) = 1 and sum(referrals) = 1
                     and sum(manpower_requests) = 2 and sum(open_vacancies) = 2
                   from public.em_hub_report(current_date - 30, current_date, null, tests.id('hub_a1'))), 'hub A1 totals: handoffs, confirmed IDs, exits, referrals, demand, vacancies');
select tests.throws($$select * from public.em_hub_report(current_date, current_date - 1)$$, 'a reversed range is refused', '22023');
select tests.ok((select count(*) = 0 from public.em_hub_report(current_date - 30, current_date, null, tests.id('hub_b1'))), 'asking for another zone''s hub returns nothing');

rollback;
