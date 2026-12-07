-- XZM TEAM — DEMO Pilot seed (separate pilot zone + hub). Re-runnable; existing modules only; no migration, no new role.
--
-- What it builds (all rows carry fixed ids made from 'xzm-demo-pilot/<key>', so a second run adds nothing):
--   zone  PILOT-DEMO  ·  hub PILOT-HUB (own GPS)  ·  8 pilot logins *@pilot.xzmteam.invalid (never the shared DEMO 1@..5@)
--   1. Rider      — route PILOT-R1 given to Pilot Rider 1; today's khata opened by the Pilot Hub Manager, whose part opens
--                   with one line for Pilot Rider 2 (the existing da_start_session / da_save_rider_line). Rider 1 can then
--                   send (da_rider_submit) and take back (da_rider_withdraw); the manager sees it on the sheet.
--   2. Driver/Helper — truck PILOT-V1 at PILOT-HUB, driver and helper assigned (vehicle_assignments); each sees it in fleet_mine.
--   3. Sorting    — sorting center PILOT-SC, sorter + loader on duty (sorting_staff), sorting route PILOT-SR1 → PILOT-HUB
--                   with PILOT-V1 and its driver, and today's sample load: 12 parcels / 2 bags sent to PILOT-HUB.
--                   Flow: sorter starts dispatch → driver arrives → Pilot Hub Manager receives → helper finishes.
--
-- Roles used are existing ones only: hub manager = `hub_manager` (or `manager` where that is the hub role), rider = `rider`,
-- everyone else = `staff`, all at PILOT-HUB scope. Nothing outside the pilot zone is written.
--
-- Target guard — set exactly one before running:
--   set xzm.pilot_env = 'local';     -- a throwaway local database (its name is not "postgres")
--   set xzm.pilot_env = 'staging';   -- the staging project (database "postgres" that has DEMO-HUB) — OWNER APPROVAL FIRST
-- Production has no DEMO-HUB and is named "postgres", so it fails both. Optional: set xzm.pilot_password = '…' (staging only)
-- to give the pilot logins a password; without it they have none.
do $seed$
declare
  env text := current_setting('xzm.pilot_env', true);
  pw  text := nullif(current_setting('xzm.pilot_password', true), '');
  v_org uuid; v_today date;
  z  uuid := md5('xzm-demo-pilot/zone')::uuid;
  h  uuid := md5('xzm-demo-pilot/hub')::uuid;
  sc uuid := md5('xzm-demo-pilot/sorting-center')::uuid;
  v1 uuid := md5('xzm-demo-pilot/vehicle')::uuid;
  rt uuid := md5('xzm-demo-pilot/hub-route')::uuid;
  sr uuid := md5('xzm-demo-pilot/sorting-route')::uuid;
  r_mgr uuid; r_rider uuid; r_staff uuid;
  p record; v_sess uuid; v_lines int; v_msg text; v_out jsonb := '{}'::jsonb;
