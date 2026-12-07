-- XZM TEAM — DEMO Pilot acceptance: the three flows as the pilot logins, through the existing RPCs and RLS, plus isolation.
-- Run after scripts/demo-pilot/seed.sql, same guard (set xzm.pilot_env = 'local' | 'staging'). The flow's rows are KEPT
-- (they are pilot rows; scripts/demo-pilot/cleanup.sql removes them). It raises at the end if any check failed, which
-- also rolls the flow back. Runs once per day: today's khata and today's sample load are used.
do $acc$
declare
  env text := current_setting('xzm.pilot_env', true);
  h  uuid := md5('xzm-demo-pilot/hub')::uuid;
  v1 uuid := md5('xzm-demo-pilot/vehicle')::uuid;
  sr uuid := md5('xzm-demo-pilot/sorting-route')::uuid;
  u_mgr uuid := md5('xzm-demo-pilot/user/manager')::uuid;  u_r1 uuid := md5('xzm-demo-pilot/user/rider1')::uuid;
  u_r2 uuid := md5('xzm-demo-pilot/user/rider2')::uuid;    u_drv uuid := md5('xzm-demo-pilot/user/driver')::uuid;
  u_hlp uuid := md5('xzm-demo-pilot/user/helper')::uuid;   u_srt uuid := md5('xzm-demo-pilot/user/sorter')::uuid;
  u_ldr uuid := md5('xzm-demo-pilot/user/loader')::uuid;
  v_today date; v_sess uuid; l1 uuid; l2 uuid; v_trip uuid; v_ho uuid; v_j jsonb; v_st text; v_other uuid;
  r jsonb := '[]'::jsonb; n_fail int;
