-- RP-SUPER-03 R01: Route Master version history (a change keeps the earlier version; hub/zone read scope).
begin;
select tests.fixture();
select tests.hr_fixture();
insert into public.hub_routes (id, hub_id, zone_id, code, name, areas, status)
  values ('00000000-0000-0000-0000-0000000000f1'::uuid, tests.id('hub_a1'), (select zone_id from public.hubs where id = tests.id('hub_a1')), 'R01', 'East', array['A'], 'active');
update public.hub_routes set name = 'East 2', areas = array['A', 'B'] where id = '00000000-0000-0000-0000-0000000000f1'::uuid;
update public.hub_routes set updated_at = now() where id = '00000000-0000-0000-0000-0000000000f1'::uuid;   -- no real change: no version
select tests.ok((select count(*) = 1 and max(snapshot ->> 'name') = 'East' from public.route_master_versions), 'one version kept, with the earlier name');
select tests.login(tests.id('zonal_a'));
select tests.ok(public.route_master_history('00000000-0000-0000-0000-0000000000f1'::uuid) -> 0 -> 'route' ->> 'name' = 'East', 'the zonal manager reads the history');
select tests.login(tests.id('zonal_b'));
select tests.throws('select public.route_master_history(''00000000-0000-0000-0000-0000000000f1''::uuid)', 'another zone cannot read it', '42501');
select tests.logout();
rollback;
