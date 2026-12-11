-- EM-358 Phase 2: New ID notifications (20261211130000) — a receipt for the preparer and a "waiting for approval" for the approvers of the zone
-- when the ID CREATE request is sent; "returned for correction" to the preparer; no name, phone or NID in any of them.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values ('zonal_b', tests.make_user('em358n.zonal.b@test.local', 'Zonal B'));
select tests.grant_role(tests.id('zonal_b'), 'zonal_manager', 'zone', tests.id('zone_b'));
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

select tests.login(tests.id('hub_mgr'));
insert into t select 'emp', public.hr_start_application('EM358N Rider', '01711000791', tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'));
select tests.logout();
select tests.ok((select count(*) = 0 from public.notifications where kind = 'new_id'), 'opening a draft notifies nobody');

select tests.login(tests.id('hub_mgr'));
insert into t select 'req', public.hr_request_submit((select id from public.hr_request_formats where kind = 'id_create' and archived_at is null order by sort_order limit 1),
  (select v from t where k = 'emp'), tests.id('hub_a1'), '{"full_name":"EM358N Rider","mobile":"01711000791","position":"Rider","reason":"New route"}'::jsonb, 'New route', null, null, null);
select tests.ok((select count(*) = 1 from public.notifications where kind = 'new_id'), 'the preparer sees one New ID notification: the receipt');
select tests.ok((select title = 'আবেদন জমা হয়েছে · ' || (select request_no from public.hr_requests where id = (select v from t where k = 'req')) and link = '/app/employee/id-files/new/' || (select v from t where k = 'emp') from public.notifications where kind = 'new_id'),
  'it names the request number and opens the application');

select tests.login(tests.id('zonal_a'));
select tests.ok((select count(*) = 1 and bool_and(priority = 'high' and title like 'অনুমোদনের অপেক্ষায়%' and link = '/app/zonal/requests?id=' || (select v from t where k = 'req'))
                   from public.notifications where kind = 'new_id'), 'the Zonal Manager of the zone gets "waiting for approval", high priority, linked to the inbox');
select tests.login(tests.id('zonal_b'));
select tests.ok((select count(*) = 0 from public.notifications where kind = 'new_id'), 'the Zonal Manager of another zone gets nothing');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok((select count(*) = 0 from public.notifications where kind = 'new_id'), 'nor another hub''s Manager');

select tests.logout();
select tests.ok((select count(*) = 0 from public.notifications where kind = 'new_id' and profile_id = tests.id('hub_mgr') and title like 'অনুমোদনের অপেক্ষায়%'),
  'the preparer is not asked to approve the own request');
select tests.ok(not exists (select 1 from public.notifications where kind = 'new_id' and (title || coalesce(body, '')) ~ 'EM358N|01711000791'),
  'no notification carries the applicant''s name or phone (they go out as phone pushes)');

-- returned for correction, with the reason
update public.employee_applications set status = 'submitted', submitted_at = now() where employee_id = (select v from t where k = 'emp');
select tests.login(tests.id('super'));
select public.hr_return_application((select v from t where k = 'emp'), 'NID back picture is blurry');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 1 and bool_and(priority = 'high' and body = 'NID back picture is blurry' and link = '/app/employee/id-files/new/' || (select v from t where k = 'emp'))
                   from public.notifications where kind = 'new_id' and title like 'সংশোধনের জন্য ফেরত%'), 'the preparer is told it came back, with the reviewer''s reason, linked to the form');
select tests.logout();
update public.employee_applications set review_note = 'edited' where employee_id = (select v from t where k = 'emp');
select tests.ok((select count(*) = 1 from public.notifications where kind = 'new_id' and title like 'সংশোধনের জন্য ফেরত%'), 'only the change to "returned" notifies, not later edits');
rollback;
