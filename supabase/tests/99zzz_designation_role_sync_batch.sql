-- Employee = User part 2: dry run, batch apply with a run log, and undo of a whole run.
-- Mirrors the production pattern: Commission Rider and Sorting + Loader logins that hold only `staff`.
begin;
select tests.fixture();
select tests.hr_fixture();

-- `loader` is seeded by the worker role matrix migration (made here only on an older schema);
-- `special_role` holds one permission the hub manager lacks.
insert into public.roles (code, name, name_bn, description, is_system, is_super) values
  ('loader', 'Loader', 'লোডার', 'Sorting + Loader', true, false)
on conflict (code) do nothing;
insert into public.roles (code, name, name_bn, description, is_system, is_super) values
  ('special_role', 'Special', 'বিশেষ', 'test only', false, false);
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r,
  lateral (select p.id from public.permissions p
            where exists (select 1 from public.role_permissions ap join public.roles a on a.id = ap.role_id
                           where a.code = 'admin' and ap.permission_id = p.id)
              and not exists (select 1 from public.role_permissions hp join public.roles h on h.id = hp.role_id
                               where h.code = 'hub_manager' and hp.permission_id = p.id)
            order by p.code limit 1) p
where r.code = 'special_role';

update public.positions set default_role_id = (select id from public.roles where code = 'rider') where code = 'RIDER';
insert into public.positions (department_id, code, name, default_role_id)
values (tests.id('dept_ops'), 'SORTLOAD', 'Sorting + Loader', (select id from public.roles where code = 'loader')),
       (tests.id('dept_ops'), 'SPECIAL',  'Special Post',      (select id from public.roles where code = 'special_role'));

insert into tests.ids values
  ('rd1', tests.active_employee('Batch Rider A1', '8201', tests.id('hub_a1'), '01711008201', '8201820101')),
  ('ld1', tests.active_employee('Batch Loader A1', '8202', tests.id('hub_a1'), '01711008202', '8202820201')),
  ('sp1', tests.active_employee('Batch Special A1', '8203', tests.id('hub_a1'), '01711008203', '8203820301')),
  ('rdb', tests.active_employee('Batch Rider B1', '8204', tests.id('hub_b1'), '01711008204', '8204820401')),
  ('u_rd1', tests.make_user('id-8201@xzmteam.com', 'Batch Rider A1')),
  ('u_ld1', tests.make_user('id-8202@xzmteam.com', 'Batch Loader A1')),
  ('u_sp1', tests.make_user('id-8203@xzmteam.com', 'Batch Special A1')),
  ('u_rdb', tests.make_user('id-8204@xzmteam.com', 'Batch Rider B1'));
update public.employees e set profile_id = tests.id('u_' || x.k),
       position_id = (select id from public.positions where code = x.pos)
  from (values ('rd1', 'RIDER'), ('ld1', 'SORTLOAD'), ('sp1', 'SPECIAL'), ('rdb', 'RIDER')) x(k, pos)
 where e.id = tests.id(x.k);
select tests.grant_role(tests.id('u_rd1'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('u_ld1'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('u_sp1'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('u_rdb'), 'staff', 'hub', null, tests.id('hub_b1'));
select tests.ok(exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.code = 'special_role'),
  'setup: special_role holds a permission the hub manager lacks');

create temp table before_roles as select count(*) n from public.user_roles;
grant all on before_roles to authenticated;

-- ---------- dry run ----------
select tests.login(tests.id('admin'));
create temp table dry as select * from public.rbac_designation_role_sync_batch();
select tests.ok((select count(*) from dry where employee_id in (tests.id('rd1'), tests.id('ld1'), tests.id('sp1'), tests.id('rdb'))) = 4,
  'admin dry run lists all four gaps');
select tests.ok((select bool_and(outcome = 'would_grant' and run_id is null and user_role_id is null) from dry
                  where employee_id in (tests.id('rd1'), tests.id('ld1'), tests.id('sp1'), tests.id('rdb'))),
  'admin dry run: every row would be granted, no run id');
select tests.ok((select expected_role_code from dry where employee_id = tests.id('ld1')) = 'loader',
  'Sorting + Loader expects the loader role');
reset role;
select tests.ok((select count(*) from public.user_roles) = (select n from before_roles), 'dry run keeps no role');
select tests.ok(not exists (select 1 from private.designation_role_sync_log), 'dry run writes no log');

select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) from public.rbac_designation_role_sync_batch() d
                  where d.employee_id in (tests.id('rd1'), tests.id('ld1'), tests.id('sp1'))) = 3
  and not exists (select 1 from public.rbac_designation_role_sync_batch() d where d.employee_id = tests.id('rdb')),
  'hub manager dry run: own hub only');
