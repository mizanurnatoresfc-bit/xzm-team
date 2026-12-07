-- Employee = User (#343/#346) — STAGING dry run of the production role gap, rolled back.
-- Production (read-only, 2026-12-07): 18 "Commission Rider" logins without `rider` (17 hold only staff, 1 holds manager)
-- and 20 "Sorting + Loader" logins without `loader` (staff only). Staging has neither post nor the `loader` role, so this
-- block builds the same shape on the DEMO Hub inside ONE transaction: the two posts, a `loader` role with no permission
-- (as on production), 18 + 20 logins that hold only `staff`. Then, as the DEMO Super Admin (1@):
--   gaps report → per-login dry run (each grant in a sub-transaction that is undone, like #346's p_apply=false)
--   → apply (#343 rbac_designation_role_sync) → gaps = 0, staff kept, second run is a no-op.
-- Also: what a Hub Manager (3@) and a rider (5@) may do. Ends with a raise, so nothing is kept. Never run on Production.
do $dry$
declare
  v_hub uuid; v_zone uuid; u_super uuid; u_mgr uuid; u_rider uuid;
  r_rider uuid; r_loader uuid; r_staff uuid; p_cr uuid; p_sl uuid;
  v_res jsonb := '[]'::jsonb; g record; v_u uuid; v_e uuid; i int; v_st text; v_msg text;
  n_would int := 0; n_refused int := 0; n_gaps int; n_applied int := 0; reasons jsonb := '{}'::jsonb;
begin
  if current_database() <> 'postgres' or (select count(*) from public.hubs where code = 'DEMO-HUB') <> 1 then
    raise exception 'not the staging DEMO database';
  end if;
  select id, zone_id into v_hub, v_zone from public.hubs where code = 'DEMO-HUB';
  select id into u_super from auth.users where email = '1@xzm.com';
  select id into u_mgr   from auth.users where email = '3@xzm.com';
  select id into u_rider from auth.users where email = '5@xzm.com';
  select id into r_rider from public.roles where code = 'rider';
  select id into r_staff from public.roles where code = 'staff';
  select id into r_loader from public.roles where code = 'loader';
  if r_loader is null then
    insert into public.roles (code, name) values ('loader', 'Loader') returning id into r_loader;
  end if;
  insert into public.positions (code, name, default_role_id) values ('DRY_CR', 'Commission Rider', r_rider) returning id into p_cr;
  insert into public.positions (code, name, default_role_id) values ('DRY_SL', 'Sorting + Loader', r_loader) returning id into p_sl;

  -- 38 logins holding only `staff` (granted through the normal admin path as the Super Admin)
  perform set_config('request.jwt.claims', json_build_object('sub', u_super, 'role', 'authenticated')::text, true);
  for i in 1..38 loop
    insert into auth.users (id, email, raw_user_meta_data)
    values (gen_random_uuid(), format('dry-role-%s@staging.invalid', i), jsonb_build_object('full_name', format('DRY %s', i)))
    returning id into v_u;
    insert into public.profiles (id) values (v_u) on conflict (id) do nothing;
    insert into public.employees (employee_code, full_name, hub_id, zone_id, position_id, joining_date, status, status_since, profile_id)
    values ((990000 + i)::text, format('DRY %s %s', case when i <= 18 then 'Rider' else 'Loader' end, i), v_hub, v_zone,
            case when i <= 18 then p_cr else p_sl end, current_date - 30, 'active', current_date - 30, v_u);
    perform set_config('role', 'authenticated', true);
    perform public.user_admin_assign_role(v_u, r_staff, 'hub', null, v_hub, null);
    perform set_config('role', 'postgres', true);
  end loop;

  -- 1. the report as the Super Admin
  perform set_config('role', 'authenticated', true);
  select count(*) into n_gaps from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %';
  v_res := v_res || jsonb_build_object('step', '01 super admin sees 38 gaps (18 rider + 20 loader)', 'ok', n_gaps = 38,
    'rider', (select count(*) from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %' and x.expected_role_code = 'rider'),
    'loader', (select count(*) from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %' and x.expected_role_code = 'loader'));

  -- 2. dry run: each grant inside a sub-transaction that is always undone
  for g in select * from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %' loop
    begin
      perform public.rbac_designation_role_sync(g.employee_id);
      raise exception 'DRY_RUN_UNDO' using errcode = 'P0002';
    exception when others then
      if sqlerrm = 'DRY_RUN_UNDO' then n_would := n_would + 1;
      else n_refused := n_refused + 1; reasons := reasons || jsonb_build_object(sqlstate, sqlerrm); end if;
    end;
  end loop;
  select count(*) into n_gaps from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %';
  v_res := v_res || jsonb_build_object('step', '02 dry run: 38 would_grant, 0 refused, nothing kept', 'ok',
    n_would = 38 and n_refused = 0 and n_gaps = 38, 'would', n_would, 'refused', n_refused, 'reasons', reasons);

  -- 3. Hub Manager and rider may not grant (escalation / permission checks)
  perform set_config('role', 'postgres', true);
  select e.id into v_e from public.employees e where e.full_name = 'DRY Rider 1';
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  begin perform public.rbac_designation_role_sync(v_e); v_st := 'allowed';
  exception when others then v_st := sqlstate; v_msg := sqlerrm; end;
  v_res := v_res || jsonb_build_object('step', '03 hub manager grant of rider (informational)', 'ok', true, 'got', v_st, 'msg', v_msg,
    'manager_sees_gaps', (select count(*) from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %'));
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true);
  begin perform public.rbac_designation_role_sync(v_e); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '04 rider cannot grant and sees no gaps', 'ok', v_st = '42501'
    and (select count(*) from public.rbac_designation_role_gaps(v_hub)) = 0, 'got', v_st);

  -- 5. apply as the Super Admin
  perform set_config('request.jwt.claims', json_build_object('sub', u_super, 'role', 'authenticated')::text, true);
  for g in select * from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %' loop
    if public.rbac_designation_role_sync(g.employee_id) is not null then n_applied := n_applied + 1; end if;
  end loop;
  select count(*) into n_gaps from public.rbac_designation_role_gaps(v_hub) x where x.full_name like 'DRY %';
  v_res := v_res || jsonb_build_object('step', '05 apply: 38 grants, 0 gaps left', 'ok', n_applied = 38 and n_gaps = 0, 'applied', n_applied);
  perform set_config('role', 'postgres', true);
  v_res := v_res || jsonb_build_object('step', '06 add-only: every DRY login still holds staff', 'ok',
    (select count(*) from public.employees e join public.user_roles ur on ur.user_id = e.profile_id and ur.role_id = r_staff and ur.revoked_at is null
      where e.full_name like 'DRY %') = 38);
  v_res := v_res || jsonb_build_object('step', '07 grants are at the DEMO hub scope only', 'ok',
    (select count(*) from public.employees e join public.user_roles ur on ur.user_id = e.profile_id and ur.role_id in (r_rider, r_loader)
      and ur.revoked_at is null where e.full_name like 'DRY %' and ur.hub_id = v_hub) = 38);
  perform set_config('role', 'authenticated', true);
  v_res := v_res || jsonb_build_object('step', '08 second run is a no-op', 'ok',
    public.rbac_designation_role_sync(v_e) is null);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); perform set_config('role', 'anon', true);
  begin perform public.rbac_designation_role_gaps(null); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '09 anon refused', 'ok', v_st = '42501', 'got', v_st);
  perform set_config('role', 'postgres', true);

  raise exception 'ROLE_SYNC_DRY_RUN % / % ok — %', (select count(*) from jsonb_array_elements(v_res) x where (x ->> 'ok')::boolean),
    (select count(*) from jsonb_array_elements(v_res) x where x ? 'ok'), v_res;
end $dry$;