begin
  if env = 'local' then
    if current_database() = 'postgres' then raise exception 'pilot acceptance: "local" is only for a throwaway database'; end if;
  elsif env = 'staging' then
    if current_database() <> 'postgres' or not exists (select 1 from public.hubs where code = 'DEMO-HUB') then
      raise exception 'pilot acceptance: this is not the staging project (no DEMO-HUB)'; end if;
  else raise exception 'pilot acceptance: set xzm.pilot_env to local or staging first'; end if;
  v_today := private.da_today();
  select id into v_sess from public.da_sessions where hub_id = h and account_date = v_today;
  select id into v_ho from public.sorting_handovers where route_id = sr and work_date = v_today;
  if v_sess is null or v_ho is null then raise exception 'pilot acceptance: run seed.sql today first (khata %, load %)', v_sess, v_ho; end if;

  -- ===== 1. Rider =====
  perform set_config('request.jwt.claims', json_build_object('sub', u_r1, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  v_j := public.my_route_today();
  r := r || jsonb_build_object('step', 'R1 rider sees exactly the pilot route', 'ok',
    jsonb_array_length(v_j -> 'routes') = 1 and (v_j -> 'routes' -> 0 ->> 'code') = 'PILOT-R1');
  l1 := public.da_rider_submit(null, 1200, 6, 2);
  l2 := public.da_rider_submit(null, 300, 1, 0);
  v_j := public.da_rider_open_managers();
  r := r || jsonb_build_object('step', 'R2 rider sent two sample lines, both still changeable', 'ok',
    (select count(*) from jsonb_array_elements(v_j -> 'mine') x where (x ->> 'id')::uuid in (l1, l2) and (x ->> 'can_change')::boolean) = 2);
  perform public.da_rider_withdraw(l2, 'DEMO pilot: ভুল লাইন');
  r := r || jsonb_build_object('step', 'R3 rider took one line back', 'ok',
    not exists (select 1 from jsonb_array_elements(public.da_rider_open_managers() -> 'mine') x where (x ->> 'id')::uuid = l2));
  r := r || jsonb_build_object('step', 'R4 rider sees no khata or line of another hub', 'ok',
    not exists (select 1 from public.da_sessions where hub_id <> h)
    and not exists (select 1 from public.da_rider_lines x join public.da_sessions s on s.id = x.session_id where s.hub_id <> h));
  perform set_config('request.jwt.claims', json_build_object('sub', u_r2, 'role', 'authenticated')::text, true);
  begin perform public.da_rider_withdraw(l1); v_st := 'allowed'; exception when others then v_st := sqlstate; end;
  r := r || jsonb_build_object('step', 'R5 another rider cannot take my line back', 'ok', v_st = '42501', 'got', v_st);

  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  v_j := public.da_sheet(v_sess);
  r := r || jsonb_build_object('step', 'R6 hub manager sees the rider''s line on the sheet, not the withdrawn one', 'ok',
    v_j::text like '%' || l1::text || '%' and v_j::text not like '%' || l2::text || '%');
  r := r || jsonb_build_object('step', 'R7 hub manager sees no khata of another hub', 'ok',
    not exists (select 1 from public.da_sessions where hub_id <> h));

  -- ===== 2. Driver / Helper =====
  perform set_config('request.jwt.claims', json_build_object('sub', u_drv, 'role', 'authenticated')::text, true);
  v_j := public.fleet_mine();
  r := r || jsonb_build_object('step', 'F1 driver sees the pilot truck as own', 'ok',
    jsonb_array_length(v_j -> 'vehicles') = 1 and (v_j -> 'vehicles' -> 0 ->> 'id')::uuid = v1);
  perform set_config('request.jwt.claims', json_build_object('sub', u_hlp, 'role', 'authenticated')::text, true);
  v_j := public.fleet_mine();
  r := r || jsonb_build_object('step', 'F2 helper sees the same truck as own', 'ok',
    jsonb_array_length(v_j -> 'vehicles') = 1 and (v_j -> 'vehicles' -> 0 ->> 'id')::uuid = v1);
  perform set_config('request.jwt.claims', json_build_object('sub', u_r1, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'F3 a rider has no vehicle', 'ok', coalesce(jsonb_array_length(public.fleet_mine() -> 'vehicles'), 0) = 0);

  -- ===== 3. Sorting: dispatch → arrival → hub receipt → finish =====
  -- S0: before the start, the on-duty sorter and loader see their own route and today's load (the app's Start button);
  -- a driver or rider sees no sorting duty (sorting_my_routes, migration 20261207000100)
  perform set_config('request.jwt.claims', json_build_object('sub', u_ldr, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'S0a loader on duty sees own route PILOT-SR1 with 12 parcels / 2 bags', 'ok',
    public.sorting_my_routes(v_today) @> jsonb_build_array(jsonb_build_object('route_id', sr, 'my_role', 'loader', 'parcels', 12, 'bags', 2))
    and jsonb_array_length(public.sorting_my_routes(v_today)) = 1);
  perform set_config('request.jwt.claims', json_build_object('sub', u_drv, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'S0b driver and rider have no sorting duty', 'ok', public.sorting_my_routes(v_today) = '[]'::jsonb);
  perform set_config('request.jwt.claims', json_build_object('sub', u_r1, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'S0b driver and rider have no sorting duty', 'ok', public.sorting_my_routes(v_today) = '[]'::jsonb);
  perform set_config('request.jwt.claims', json_build_object('sub', u_srt, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'S0c sorter on duty sees own route before the start', 'ok',
    public.sorting_my_routes(v_today) @> jsonb_build_array(jsonb_build_object('route_id', sr, 'my_role', 'sorter', 'trip_id', null)));
  v_trip := public.sorting_dispatch_start(sr, v_today);
  r := r || jsonb_build_object('step', 'S1 sorter on duty starts today''s dispatch', 'ok',
    public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', v_trip)));
  perform set_config('request.jwt.claims', json_build_object('sub', u_ldr, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'S2 loader on duty sees the trip', 'ok',
    public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', v_trip)));
  perform set_config('request.jwt.claims', json_build_object('sub', u_drv, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'S3 driver sees 12 parcels / 2 bags for the pilot hub', 'ok',
    public.sorting_dispatch_board() @> jsonb_build_array(jsonb_build_object('id', v_trip, 'can_step', true,
      'stops', jsonb_build_array(jsonb_build_object('position', 1, 'parcels', 12, 'bags', 2)))));
  perform public.sorting_dispatch_step(v_trip, 1, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_hlp, 'role', 'authenticated')::text, true);
  begin perform public.sorting_dispatch_step(v_trip, 1, false); v_st := 'allowed'; exception when others then v_st := sqlstate; end;
  r := r || jsonb_build_object('step', 'S4 trip cannot finish before the hub receipt', 'ok', v_st <> 'allowed', 'got', v_st);
  perform set_config('request.jwt.claims', json_build_object('sub', u_r1, 'role', 'authenticated')::text, true);
  begin perform public.sorting_receive_with_location(v_ho, 12, 0, 0, 0, 'rider try', 24.41, 88.99, 10, 'wifi', null); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  r := r || jsonb_build_object('step', 'S5 a rider cannot receive the load', 'ok', v_st = '42501', 'got', v_st);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  perform public.sorting_receive_with_location(v_ho, 12, 0, 0, 0, 'DEMO pilot receipt', 24.41, 88.99, 10, 'wifi', null);
  perform set_config('role', 'postgres', true);
  r := r || jsonb_build_object('step', 'S6 hub manager received all 12 parcels at the hub', 'ok',
    (select status = 'received' and received_count = 12 from public.sorting_handovers where id = v_ho));
  perform set_config('request.jwt.claims', json_build_object('sub', u_hlp, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  perform public.sorting_dispatch_step(v_trip, 1, false);
  r := r || jsonb_build_object('step', 'S7 helper finishes the trip after the receipt', 'ok',
    (select t ->> 'completed_at' is not null from jsonb_array_elements(public.sorting_dispatch_board()) t where (t ->> 'id')::uuid = v_trip));
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  r := r || jsonb_build_object('step', 'S8 pilot hub manager sees no load of another hub', 'ok',
    not exists (select 1 from public.sorting_handovers where hub_id <> h));

  -- ===== 4. the other way round: a hub manager elsewhere sees nothing of the pilot =====
  perform set_config('role', 'postgres', true);
  select ur.user_id into v_other from public.user_roles ur join public.roles ro on ro.id = ur.role_id
   where ro.code in ('hub_manager', 'manager') and ur.hub_id is not null and ur.hub_id <> h and ur.revoked_at is null limit 1;
  if v_other is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
    r := r || jsonb_build_object('step', 'X1 another hub''s manager sees no pilot khata, line, load or vehicle', 'ok',
      not exists (select 1 from public.da_sessions where hub_id = h)
      and not exists (select 1 from public.da_rider_lines where session_id = v_sess)
      and not exists (select 1 from public.sorting_handovers where hub_id = h)
      and not exists (select 1 from public.vehicles where id = v1));
    begin perform public.da_sheet(v_sess); v_st := 'allowed'; exception when others then v_st := sqlstate; end;
    r := r || jsonb_build_object('step', 'X2 another hub''s manager cannot open the pilot sheet', 'ok', v_st <> 'allowed', 'got', v_st);
  end if;
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); perform set_config('role', 'anon', true);
  begin perform public.sorting_dispatch_board(); v_st := 'allowed'; exception when others then v_st := sqlstate; end;
  r := r || jsonb_build_object('step', 'X3 anonymous refused', 'ok', v_st = '42501', 'got', v_st);
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true);

  select count(*) into n_fail from jsonb_array_elements(r) x where not coalesce((x ->> 'ok')::boolean, false);
  if n_fail > 0 then raise exception 'DEMO_PILOT_ACCEPTANCE % failed — %', n_fail, r; end if;
  raise notice 'DEMO_PILOT_ACCEPTANCE % / % ok — %', jsonb_array_length(r), jsonb_array_length(r), r;
end $acc$;