select tests.ok((select outcome = 'refused' and detail is not null from public.rbac_designation_role_sync_batch() d
                  where d.employee_id = tests.id('sp1')),
  'hub manager dry run: a role above their own permissions is refused, with the reason');
select tests.ok((select count(*) from public.rbac_designation_role_sync_batch() d where d.employee_id = tests.id('ld1')) = 1,
  'hub manager dry run: one refusal does not stop the other rows');

select tests.login(tests.id('rider_login'));
select tests.ok(not exists (select 1 from public.rbac_designation_role_sync_batch()), 'a rider sees nothing to sync');
select tests.ok(not exists (select 1 from public.rbac_designation_role_sync_batch(null, true)), 'a rider can apply nothing');
select tests.login_anon();
select tests.throws($$select * from public.rbac_designation_role_sync_batch()$$, 'anonymous refused (batch)', '42501');
select tests.throws($$select * from public.rbac_designation_role_sync_runs()$$, 'anonymous refused (runs)', '42501');

-- ---------- apply (one hub) ----------
select tests.login(tests.id('admin'));
create temp table applied as select * from public.rbac_designation_role_sync_batch(tests.id('hub_a1'), true);
select tests.ok((select count(*) from applied) = 3 and (select count(distinct run_id) from applied) = 1
                and (select bool_and(run_id is not null) from applied),
  'apply on Hub A1: three rows under one run id');
select tests.ok((select bool_and(outcome = 'granted' and user_role_id is not null) from applied), 'apply: all three granted');
select tests.ok(not exists (select 1 from applied where employee_id = tests.id('rdb')), 'apply: another hub untouched');
reset role;
select tests.ok((select count(*) = 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = tests.id('u_ld1') and r.code = 'loader' and ur.hub_id = tests.id('hub_a1') and ur.revoked_at is null),
  'loader role given at the employee''s hub');
select tests.ok((select count(*) from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id in (tests.id('u_rd1'), tests.id('u_ld1'), tests.id('u_sp1')) and r.code = 'staff' and ur.revoked_at is null) = 3,
  'add-only: staff roles stay');
select tests.ok((select count(*) from private.designation_role_sync_log) = 3, 'apply logs each row');
select tests.ok(not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                             where ur.user_id = tests.id('u_rdb') and r.code = 'rider'), 'Hub B1 rider still without rider role');

select tests.login(tests.id('admin'));
select tests.ok(not exists (select 1 from public.rbac_designation_role_sync_batch(tests.id('hub_a1'), true)), 'second apply: nothing left to do');
select tests.ok((select count(*) from public.rbac_designation_role_sync_runs()) = 3, 'admin sees the run log');
select tests.login(tests.id('rider_login'));
select tests.ok(not exists (select 1 from public.rbac_designation_role_sync_runs()), 'a rider sees no run log');

-- ---------- undo ----------
select tests.throws(format($$select public.rbac_designation_role_sync_undo(%L, 'x')$$, (select run_id from applied limit 1)),
  'a rider cannot undo a run', '42501');
select tests.login(tests.id('admin'));
select tests.throws(format($$select public.rbac_designation_role_sync_undo(%L, ' ')$$, (select run_id from applied limit 1)),
  'undo needs a reason', '22023');
select tests.throws(format($$select public.rbac_designation_role_sync_undo(%L, 'x')$$, gen_random_uuid()),
  'unknown run', 'P0002');
select tests.ok(public.rbac_designation_role_sync_undo((select run_id from applied limit 1), 'test undo') = 3, 'undo takes back three grants');
select tests.ok(public.rbac_designation_role_sync_undo((select run_id from applied limit 1), 'test undo') = 0, 'second undo does nothing');
reset role;
select tests.ok(not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                             where ur.user_id in (tests.id('u_rd1'), tests.id('u_ld1'), tests.id('u_sp1'))
                               and r.code in ('rider', 'loader', 'special_role') and ur.revoked_at is null),
  'after undo the post roles are gone');
select tests.ok((select count(*) from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id in (tests.id('u_rd1'), tests.id('u_ld1'), tests.id('u_sp1')) and r.code = 'staff' and ur.revoked_at is null) = 3,
  'undo leaves the staff roles');
select tests.ok((select count(*) from private.designation_role_sync_log where undone_at is not null) = 3, 'undo is logged');
select tests.login(tests.id('admin'));
select tests.ok((select count(*) from public.rbac_designation_role_gaps(tests.id('hub_a1'))) = 3, 'after undo they are gaps again');
rollback;
