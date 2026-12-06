-- HK-04 per-kind approval (PR #326 test plan, items left unchecked) — STAGING, DEMO Hub, rolled back.
-- 3@ DEMO Hub manager · 4@ DEMO staff · 5@ DEMO rider (all hold a pickup_return duty on staging).
-- Pickup and return are two rows with their own status. public.hk4_decide_kind decides ONE side and must not touch the
-- other; public.hk4_decide is the legacy one-card action (migration 20261202210500) and decides both sides together.
-- The DO block ends by raising 'HK04_KIND_E2E …' with the results as JSON, so nothing is kept. Never run on Production.
do $e2e$
declare
  v_hub uuid; v_day date; u_mgr uuid; u_staff uuid; u_rider uuid; e_rider uuid;
  v_res jsonb := '[]'::jsonb; v_j jsonb; v_st text; v_p public.hk4_entries; v_r public.hk4_entries; i int; v_tok integer;
begin
  if current_database() <> 'postgres' or (select count(*) from public.hubs where code = 'DEMO-HUB') <> 1
     or exists (select 1 from public.hubs where code = 'DEMO-HUB' and name not ilike '%demo%') then
    raise exception 'not the staging DEMO database';
  end if;
  select id into v_hub from public.hubs where code = 'DEMO-HUB';
  select id into u_mgr   from auth.users where email = '3@xzm.com';
  select id into u_staff from auth.users where email = '4@xzm.com';
  select id into u_rider from auth.users where email = '5@xzm.com';
  select id into e_rider from public.employees where profile_id = u_rider;

  -- a recent open day on which the rider has both kinds approved and written by the rider (the state CI E2E leaves)
  for i in 0..2 loop
    v_day := private.wf_today() - i;
    exit when not coalesce((private.hk4_day_info(v_hub, v_day) ->> 'closed')::boolean, false)
      and (select count(*) from public.hk4_entries where employee_id = e_rider and work_date = v_day
             and status = 'approved' and written_by <> 'manager') = 2;
    v_day := null;
  end loop;
  if v_day is null then raise exception 'no open day with both rider rows approved'; end if;
  select * into v_p from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'pickup';
  select * into v_r from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'return';
  v_res := v_res || jsonb_build_object('step', '00 test day, both kinds approved', 'day', v_day,
    'pickup', jsonb_build_array(v_p.pickup_parcels, v_p.pickup_merchants), 'return', jsonb_build_array(v_r.return_parcels, v_r.return_merchants));

  -- 1. rider cannot decide own entry; 2. staff cannot decide another person's
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  begin perform public.hk4_decide_kind(v_p.id, v_p.revision, false, 'self check'); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '01 rider cannot decide own pickup', 'ok', v_st = '42501', 'got', v_st);
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  begin perform public.hk4_decide_kind(v_p.id, v_p.revision, false, 'staff check'); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '02 staff cannot decide another person', 'ok', v_st = '42501', 'got', v_st);

  -- 3. stale revision refused
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  begin perform public.hk4_decide_kind(v_p.id, v_p.revision + 5, false, 'stale check'); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '03 stale revision refused', 'ok', v_st = '40001', 'got', v_st);

  -- 4. manager sends back the PICKUP only; RETURN stays approved
  perform public.hk4_decide_kind(v_p.id, v_p.revision, false, 'pickup count wrong');
  perform set_config('role', 'postgres', true);
  select * into v_p from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'pickup';
  select * into v_r from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'return';
  v_res := v_res || jsonb_build_object('step', '04 pickup sent back, return still approved', 'ok',
    v_p.status = 'returned' and v_p.return_reason is not null and v_r.status = 'approved');

  -- 5. rider cannot change the approved return; 6. rider corrects the pickup
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  begin perform public.hk4_save_kind(v_hub, v_day, 'return', v_r.return_parcels + 1, greatest(v_r.return_merchants, 1), null, null, v_r.revision); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '05 approved return is read-only for the rider', 'ok', v_st <> 'allowed', 'got', v_st);
  perform public.hk4_save_kind(v_hub, v_day, 'pickup', v_p.pickup_parcels + 1, greatest(v_p.pickup_merchants, 1), null, null, v_p.revision);
  perform set_config('role', 'postgres', true);
  select * into v_p from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'pickup';
  select * into v_r from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'return';
  v_res := v_res || jsonb_build_object('step', '06 corrected pickup waits, return untouched', 'ok',
    v_p.status = 'submitted' and v_p.return_reason is null and v_r.status = 'approved' and v_p.return_parcels = 0 and v_r.pickup_parcels = 0);

  -- 7. manager approves the corrected pickup
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  perform public.hk4_decide_kind(v_p.id, v_p.revision, true, null);
  perform set_config('role', 'postgres', true);
  select * into v_p from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'pickup';
  v_res := v_res || jsonb_build_object('step', '07 corrected pickup approved; both sides approved', 'ok', v_p.status = 'approved' and v_r.status = 'approved');
  v_res := v_res || jsonb_build_object('step', '08 log keeps every step of the pickup', 'ok',
    (select count(*) from public.hk4_entry_log l where l.entry_id = v_p.id and l.revision > v_p.revision - 3) >= 3);

  -- 8b. the legacy one-card action (public.hk4_decide, used by today's Web/Android card) decides BOTH sides together;
  -- it takes the card's group revision token (migration 20261202210600)
  v_tok := private.hk4_group_revision(v_p.revision, v_r.revision);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  perform public.hk4_decide(v_p.id, v_tok, false, 'legacy one card');
  perform set_config('role', 'postgres', true);
  select * into v_p from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'pickup';
  select * into v_r from public.hk4_entries where employee_id = e_rider and work_date = v_day and kind = 'return';
  v_res := v_res || jsonb_build_object('step', '08b legacy hk4_decide sends back both sides (one-card contract)', 'ok',
    v_p.status = 'returned' and v_r.status = 'returned');

  -- 9. main register and manager day answer; 10. anonymous refused
  perform set_config('role', 'authenticated', true);
  v_j := public.hk4_range(v_hub, v_day, v_day);
  v_res := v_res || jsonb_build_object('step', '09 hk4_range answers with per-kind totals', 'ok',
    v_j ? 'totals' and (v_j::text like '%"pickup"%') and (v_j::text like '%"return"%'), 'totals', v_j -> 'totals');
  v_j := public.hk4_day(v_hub, v_day);
  v_res := v_res || jsonb_build_object('step', '10 hk4_day answers for the manager', 'ok', v_j is not null);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); perform set_config('role', 'anon', true);
  begin perform public.hk4_day(v_hub, v_day); v_st := 'allowed';
  exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '11 anon refused', 'ok', v_st = '42501', 'got', v_st);
  perform set_config('role', 'postgres', true);

  raise exception 'HK04_KIND_E2E % / % ok — %', (select count(*) from jsonb_array_elements(v_res) x where (x ->> 'ok')::boolean),
    (select count(*) from jsonb_array_elements(v_res) x where x ? 'ok'), v_res;
end $e2e$;
