-- DE-01 Final Employee Assignment & Access — regression: a Data Entry member's
-- `data_entry_shift_mine` access tracks their team membership. Add → the DE
-- staff's own-panel RPC sees the hub; remove → it stops seeing the hub; re-add
-- → it sees the hub again. The existing DE-UI-02 test asserts on the team and
-- target snapshots (zonal-side views), which does not prove the staff's own
-- panel actually loses the DE card. This one closes that gap end to end.
--
-- Rolled back at the end — the whole test touches nothing outside its own
-- isolated DEMO hub.

begin;

-- Pin shift clock to a known evening moment so shift_mine returns a hub row.
set local time zone 'Asia/Dhaka';
create or replace function private.data_entry_shift_now() returns timestamptz
language sql stable set search_path = '' as $clock$
  select (current_date + time '21:00') at time zone 'Asia/Dhaka'
$clock$;

select tests.fixture();
select tests.hr_fixture();

-- One DE auth user + active employee in zone_a / hub_a1, so tests.login(user)
-- carries a real jwt.sub that public.data_entry_shift_mine() can resolve.
-- The shift_mine RPC joins the active member on `e.zone_id = m.zone_id`, so the
-- employee row needs zone_id pinned to hub_a1's zone (active_employee leaves it null).
insert into tests.ids values
  ('de01_user', tests.make_user('de01.staff@test.local', 'DE-01 Staff')),
  ('de01_emp',  tests.active_employee('DE-01 Staff', 'DE01', tests.id('hub_a1'), '01711000801', '8010101010',
                                      15000, tests.id('de01_user')));
update public.employees set zone_id = tests.id('zone_a') where id = tests.id('de01_emp');

-- Zonal turns the hub on and adds the DE member.
select tests.login(tests.id('zonal_a'));
select public.data_entry_target_save(tests.id('hub_a1'), current_date, null, 'hub', '{"enabled":true}');
insert into tests.ids select 'de01_member', public.data_entry_team_save(
  tests.id('zone_a'), tests.id('de01_emp'), tests.id('hub_a1'), '{}'::uuid[], true, null);
select tests.logout();

-- An earlier reviewed report for the member — must survive remove + re-add.
insert into private.data_entry_shift_reports(hub_id, work_date, member_id, slot, attempted, merchants, entry_minutes, note, correct, reviewed_at)
values (tests.id('hub_a1'), current_date - 1, tests.id('de01_member'), 1, 25, 1, 20, 'DE-01 old report', 24, now());

-- === BEFORE REMOVE ========================================================
-- Diagnose first: we need target_snapshot to list the member so my_member()
-- can resolve, and the DE staff's own profile row must be active. Log both
-- so a future CI failure is traceable from the log alone.
do $diag$ begin
  raise notice 'de01 profile row: %', (select row_to_json(p) from public.profiles p where p.id = tests.id('de01_user'));
  raise notice 'de01 employee row: %', (select row_to_json(e) from public.employees e where e.id = tests.id('de01_emp'));
  raise notice 'de01 team member row: %', (select row_to_json(m) from public.data_entry_team_members m where m.id = tests.id('de01_member'));
  raise notice 'target_team(hub_a1): %', (select array_agg(t) from private.data_entry_target_team(tests.id('hub_a1')) t);
end $diag$;
select tests.login(tests.id('de01_user'));
do $diag$ begin
  raise notice 'auth.uid() after login: %', auth.uid();
  raise notice 'my_member(hub_a1) as de01: %', private.data_entry_my_member(tests.id('hub_a1'));
  raise notice 'shift_mine() as de01: %', (public.data_entry_shift_mine())::text;
end $diag$;
select tests.ok(
  jsonb_array_length((public.data_entry_shift_mine())->'hubs') = 1
    and ((public.data_entry_shift_mine())->'hubs'->0->>'id')::uuid = tests.id('hub_a1'),
  'staff own panel sees their primary hub while assignment is active');
