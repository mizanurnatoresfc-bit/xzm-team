-- Worker role permission matrix: exact grants per role, scope behaviour, and that managers can still give the roles.
begin;
select tests.fixture();
select tests.hr_fixture();

create temp table expected (role text, perm text);
insert into expected values
  ('staff', 'org.organization.view'), ('staff', 'org.hub.view'), ('staff', 'ops.issue.create'),
  ('driver', 'org.organization.view'), ('driver', 'org.hub.view'), ('driver', 'ops.issue.create'), ('driver', 'sorting.fuel.create'),
  ('helper', 'org.organization.view'), ('helper', 'org.hub.view'), ('helper', 'ops.issue.create'),
  ('loader', 'org.organization.view'), ('loader', 'org.hub.view'), ('loader', 'ops.issue.create'), ('loader', 'sorting.parcel.view'),
  ('data_entry', 'org.organization.view'), ('data_entry', 'org.hub.view'), ('data_entry', 'ops.issue.create');
-- hk.expense.view comes with HK-Expense-01 (#330); expected only where that permission exists.
insert into expected select x, 'hk.expense.view' from unnest(array['staff', 'driver', 'data_entry']) x
 where exists (select 1 from public.permissions where code = 'hk.expense.view');
grant select on expected to authenticated;

-- ---------- the roles ----------
select tests.ok((select count(*) = 4 from public.roles where code in ('loader', 'driver', 'helper', 'data_entry')
                  and status = 'active' and archived_at is null and is_system and not is_super),
  'loader, driver, helper, data_entry exist, active, system, not super');
select tests.ok((select count(*) = 4 from public.role_dashboards d join public.roles r on r.id = d.role_id
                  where r.code in ('loader', 'driver', 'helper', 'data_entry')),
  'each has a home dashboard');

-- ---------- exact grants (besides the three list tools every role carries) ----------
create temp table actual as
select r.code::text as role, p.code::text as perm
  from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
 where r.code in ('staff', 'driver', 'helper', 'loader', 'data_entry')
   and p.code not in ('system.list_tools.view', 'system.list_view.configure', 'system.list_mark.edit');
select tests.ok(not exists (select * from expected except select * from actual), 'every matrix permission is granted');
select tests.ok(not exists (select * from actual except select * from expected), 'no role holds anything beyond the matrix');
select tests.ok((select count(*) = 12 from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
                  where r.code in ('driver', 'helper', 'loader', 'data_entry')
                    and p.code in ('system.list_tools.view', 'system.list_view.configure', 'system.list_mark.edit')),
  'the four roles carry the three list tools like every role');
select tests.ok(not exists (select 1 from actual where perm ~ '\.(approve|configure|edit|archive)$' or perm like 'system.%' or perm like 'hr.%' or perm like 'da.%'),
  'no approve / configure / edit / system / HR / accounts power for a worker role');

-- ---------- the matrix adds no escalation barrier ----------
-- Giving a role needs system.user_role.create (only admin holds it) AND every permission of the role
-- (private.can_assign_role). The matrix must not add a permission the managing roles lack.
reset role;
select tests.ok(not exists (select 1 from actual a cross join unnest(array['admin', 'zonal_manager', 'hub_manager']) m(code)
                             where not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
                                                 join public.permissions p on p.id = rp.permission_id
                                                where r.code = m.code and p.code = a.perm)),
  'admin, zonal manager and hub manager hold every worker-role permission (no new escalation barrier)');
select tests.login(tests.id('admin'));
select tests.ok((select bool_and(private.can_assign_role(r.id, 'global', null, null)) from public.roles r
                  where r.code in ('staff', 'driver', 'helper', 'loader', 'data_entry')),
  'an admin can give all five');
select tests.ok((select bool_and(private.can_assign_role(r.id, 'hub', null, tests.id('hub_a1'))) from public.roles r
                  where r.code in ('staff', 'driver', 'helper', 'loader', 'data_entry')),
  'an admin can give all five at a hub');

-- ---------- scope behaviour ----------
select tests.logout();
insert into tests.ids values
  ('drv_hub',  tests.make_user('drv.hub@test.local', 'Driver Hub')),
  ('drv_zone', tests.make_user('drv.zone@test.local', 'Driver Zone')),
  ('ldr',      tests.make_user('ldr@test.local', 'Loader')),
  ('hlp',      tests.make_user('hlp@test.local', 'Helper'));
select tests.grant_role(tests.id('drv_hub'),  'driver', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('drv_zone'), 'driver', 'zone', tests.id('zone_a'));
select tests.grant_role(tests.id('ldr'),      'loader', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('hlp'),      'helper', 'hub', null, tests.id('hub_a1'));

select tests.login(tests.id('drv_hub'));
select tests.ok(not private.has_permission('sorting.fuel.create', tests.id('zone_a'), null),
  'driver given at a hub: the zone-level fuel check does not pass (needs a zone-scope driver)');
select tests.ok(private.has_permission('ops.issue.create', null, tests.id('hub_a1')), 'driver can report a problem at their hub');
select tests.login(tests.id('drv_zone'));
select tests.ok(private.has_permission('sorting.fuel.create', tests.id('zone_a'), null), 'driver given for the zone: may write fuel slips there');
select tests.ok(not private.has_permission('sorting.fuel.create', tests.id('zone_b'), null), 'but not in another zone');
select tests.ok(not private.has_permission('sorting.fuel.approve', tests.id('zone_a'), null), 'and never approve them');

select tests.login(tests.id('ldr'));
select tests.ok(private.has_permission('sorting.parcel.view', tests.id('zone_a'), tests.id('hub_a1')), 'loader sees their hub''s handovers');
select tests.ok(not private.has_permission('sorting.parcel.view', tests.id('zone_a'), tests.id('hub_a2')), 'not another hub''s');
select tests.ok(not private.has_permission('sorting.parcel.create', tests.id('zone_a'), tests.id('hub_a1')), 'loader cannot write or receive handovers');

select tests.login(tests.id('hlp'));
select tests.ok(not private.has_permission('sorting.parcel.view', tests.id('zone_a'), tests.id('hub_a1'))
            and not private.has_permission('sorting.fuel.create', tests.id('zone_a'), null),
  'helper has no sorting permission');

-- ---------- the batch sync gives the loader role with its new permissions ----------
select tests.logout();
insert into public.positions (department_id, code, name, default_role_id)
values (tests.id('dept_ops'), 'SORTLOAD', 'Sorting + Loader', (select id from public.roles where code = 'loader'));
insert into tests.ids values
  ('ld_emp', tests.active_employee('Matrix Loader', '8301', tests.id('hub_a1'), '01711008301', '8301830101')),
  ('ld_usr', tests.make_user('id-8301@xzmteam.com', 'Matrix Loader'));
update public.employees set profile_id = tests.id('ld_usr'), position_id = (select id from public.positions where code = 'SORTLOAD')
 where id = tests.id('ld_emp');
select tests.grant_role(tests.id('ld_usr'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.login(tests.id('admin'));
select tests.ok((select outcome from public.rbac_designation_role_sync_batch(tests.id('hub_a1')) b where b.employee_id = tests.id('ld_emp')) = 'would_grant',
  'admin dry run: the loader role (now with permissions) would be given');
rollback;
