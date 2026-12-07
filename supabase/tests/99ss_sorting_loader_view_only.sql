-- Loader view-only on sorting dispatch, with the existing has_permission branch preserved.
-- Four scenarios on one route in zone_a:
--   (1) Loader with no sorting.parcel.create anywhere → refused (view only)
--   (2) Loader whose sorting.parcel.create is for ANOTHER zone (zone_b) → refused (wrong zone)
--   (3) Loader who has sorting.parcel.create at the route's own zone (zone_a) → dispatch succeeds
--   (4) Sorter with no permission → dispatch succeeds (role branch, unchanged)
--   (5) Supervisor with no permission → non-null return (unchanged; returns the existing trip id)
--   (6) Auditor (no role, no permission) → refused (unchanged)
-- Also proves sorting_my_routes returns can_dispatch that matches the RPC's decision.
begin;
select tests.fixture();

-- sorting center in zone_a with hub_a1 as its hub
with sc as (
  insert into public.sorting_centers (code, name, zone_id)
  values ('SC_LVO', 'Loader-view-only test center', tests.id('zone_a')) returning id)
insert into tests.ids select 'sc_lvo', id from sc;

select tests.login(tests.id('super'));
select public.sorting_assign_hubs(tests.id('sc_lvo'), array[tests.id('hub_a1')], tests.id('hub_a1'));
select tests.logout();

-- vehicle + driver
with v as (
  insert into public.vehicles (code, name, kind, zone_id, status)
  values ('V-LVO-1', 'LVO truck', 'truck', tests.id('zone_a'), 'active') returning id)
insert into tests.ids select 'veh_lvo', id from v;

insert into tests.ids values ('u_driver_lvo', tests.make_user('driver.lvo@test.local', 'LVO Driver'));
with e as (
  insert into public.employees (employee_code, full_name, mobile, hub_id, department_id, position_id,
                                joining_date, status, status_since, profile_id)
  values ('EMP-LVO-DRV', 'LVO Driver', '0170000LVO1', tests.id('hub_a1'),
          tests.id('dept_ops'), tests.id('pos_rider'), current_date - 100, 'active', current_date - 100,
          tests.id('u_driver_lvo')) returning id)
insert into tests.ids select 'emp_driver_lvo', id from e;

-- the route
with r as (
  insert into public.sorting_routes (center_id, zone_id, code, name, vehicle_id, driver_id, status)
  values (tests.id('sc_lvo'), tests.id('zone_a'), 'R-LVO-1', 'LVO route 1',
          tests.id('veh_lvo'), tests.id('emp_driver_lvo'), 'active') returning id)
insert into tests.ids select 'route_lvo', id from r;

insert into public.sorting_route_hubs (route_id, hub_id, zone_id, seq)
values (tests.id('route_lvo'), tests.id('hub_a1'), tests.id('zone_a'), 1);

-- five users: sorter (no permission), supervisor (no permission),
-- loader with no permission, loader with zone_a permission (correct),
-- loader with zone_b permission (wrong zone)
insert into tests.ids values ('u_sorter_lvo',       tests.make_user('sorter.lvo@test.local',       'LVO Sorter'));
insert into tests.ids values ('u_loader_lvo',       tests.make_user('loader.lvo@test.local',       'LVO Loader (no perm)'));
insert into tests.ids values ('u_loader_perm_lvo',  tests.make_user('loader.perm.lvo@test.local',  'LVO Loader (zone_a perm)'));
insert into tests.ids values ('u_loader_wrong_lvo', tests.make_user('loader.wrong.lvo@test.local', 'LVO Loader (zone_b perm)'));
insert into tests.ids values ('u_supvsr_lvo',       tests.make_user('supvsr.lvo@test.local',       'LVO Supervisor'));

