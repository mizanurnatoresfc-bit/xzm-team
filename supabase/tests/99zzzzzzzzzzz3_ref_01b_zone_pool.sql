-- REF-01b: pre-assigned zone-wise manpower pool. A hub request pulls only from its own zone's pool.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v uuid);
grant all on t to authenticated, anon;

insert into t values
  ('zonal_b', tests.make_user('zonal.b.pool@test.local', 'Zonal B')),
  ('staff_u', tests.make_user('staff.pool@test.local', 'Staff Pool'));
select tests.grant_role((select v from t where k = 'zonal_b'), 'zonal_manager', 'zone', tests.id('zone_b'));
select tests.grant_role((select v from t where k = 'staff_u'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('rider_login'), 'rider', 'hub', null, tests.id('hub_a1'));
insert into t values
  ('emp_a',    tests.active_employee('Pool A One', 'XZ-00301', tests.id('hub_a2'), '01711000301', '1234500301')),
  ('emp_a2',   tests.active_employee('Pool A Two', 'XZ-00302', tests.id('hub_a1'), '01711000302', '1234500302')),
  ('emp_a3',   tests.active_employee('Pool A Three', 'XZ-00305', tests.id('hub_a2'), '01711000305', '1234500305')),
  ('emp_b',    tests.active_employee('Pool B One', 'XZ-00303', tests.id('hub_b1'), '01711000303', '1234500303')),
  ('emp_left', tests.active_employee('Pool Left',  'XZ-00304', tests.id('hub_a2'), '01711000304', '1234500304')),
  ('staff_e',  tests.active_employee('Staff Pool', 'XZ-00306', tests.id('hub_a1'), '01711000306', '1234500306', 15000, (select v from t where k = 'staff_u')));
update public.employees set status = 'resigned', status_since = current_date where id = (select v from t where k = 'emp_left');
insert into public.referral_prospects (referrer_id, full_name, position_id)
  values ((select v from t where k = 'emp_a'), 'Prospect Karim', tests.id('pos_rider'));
insert into t select 'prospect', id from public.referral_prospects where full_name = 'Prospect Karim';
select tests.ok((select zone_id = tests.id('zone_a') from public.employees where id = (select v from t where k = 'emp_a')), 'fixture: employee of hub A2 is in zone A');

-- Hub requests: A1 needs 2 riders (approved), A2 submitted only, B1 needs 1 (approved)
select tests.login(tests.id('hub_mgr'));
insert into t select 'req_a1', public.mp_submit(tests.id('hub_a1'), tests.id('pos_rider'), 2, 'Two riders left the hub');
select tests.logout();
select tests.login(tests.id('zonal_a'));
insert into t select 'req_a2', public.mp_submit(tests.id('hub_a2'), null, 1, 'Need one helper');
select public.mp_decide((select v from t where k = 'req_a1'), 'approved', 'OK', 'hub', '{}', 2);
select tests.logout();
select tests.login(tests.id('hub_b_mgr'));
insert into t select 'req_b1', public.mp_submit(tests.id('hub_b1'), null, 1, 'Need one rider');
select tests.logout();
select tests.login((select v from t where k = 'zonal_b'));
select public.mp_decide((select v from t where k = 'req_b1'), 'approved', 'OK', 'hub', '{}', 1);
select tests.logout();

-- ---------- zonal manager of zone A lists people for zone A ----------
select tests.login(tests.id('zonal_a'));
insert into t select 'pool_a',  public.mp_pool_add(tests.id('zone_a'), (select v from t where k = 'emp_a'), null, tests.id('pos_rider'), 'Ready to move');
insert into t select 'pool_a2', public.mp_pool_add(tests.id('zone_a'), (select v from t where k = 'emp_a2'));
insert into t select 'pool_p',  public.mp_pool_add(tests.id('zone_a'), null, (select v from t where k = 'prospect'));
select tests.ok((select count(*) = 3 from public.mp_pool_list(tests.id('zone_a'))), 'zonal manager sees the 3 people listed for zone A');
select tests.ok((select count(*) = 3 from public.mp_pool_list(tests.id('zone_a'), 'available')), 'all 3 are available');
select tests.ok((select source = 'prospect' and full_name = 'Prospect Karim' from public.mp_pool_list(tests.id('zone_a')) where id = (select v from t where k = 'pool_p')),
  'a referred person (আমার লোক) can be listed in the pool of the referrer''s zone');
select tests.ok((select count(*) = 3 from public.manpower_pool), 'RLS: zonal manager reads the zone pool table');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_b')),
  'an employee of zone B cannot be listed in zone A', '42501');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_b'), (select v from t where k = 'emp_b')),
  'zone A manager cannot add to the zone B pool', '42501');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_a')),
  'the same person cannot be listed twice', '23505');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_left')),
  'a person who left cannot be listed', '22023');
