-- HK-A02 release clearance — cross-hub and cross-zone permissions of the four writing roles on STAGING, after the A7 staff grant.
-- DEMO-HUB and DEMO-HUB-2 are in "DEMO Zone"; DEMO-HUB-3 is in "DEMO Security Zone". Read and write attempts only; ends with a
-- RAISE so the transaction is rolled back (nothing is written). Never run on Production.
do $x$
declare
  h1 uuid; h2 uuid; h3 uuid; d date; u_zonal uuid; u_mgr uuid; u_staff uuid; u_rider uuid; e2 uuid; e3 uuid; e_rider uuid;
  v_res jsonb := '[]'::jsonb; v text;
begin
  select id into h1 from public.hubs where code = 'DEMO-HUB'; select id into h2 from public.hubs where code = 'DEMO-HUB-2';
  select id into h3 from public.hubs where code = 'DEMO-HUB-3';
  if h1 is null or h2 is null or h3 is null then raise exception 'not the staging DEMO database'; end if;
  d := private.wf_today();
  select id into u_zonal from auth.users where email = '2@xzm.com'; select id into u_mgr from auth.users where email = '3@xzm.com';
  select id into u_staff from auth.users where email = '4@xzm.com'; select id into u_rider from auth.users where email = '5@xzm.com';
  select id into e2 from public.employees where hub_id = h2 and status = 'active' limit 1;
  select id into e3 from public.employees where hub_id = h3 and status = 'active' limit 1;
  select id into e_rider from public.employees where profile_id = u_rider;
  perform set_config('role', 'authenticated', true);

  -- STAFF and RIDER: own hub name only; nothing of another hub
  foreach v in array array['staff', 'rider'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', case v when 'staff' then u_staff else u_rider end, 'role', 'authenticated')::text, true);
    v_res := v_res || jsonb_build_object('step', v || ': sees only the own hub in the hub list', 'ok', (select array_agg(code::text) from public.hubs) = array['DEMO-HUB']::text[]);
    declare st text; begin
      begin perform public.hk4_save(h2, d, 1, 1, 0, 0); st := null; exception when others then st := sqlstate; end;
      v_res := v_res || jsonb_build_object('step', v || ': cannot write in another hub of the same zone', 'ok', st = '42501', 'got', st);
      begin perform public.hk4_save(h3, d, 1, 1, 0, 0); st := null; exception when others then st := sqlstate; end;
      v_res := v_res || jsonb_build_object('step', v || ': cannot write in a hub of another zone', 'ok', st = '42501', 'got', st);
      begin st := coalesce(public.hk4_my(h3, d) ->> 'assigned', 'false'); exception when others then st := sqlstate; end;
      v_res := v_res || jsonb_build_object('step', v || ': other-zone hub page gives nothing (refused or not assigned)', 'ok',
        st <> 'true', 'got', st);
      begin perform public.hk_register_months(h1, 'pickup_return'); st := null; exception when others then st := sqlstate; end;
      v_res := v_res || jsonb_build_object('step', v || ': cannot open the main register even of the own hub', 'ok', st = '42501', 'got', st);
    end;
  end loop;

  -- HUB MANAGER (DEMO-HUB): no other hub, same zone or not
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  declare st text; begin
    begin perform public.hk4_day(h2, d); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: cannot open another hub''s day (same zone)', 'ok', st = '42501', 'got', st);
    begin perform public.hk4_day(h3, d); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: cannot open another zone''s hub day', 'ok', st = '42501', 'got', st);
    begin perform public.hk4_save(h2, d, 1, 1, 0, 0, null, e2); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: cannot write for a person of another hub (same zone)', 'ok', st = '42501', 'got', st);
    begin perform public.hk4_save(h3, d, 1, 1, 0, 0, null, e3); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: cannot write for a person of another zone', 'ok', st = '42501', 'got', st);
    begin perform public.hk4_save(h1, d, 1, 1, 0, 0, null, e3); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: cannot write another hub''s person into the own hub', 'ok', st = '42501', 'got', st);
    begin perform public.hk4_duty_assign(h2, e2); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: cannot assign duty in another hub', 'ok', st = '42501', 'got', st);
    begin perform public.hk_register_day(h2, 'pickup_return', d); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: cannot read another hub''s main register', 'ok', st = '42501', 'got', st);
    begin perform public.hk_register_day(h1, 'pickup_return', d); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'manager: reads the own hub''s main register', 'ok', st is null, 'got', st);
  end;

  -- ZONAL MANAGER (DEMO Zone): both hubs of the own zone, nothing of the other zone
  perform set_config('request.jwt.claims', json_build_object('sub', u_zonal, 'role', 'authenticated')::text, true);
  declare st text; begin
    begin perform public.hk4_day(h1, d); perform public.hk4_day(h2, d); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'zonal: opens both hubs of the own zone', 'ok', st is null, 'got', st);
    begin perform public.hk4_day(h3, d); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'zonal: cannot open a hub of another zone', 'ok', st = '42501', 'got', st);
    begin perform public.hk4_save(h3, d, 1, 1, 0, 0, null, e3); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'zonal: cannot write in another zone', 'ok', st = '42501', 'got', st);
    begin perform public.hk4_reopen(h3, d - 5, 'x test', 2); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'zonal: cannot reopen a day of another zone', 'ok', st = '42501', 'got', st);
    begin perform public.hk_register_months(h3, 'pickup_return'); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'zonal: cannot read another zone''s main register', 'ok', st = '42501', 'got', st);
    begin perform public.hk_register_months(h2, 'pickup_return'); st := null; exception when others then st := sqlstate; end;
    v_res := v_res || jsonb_build_object('step', 'zonal: reads the main register of another hub in the own zone', 'ok', st is null, 'got', st);
  end;

  perform set_config('role', 'postgres', true);
  raise exception 'HK_A02_CROSS %', jsonb_build_object('today', d,
    'passed', (select count(*) from jsonb_array_elements(v_res) r where (r ->> 'ok')::boolean),
    'failed', (select count(*) from jsonb_array_elements(v_res) r where not coalesce((r ->> 'ok')::boolean, false)),
    'steps', v_res);
end
$x$;
