-- RP-SUPER-02 R01: address alias dictionary and area-wise parcel counts (hub / zone scope, approval, rollback).
begin;
select tests.fixture();
select tests.hr_fixture();
insert into public.route_places (id, upazila_code, kind, name, name_bn, lat, lng, source)
  values ('00000000-0000-0000-0000-00000000a001', (select code from public.geo_upazilas order by code limit 1), 'village', 'Test Village', 'টেস্ট গ্রাম', 24.4, 88.9, 'manual');

-- a hub manager learns an alias: pending until a zonal approval
select tests.login(tests.id('hub_mgr'));
insert into tests.ids select 'alias', public.route_alias_learn(tests.id('hub_a1'), '  Dokkhin   Para ', '00000000-0000-0000-0000-00000000a001');
select tests.ok((select phrase = 'dokkhin para' and status = 'pending' from public.route_area_aliases where id = tests.id('alias')), 'the phrase is tidied and waits for approval');
select tests.throws(format('select public.route_alias_learn(%L, %L, %L)', tests.id('hub_a1'), 'call 01711000000', '00000000-0000-0000-0000-00000000a001'),
  'a phrase with a phone number is refused');
select tests.throws(format('select public.route_alias_learn(%L, %L, %L)', tests.id('hub_a2'), 'other hub', '00000000-0000-0000-0000-00000000a001'),
  'a hub manager cannot teach another hub', '42501');
select tests.throws(format('select public.route_alias_decide(%L, true)', tests.id('alias')), 'a hub manager cannot approve', '42501');

-- the zonal manager of the zone approves; a zonal manager of another zone cannot
select tests.login(tests.id('zonal_b'));
select tests.throws(format('select public.route_alias_decide(%L, true)', tests.id('alias')), 'another zone cannot approve', '42501');
select tests.throws(format('select public.route_alias_list(%L)', tests.id('hub_a1')), 'another zone cannot read the dictionary', '42501');
select tests.login(tests.id('zonal_a'));
select public.route_alias_decide(tests.id('alias'), true, 'ok');
select tests.ok(public.route_alias_list(tests.id('hub_a1')) -> 0 ->> 'status' = 'approved', 'approved for everyone at the hub');

-- area-wise counts of an imported file, and the rollback of the file hides them from the history
select tests.login(tests.id('hub_mgr'));
insert into tests.ids select 'file', public.route_plan_file_save(tests.id('hub_a1'), current_date, jsonb_build_object(
  'kind', 'update_list', 'doc_no', '11549901', 'doc_date', current_date, 'hub_text', 'Hub A1',
  'counts', '{"parcels": 3, "declared_parcels": 3, "declared_new": 2, "declared_old": 1}'::jsonb,
  'parcel_ids', '[330000001, 330000002, 330000003]'::jsonb, 'warnings', '[]'::jsonb, 'file_name', 'list.pdf'));
select tests.ok(public.route_area_counts_save(tests.id('file'), jsonb_build_array(
  jsonb_build_object('place_id', '00000000-0000-0000-0000-00000000a001', 'new', 2, 'old', 1),
  jsonb_build_object('place_id', null, 'new', 0, 'old', 0))) = 2, 'two area rows saved (one still unknown)');
select tests.ok((select (h -> 0 ->> 'new')::int = 2 and (h -> 0 ->> 'old')::int = 1 from public.route_area_history(tests.id('hub_a1'), 30) h), 'area history: new and old kept apart');
select public.route_plan_file_remove(tests.id('file'), 'wrong file');
select tests.ok(public.route_area_history(tests.id('hub_a1'), 30) = '[]'::jsonb, 'a rolled-back file leaves the history');
select tests.logout();
rollback;
