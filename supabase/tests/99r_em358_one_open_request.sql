-- EM-358: one open ID CREATE request per applicant (20261213200000) — a second one is refused while the first is open,
-- another applicant is not affected, and a finished request frees the applicant again.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

select tests.login(tests.id('hub_mgr'));
insert into t select 'a', public.hr_start_application('EM358 Once A', '01711000811', tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'));
insert into t select 'b', public.hr_start_application('EM358 Once B', '01711000812', tests.id('hub_a1'), tests.id('dept_ops'), tests.id('pos_rider'));
insert into t select 'fmt', id from public.hr_request_formats where kind = 'id_create' and archived_at is null order by sort_order limit 1;

insert into t select 'r1', public.hr_request_submit((select v from t where k = 'fmt'), (select v from t where k = 'a'), tests.id('hub_a1'),
  '{"full_name":"EM358 Once A","mobile":"01711000811","position":"Rider","reason":"x"}'::jsonb, 'x');
select tests.ok((select status = 'submitted' from public.hr_requests where id = (select v from t where k = 'r1')), 'the first ID CREATE request is filed');
select tests.throws(format($$select public.hr_request_submit(%L, %L, %L, '{"full_name":"EM358 Once A","mobile":"01711000811","position":"Rider","reason":"x"}'::jsonb, 'again')$$,
  (select v from t where k = 'fmt'), (select v from t where k = 'a'), tests.id('hub_a1')), 'a second open request for the same applicant is refused', '23505');
select tests.ok((select count(*) = 1 from public.hr_requests where employee_id = (select v from t where k = 'a') and kind = 'id_create'), 'the inbox holds the applicant once');

insert into t select 'r2', public.hr_request_submit((select v from t where k = 'fmt'), (select v from t where k = 'b'), tests.id('hub_a1'),
  '{"full_name":"EM358 Once B","mobile":"01711000812","position":"Rider","reason":"x"}'::jsonb, 'x');
select tests.ok((select count(*) = 1 from public.hr_requests where employee_id = (select v from t where k = 'b') and kind = 'id_create'), 'another applicant is not affected');

-- a request that is no longer open does not hold the applicant
select tests.logout();
update public.hr_requests set status = 'cancelled' where id = (select v from t where k = 'r1');
select tests.login(tests.id('hub_mgr'));
insert into t select 'r3', public.hr_request_submit((select v from t where k = 'fmt'), (select v from t where k = 'a'), tests.id('hub_a1'),
  '{"full_name":"EM358 Once A","mobile":"01711000811","position":"Rider","reason":"x"}'::jsonb, 'after cancel');
select tests.ok((select count(*) = 1 from public.hr_requests where employee_id = (select v from t where k = 'a') and kind = 'id_create' and status = 'submitted'),
  'after the first was cancelled the application can be sent again — still only one open');
select tests.logout();
rollback;