select tests.logout();

-- === REMOVE (zonal) =======================================================
select tests.login(tests.id('zonal_a'));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('de01_emp'), tests.id('hub_a1'), '{}'::uuid[], false,
  (select (m->>'revision')::int from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m
     where m->>'id' = tests.id('de01_member')::text));
select tests.logout();

-- === AFTER REMOVE — access must be revoked from the staff's own panel =====
select tests.login(tests.id('de01_user'));
select tests.ok(
  jsonb_array_length((public.data_entry_shift_mine())->'hubs') = 0,
  'removing DE duty hides the hub from the staff own panel (access revoked)');
select tests.ok(
  jsonb_array_length((public.data_entry_shift_mine())->'heads') = 0,
  'removing DE duty hides any head entry from the same staff panel');
select tests.logout();

-- Employee + attendance + reports untouched by the remove.
select tests.ok((select status = 'active' and archived_at is null from public.employees where id = tests.id('de01_emp')),
  'removed DE member keeps an active employee profile');
select tests.ok(
  (select count(*) = 1 and bool_and(correct = 24)
     from private.data_entry_shift_reports where member_id = tests.id('de01_member')),
  'the removed member''s past reviewed report is preserved');

-- === RE-ADD ===============================================================
select tests.login(tests.id('zonal_a'));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('de01_emp'), tests.id('hub_a1'), '{}'::uuid[], true,
  (select (m->>'revision')::int from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m
     where m->>'id' = tests.id('de01_member')::text));
select tests.logout();

select tests.login(tests.id('de01_user'));
select tests.ok(
  jsonb_array_length((public.data_entry_shift_mine())->'hubs') = 1
    and ((public.data_entry_shift_mine())->'hubs'->0->>'id')::uuid = tests.id('hub_a1'),
  're-adding restores the staff own panel access to the primary hub');
select tests.logout();

-- One active member, no duplicate rows — the re-add resumed the same team record.
select tests.ok(
  (select count(*) = 1 from public.data_entry_team_members
     where employee_id = tests.id('de01_emp') and zone_id = tests.id('zone_a')),
  're-adding does not create a duplicate team member row');

-- === WRONG-ASSIGNMENT CORRECTION — switch primary hub in-place ============
select tests.login(tests.id('zonal_a'));
select public.data_entry_team_save(tests.id('zone_a'), tests.id('de01_emp'), tests.id('hub_a2'), '{}'::uuid[], true,
  (select (m->>'revision')::int from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m
     where m->>'id' = tests.id('de01_member')::text));
select tests.logout();

select tests.login(tests.id('de01_user'));
-- After correction the own-panel sees hub_a2 (and not hub_a1) when hub_a2 is on.
select tests.login(tests.id('zonal_a'));
select public.data_entry_target_save(tests.id('hub_a2'), current_date, null, 'hub', '{"enabled":true}');
select tests.logout();
select tests.login(tests.id('de01_user'));
select tests.ok(
  (select bool_or((hub->>'id')::uuid = tests.id('hub_a2'))
     from jsonb_array_elements((public.data_entry_shift_mine())->'hubs') hub),
  'correcting the primary hub updates the staff own panel');
select tests.ok(
  not (select coalesce(bool_or((hub->>'id')::uuid = tests.id('hub_a1')), false)
         from jsonb_array_elements((public.data_entry_shift_mine())->'hubs') hub),
  'the previous primary hub is no longer shown after a correction');
select tests.logout();

-- === SHIFT_MINE + TEAM_SNAPSHOT are now in lock-step ======================
select tests.ok(
  (select (m->>'is_active')::boolean and (m->>'primary_hub_id')::uuid = tests.id('hub_a2')
     from jsonb_array_elements(public.data_entry_team_snapshot(tests.id('zone_a'))->'members') m
     where m->>'id' = tests.id('de01_member')::text),
  'zonal team snapshot agrees: member is active on hub_a2');

rollback;
