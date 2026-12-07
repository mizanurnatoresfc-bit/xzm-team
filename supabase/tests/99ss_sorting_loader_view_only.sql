-- Loader view-only on sorting dispatch: new migration 20261208000100 drops 'loader' from
-- sorting_dispatch_start's sorting_staff role gate. Loader must still see the route (that
-- rule lives in sorting_my_routes, untouched), but calling the RPC must now 42501.
-- Sorter must keep working; other roles' permission is unchanged.
begin;
select tests.fixture();

-- ----- set up: a sorting center in zone_a with hub_a1 as its hub, one route, one handover
with sc as (
  insert into public.sorting_centers (code, name, zone_id)
  values ('SC_LVO', 'Loader-view-only test center', tests.id('zone_a')) returning id)
insert into tests.ids select 'sc_lvo', id from sc;

select tests.login(tests.id('super'));
perform public.sorting_assign_hubs(tests.id('sc_lvo'), array[tests.id('hub_a1')], tests.id('hub_a1'));
select tests.logout();

-- vehicle + driver employee (driver needs a profile for private.my_employee_id, but is not
-- asked to sign in in this test; we just need the row for the route's fkeys).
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

-- route itself (will host one stop at hub_a1)
with r as (
  insert into public.sorting_routes (center_id, zone_id, code, name, vehicle_id, driver_id, status)
  values (tests.id('sc_lvo'), tests.id('zone_a'), 'R-LVO-1', 'LVO route 1',
          tests.id('veh_lvo'), tests.id('emp_driver_lvo'), 'active') returning id)
insert into tests.ids select 'route_lvo', id from r;

insert into public.sorting_route_hubs (route_id, hub_id, zone_id, seq)
values (tests.id('route_lvo'), tests.id('hub_a1'), tests.id('zone_a'), 1);

-- sorter + loader: profiles, employees, sorting_staff duty rows
insert into tests.ids values ('u_sorter_lvo', tests.make_user('sorter.lvo@test.local', 'LVO Sorter'));
insert into tests.ids values ('u_loader_lvo', tests.make_user('loader.lvo@test.local', 'LVO Loader'));
insert into tests.ids values ('u_supvsr_lvo', tests.make_user('supvsr.lvo@test.local', 'LVO Supervisor'));

with e as (
  insert into public.employees (employee_code, full_name, mobile, hub_id, department_id, position_id,
                                joining_date, status, status_since, profile_id)
  values
    ('EMP-LVO-SOR', 'LVO Sorter',     '0170000LVO2', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_sorter_lvo')),
    ('EMP-LVO-LOA', 'LVO Loader',     '0170000LVO3', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_loader_lvo')),
    ('EMP-LVO-SUP', 'LVO Supervisor', '0170000LVO4', tests.id('hub_a1'),
     tests.id('dept_ops'), tests.id('pos_rider'), current_date - 90, 'active', current_date - 90, tests.id('u_supvsr_lvo'))
  returning id, employee_code)
insert into tests.ids select 'emp_' || split_part(lower(employee_code), '-', 3), id from e;

insert into public.sorting_staff (center_id, zone_id, employee_id, role, effective_from) values
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_sor'), 'sorter',     current_date - 30),
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_loa'), 'loader',     current_date - 30),
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('emp_sup'), 'supervisor', current_date - 30);

-- one "sent" handover for today, for the hub on the route (meets the per-stop one-load rule)
insert into public.sorting_handovers
  (center_id, zone_id, route_id, hub_id, direction, status, work_date,
   vehicle_id, driver_id, handed_by_id, parcel_count, bag_count)
values
  (tests.id('sc_lvo'), tests.id('zone_a'), tests.id('route_lvo'), tests.id('hub_a1'),
   'sorting_to_hub', 'sent', private.da_today(),
   tests.id('veh_lvo'), tests.id('emp_driver_lvo'), tests.id('emp_sor'), 12, 2);

-- ============== assertions ==============

-- 1) Loader: refused with 42501 (new behaviour under this migration).
select tests.login(tests.id('u_loader_lvo'));
select tests.throws(
  format($$select public.sorting_dispatch_start(%L, private.da_today())$$, tests.id('route_lvo')),
  'loader cannot dispatch (view-only) → 42501', '42501');
-- The Loader must still SEE the route (sorting_my_routes is unchanged by this migration).
select tests.ok(
  (select jsonb_array_length(public.sorting_my_routes(private.da_today())) >= 1),
  'loader still sees own sorting duty (sorting_my_routes untouched)');
select tests.logout();

-- 2) Sorter: dispatch succeeds (unchanged).
select tests.login(tests.id('u_sorter_lvo'));
select tests.ok(
  public.sorting_dispatch_start(tests.id('route_lvo'), private.da_today()) is not null,
  'sorter still dispatches successfully');
select tests.logout();

-- 3) Supervisor: dispatch would also be accepted (unchanged).
--    The route already has a trip from step 2; sorting_dispatch_start returns the SAME trip id
--    rather than erroring, so a non-null return proves the role gate also let the supervisor
--    through (if the gate had rejected, we'd get 42501 instead).
select tests.login(tests.id('u_supvsr_lvo'));
select tests.ok(
  public.sorting_dispatch_start(tests.id('route_lvo'), private.da_today()) is not null,
  'supervisor dispatch permission unchanged');
select tests.logout();

-- 4) Role gate rejects users who are NOT in sorting_staff and have no sorting.parcel.create either.
--    tests.fixture() seeds an auditor with no sorting role; they must still 42501, same as before.
select tests.login(tests.id('auditor'));
select tests.throws(
  format($$select public.sorting_dispatch_start(%L, private.da_today())$$, tests.id('route_lvo')),
  'auditor (no sorting role, no permission) still refused → 42501', '42501');
select tests.logout();

rollback;