begin
  -- ---------- 0. where are we ----------
  if env = 'local' then
    if current_database() = 'postgres' then raise exception 'pilot seed: "local" is only for a throwaway database, not "postgres"'; end if;
  elsif env = 'staging' then
    if current_database() <> 'postgres' or not exists (select 1 from public.hubs where code = 'DEMO-HUB') then
      raise exception 'pilot seed: this is not the staging project (no DEMO-HUB)';
    end if;
  else
    raise exception 'pilot seed: set xzm.pilot_env to local or staging first';
  end if;
  select id into v_org from public.organizations order by created_at limit 1;
  if v_org is null then raise exception 'pilot seed: no organization'; end if;
  v_today := private.da_today();

  select id into r_mgr from public.roles where code = 'hub_manager' and archived_at is null;
  if r_mgr is null then select id into r_mgr from public.roles where code = 'manager' and archived_at is null; end if;
  select id into r_rider from public.roles where code = 'rider' and archived_at is null;
  select id into r_staff from public.roles where code = 'staff' and archived_at is null;
  if r_mgr is null or r_rider is null or r_staff is null then raise exception 'pilot seed: hub manager / rider / staff role missing'; end if;

  -- ---------- 1. zone and hub ----------
  insert into public.zones (id, organization_id, code, name) values (z, v_org, 'PILOT-DEMO', 'Pilot DEMO Zone (test only)')
  on conflict (id) do nothing;
  insert into public.hubs (id, zone_id, code, name, latitude, longitude) values (h, z, 'PILOT-HUB', 'Pilot DEMO Hub (test only)', 24.4100, 88.9900)
  on conflict (id) do nothing;

  -- ---------- 2. pilot logins and their staff records ----------
  create temp table if not exists pilot_people (k text primary key, name text, code text, role uuid) on commit drop;
  truncate pilot_people;
  insert into pilot_people values
    ('manager', 'Pilot Hub Manager', '990701', r_mgr),
    ('rider1',  'Pilot Rider One',   '990702', r_rider),
    ('rider2',  'Pilot Rider Two',   '990703', r_rider),
    ('driver',  'Pilot Driver',      '990704', r_staff),
    ('helper',  'Pilot Helper',      '990705', r_staff),
    ('sorter',  'Pilot Sorter',      '990706', r_staff),
    ('loader',  'Pilot Loader',      '990707', r_staff);
  for p in select * from pilot_people loop
    insert into auth.users (id, email, raw_user_meta_data)
    values (md5('xzm-demo-pilot/user/' || p.k)::uuid, 'pilot-' || p.k || '@pilot.xzmteam.invalid', jsonb_build_object('full_name', p.name))
    on conflict (id) do nothing;
    insert into public.profiles (id, full_name) values (md5('xzm-demo-pilot/user/' || p.k)::uuid, p.name) on conflict (id) do nothing;
    insert into public.employees (id, employee_code, full_name, hub_id, zone_id, joining_date, status, status_since, profile_id)
    values (md5('xzm-demo-pilot/employee/' || p.k)::uuid, p.code, p.name, h, z, v_today - 30, 'active', v_today - 30,
            md5('xzm-demo-pilot/user/' || p.k)::uuid)
    on conflict (id) do nothing;
    insert into public.user_roles (user_id, role_id, scope_type, hub_id)
    select md5('xzm-demo-pilot/user/' || p.k)::uuid, p.role, 'hub', h
    where not exists (select 1 from public.user_roles ur where ur.user_id = md5('xzm-demo-pilot/user/' || p.k)::uuid
                        and ur.role_id = p.role and ur.hub_id = h and ur.revoked_at is null);
  end loop;
  -- staging only: a password and a confirmed email so the pilot logins can sign in (Supabase auth columns)
  if pw is not null and env = 'staging' then
    execute $q$update auth.users set encrypted_password = extensions.crypt($1, extensions.gen_salt('bf')),
                 email_confirmed_at = coalesce(email_confirmed_at, now()), aud = coalesce(aud, 'authenticated'), role = coalesce(role, 'authenticated')
               where email like 'pilot-%@pilot.xzmteam.invalid'$q$ using pw;
  end if;

  -- ---------- 3. Rider: route + today's open khata ----------
  insert into public.hub_routes (id, hub_id, zone_id, code, name, areas)
  values (rt, h, z, 'PILOT-R1', 'Pilot route 1', array['Pilot area'])
  on conflict (id) do nothing;
  insert into public.rider_routes (route_id, employee_id, hub_id, zone_id, effective_from)
  select rt, md5('xzm-demo-pilot/employee/rider1')::uuid, h, z, v_today - 30
  where not exists (select 1 from public.rider_routes where route_id = rt and employee_id = md5('xzm-demo-pilot/employee/rider1')::uuid
                      and effective_to is null);

  perform set_config('request.jwt.claims', json_build_object('sub', md5('xzm-demo-pilot/user/manager')::uuid, 'role', 'authenticated')::text, true);
  select id into v_sess from public.da_sessions where hub_id = h and account_date = v_today;
  begin
    if v_sess is null then v_sess := public.da_start_session(h); end if;
    select count(*) into v_lines from public.da_rider_lines where session_id = v_sess and removed_at is null
      and created_by = md5('xzm-demo-pilot/user/manager')::uuid;   -- manager lines carry no collector_user
    if v_lines = 0 then   -- the manager's part of the khata opens with their first line (for Pilot Rider Two)
      perform public.da_save_rider_line(v_sess, '990703', 1, 0, 100, 100, 0);
    end if;
    v_out := v_out || jsonb_build_object('khata', 'open', 'session', v_sess);
  exception when others then
    get stacked diagnostics v_msg = message_text;
    v_out := v_out || jsonb_build_object('khata', 'not opened: ' || v_msg);   -- e.g. before the hub's start time
  end;
  perform set_config('request.jwt.claims', '', true);

  -- ---------- 4. Driver / Helper: one truck, two people ----------
  insert into public.vehicles (id, code, name, kind, zone_id, hub_id) values (v1, 'PILOT-V1', 'Pilot truck', 'truck', z, h)
  on conflict (id) do nothing;
  insert into public.vehicle_assignments (vehicle_id, employee_id, zone_id, hub_id, role, reason, effective_from)
  select v1, md5('xzm-demo-pilot/employee/' || k)::uuid, z, h, k, 'DEMO pilot crew', v_today - 30
  from (values ('driver'), ('helper')) x(k)
  where not exists (select 1 from public.vehicle_assignments a where a.vehicle_id = v1
                      and a.employee_id = md5('xzm-demo-pilot/employee/' || x.k)::uuid and a.effective_to is null);

  -- ---------- 5. Sorting: center, duty, route, today's sample parcels ----------
  insert into public.sorting_centers (id, code, name, zone_id) values (sc, 'PILOT-SC', 'Pilot sorting center (test only)', z)
  on conflict (id) do nothing;
  insert into public.sorting_staff (center_id, zone_id, employee_id, role, effective_from)
  select sc, z, md5('xzm-demo-pilot/employee/' || k)::uuid, k, v_today - 30
  from (values ('sorter'), ('loader')) x(k)
  where not exists (select 1 from public.sorting_staff s where s.center_id = sc
                      and s.employee_id = md5('xzm-demo-pilot/employee/' || x.k)::uuid and s.effective_to is null);
  insert into public.sorting_routes (id, center_id, zone_id, code, name, vehicle_id, driver_id)
  values (sr, sc, z, 'PILOT-SR1', 'Pilot sorting route 1', v1, md5('xzm-demo-pilot/employee/driver')::uuid)
  on conflict (id) do nothing;
  insert into public.sorting_route_hubs (route_id, hub_id, zone_id, seq) values (sr, h, z, 1)
  on conflict (route_id, hub_id) do nothing;
  insert into public.sorting_handovers (id, center_id, zone_id, hub_id, route_id, work_date, direction, parcel_count, bag_count, status, note)
  values (md5('xzm-demo-pilot/handover/' || v_today)::uuid, sc, z, h, sr, v_today, 'sorting_to_hub', 12, 2, 'sent', 'DEMO pilot sample load')
  on conflict (id) do nothing;

  raise notice 'DEMO_PILOT_SEED ok %', v_out || jsonb_build_object(
    'env', env, 'day', v_today, 'zone', z, 'hub', h,
    'people', (select count(*) from public.employees where zone_id = z),
    'routes', (select count(*) from public.rider_routes where route_id = rt and effective_to is null),
    'crew', (select count(*) from public.vehicle_assignments where vehicle_id = v1 and effective_to is null),
    'sorting_staff', (select count(*) from public.sorting_staff where center_id = sc and effective_to is null),
    'loads_today', (select count(*) from public.sorting_handovers where route_id = sr and work_date = v_today));
end $seed$;
