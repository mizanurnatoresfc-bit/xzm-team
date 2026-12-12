-- Employee = User: a login gets its post's role (add-only), seen and fixed only by those who may manage users.
begin;
select tests.fixture();
select tests.hr_fixture();

update public.positions set default_role_id = (select id from public.roles where code = 'rider') where code = 'RIDER';
insert into tests.ids values
  ('rd1', tests.active_employee('Gap Rider One', '8101', tests.id('hub_a1'), '01711008101', '8101810101')),
  ('rd2', tests.active_employee('Gap Rider Two', '8102', tests.id('hub_a1'), '01711008102', '8102810201')),
  ('rdb', tests.active_employee('Gap Rider B',   '8103', tests.id('hub_b1'), '01711008103', '8103810301')),
  ('u1', tests.make_user('id-8101@xzmteam.com', 'Gap Rider One')),
  ('u2', tests.make_user('id-8102@xzmteam.com', 'Gap Rider Two')),
  ('ub', tests.make_user('id-8103@xzmteam.com', 'Gap Rider B'));
update public.employees set position_id = (select id from public.positions where code = 'RIDER') where id in (tests.id('rd1'), tests.id('rd2'), tests.id('rdb'));
update public.employees set profile_id = tests.id('u1') where id = tests.id('rd1');
update public.employees set profile_id = tests.id('u2') where id = tests.id('rd2');
update public.employees set profile_id = tests.id('ub') where id = tests.id('rdb');
-- rd1 and rdb were given only `staff` (the production pattern); rd2 already has `rider`.
select tests.grant_role(tests.id('u1'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('ub'), 'staff', 'hub', null, tests.id('hub_b1'));
select tests.grant_role(tests.id('u2'), 'rider', 'hub', null, tests.id('hub_a1'));

-- ---------- the report ----------
select tests.login(tests.id('admin'));
select tests.ok((select count(*) from public.rbac_designation_role_gaps() g where g.employee_id in (tests.id('rd1'), tests.id('rdb'))) = 2,
  'admin sees both riders whose login lacks the rider role');
select tests.ok(not exists (select 1 from public.rbac_designation_role_gaps() g where g.employee_id = tests.id('rd2')),
  'a rider who already has the rider role is not a gap');
select tests.ok((select expected_role_code = 'rider' and held_roles = array['staff'] from public.rbac_designation_role_gaps() g where g.employee_id = tests.id('rd1')),
  'the report names the expected role and what is held now');
select tests.ok((select count(*) from public.rbac_designation_role_gaps(tests.id('hub_b1')) g where g.employee_id in (tests.id('rd1'), tests.id('rdb'))) = 1,
  'filtered by hub');

select tests.login(tests.id('hub_mgr'));
select tests.ok(exists (select 1 from public.rbac_designation_role_gaps() g where g.employee_id = tests.id('rd1'))
  and not exists (select 1 from public.rbac_designation_role_gaps() g where g.employee_id = tests.id('rdb')),
  'a hub manager sees only their own hub');
select tests.login(tests.id('rider_login'));
select tests.ok(not exists (select 1 from public.rbac_designation_role_gaps()), 'a rider sees nothing');
select tests.login_anon();
select tests.throws($$select * from public.rbac_designation_role_gaps()$$, 'anonymous refused', '42501');

-- ---------- the sync ----------
select tests.login(tests.id('rider_login'));
select tests.throws(format($$select public.rbac_designation_role_sync(%L)$$, tests.id('rd1')), 'a rider cannot give roles', '42501');
select tests.login(tests.id('admin'));
select tests.ok(public.rbac_designation_role_sync(tests.id('rd1')) is not null, 'admin gives rd1 the rider role');
select tests.ok(public.rbac_designation_role_sync(tests.id('rd1')) is null, 'second call is a no-op');
select tests.ok(public.rbac_designation_role_sync(tests.id('rd2')) is null, 'already in step: nothing to do');
reset role;
select tests.ok((select count(*) = 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = tests.id('u1') and r.code = 'rider' and ur.scope_type = 'hub' and ur.hub_id = tests.id('hub_a1') and ur.revoked_at is null),
  'rider role given at the employee''s own hub');
select tests.ok((select count(*) = 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = tests.id('u1') and r.code = 'staff' and ur.revoked_at is null),
  'add-only: the staff role stays');
select tests.login(tests.id('admin'));
select tests.ok(not exists (select 1 from public.rbac_designation_role_gaps() g where g.employee_id = tests.id('rd1')), 'rd1 no longer a gap');

-- a hub manager cannot reach another hub's rider (escalation rules of user_admin_assign_role apply)
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.rbac_designation_role_sync(%L)$$, tests.id('rdb')), 'hub manager cannot sync another hub', '42501');

-- an employee without a login / unknown employee
select tests.login(tests.id('admin'));
select tests.throws(format($$select public.rbac_designation_role_sync(%L)$$, gen_random_uuid()), 'unknown employee', 'P0002');
reset role;
update public.employees set profile_id = null where id = tests.id('rdb');
select tests.login(tests.id('admin'));
select tests.throws(format($$select public.rbac_designation_role_sync(%L)$$, tests.id('rdb')), 'no login: refused', 'P0001');
rollback;