select tests.throws(format($$select public.mp_pool_add(%L)$$, tests.id('zone_a')), 'employee or prospect is required', '22023');
select tests.throws(format($$select public.mp_pool_add(%L, %L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_a3'), (select v from t where k = 'prospect')),
  'not both an employee and a prospect', '22023');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, gen_random_uuid(), (select v from t where k = 'emp_a3')), 'unknown zone', 'P0002');
select tests.throws(format($$select public.mp_pool_list(%L, 'busy')$$, tests.id('zone_a')), 'unknown state filter', '22023');
select tests.throws(format($$select * from public.mp_pool_list(%L)$$, tests.id('zone_b')), 'zone A manager cannot read the zone B pool', '42501');
select tests.logout();

-- ---------- zone B manager ----------
select tests.login((select v from t where k = 'zonal_b'));
insert into t select 'pool_b', public.mp_pool_add(tests.id('zone_b'), (select v from t where k = 'emp_b'));
select tests.ok((select count(*) = 1 from public.manpower_pool), 'RLS: zone B manager sees only the zone B pool');
select tests.throws(format($$select * from public.mp_pool_list(%L)$$, tests.id('zone_a')), 'other-zone manager cannot list zone A', '42501');
select tests.throws(format($$select public.mp_pool_withdraw(%L, 'not needed')$$, (select v from t where k = 'pool_a')), 'other-zone manager cannot withdraw from zone A', '42501');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_a')),
  'other-zone manager cannot fill a zone A request', '42501');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_b1'), (select v from t where k = 'pool_a')),
  'cross-zone pull refused: zone B request cannot take a zone A person', '42501');
select tests.logout();

-- ---------- cross-zone pull refused even for a global Super Admin ----------
select tests.login(tests.id('super'));
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_b')),
  'cross-zone pull refused: hub A1 cannot take a zone B person (even Super Admin)', '42501');
select tests.logout();

-- ---------- Hub Manager / Staff / Rider ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 0 from public.mp_pool_list(tests.id('zone_a'))), 'hub manager sees nobody of the zone pool before anyone is assigned to his hub');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_a3')), 'hub manager cannot list people', '42501');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_a')),
  'hub manager cannot pick from the pool himself', '42501');
select tests.throws(format($$select * from public.mp_pool_list(%L)$$, tests.id('zone_b')), 'hub manager of A1 cannot read the zone B pool', '42501');
select tests.logout();

select tests.login((select v from t where k = 'staff_u'));
select tests.throws(format($$select * from public.mp_pool_list(%L)$$, tests.id('zone_a')), 'staff cannot read the pool', '42501');
select tests.ok((select count(*) = 0 from public.manpower_pool), 'RLS: staff sees no pool rows');
select tests.logout();

