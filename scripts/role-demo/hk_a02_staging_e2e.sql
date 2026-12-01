-- HK-A02 — DEMO Hub end-to-end check on STAGING (database level, the real DEMO logins' identities).
-- Everything runs inside one DO block that ends by raising 'HK_A02_E2E …' with the results, so the whole transaction is rolled
-- back: no entry, duty, switch or count is left behind. Never run this on Production.
do $e2e$
declare
  v_hub uuid; v_hub_other uuid; v_today date;
  u_super uuid; u_zonal uuid; u_mgr uuid; u_staff uuid; u_rider uuid;
  e_rider uuid; e_staff uuid;
  v_res jsonb := '[]'::jsonb; v_j jsonb; v_st text; v_id uuid; v_n bigint;
  pre_drafts bigint; pre_waiting bigint; pre_lines bigint;
begin
  if current_database() <> 'postgres' or (select count(*) from public.hubs where code = 'DEMO-HUB') <> 1 then
    raise exception 'not the staging DEMO database';
  end if;
  select id into v_hub from public.hubs where code = 'DEMO-HUB';
  select id into v_hub_other from public.hubs where code = 'DEMO-HUB-3';
  select id into u_super from auth.users where email = '1@xzm.com';
  select id into u_zonal from auth.users where email = '2@xzm.com';
  select id into u_mgr   from auth.users where email = '3@xzm.com';
  select id into u_staff from auth.users where email = '4@xzm.com';
  select id into u_rider from auth.users where email = '5@xzm.com';
  select id into e_rider from public.employees where profile_id = u_rider;
  select id into e_staff from public.employees where profile_id = u_staff;
  v_today := private.wf_today();
  select count(*) filter (where status = 'draft'), (select count(*) from public.attendance_self_marks where status = 'waiting'),
         (select count(*) from public.att_day_lines) into pre_drafts, pre_waiting, pre_lines from public.att_day_sheets;

  -- ---- helpers (inline): become a user / back to the owner
  -- login: perform set_config('request.jwt.claims', json_build_object('sub', <uid>, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);

  -- 1. the hub manager assigns the pickup duty to the DEMO rider and the DEMO staff
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  perform public.hk4_duty_assign(v_hub, e_rider); perform public.hk4_duty_assign(v_hub, e_staff);
  v_j := public.hk4_staff(v_hub);
  v_res := v_res || jsonb_build_object('step', '01 manager assigns pickup duty to rider + staff', 'ok', jsonb_array_length(v_j -> 'assigned') >= 2);

  -- 2. the rider and the staff write; empty is refused
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true);
  begin perform public.hk4_save(v_hub, v_today, null, 1, 1, 1); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '02 an empty box is refused (not zero)', 'ok', v_st = '22023');
  v_j := public.hk4_save(v_hub, v_today, 5, 2, 1, 1);
  v_res := v_res || jsonb_build_object('step', '03 rider writes own four numbers', 'ok', v_j ->> 'status' = 'submitted');
  begin perform public.hk4_save(v_hub, v_today, 6, 2, 1, 1); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '04 a second write without the revision is refused (no duplicate)', 'ok', v_st = '40001');
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  v_j := public.hk4_save(v_hub, v_today, 3, 1, 0, 0);
  v_res := v_res || jsonb_build_object('step', '05 staff writes', 'ok', v_j ->> 'status' = 'submitted');

  -- 3. the manager approves one, sends the other back; staff corrects; manager approves again
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  perform set_config('role', 'postgres', true);
  select id into v_id from public.hk4_entries where employee_id = e_rider and work_date = v_today;
  perform set_config('role', 'authenticated', true);
  v_j := public.hk4_decide(v_id, 1, true);
  v_res := v_res || jsonb_build_object('step', '06 manager approves the rider', 'ok', v_j ->> 'status' = 'approved');
  perform set_config('role', 'postgres', true);
  select id into v_id from public.hk4_entries where employee_id = e_staff and work_date = v_today;
  perform set_config('role', 'authenticated', true);
  v_j := public.hk4_decide(v_id, 1, false, 'রিটার্ন সংখ্যা মেলেনি');
  v_res := v_res || jsonb_build_object('step', '07 manager sends the staff entry back with a reason', 'ok', v_j ->> 'status' = 'returned');
  v_j := public.hk_register_day(v_hub, 'pickup_return', v_today);
  v_res := v_res || jsonb_build_object('step', '08 archive: HK-04 source, only the approved 5 parcels, day "review"', 'ok',
    v_j -> 'extra' ->> 'source' = 'hk4' and (v_j -> 'figures' ->> 'pickup_parcels')::int = 5 and v_j ->> 'state' = 'review', 'state', v_j ->> 'state');
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  v_j := public.hk4_save(v_hub, v_today, 3, 1, 1, 1, 'ঠিক করেছি', null, 2);
  v_res := v_res || jsonb_build_object('step', '09 staff corrects and sends again', 'ok', v_j ->> 'status' = 'submitted');
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  v_j := public.hk4_decide(v_id, 3, true);
  v_res := v_res || jsonb_build_object('step', '10 manager approves the corrected entry (re-approval)', 'ok', v_j ->> 'status' = 'approved');
  v_j := public.hk_register_day(v_hub, 'pickup_return', v_today);
  v_res := v_res || jsonb_build_object('step', '11 approval posts by itself: 8 parcels on the register, not final while open', 'ok',
    (v_j -> 'figures' ->> 'pickup_parcels')::int = 8 and v_j ->> 'state' <> 'final', 'state', v_j ->> 'state');
  v_j := public.hk_register_dashboard(v_hub, v_today, 'pickup_return');
  v_res := v_res || jsonb_build_object('step', '12 main dashboard counts the HK-04 entries', 'ok',
    (v_j -> 'books' -> 0 -> 'counts' ->> 'approved')::int = 2);

  -- 4. cross-hub, cross-zone, rider, anon
  begin perform public.hk_register_day(v_hub_other, 'pickup_return', v_today); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '13 hub manager cannot read another zone''s hub', 'ok', v_st = '42501');
  perform set_config('request.jwt.claims', json_build_object('sub', u_zonal, 'role', 'authenticated')::text, true);
  v_j := public.hk_register_day(v_hub, 'pickup_return', v_today);
  v_res := v_res || jsonb_build_object('step', '14 zonal manager reads the DEMO Hub book', 'ok', (v_j ->> 'exists')::boolean);
  begin perform public.hk_register_day(v_hub_other, 'pickup_return', v_today); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '15 zonal manager cannot read the other zone''s hub', 'ok', v_st = '42501');
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true);
  begin perform public.hk_register_day(v_hub, 'pickup_return', v_today); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '16 rider cannot read the hub main register', 'ok', v_st = '42501');
  begin perform count(*) from public.hk4_entries; v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '17 rider cannot read the table directly (RLS / no grant)', 'ok', v_st = '42501');
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); perform set_config('role', 'anon', true);
  begin perform public.hk_register_day(v_hub, 'pickup_return', v_today); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '18 signed-out visitor reads nothing', 'ok', v_st = '42501');

  -- 5. the global switch, enforced by the database
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_super, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  perform public.hub_register_switch_set('pickup_return', false);
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true);
  begin perform public.hk4_save(v_hub, v_today - 1, 1, 1, 0, 0); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '19 pickup off: rider write refused by the database', 'ok', v_st = '55000', 'got', v_st);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  begin perform public.hk4_save(v_hub, v_today - 1, 1, 1, 0, 0, null, e_rider); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '20 pickup off: manager write for a rider refused', 'ok', v_st = '55000', 'got', v_st);
  v_j := public.hk_register_day(v_hub, 'pickup_return', v_today);
  v_res := v_res || jsonb_build_object('step', '21 pickup off: the old records are still readable', 'ok', (v_j -> 'figures' ->> 'pickup_parcels')::int = 8);
  perform set_config('request.jwt.claims', json_build_object('sub', u_super, 'role', 'authenticated')::text, true);
  perform public.hub_register_switch_set('pickup_return', true);
  perform public.hub_register_switch_set('attendance', false);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  begin perform public.att_sheet_save(v_hub, v_today, '[]'::jsonb); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '22 attendance off: the register save is refused', 'ok', v_st in ('55000', '42501'), 'got', v_st);
  begin perform public.att_sheet_get(v_hub, v_today); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '23 attendance off: the register still reads', 'ok', v_st is null, 'got', v_st);
  perform set_config('role', 'postgres', true);
  v_n := (select count(*) from public.att_day_sheets);
  v_res := v_res || jsonb_build_object('step', '24 attendance off: the auto-submit job writes nothing', 'ok',
    private.att_day_autosubmit() = 0 and (select count(*) from public.att_day_sheets) = v_n);
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_super, 'role', 'authenticated')::text, true);
  perform public.hub_register_switch_set('attendance', true);

  -- 6. pending: approved-only total, incomplete while somebody has no approved count
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  perform public.wf_pending_today(4, v_today);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  v_j := public.hk_register_day(v_hub, 'pending_return', v_today);
  v_res := v_res || jsonb_build_object('step', '25 pending: a waiting 4 is shown apart, not on the register total', 'ok',
    (v_j -> 'figures' ->> 'pending_total')::int = 0 and (v_j -> 'figures' ->> 'pending_waiting_total')::int = 4 and v_j ->> 'state' = 'review');
  perform set_config('role', 'postgres', true);
  v_n := (select id from public.wf_pending_snapshots where employee_id = e_staff and work_date = v_today order by id desc limit 1);
  perform set_config('role', 'authenticated', true);
  perform public.wf_pending_manager_save(v_hub, e_staff, v_today, v_n);
  v_j := public.hk_register_day(v_hub, 'pending_return', v_today);
  v_res := v_res || jsonb_build_object('step', '26 pending: approved 4 posts by itself; day incomplete while others have none', 'ok',
    (v_j -> 'figures' ->> 'pending_total')::int = 4 and v_j ->> 'state' = 'draft', 'state', v_j ->> 'state', 'missing', v_j -> 'figures' -> 'missing');

  -- 7. an old day closes by itself; incomplete is never final; zonal reopens it
  perform set_config('role', 'postgres', true);
  update public.wf_register_duty set assigned_at = now() - interval '30 days' where hub_id = v_hub and register_kind = 'pickup_return' and retired_at is null;
  insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, pickup_parcels, pickup_merchants, return_parcels, return_merchants, status, written_by, decided_at)
  values (v_hub, private.hub_zone(v_hub), e_rider, v_today - 5, 2, 1, 0, 0, 'approved', 'rider', now());
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  v_j := public.hk4_day(v_hub, v_today - 5);
  v_res := v_res || jsonb_build_object('step', '27 old day without a report time is closed (writing window over)', 'ok',
    (v_j -> 'day' ->> 'closed')::boolean and v_j -> 'day' ->> 'closed_by' = 'window');
  v_res := v_res || jsonb_build_object('step', '28 closed with the staff missing: "incomplete", not final', 'ok', v_j ->> 'state' = 'incomplete', 'state', v_j ->> 'state');
  v_j := public.hk_register_day(v_hub, 'pickup_return', v_today - 5);
  v_res := v_res || jsonb_build_object('step', '29 archive shows that day as incomplete and names who never wrote', 'ok',
    v_j ->> 'state' = 'draft' and exists (select 1 from jsonb_array_elements(v_j -> 'rows') r where r ->> 'employee_id' = e_staff::text and r ->> 'review' = 'missing'));
  perform set_config('request.jwt.claims', json_build_object('sub', u_zonal, 'role', 'authenticated')::text, true);
  begin v_j := public.hk4_reopen(v_hub, v_today - 5, 'স্টাফের সংখ্যা দেরিতে এসেছে', 2); v_st := null; exception when others then v_st := sqlstate || ' ' || sqlerrm; end;
  v_res := v_res || jsonb_build_object('step', '30 zonal manager reopens the old day with a reason', 'ok', v_st is null, 'got', v_st);

  -- 8. nothing touched the attendance drafts or the waiting own marks
  perform set_config('role', 'postgres', true);
  v_res := v_res || jsonb_build_object('step', '31 attendance drafts, lines and waiting own marks unchanged', 'ok',
    (select count(*) filter (where status = 'draft') from public.att_day_sheets) = pre_drafts
    and (select count(*) from public.attendance_self_marks where status = 'waiting') = pre_waiting
    and (select count(*) from public.att_day_lines) = pre_lines);

  raise exception 'HK_A02_E2E %', jsonb_build_object('today', v_today,
    'passed', (select count(*) from jsonb_array_elements(v_res) r where (r ->> 'ok')::boolean),
    'failed', (select count(*) from jsonb_array_elements(v_res) r where not coalesce((r ->> 'ok')::boolean, false)),
    'steps', v_res);
end
$e2e$;
