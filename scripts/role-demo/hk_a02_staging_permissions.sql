-- TASK-08 — HK-A02 supplement to hk_a02_staging_e2e.sql: monthly register + what each of the five DEMO roles may and may not do.
-- Same pattern: one DO block that ends by raising 'HK_A02_PERM …' with the results, so everything is rolled back. Staging only.
-- Result on staging mbpjvqeizwjjsvnbjerb, 2026-12-01: 26 passed, 0 failed (see docs/project-control/TEST_REPORT.md, TASK-08).
do $p$
declare
  v_hub uuid; v_other uuid; v_today date; u_super uuid; u_zonal uuid; u_mgr uuid; u_staff uuid; u_rider uuid;
  e_rider uuid; e_staff uuid; e_mgr uuid; v_res jsonb := '[]'::jsonb; v_j jsonb; v_st text; v_id uuid; v_n bigint;
begin
  if (select count(*) from public.hubs where code = 'DEMO-HUB') <> 1 then raise exception 'not staging'; end if;
  select id into v_hub from public.hubs where code = 'DEMO-HUB';
  select id into v_other from public.hubs where code = 'DEMO-HUB-3';
  select id into u_super from auth.users where email = '1@xzm.com'; select id into u_zonal from auth.users where email = '2@xzm.com';
  select id into u_mgr from auth.users where email = '3@xzm.com';   select id into u_staff from auth.users where email = '4@xzm.com';
  select id into u_rider from auth.users where email = '5@xzm.com';
  select id into e_rider from public.employees where profile_id = u_rider; select id into e_staff from public.employees where profile_id = u_staff;
  select id into e_mgr from public.employees where profile_id = u_mgr;
  v_today := private.wf_today();

  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  perform public.hk4_duty_assign(v_hub, e_rider); perform public.hk4_duty_assign(v_hub, e_staff); perform public.hk4_duty_assign(v_hub, e_mgr);
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true);
  v_j := public.hk4_save(v_hub, v_today, 5, 2, 1, 1); v_id := (v_j ->> 'id')::uuid;

  -- RIDER
  begin perform public.hk4_decide(v_id, 1, true); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P01 rider cannot approve (even own entry)', 'ok', v_st = '42501', 'got', v_st);
  v_j := public.hk4_my(v_hub);
  v_res := v_res || jsonb_build_object('step', 'P02 rider sees own entry status (waiting)', 'ok', v_j::text ~ 'submitted');
  begin perform public.hk4_save(v_hub, v_today, 1, 1, 0, 0, null, e_staff); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P03 rider cannot write for the staff', 'ok', v_st = '42501', 'got', v_st);
  begin perform public.hub_register_switch_set('pickup_return', false); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P04 rider cannot use the global switch', 'ok', v_st is not null, 'got', v_st);

  -- STAFF
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  begin perform public.hk4_decide(v_id, 1, true); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P05 staff cannot approve the rider', 'ok', v_st = '42501', 'got', v_st);
  begin perform public.hk_register_months(v_hub, 'pickup_return'); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P06 staff cannot open the hub main register (monthly)', 'ok', v_st = '42501', 'got', v_st);
  begin perform public.hk4_reopen(v_hub, v_today - 5, 'x', 2); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P07 staff cannot reopen a closed day', 'ok', v_st = '42501', 'got', v_st);

  -- HUB MANAGER
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  v_j := public.hk4_decide(v_id, 1, true);
  v_res := v_res || jsonb_build_object('step', 'P08 manager approves the rider', 'ok', v_j ->> 'status' = 'approved');
  v_j := public.hk4_save(v_hub, v_today, 4, 2, 0, 0); v_id := (v_j ->> 'id')::uuid;
  v_res := v_res || jsonb_build_object('step', 'P09 manager own entry waits for review (not self-approved)', 'ok', v_j ->> 'status' = 'submitted', 'got', v_j ->> 'status');
  begin perform public.hk4_decide(v_id, 1, true); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P10 manager cannot approve own entry', 'ok', v_st = '42501', 'got', v_st);
  begin perform public.wf_pending_manager_save(v_hub, e_mgr, v_today, null, 5, 'own'); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P11 manager cannot enter/approve own pending count', 'ok', v_st = '42501', 'got', v_st);
  begin perform public.hk4_save(v_other, v_today, 1, 1, 0, 0, null, e_rider); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P12 manager cannot write in another hub', 'ok', v_st = '42501', 'got', v_st);
  begin perform public.hk4_reopen(v_hub, v_today - 5, 'x', 2); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P13 manager cannot reopen a closed day (zonal only)', 'ok', v_st = '42501', 'got', v_st);
  begin perform public.hub_register_switch_set('pickup_return', false); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P14 manager cannot use the global switch', 'ok', v_st is not null, 'got', v_st);
  v_j := public.hk_register_months(v_hub, 'pickup_return');
  v_res := v_res || jsonb_build_object('step', 'P15 manager monthly register: this month listed with day counts', 'ok',
    exists (select 1 from jsonb_array_elements(v_j) m where (m ->> 'month')::date = date_trunc('month', v_today)::date and (m ->> 'days')::int >= 1 and m ? 'missing_days'));
  v_j := public.hk_register_overview(v_hub);
  v_res := v_res || jsonb_build_object('step', 'P16 manager sees the five books in the main register', 'ok', jsonb_array_length(v_j) = 5);

  -- ZONAL MANAGER
  perform set_config('request.jwt.claims', json_build_object('sub', u_zonal, 'role', 'authenticated')::text, true);
  v_j := public.hk4_decide(v_id, 1, true);
  v_res := v_res || jsonb_build_object('step', 'P17 zonal approves the manager''s own entry', 'ok', v_j ->> 'status' = 'approved');
  v_j := public.hk4_save(v_hub, v_today, 6, 3, 0, 0, 'জোনাল সংশোধন', e_mgr, 2);
  perform set_config('role', 'postgres', true);
  v_n := (select count(*) from public.hk4_entries where employee_id = e_mgr and work_date = v_today);
  perform set_config('role', 'authenticated', true);
  v_res := v_res || jsonb_build_object('step', 'P18 zonal corrects it; revision 3, still one row', 'ok', (v_j ->> 'revision')::int = 3 and v_n = 1);
  v_j := public.hk4_entry_history(v_id);
  v_res := v_res || jsonb_build_object('step', 'P19 correction history kept with reason', 'ok', jsonb_array_length(v_j) >= 3 and v_j::text ~ 'জোনাল সংশোধন');
  v_j := public.hk_register_day(v_hub, 'pickup_return', v_today);
  v_res := v_res || jsonb_build_object('step', 'P20 zonal daily register: 5 + 6 approved parcels, not final', 'ok',
    (v_j -> 'figures' ->> 'pickup_parcels')::int = 11 and v_j ->> 'state' <> 'final', 'state', v_j ->> 'state', 'missing', v_j -> 'figures' -> 'missing');
  v_j := public.hk_register_months(v_hub, 'pickup_return');
  v_res := v_res || jsonb_build_object('step', 'P21 zonal monthly register opens', 'ok', jsonb_array_length(v_j) >= 1);
  begin perform public.hub_register_switch_set('pickup_return', false); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P22 zonal cannot use the global switch', 'ok', v_st is not null, 'got', v_st);

  -- SUPER ADMIN
  perform set_config('request.jwt.claims', json_build_object('sub', u_super, 'role', 'authenticated')::text, true);
  perform public.hub_register_switch_set('pickup_return', false);
  v_res := v_res || jsonb_build_object('step', 'P23 super admin switches pickup off', 'ok', (public.hub_register_switches() ->> 'pickup_return')::boolean = false);
  begin update public.hk4_entries set pickup_parcels = 99 where id = v_id; v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P24 switched off: direct table UPDATE (API path) refused', 'ok', v_st in ('55000', '42501'), 'got', v_st);
  perform set_config('role', 'postgres', true);
  begin update public.hk4_entries set pickup_parcels = 99 where id = v_id; v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', 'P25 switched off: even the table owner write is refused (DB guard)', 'ok', v_st = '55000', 'got', v_st);
  v_res := v_res || jsonb_build_object('step', 'P26 audit log: every write and decision in hk4_entry_log', 'ok',
    (select count(*) from public.hk4_entry_log l join public.hk4_entries x on x.id = l.entry_id where x.hub_id = v_hub and x.work_date = v_today) >= 5);

  raise exception 'HK_A02_PERM %', jsonb_build_object('today', v_today,
    'passed', (select count(*) from jsonb_array_elements(v_res) r where (r ->> 'ok')::boolean),
    'failed', (select count(*) from jsonb_array_elements(v_res) r where not coalesce((r ->> 'ok')::boolean, false)),
    'steps', v_res);
end
$p$;