select tests.login(tests.id('rider_login'));
select tests.throws(format($$select * from public.mp_pool_list(%L)$$, tests.id('zone_a')), 'rider cannot read the pool', '42501');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_a3')), 'rider cannot add', '42501');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_a')), 'rider cannot assign', '42501');
select tests.throws(format($$select public.mp_pool_withdraw(%L, 'not needed')$$, (select v from t where k = 'pool_a')), 'rider cannot withdraw', '42501');
select tests.ok((select count(*) = 0 from public.manpower_pool), 'RLS: rider sees no pool rows');
select tests.ok((select count(*) = 0 from public.manpower_pool_events), 'RLS: rider sees no pool history');
select tests.throws(format($$insert into public.manpower_pool (zone_id, employee_id) values (%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_a3')),
  'no direct insert into the pool table', '42501');
select tests.logout();

-- ---------- fulfilment from the own zone pool ----------
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a2'), (select v from t where k = 'pool_a2')),
  'a request that is not approved yet cannot be filled', '55000');
select public.mp_pool_assign((select v from t where k = 'req_a1'), (select v from t where k = 'pool_a'), 'Starts Monday');
select tests.ok((select state = 'assigned' and assigned_hub_id = tests.id('hub_a1') and assigned_request_id = (select v from t where k = 'req_a1')
                   from public.manpower_pool where id = (select v from t where k = 'pool_a')), 'zone A person assigned to the hub A1 request');
select tests.ok((select filled = 1 from public.manpower_requests where id = (select v from t where k = 'req_a1')), 'the request counts one filled');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_a')),
  'the same person cannot be assigned twice', '55000');
select tests.throws(format($$select public.mp_pool_withdraw(%L, 'changed mind')$$, (select v from t where k = 'pool_a')),
  'an assigned person cannot be withdrawn', '55000');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_a')),
  'an assigned person cannot be listed again', '23505');

-- withdraw rules
select tests.throws(format($$select public.mp_pool_withdraw(%L, '')$$, (select v from t where k = 'pool_p')), 'withdraw needs a reason', '22023');
select public.mp_pool_withdraw((select v from t where k = 'pool_p'), 'Took another job');
select tests.ok((select state = 'withdrawn' and withdraw_reason = 'Took another job' from public.manpower_pool where id = (select v from t where k = 'pool_p')), 'available person withdrawn with reason');
select tests.throws(format($$select public.mp_pool_withdraw(%L, 'again')$$, (select v from t where k = 'pool_p')), 'cannot withdraw twice', '55000');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_p')),
  'a withdrawn person cannot be assigned', '55000');
insert into t select 'pool_p2', public.mp_pool_add(tests.id('zone_a'), null, (select v from t where k = 'prospect'));
select tests.ok((select count(*) = 2 from public.manpower_pool where prospect_id = (select v from t where k = 'prospect')), 'a withdrawn person can be listed again (new row, old row kept)');

-- post must match; request cannot be over-filled
insert into t select 'pool_acc', public.mp_pool_add(tests.id('zone_a'), (select v from t where k = 'emp_a3'), null, (select id from public.positions where code = 'HUBACC'));
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_acc')),
  'a person listed for another post cannot fill a rider request', '22023');
select public.mp_pool_assign((select v from t where k = 'req_a1'), (select v from t where k = 'pool_a2'));
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_p2')),
  'a request that has all its people cannot take more', '55000');
select tests.logout();

-- hub manager now sees the people given to his hub (and only those)
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 2 and bool_and(assigned_hub_id = tests.id('hub_a1')) from public.mp_pool_list(tests.id('zone_a'))),
  'hub manager sees the 2 people assigned to his hub only');
select tests.throws(format($$select public.mp_pool_release(%L, 'wrong person')$$, (select v from t where k = 'pool_a2')), 'hub manager cannot release', '42501');
select tests.logout();
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select * from public.mp_pool_list(%L)$$, tests.id('zone_a')), 'hub B manager cannot read zone A pool', '42501');
select tests.logout();

-- release while open, then close the request: its people stay
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.mp_pool_release(%L, 'x')$$, (select v from t where k = 'pool_a2')), 'release needs a reason', '22023');
select public.mp_pool_release((select v from t where k = 'pool_a2'), 'Did not join');
select tests.ok((select state = 'available' and assigned_request_id is null from public.manpower_pool where id = (select v from t where k = 'pool_a2')), 'released person is available again');
select tests.ok((select filled = 1 from public.manpower_requests where id = (select v from t where k = 'req_a1')), 'release takes one off the filled count');
select tests.throws(format($$select public.mp_pool_release(%L, 'again please')$$, (select v from t where k = 'pool_a2')), 'cannot release an available person', '55000');
select public.mp_close((select v from t where k = 'req_a1'), 'filled', null, 'Done');
select tests.throws(format($$select public.mp_pool_release(%L, 'too late now')$$, (select v from t where k = 'pool_a')), 'a closed request keeps its people', '55000');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_a2')),
  'a closed request cannot be filled', '55000');

