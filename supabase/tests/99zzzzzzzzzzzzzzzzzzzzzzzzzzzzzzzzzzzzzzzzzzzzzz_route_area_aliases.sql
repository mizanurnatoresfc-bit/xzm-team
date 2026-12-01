-- RP-SUPER-02 R01: alias dictionary (approval, protected revision, privacy) and parcel areas (totals, cross-PDF de-dup, rollback).
begin;
select tests.fixture();
select tests.hr_fixture();
insert into public.route_places (id, upazila_code, kind, name, name_bn, lat, lng, source) values
  ('00000000-0000-0000-0000-00000000a001', (select code from public.geo_upazilas order by code limit 1), 'village', 'Test Village', 'টেস্ট গ্রাম', 24.4, 88.9, 'manual'),
  ('00000000-0000-0000-0000-00000000a002', (select code from public.geo_upazilas order by code limit 1), 'market', 'Test Bazar', 'টেস্ট বাজার', 24.5, 88.8, 'manual');

-- learn → pending; privacy: digits in either script, phone, e-mail refused
select tests.login(tests.id('hub_mgr'));
insert into tests.ids select 'alias', public.route_alias_learn(tests.id('hub_a1'), '  Dokkhin   Para ', '00000000-0000-0000-0000-00000000a001');
select tests.ok((select phrase = 'dokkhin para' and status = 'pending' from public.route_area_aliases where id = tests.id('alias')), 'tidied, waits for approval');
select tests.throws(format('select public.route_alias_learn(%L,%L,%L)', tests.id('hub_a1'), 'call 01711000000', '00000000-0000-0000-0000-00000000a001'), 'English digits / phone refused');
select tests.throws(format('select public.route_alias_learn(%L,%L,%L)', tests.id('hub_a1'), 'বাড়ি ১২', '00000000-0000-0000-0000-00000000a001'), 'Bangla digits refused');
select tests.throws(format('select public.route_alias_learn(%L,%L,%L)', tests.id('hub_a1'), 'a@b.com', '00000000-0000-0000-0000-00000000a001'), 'e-mail refused');
select tests.throws(format('select public.route_alias_learn(%L,%L,%L)', tests.id('hub_a2'), 'other hub', '00000000-0000-0000-0000-00000000a001'), 'another hub refused', '42501');
select tests.throws(format('select public.route_alias_decide(%L, true)', tests.id('alias')), 'hub manager cannot approve', '42501');

select tests.login(tests.id('zonal_b'));
select tests.throws(format('select public.route_alias_decide(%L, true)', tests.id('alias')), 'another zone cannot approve', '42501');
select tests.throws(format('select public.route_alias_list(%L)', tests.id('hub_a1')), 'another zone cannot read', '42501');
select tests.login(tests.id('zonal_a'));
select public.route_alias_decide(tests.id('alias'), true, 'ok');

-- protected: a hub manager's change of an approved alias is only a pending revision
select tests.login(tests.id('hub_mgr'));
select public.route_alias_learn(tests.id('hub_a1'), 'dokkhin para', '00000000-0000-0000-0000-00000000a002');
select tests.ok((select status = 'approved' and place_id = '00000000-0000-0000-0000-00000000a001' and proposed_place_id = '00000000-0000-0000-0000-00000000a002'
  from public.route_area_aliases where id = tests.id('alias')), 'approved mapping unchanged; revision waits');
select tests.login(tests.id('zonal_a'));
select public.route_alias_decide(tests.id('alias'), true, 'revision ok');
select tests.ok((select place_id = '00000000-0000-0000-0000-00000000a002' and proposed_place_id is null from public.route_area_aliases where id = tests.id('alias')), 'approved revision is live');

-- parcel areas: totals must match the PDF; the same parcel in a second PDF is counted once; rollback
select tests.login(tests.id('hub_mgr'));
insert into tests.ids select 'f1', public.route_plan_file_save(tests.id('hub_a1'), current_date, jsonb_build_object(
  'kind', 'update_list', 'doc_no', '11549901', 'doc_date', current_date, 'hub_text', 'Hub A1',
  'counts', '{"parcels": 3, "declared_parcels": 3, "declared_new": 2, "declared_old": 1}'::jsonb,
  'parcel_ids', '[330000001, 330000002, 330000003]'::jsonb, 'warnings', '[]'::jsonb, 'file_name', 'a.pdf'));
select tests.throws(format('select public.route_parcel_areas_save(%L, %L)', tests.id('f1'),
  '[{"id":330000001,"place_id":"00000000-0000-0000-0000-00000000a001"},{"id":330000002}]'), 'a missing parcel is refused');
select tests.throws(format('select public.route_parcel_areas_save(%L, %L)', tests.id('f1'),
  '[{"id":330000001},{"id":330000002},{"id":330000003},{"id":339999999}]'), 'a parcel from outside the file is refused');
select tests.throws(format('select public.route_parcel_areas_save(%L, %L)', tests.id('f1'),
  '[{"id":330000001},{"id":330000002},{"id":330000003}]'), 'old count must match the header');
select tests.ok((public.route_parcel_areas_save(tests.id('f1'), '[{"id":330000001,"place_id":"00000000-0000-0000-0000-00000000a001"},
  {"id":330000002,"place_id":"00000000-0000-0000-0000-00000000a001"},{"id":330000003,"place_id":"00000000-0000-0000-0000-00000000a001","old":true}]') ->> 'saved')::int = 3, 'file 1 saved');
insert into tests.ids select 'f2', public.route_plan_file_save(tests.id('hub_a1'), current_date, jsonb_build_object(
  'kind', 'update_list', 'doc_no', '11549902', 'doc_date', current_date, 'hub_text', 'Hub A1',
  'counts', '{"parcels": 2}'::jsonb, 'parcel_ids', '[330000003, 330000004]'::jsonb, 'warnings', '[]'::jsonb, 'file_name', 'b.pdf'));
select tests.ok((public.route_parcel_areas_save(tests.id('f2'), '[{"id":330000003,"place_id":"00000000-0000-0000-0000-00000000a002"},
  {"id":330000004,"place_id":"00000000-0000-0000-0000-00000000a002"}]') ->> 'already_counted')::int = 1, 'the parcel in both PDFs is counted once');
select tests.ok((select sum((h->>'new')::int + (h->>'old')::int) = 4 from jsonb_array_elements(public.route_area_history(tests.id('hub_a1'), 30)) h), 'history: 4 unique parcels');
select tests.ok((select (h->>'old')::int = 1 from jsonb_array_elements(public.route_area_history(tests.id('hub_a1'), 30)) h where h->>'place_id' = '00000000-0000-0000-0000-00000000a001'), 'old kept apart from new');
select public.route_plan_file_remove(tests.id('f1'), 'wrong file');
select tests.ok((select sum((h->>'new')::int + (h->>'old')::int) = 1 from jsonb_array_elements(public.route_area_history(tests.id('hub_a1'), 30)) h), 'rolled-back file leaves the history');
select tests.ok((public.route_parcel_areas_save(tests.id('f2'), '[{"id":330000003,"place_id":"00000000-0000-0000-0000-00000000a002"},
  {"id":330000004,"place_id":"00000000-0000-0000-0000-00000000a002"}]') ->> 'already_counted')::int = 0, 'recovery: the live file takes over the rolled-back parcel');
select tests.ok((select sum((h->>'new')::int + (h->>'old')::int) = 2 from jsonb_array_elements(public.route_area_history(tests.id('hub_a1'), 30)) h), 'history after recovery: 2 parcels');
select tests.logout();
rollback;
