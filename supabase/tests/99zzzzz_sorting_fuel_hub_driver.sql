-- Fuel slips: a driver whose role is given at their hub may write their OWN slip for a center that serves that hub.
-- The zone path (zone office) is unchanged.
begin;
select tests.fixture();
select tests.hr_fixture();

with sc as (insert into public.sorting_centers (code, name, zone_id) values ('SC_FUEL', 'Fuel test center', tests.id('zone_a')) returning id)
insert into tests.ids select 'sc', id from sc;
with v as (insert into public.vehicles (code, name, kind, zone_id, status) values ('V-FUEL-1', 'Fuel truck', 'truck', tests.id('zone_a'), 'active') returning id)
insert into tests.ids select 'veh', id from v;
with r as (insert into public.sorting_routes (center_id, zone_id, code, name, vehicle_id, status)
           values (tests.id('sc'), tests.id('zone_a'), 'R-FUEL-1', 'Fuel route', tests.id('veh'), 'active') returning id)
insert into tests.ids select 'route', id from r;
insert into public.sorting_route_hubs (route_id, hub_id, zone_id, seq, can_charge) values
  (tests.id('route'), tests.id('hub_a1'), tests.id('zone_a'), 1, true),
  (tests.id('route'), tests.id('hub_a2'), tests.id('zone_a'), 2, true);

insert into tests.ids values
  ('e_drv',   tests.active_employee('Fuel Driver A1', '8401', tests.id('hub_a1'), '01711008401', '8401840101')),
  ('e_drv_b', tests.active_employee('Fuel Driver B1', '8402', tests.id('hub_b1'), '01711008402', '8402840201')),
  ('e_other', tests.active_employee('Other Staff A1', '8403', tests.id('hub_a1'), '01711008403', '8403840301')),
  ('u_drv',   tests.make_user('fuel.drv@test.local',   'Fuel Driver A1')),
  ('u_drv_b', tests.make_user('fuel.drv.b@test.local', 'Fuel Driver B1')),
  ('u_noemp', tests.make_user('fuel.noemp@test.local', 'Driver login without employee'));
update public.employees set profile_id = tests.id('u_drv')   where id = tests.id('e_drv');
update public.employees set profile_id = tests.id('u_drv_b') where id = tests.id('e_drv_b');
select tests.grant_role(tests.id('u_drv'),   'driver', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('u_drv_b'), 'driver', 'hub', null, tests.id('hub_b1'));
select tests.grant_role(tests.id('u_noemp'), 'driver', 'hub', null, tests.id('hub_a1'));

-- ---------- hub-scoped driver ----------
select tests.login(tests.id('u_drv'));
create temp table own as select public.sorting_fuel_save(tests.id('sc'), 1500, 'fuel', tests.id('route'), tests.id('veh'), null, current_date, 12, 125) as id;
grant select on own to authenticated;
select tests.ok((select id is not null from own), 'hub driver writes their own fuel slip');
reset role;
select tests.ok((select employee_id = tests.id('e_drv') and zone_id = tests.id('zone_a') and created_by = tests.id('u_drv') and status = 'submitted' and charge_to = 'center'
                   from public.sorting_fuel_requests where id = (select id from own)),
  'the slip is theirs, in the center''s zone, waiting for approval');
select tests.login(tests.id('u_drv'));
select tests.ok(public.sorting_fuel_save(tests.id('sc'), 200, 'toll', tests.id('route'), null, '8401') is not null,
  'giving their own employee ID is fine');
select tests.throws(format($$select public.sorting_fuel_save(%L, 300, 'fuel', %L, null, '8403')$$, tests.id('sc'), tests.id('route')),
  'hub driver cannot write a slip for another employee', '42501');
select tests.ok(public.sorting_fuel_save(tests.id('sc'), 400, 'fuel', tests.id('route'), null, null, null, null, null, null, null, null, null, null, tests.id('hub_a1')) is not null,
  'hub driver may charge their own hub');
select tests.throws(format($$select public.sorting_fuel_save(%L, 400, 'fuel', %L, null, null, null, null, null, null, null, null, null, null, %L)$$,
                           tests.id('sc'), tests.id('route'), tests.id('hub_a2')),
  'but not another hub on the route', '42501');
select tests.ok(public.sorting_fuel_save(tests.id('sc'), 1600, 'fuel', tests.id('route'), tests.id('veh'), null, current_date, 13, 125,
                                          null, null, null, null, 'corrected', null, (select id from own)) = (select id from own),
  'hub driver corrects their own waiting slip');
select tests.throws(format($$select public.sorting_fuel_decide(%L, true)$$, (select id from own)), 'hub driver cannot approve', '42501');

-- ---------- zone office: unchanged ----------
select tests.login(tests.id('zonal_a'));
create temp table office as select public.sorting_fuel_save(tests.id('sc'), 900, 'repair', tests.id('route'), tests.id('veh'), '8403',
                                    null, null, null, null, null, null, null, null, tests.id('hub_a2')) as id;
grant select on office to authenticated;
select tests.ok((select id is not null from office), 'zone office writes a slip for another employee and charges any route hub (unchanged)');
select tests.login(tests.id('u_drv'));
select tests.throws(format($$select public.sorting_fuel_save(%L, 1, 'fuel', %L, null, null, null, null, null, null, null, null, null, null, null, %L)$$,
                           tests.id('sc'), tests.id('route'), (select id from office)),
  'hub driver cannot change a slip someone else wrote', '42501');

-- ---------- refused ----------
select tests.login(tests.id('u_drv_b'));
select tests.throws(format($$select public.sorting_fuel_save(%L, 100)$$, tests.id('sc')), 'driver of a hub the center does not serve: refused', '42501');
select tests.login(tests.id('u_noemp'));
select tests.throws(format($$select public.sorting_fuel_save(%L, 100)$$, tests.id('sc')), 'driver login with no employee record: refused', '42501');
select tests.login(tests.id('rider_login'));
select tests.throws(format($$select public.sorting_fuel_save(%L, 100)$$, tests.id('sc')), 'no permission: refused', '42501');
select tests.login_anon();
select tests.throws(format($$select public.sorting_fuel_save(%L, 100)$$, tests.id('sc')), 'anonymous: refused', '42501');
reset role;
select tests.ok((select count(*) = 4 from public.sorting_fuel_requests where center_id = tests.id('sc')), 'only the allowed slips were written');
rollback;
