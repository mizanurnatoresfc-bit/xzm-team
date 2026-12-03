-- A rider sends through the day from their own panel and may change or take back a line until the
-- manager accepts it; after that nothing can be changed. Only the rider's OWN lines, no sheet permission.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v text);
grant all on t to authenticated;
insert into tests.ids values ('rider2_login', tests.make_user('rider2@test.local', 'Other Rider'));
insert into tests.ids values
  ('ro1', tests.active_employee('Own Rider', '811', tests.id('hub_a1'), '01711000811', '8110101010', 15000, tests.id('rider_login'))),
  ('ro2', tests.active_employee('Other Rider', '812', tests.id('hub_a1'), '01711000812', '8120101010', 15000, tests.id('rider2_login')));
select tests.grant_role(tests.id('rider_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('rider2_login'), 'rider', 'hub', null, tests.id('hub_a1'));

-- the manager opens the khata
select tests.login(tests.id('hub_mgr'));
insert into t values ('s', public.da_start_session(tests.id('hub_a1'))::text);
-- the manager's own khata opens with the manager's first line (as in 99zzzzzzzzzzz_rider_quick_submit.sql)
select public.da_save_rider_line((select v::uuid from t where k = 's'), '812', 1, 0, 100, 100, 0);

-- the rider sends twice during the day
select tests.login(tests.id('rider_login'));
insert into t values ('l1', public.da_rider_submit(null, 1000, 5, 2)::text);
insert into t values ('l2', public.da_rider_submit(null, 400, 2, 0)::text);
select tests.ok((select bool_and((x ->> 'can_change')::boolean) from jsonb_array_elements(public.da_rider_open_managers() -> 'mine') x),
  'both waiting lines can still be changed');

-- change a waiting line
select public.da_rider_edit((select v::uuid from t where k = 'l1'), 1500, 7, 3, true);
select tests.ok((select amount = 1500 and paid_amount = 1500 and delivery_qty = 7 and pickup_qty = 3 and office_deposit and remarks like '%অফিসে%' and accepted_at is null
                 from public.da_rider_lines where id = (select v::uuid from t where k = 'l1')), 'the rider changed their own waiting line');
select public.da_rider_edit((select v::uuid from t where k = 'l1'), 1500, 7, 3, false);
select tests.ok((select not office_deposit and remarks is null from public.da_rider_lines where id = (select v::uuid from t where k = 'l1')),
  'the office note follows the tick box');
select tests.throws(format($$select public.da_rider_edit(%L, 0, 0, 0, false)$$, (select v from t where k = 'l1')), 'an empty line is refused', '22023');
select tests.throws(format($$select public.da_rider_edit(%L, -1, 1, 0, false)$$, (select v from t where k = 'l1')), 'a negative amount is refused', '22023');

-- another rider cannot touch it, and neither can edit nor withdraw reach a manager's own line
select tests.login(tests.id('rider2_login'));
select tests.throws(format($$select public.da_rider_edit(%L, 1, 1, 1, false)$$, (select v from t where k = 'l1')), 'another rider cannot change my line', '42501');
select tests.throws(format($$select public.da_rider_withdraw(%L)$$, (select v from t where k = 'l1')), 'another rider cannot take my line back', '42501');
select tests.ok((select count(*) from public.da_rider_lines where id = (select v::uuid from t where k = 'l1')) = 0,
  'the rider role still has no sheet permission: another rider''s line is not even visible');

-- take a line back: it stops counting and the turn comes back
select tests.login(tests.id('rider_login'));
select public.da_rider_withdraw((select v::uuid from t where k = 'l2'), 'ভুল লিখেছি');
select tests.ok((select removed_at is not null and remove_reason = 'ভুল লিখেছি' from public.da_rider_lines where id = (select v::uuid from t where k = 'l2')),
  'a withdrawn line is taken off with the reason');
select tests.ok((public.da_rider_open_managers() ->> 'my_times')::int = 1, 'the withdrawn line gives the turn back');
select tests.throws(format($$select public.da_rider_withdraw(%L)$$, (select v from t where k = 'l2')), 'a line already gone cannot be withdrawn again', 'P0002');

-- the manager accepts: from now on nothing can change
select tests.login(tests.id('hub_mgr'));
select tests.ok(exists (select 1 from public.notifications where profile_id = tests.id('hub_mgr') and title = 'রাইডার হিসাব বদলেছে'), 'the manager is told about a change');
select public.da_rider_accept((select v::uuid from t where k = 'l1'), true);
select tests.login(tests.id('rider_login'));
select tests.ok((select not (x ->> 'can_change')::boolean and x ->> 'status' = 'accepted' from jsonb_array_elements(public.da_rider_open_managers() -> 'mine') x),
  'an accepted line shows locked');
select tests.throws(format($$select public.da_rider_edit(%L, 1, 1, 1, false)$$, (select v from t where k = 'l1')), 'no correction after the manager accepted', '22023');
select tests.throws(format($$select public.da_rider_withdraw(%L)$$, (select v from t where k = 'l1')), 'no withdrawing after the manager accepted', '22023');

-- the rider can still send a new line later in the day (a fresh one, waiting again)
insert into t values ('l3', public.da_rider_submit(null, 300, 1, 1)::text);
select tests.ok((select (x ->> 'can_change')::boolean from jsonb_array_elements(public.da_rider_open_managers() -> 'mine') x where x ->> 'id' = (select v from t where k = 'l3')),
  'a new line sent later is open to change until it is accepted');

-- once the manager closes the khata, a waiting line is locked too
select tests.login(tests.id('hub_mgr'));
select public.da_rider_accept((select v::uuid from t where k = 'l3'), true);
select public.da_close_my_part((select v::uuid from t where k = 's'));
select tests.login(tests.id('rider_login'));
select tests.throws(format($$select public.da_rider_edit(%L, 1, 1, 1, false)$$, (select v from t where k = 'l3')), 'nothing changes after the manager closed the khata', '22023');
rollback;
