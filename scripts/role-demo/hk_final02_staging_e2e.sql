-- HK-FINAL-02 — পেন্ডিং ও রিটার্ন খাতা: five DEMO roles, end-to-end on STAGING (database level, the real DEMO logins' identities).
-- 1@ super admin · 2@ zonal manager · 3@ DEMO Hub manager · 4@ DEMO staff · 5@ DEMO rider (backup duty).
-- Covers HK-FINAL-01 (duty lock, history, submit rule) + HK-FINAL-02 (monthly duty counts) and a five-register regression.
-- Everything runs inside one DO block that ends by raising 'HK_FINAL02_E2E …' with the results as JSON, so the whole
-- transaction is rolled back: no duty, entry, approval, lock or log row is left behind. Never run this on Production.
do $e2e$
declare
  v_hub uuid; v_hub_other uuid; v_today date; v_old date;
  u_super uuid; u_zonal uuid; u_mgr uuid; u_staff uuid; u_rider uuid;
  e_staff uuid; e_rider uuid; e_mgr uuid;
  v_res jsonb := '[]'::jsonb; v_j jsonb; v_st text; v_msg text; v_snap bigint; v_kind text; v_ok boolean;
  v_acc date; v_sess uuid; v_zone uuid;
  pre_snaps bigint; pre_log bigint; pre_events bigint;
begin
  if current_database() <> 'postgres' or (select count(*) from public.hubs where code = 'DEMO-HUB') <> 1
     or exists (select 1 from public.hubs where code = 'DEMO-HUB' and name not ilike '%demo%') then
    raise exception 'not the staging DEMO database';
  end if;
  select id into v_hub from public.hubs where code = 'DEMO-HUB';
  select id into v_hub_other from public.hubs where code = 'DEMO-HUB-3';
  select id into u_super from auth.users where email = '1@xzm.com';
  select id into u_zonal from auth.users where email = '2@xzm.com';
  select id into u_mgr   from auth.users where email = '3@xzm.com';
  select id into u_staff from auth.users where email = '4@xzm.com';
  select id into u_rider from auth.users where email = '5@xzm.com';
  select id into e_staff from public.employees where profile_id = u_staff;
  select id into e_rider from public.employees where profile_id = u_rider;
  select id into e_mgr   from public.employees where profile_id = u_mgr;
  v_today := private.wf_today();
  v_old := v_today - private.wf_backdate() - 1;
  select count(*) into pre_snaps from public.wf_pending_snapshots where hub_id = v_hub;
  select count(*) into pre_log from public.wf_pending_decision_log;
  select count(*) into pre_events from public.wf_register_day_lock_events;

  v_res := v_res || jsonb_build_object('step', '00 register day is the Asia/Dhaka date', 'ok', v_today = (now() at time zone 'Asia/Dhaka')::date);

  -- ===== 1. no roster yet (production today: 0 duty rows) — live work not blocked, nothing complete
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true);
  v_j := public.wf_pending_queue_summary(v_hub);
  v_res := v_res || jsonb_build_object('step', '01 manager: no roster → roster_set false, completion null', 'ok',
    (v_j ->> 'roster_set')::boolean = false and v_j -> 'completion' = 'null'::jsonb);
  begin perform public.wf_register_day_lock_set(v_hub, v_today); v_msg := null; exception when others then v_msg := sqlerrm; end;
  v_res := v_res || jsonb_build_object('step', '02 manager: empty roster cannot be locked', 'ok', coalesce(position('no duty roster' in v_msg), 0) > 0);
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  v_j := public.wf_pending_today(4, v_today);
  v_res := v_res || jsonb_build_object('step', '03 staff: submits without a roster (not blocked)', 'ok', (v_j ->> 'count')::int = 4 and (v_j ->> 'can_submit')::boolean);

  -- ===== 2. manager sets the roster: staff = main, rider = backup
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  perform public.wf_register_duty_assign(v_hub, 'pending_return', e_staff, false, 'set');
  perform public.wf_register_duty_assign(v_hub, 'pending_return', e_rider, true, 'set');
  v_j := public.wf_pending_queue_summary(v_hub);
  v_res := v_res || jsonb_build_object('step', '04 manager: roster 1 main + 1 backup, manager not auto-added', 'ok',
    (v_j ->> 'total_staff')::int = 1 and (v_j ->> 'backup_count')::int = 1 and (v_j ->> 'completion')::int = 0);

  -- ===== 3. rider (backup) covers the staff; rider cannot do manager work
  perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true);
  v_j := public.wf_pending_today();
  v_res := v_res || jsonb_build_object('step', '05 rider: sees backup duty', 'ok', v_j ->> 'duty' = 'backup');
  v_j := public.wf_pending_backup_save(e_staff, 7, 'স্টাফ কাউন্টারে ছিল');
  v_res := v_res || jsonb_build_object('step', '06 rider: backup entry for the main duty staff', 'ok', (v_j ->> 'count')::int = 7);
  begin perform public.wf_pending_backup_save(e_mgr, 1, 'x'); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '07 rider: cannot cover someone not on main duty', 'ok', v_st = '42501');
  begin perform public.wf_register_day_lock_set(v_hub, v_today); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '08 rider: cannot lock the day', 'ok', v_st = '42501');
  begin perform public.wf_pending_month(v_hub, date_trunc('month', v_today::timestamp)::date); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '09 rider: cannot read the hub month report', 'ok', v_st = '42501');

  -- ===== 4. manager returns, staff corrects, manager approves (correction workflow)
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  perform set_config('role', 'postgres', true);
  select id into v_snap from public.wf_pending_snapshots where employee_id = e_staff and hub_id = v_hub and work_date = v_today order by id desc limit 1;
  perform set_config('role', 'authenticated', true);
  begin perform public.wf_register_day_lock_set(v_hub, v_today); v_msg := null; exception when others then v_msg := sqlerrm; end;
  v_res := v_res || jsonb_build_object('step', '10 manager: lock refused while the duty count is not approved', 'ok', coalesce(position('approved count' in v_msg), 0) > 0);
  perform public.wf_pending_manager_save(v_hub, e_staff, v_today, v_snap, null, 'সংখ্যা মেলেনি', true, false);
  v_j := (select r from jsonb_array_elements(public.wf_pending_month(v_hub, date_trunc('month', v_today::timestamp)::date)) r where (r ->> 'date')::date = v_today);
  v_res := v_res || jsonb_build_object('step', '11 month: returned entry = correction + missing, day open', 'ok',
    (v_j ->> 'returned_duty')::int = 1 and (v_j ->> 'missing')::int = 1 and v_j ->> 'state' = 'open' and (v_j ->> 'roster')::int = 1);
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  v_j := public.wf_pending_today();
  v_res := v_res || jsonb_build_object('step', '12 staff: sees the return reason', 'ok', v_j ->> 'return_reason' = 'সংখ্যা মেলেনি' and v_j ->> 'duty' = 'main');
  v_j := public.wf_pending_today(8, v_today);
  v_res := v_res || jsonb_build_object('step', '13 staff: corrects the count', 'ok', (v_j ->> 'count')::int = 8 and v_j ->> 'return_reason' is null);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  perform set_config('role', 'postgres', true);
  select id into v_snap from public.wf_pending_snapshots where employee_id = e_staff and hub_id = v_hub and work_date = v_today order by id desc limit 1;
  perform set_config('role', 'authenticated', true);
  perform public.wf_pending_manager_save(v_hub, e_staff, v_today, v_snap);
  v_j := public.wf_pending_queue_summary(v_hub);
  v_res := v_res || jsonb_build_object('step', '14 manager: approves → completion 100%', 'ok', (v_j ->> 'completion')::int = 100 and (v_j ->> 'approved')::int = 1);
  v_j := (select r from jsonb_array_elements(public.wf_pending_month(v_hub, date_trunc('month', v_today::timestamp)::date)) r where (r ->> 'date')::date = v_today);
  v_res := v_res || jsonb_build_object('step', '15 month: day complete (duty approved, nothing waiting)', 'ok',
    v_j ->> 'state' = 'complete' and (v_j ->> 'approved_duty')::int = 1 and (v_j ->> 'approved_count')::int = 8);

  -- ===== 5. lock, staff refused, zonal unlocks with a reason, manager reopens: history kept
  v_j := public.wf_register_day_lock_set(v_hub, v_today);
  v_res := v_res || jsonb_build_object('step', '16 manager: locks the day (roster 1)', 'ok', (v_j ->> 'locked')::boolean and (v_j ->> 'roster')::int = 1);
  v_j := public.hk_register_day(v_hub, 'pending_return', v_today);
  v_res := v_res || jsonb_build_object('step', '17 archive: locked complete day is final', 'ok', v_j ->> 'state' = 'final');
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  begin perform public.wf_pending_today(9, v_today); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '18 staff: a locked day refuses a new count', 'ok', v_st = '42501');
  perform set_config('request.jwt.claims', json_build_object('sub', u_zonal, 'role', 'authenticated')::text, true);
  perform public.wf_register_day_lock_release(v_hub, v_today, 'pending_return', 'জোনাল যাচাই: পুনরায় গণনা');
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  perform public.wf_pending_manager_save(v_hub, e_staff, v_today, v_snap, null, 'পুনরায় গণনা', false, true);
  v_j := public.wf_pending_history(v_hub, v_today);
  v_res := v_res || jsonb_build_object('step', '19 history: approve → reopen kept, lock → unlock with reason', 'ok',
    (select array_agg(x ->> 'op' order by ord) from jsonb_array_elements(v_j -> 'decisions') with ordinality t(x, ord)) @> array['return', 'approve', 'reopen']
    and (select array_agg(x ->> 'action' order by ord) from jsonb_array_elements(v_j -> 'locks') with ordinality t(x, ord)) = array['lock', 'unlock']
    and v_j -> 'locks' -> 1 ->> 'reason' = 'জোনাল যাচাই: পুনরায় গণনা');
  begin perform public.wf_pending_month(v_hub_other, date_trunc('month', v_today::timestamp)::date); v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '20 manager: cross-hub month report refused', 'ok', v_st = '42501' or v_hub_other is null);
  perform set_config('role', 'postgres', true);
  begin update public.wf_pending_decision_log set op = 'change'; v_st := null; exception when others then v_st := sqlstate; end;
  v_res := v_res || jsonb_build_object('step', '21 decision log is append-only (even for the owner role)', 'ok', v_st = '42501');
  perform set_config('role', 'authenticated', true);

  -- ===== 6. zonal + super admin read
  perform set_config('request.jwt.claims', json_build_object('sub', u_zonal, 'role', 'authenticated')::text, true);
  v_j := public.wf_pending_month(v_hub, (date_trunc('month', v_today::timestamp) - interval '1 month')::date);
  v_res := v_res || jsonb_build_object('step', '22 zonal: previous month report opens', 'ok', jsonb_typeof(v_j) = 'array');
  perform set_config('request.jwt.claims', json_build_object('sub', u_super, 'role', 'authenticated')::text, true);
  v_j := public.wf_pending_history(v_hub, v_today);
  v_res := v_res || jsonb_build_object('step', '23 super admin: history opens', 'ok', jsonb_array_length(v_j -> 'entries') >= 3);

  -- ===== 7. auto close: a day past the writing window is closed by itself; without a roster it is never final
  perform set_config('role', 'postgres', true);
  insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
    values (e_staff, v_hub, v_old, 3, u_staff) returning id into v_snap;
  insert into public.wf_pending_approvals (snapshot_id, approved_by) values (v_snap, u_mgr);
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
  v_j := public.hk_register_day(v_hub, 'pending_return', v_old);
  v_res := v_res || jsonb_build_object('step', '24 auto close: old day closed by itself, no roster that day → draft, never final', 'ok',
    (v_j -> 'figures' ->> 'closed')::boolean and v_j ->> 'state' = 'draft' and (v_j -> 'figures' ->> 'no_roster')::boolean);

  -- ===== 8. five registers: day archive + dashboard open for the manager, closed for the rider
  foreach v_kind in array array['attendance', 'delivery_cash', 'hub_expense', 'pickup_return', 'pending_return'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
    begin
      v_j := public.hk_register_day(v_hub, v_kind, v_today);
      v_ok := v_j ? 'state';
      v_j := public.hk_register_dashboard(v_hub, v_today, v_kind);
      v_ok := v_ok and coalesce((v_j ->> 'can_view')::boolean, true);
    exception when others then v_ok := false; v_msg := sqlerrm; end;
    v_res := v_res || jsonb_build_object('step', '25 manager: ' || v_kind || ' day archive + dashboard open', 'ok', v_ok, 'err', case when not v_ok then v_msg end);
    perform set_config('request.jwt.claims', json_build_object('sub', u_rider, 'role', 'authenticated')::text, true);
    begin
      v_j := public.hk_register_dashboard(v_hub, v_today, v_kind);
      v_ok := coalesce((v_j ->> 'can_view')::boolean, false) = false;
    exception when others then v_ok := sqlstate = '42501'; end;
    v_res := v_res || jsonb_build_object('step', '26 rider: ' || v_kind || ' dashboard closed', 'ok', v_ok);
  end loop;

  -- ===== 9. Accounts-sourced books (HK-FINAL-02 fix): a sheet in correction, an expense waiting for the zonal approver
  perform set_config('role', 'postgres', true);
  v_acc := v_today - 40;
  select zone_id into v_zone from public.hubs where id = v_hub;
  if not exists (select 1 from public.da_sessions where hub_id = v_hub and account_date = v_acc) then
    insert into public.da_sessions (hub_id, zone_id, account_date, status, started_by, submitted_at)
      values (v_hub, v_zone, v_acc, 'correction', u_mgr, now()) returning id into v_sess;
    insert into public.da_rider_lines (session_id, hub_id, zone_id, employee_id, rider_name, delivery_qty, pickup_qty, amount, paid_amount, due)
      values (v_sess, v_hub, v_zone, e_rider, 'DEMO Rider', 10, 2, 500, 500, 0);
    insert into public.da_expenses (session_id, hub_id, zone_id, kind, expense_name, category, amount, bill_date, created_by)
      values (v_sess, v_hub, v_zone, 'transport', 'E2E van fare', 'transport', 300, v_acc, u_mgr);
    perform set_config('request.jwt.claims', json_build_object('sub', u_mgr, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    v_j := public.hk_register_day(v_hub, 'delivery_cash', v_acc);
    v_res := v_res || jsonb_build_object('step', '27 delivery: sheet in correction is review (not an empty draft)', 'ok', v_j ->> 'state' = 'review');
    v_j := (select b -> 'counts' from jsonb_array_elements(public.hk_register_dashboard(v_hub, v_acc, 'delivery_cash') -> 'books') b where b ->> 'kind' = 'delivery_cash');
    v_res := v_res || jsonb_build_object('step', '28 delivery dashboard: correction counted as sent back (was always 0)', 'ok', (v_j ->> 'returned')::int = 1);
    perform set_config('role', 'postgres', true);
    update public.da_sessions set status = 'approved', verified_at = now() where id = v_sess;
    update public.da_expenses set approval_status = 'pending' where session_id = v_sess;
    perform set_config('role', 'authenticated', true);
    v_j := public.hk_register_day(v_hub, 'hub_expense', v_acc);
    v_res := v_res || jsonb_build_object('step', '29 expense: approved sheet with an expense awaiting the zonal approver is NOT final', 'ok',
      v_j ->> 'state' = 'review' and (v_j -> 'figures' ->> 'approvals_waiting')::int = 1);
  else
    v_res := v_res || jsonb_build_object('step', '27-29 skipped: DEMO Hub already has an Accounts sheet on that date', 'ok', true);
  end if;

  perform set_config('role', 'postgres', true);
  raise exception 'HK_FINAL02_E2E %', jsonb_build_object(
    'passed', (select count(*) from jsonb_array_elements(v_res) x where (x ->> 'ok')::boolean),
    'total', jsonb_array_length(v_res),
    'failed', (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(v_res) x where not coalesce((x ->> 'ok')::boolean, false)),
    'before', jsonb_build_object('snapshots', pre_snaps, 'log', pre_log, 'events', pre_events),
    'steps', v_res);
end $e2e$;