with e as (
  insert into public.employees (employee_code, full_name, mobile, hub_id, department_id, position_id,
                                joining_date, status, status_since, profile_id)
  values
    ('EMP-LVO-SOR', 'LVO Sorter',               '0170000LVO2', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_sorter_lvo')),
    ('EMP-LVO-LOA', 'LVO Loader (no perm)',     '0170000LVO3', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_loader_lvo')),
    ('EMP-LVO-LPM', 'LVO Loader (zone_a perm)', '0170000LVO4', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_loader_perm_lvo')),
    ('EMP-LVO-LWR', 'LVO Loader (zone_b perm)', '0170000LVO5', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_loader_wrong_lvo')),
    ('EMP-LVO-SUP', 'LVO Supervisor',           '0170000LVO6', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_supvsr_lvo'))
  returning id, employee_code)
insert into tests.ids select 'emp_' || split_part(lower(employee_code), '-', 3), id from e;

-- All five are on sorting_staff. Sorter = sorter, loaders = loader, supervisor = supervisor.
insert into public.sorting_staff (center_id, zone_id, employee_id, role, effective_from) values
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_sor'), 'sorter',     current_date - 30),
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_loa'), 'loader',     current_date - 30),
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_lpm'), 'loader',     current_date - 30),
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_lwr'), 'loader',     current_date - 30),
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_sup'), 'supervisor', current_date - 30);

-- Existing roles only — no new permission created. zonal_manager already holds
-- sorting.parcel.create; granting it to the two "with permission" Loader users is the normal path.
select tests.grant_role(tests.id('u_loader_perm_lvo'),  'zonal_manager', 'zone', tests.id('zone_a'));  -- correct zone
select tests.grant_role(tests.id('u_loader_wrong_lvo'), 'zonal_manager', 'zone', tests.id('zone_b'));  -- wrong zone

-- one "sent" handover for today, meets the per-stop one-load rule
insert into public.sorting_handovers
  (center_id, zone_id, route_id, hub_id, direction, status, work_date,
   vehicle_id, driver_id, handed_by_id, parcel_count, bag_count)
values
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('route_lvo'), tests.id('hub_a1'),
   'sorting_to_hub', 'sent', private.da_today(),
   tests.id('veh_lvo'), tests.id('emp_driver_lvo'), tests.id('emp_sor'), 12, 2);

-- ============== assertions ==============

-- (1) Loader without any sorting.parcel.create → refused.
select tests.login(tests.id('u_loader_lvo'));
select tests.throws(
  format($$select public.sorting_dispatch_start(%L, private.da_today())$$, tests.id('route_lvo')),
  'loader (no permission) cannot dispatch → 42501', '42501');
-- can_dispatch in the RPC listing is false for this loader
select tests.ok(
  (select (x->>'can_dispatch')::boolean = false
   from jsonb_array_elements(public.sorting_my_routes(private.da_today())) x
   where (x->>'route_id') = tests.id('route_lvo')::text),
  'sorting_my_routes.can_dispatch = false for loader without permission');
select tests.logout();

-- (2) Loader with sorting.parcel.create but in the WRONG zone → refused.
select tests.login(tests.id('u_loader_wrong_lvo'));
select tests.throws(
  format($$select public.sorting_dispatch_start(%L, private.da_today())$$, tests.id('route_lvo')),
  'loader (zone_b permission, route is zone_a) cannot dispatch → 42501', '42501');
select tests.ok(
  (select (x->>'can_dispatch')::boolean = false
   from jsonb_array_elements(public.sorting_my_routes(private.da_today())) x
   where (x->>'route_id') = tests.id('route_lvo')::text),
  'sorting_my_routes.can_dispatch = false for loader with wrong-zone permission');
select tests.logout();

-- (3) Loader with sorting.parcel.create at zone_a (correct) → dispatch succeeds.
select tests.login(tests.id('u_loader_perm_lvo'));
select tests.ok(
  (select (x->>'can_dispatch')::boolean = true
   from jsonb_array_elements(public.sorting_my_routes(private.da_today())) x
   where (x->>'route_id') = tests.id('route_lvo')::text),
  'sorting_my_routes.can_dispatch = true for loader with correct-zone permission');
select tests.ok(
  public.sorting_dispatch_start(tests.id('route_lvo'), private.da_today()) is not null,
  'loader (zone_a permission) dispatches successfully');
select tests.logout();

-- (4) Sorter: dispatch succeeds (role branch, unchanged). Route already has a trip from (3);
--     the RPC returns that same trip id rather than erroring, so a non-null return proves
--     the role branch still passed. Also can_dispatch = true for sorter.
select tests.login(tests.id('u_sorter_lvo'));
select tests.ok(
  (select (x->>'can_dispatch')::boolean = true
   from jsonb_array_elements(public.sorting_my_routes(private.da_today())) x
   where (x->>'route_id') = tests.id('route_lvo')::text),
  'sorting_my_routes.can_dispatch = true for sorter (role branch)');
select tests.ok(
  public.sorting_dispatch_start(tests.id('route_lvo'), private.da_today()) is not null,
  'sorter still dispatches successfully (role branch, unchanged)');
select tests.logout();

-- (5) Supervisor: same.
select tests.login(tests.id('u_supvsr_lvo'));
select tests.ok(
  (select (x->>'can_dispatch')::boolean = true
   from jsonb_array_elements(public.sorting_my_routes(private.da_today())) x
   where (x->>'route_id') = tests.id('route_lvo')::text),
  'sorting_my_routes.can_dispatch = true for supervisor (role branch)');
select tests.ok(
  public.sorting_dispatch_start(tests.id('route_lvo'), private.da_today()) is not null,
  'supervisor dispatch permission unchanged');
select tests.logout();

-- (6) Auditor: no sorting role, no permission → 42501 (unchanged).
select tests.login(tests.id('auditor'));
select tests.throws(
  format($$select public.sorting_dispatch_start(%L, private.da_today())$$, tests.id('route_lvo')),
  'auditor (no sorting role, no permission) still refused → 42501', '42501');
select tests.logout();

rollback;
