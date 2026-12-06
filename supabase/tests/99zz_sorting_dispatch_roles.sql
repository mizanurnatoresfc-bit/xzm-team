-- Isolated courier fixture: never creates staging or production accounts.
begin;
select tests.fixture();
select tests.hr_fixture();

create temp table dispatch_fixture (key text primary key, id uuid not null);
grant select, insert on dispatch_fixture to authenticated;

insert into dispatch_fixture values
  ('sorter_user', tests.make_user('sorting-sorter@test.local', 'Test sorter')),
  ('loader_user', tests.make_user('sorting-loader@test.local', 'Test loader')),
  ('driver_user', tests.make_user('sorting-driver@test.local', 'Test driver')),
  ('helper_user', tests.make_user('sorting-helper@test.local', 'Test helper'));

insert into dispatch_fixture
select job, tests.active_employee('Test ' || job, 'SORT-' || n, tests.id('hub_a1'),
  '0190000110' || n, '199500011111' || n, 15000, (select id from dispatch_fixture where key = job || '_user'))
from (values ('sorter', '1'), ('loader', '2'), ('driver', '3'), ('helper', '4')) t(job, n);

with c as (
  insert into public.sorting_centers (code, name, zone_id)
  values ('TEST-DISPATCH', 'Test dispatch center', tests.id('zone_a')) returning id
) insert into dispatch_fixture select 'center', id from c;
with v as (
  insert into public.vehicles (code, name, kind, zone_id, hub_id)
  values ('TEST-DISPATCH', 'Test dispatch vehicle', 'truck', tests.id('zone_a'), tests.id('hub_a1')) returning id
) insert into dispatch_fixture select 'vehicle', id from v;

insert into public.sorting_staff (center_id, zone_id, employee_id, role, effective_from)
select (select id from dispatch_fixture where key = 'center'), tests.id('zone_a'), id, key, current_date - 1
from dispatch_fixture where key in ('sorter', 'loader');
insert into public.vehicle_assignments (vehicle_id, employee_id, zone_id, hub_id, role, reason, effective_from)
values ((select id from dispatch_fixture where key = 'vehicle'), (select id from dispatch_fixture where key = 'helper'),
        tests.id('zone_a'), tests.id('hub_a1'), 'helper', 'Test fixture', current_date - 1);

with r as (
  insert into public.sorting_routes (center_id, zone_id, code, name, vehicle_id, driver_id)
  select (select id from dispatch_fixture where key = 'center'), tests.id('zone_a'), route,
    'Test route ' || route, (select id from dispatch_fixture where key = 'vehicle'), (select id from dispatch_fixture where key = 'driver')
  from (values ('route1'), ('route2')) t(route) returning code, id
) insert into dispatch_fixture select code, id from r;
insert into public.sorting_route_hubs (route_id, hub_id, zone_id, seq)
select id, tests.id('hub_a1'), tests.id('zone_a'), 1 from dispatch_fixture where key in ('route1', 'route2');

update public.hubs set latitude=24.4, longitude=89.0 where id=tests.id('hub_a1');
with h as (
  insert into public.sorting_handovers (center_id, zone_id, hub_id, route_id, work_date, direction, parcel_count, bag_count, status)
  select (select id from dispatch_fixture where key = 'center'), tests.id('zone_a'), tests.id('hub_a1'),
    id, private.da_today(), 'sorting_to_hub', 12, 2, 'sent'
  from dispatch_fixture where key in ('route1', 'route2') returning route_id, id
) insert into dispatch_fixture select 'handover-' || r.key, h.id from h join dispatch_fixture r on r.id = h.route_id;

select tests.login((select id from dispatch_fixture where key = 'sorter_user'));
insert into dispatch_fixture select 'trip1', public.sorting_dispatch_start((select id from dispatch_fixture where key='route1'),
  (now() at time zone 'Asia/Dhaka')::date);
select tests.ok(public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', (select id from dispatch_fixture where key = 'trip1'),
  'can_step', false)), 'assigned sorter starts and sees the dispatched route');
select tests.logout();

select tests.login((select id from dispatch_fixture where key = 'driver_user'));
select tests.ok(public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', (select id from dispatch_fixture where key = 'trip1'),
  'can_step', true, 'stops', jsonb_build_array(jsonb_build_object('position', 1, 'parcels', 12, 'bags', 2)))), 'driver sees the load and can update the assigned trip');
select public.sorting_dispatch_step((select id from dispatch_fixture where key = 'trip1'), 1, true);
select tests.ok(public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', (select id from dispatch_fixture where key = 'trip1'),
  'stops', jsonb_build_array(jsonb_build_object('position', 1, 'received', false)))), 'driver arrival leaves the parcel handover awaiting receipt');
select tests.logout();

select tests.login(tests.id('hub_mgr'));
select public.sorting_receive_with_location((select id from dispatch_fixture where key='handover-route1'),
  12, 0, 0, 0, 'Test receipt', 24.4, 89.0, 10, 'wifi', null);
select tests.ok((select status = 'received' and received_count = 12 from public.sorting_handovers
  where id = (select id from dispatch_fixture where key='handover-route1')), 'receiving hub manager confirms all 12 parcels');
select tests.logout();

select tests.login((select id from dispatch_fixture where key = 'helper_user'));
select tests.ok(public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', (select id from dispatch_fixture where key = 'trip1'),
  'can_step', true, 'stops', jsonb_build_array(jsonb_build_object('position', 1, 'received', true)))), 'assigned helper sees the receipt and can finish the trip');
select public.sorting_dispatch_step((select id from dispatch_fixture where key = 'trip1'), 1, false);
select tests.ok((select t->>'completed_at' is not null from jsonb_array_elements(public.sorting_dispatch_board()) t
  where t->>'id' = (select id::text from dispatch_fixture where key='trip1')), 'the helper completes the trip after the hub receipt');
select tests.logout();

select tests.login((select id from dispatch_fixture where key = 'loader_user'));
insert into dispatch_fixture select 'trip2', public.sorting_dispatch_start((select id from dispatch_fixture where key='route2'),
  (now() at time zone 'Asia/Dhaka')::date);
select tests.ok(public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', (select id from dispatch_fixture where key = 'trip2'),
  'can_step', false)), 'assigned loader starts and sees the next route after the vehicle finishes its prior trip');
select tests.logout();
rollback;