-- history
select tests.ok((select array_agg(action order by created_at, action) from public.manpower_pool_events where entry_id = (select v from t where k = 'pool_a2'))
                  @> array['added','assigned','released'], 'history records add, assign and release');
select tests.ok((select count(*) = 1 from public.manpower_pool_events where entry_id = (select v from t where k = 'pool_a') and action = 'assigned'
                   and request_id = (select v from t where k = 'req_a1') and hub_id = tests.id('hub_a1') and note = 'Starts Monday' and actor_id = tests.id('zonal_a')),
  'the assign event keeps request, hub, note and who did it');
select tests.ok((select count(*) = 1 from public.manpower_pool_events where entry_id = (select v from t where k = 'pool_p') and action = 'withdrawn'), 'withdraw is in the history');
select tests.throws(format($$insert into public.manpower_pool_events (entry_id, zone_id, action) values (%L, %L, 'added')$$, (select v from t where k = 'pool_a'), tests.id('zone_a')),
  'nobody writes history directly', '42501');
select tests.throws(format($$update public.manpower_pool set state = 'available' where id = %L$$, (select v from t where k = 'pool_a')),
  'nobody updates the pool directly', '42501');
select tests.logout();

-- append-only even for the table owner
select tests.throws($$update public.manpower_pool_events set note = 'changed'$$, 'pool history cannot be changed', 'P0001');
select tests.throws($$delete from public.manpower_pool_events$$, 'pool history cannot be deleted', 'P0001');
select tests.throws($$delete from public.manpower_pool$$, 'pool rows cannot be deleted', 'P0001');
select tests.ok((select count(*) >= 1 from public.audit_logs where table_name = 'manpower_pool'), 'pool changes are in the audit log');

-- concurrency guard: request row then pool row are locked before the state is checked
select tests.ok((select prosrc ~* 'from public\.manpower_requests where id = p_request for update.*from public\.manpower_pool where id = p_entry for update'
                   from pg_proc where oid = 'public.mp_pool_assign(uuid, uuid, text)'::regprocedure),
  'mp_pool_assign locks the request then the pool row (FOR UPDATE) before checking availability');
select tests.ok((select prosrc ~* 'from public\.manpower_requests where id = v_req for update.*from public\.manpower_pool where id = p_entry for update'
                   from pg_proc where oid = 'public.mp_pool_release(uuid, text)'::regprocedure),
  'mp_pool_release takes the locks in the same order (no deadlock with assign)');
select tests.ok((select count(*) = 2 from pg_indexes where tablename = 'manpower_pool' and indexname in ('manpower_pool_open_employee_uq', 'manpower_pool_open_prospect_uq')),
  'unique open-listing indexes back the one-person-once rule');

-- anon
select tests.login_anon();
select tests.throws(format($$select * from public.mp_pool_list(%L)$$, tests.id('zone_a')), 'anon cannot list', '42501');
select tests.throws(format($$select public.mp_pool_add(%L, %L)$$, tests.id('zone_a'), (select v from t where k = 'emp_a3')), 'anon cannot add', '42501');
select tests.throws(format($$select public.mp_pool_assign(%L, %L)$$, (select v from t where k = 'req_a1'), (select v from t where k = 'pool_a2')), 'anon cannot assign', '42501');
select tests.throws($$select count(*) from public.manpower_pool$$, 'anon cannot read the pool table', '42501');
select tests.throws($$select count(*) from public.manpower_pool_events$$, 'anon cannot read the pool history', '42501');
select tests.logout();

select tests.ok(not exists (select 1 from information_schema.routine_privileges
                             where routine_schema = 'public' and routine_name like 'mp_pool_%' and grantee in ('PUBLIC', 'anon')),
  'no mp_pool_* function is granted to PUBLIC or anon');
rollback;
