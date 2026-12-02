-- =====================================================================
-- HK-04 PR-UI-01 follow-up: two post-CI fixes on the e008a5a run.
--
-- A. Shim return-revision: the legacy nine-arg hk4_save shim passed null for the RETURN side's
--    p_revision, which the strict `p_revision is distinct from cur.revision` check inside
--    hk4_save_kind read as "stale" whenever a return twin already existed — so the second save of
--    the day was wrongly refused with 40001. Fix: read the return twin's current revision live
--    (after the pickup save, which does not touch the return row) and pass it through. Pickup side
--    still receives the caller's revision verbatim so stale-revision detection for the one-card
--    legacy UI still fires on the pickup half.
--
-- B. private.hk_day_rows pickup_return branch computed approved/waiting/returned via count(*) on
--    hk4_entries rows. With PR-UI-01 every (employee, work_date) now has two rows (one pickup
--    twin, one return twin), so those counters double. Fix: source the combined per-person counts
--    from private.hk4_summary (which already treats the two twins as one person-row). The approved
--    sums over the four columns stay correct because a pickup row's return_* is always 0 and vice
--    versa. This replay of hk_day_rows is based on the hk_final02 (2026-12-02) version so that
--    every change from hk_final01 (correction / review for delivery_cash, roster-aware
--    pending_return state, HK-FINAL-02 approvals_waiting & rejected on hub_expense) is preserved
--    verbatim — the ONLY change is in the pickup_return branch's hk CTE and figures block.
-- =====================================================================

-- A. shim return-revision live read
create or replace function public.hk4_save(
  p_hub uuid, p_date date, p_pickup_parcels integer, p_pickup_merchants integer, p_return_parcels integer, p_return_merchants integer,
  p_note text default null, p_employee uuid default null, p_revision integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_target uuid; me public.employees := private.wf_me(); v_date date := coalesce(p_date, private.wf_today()); v_ret_rev integer;
begin
  v_target := coalesce(p_employee, me.id);
  perform public.hk4_save_kind(p_hub, p_date, 'pickup', p_pickup_parcels, p_pickup_merchants, p_note, p_employee, p_revision);
  select revision into v_ret_rev from public.hk4_entries where employee_id = v_target and work_date = v_date and kind = 'return';
  perform public.hk4_save_kind(p_hub, p_date, 'return', p_return_parcels, p_return_merchants, p_note, p_employee, v_ret_rev);
  return private.hk4_entry_combined_json(v_target, v_date, p_hub);
end $$;

-- B. private.hk_day_rows rebuilt from hk_final02's version with the pickup_return branch patched.
create or replace function private.hk_day_rows(p_kind text, p_hub uuid, p_from date, p_to date)
returns table (day date, state text, entries integer, figures jsonb, locked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind = 'attendance' then
    return query
      select s.work_date,
             case when s.status = 'submitted' then 'final' else 'draft' end,
             count(l.id)::integer,
             jsonb_build_object(
               'present',  count(*) filter (where l.final_status = 'present'),
               'late',     count(*) filter (where l.final_status = 'late'),
               'half_day', count(*) filter (where l.final_status = 'half_day'),
               'absent',   count(*) filter (where l.final_status = 'absent'),
               'leave',    count(*) filter (where l.final_status = 'leave'),
               'off',      count(*) filter (where l.final_status in ('holiday', 'weekly_off')),
               'unmarked', count(*) filter (where l.id is not null and l.final_status is null)),
             s.submitted_at
        from public.att_day_sheets s
        left join public.att_day_lines l on l.sheet_id = s.id
       where s.hub_id = p_hub and s.work_date between p_from and p_to
       group by s.id;

  elsif p_kind = 'delivery_cash' then
    return query
      select s.account_date,
             case s.status when 'approved' then 'final' when 'submitted' then 'review' when 'correction' then 'review' else 'draft' end,
             count(r.id)::integer,
             jsonb_build_object(
               'sheet_status', s.status,
               'correction', s.status = 'correction',
               'delivery_qty', coalesce(sum(r.delivery_qty), 0),
               'pickup_qty',   coalesce(sum(r.pickup_qty), 0),
               'amount',       coalesce(sum(r.amount), 0),
               'paid_amount',  coalesce(sum(r.paid_amount), 0),
               'due',          coalesce(sum(r.due), 0),
               'mobile_banking', coalesce(sum(r.mobile_banking), 0)),
             s.verified_at
        from public.da_sessions s
        left join public.da_rider_lines r on r.session_id = s.id and r.removed_at is null
       where s.hub_id = p_hub and s.account_date between p_from and p_to
       group by s.id;

  elsif p_kind = 'hub_expense' then
    return query
      with sheet as (
        select s.id, s.account_date as d, s.status, s.verified_at,
               count(x.id)::integer as n, coalesce(sum(x.amount), 0) as total,
               count(x.id) filter (where x.approval_status = 'pending')::integer as appr_wait,
               coalesce(sum(x.amount) filter (where x.approval_status = 'pending'), 0) as appr_wait_amount,
               count(x.id) filter (where x.approval_status = 'rejected')::integer as rejected,
               coalesce(sum(x.amount) filter (where x.approval_status = 'rejected'), 0) as rejected_amount
          from public.da_sessions s
          left join public.da_expenses x on x.session_id = s.id and x.removed_at is null
         where s.hub_id = p_hub and s.account_date between p_from and p_to
         group by s.id),
      claims as (
        select c.bill_date as d, count(*)::integer as waiting, coalesce(sum(c.amount), 0) as waiting_amount
          from public.da_expense_claims c
         where c.hub_id = p_hub and c.status = 'submitted' and c.bill_date between p_from and p_to
         group by c.bill_date)
      select coalesce(sh.d, cl.d),
             case when sh.id is null then 'draft'
                  when sh.status = 'approved' and coalesce(cl.waiting, 0) = 0 and coalesce(sh.appr_wait, 0) = 0 then 'final'
                  when sh.status in ('approved', 'submitted', 'correction') then 'review'
                  else 'draft' end,
             coalesce(sh.n, 0),
             jsonb_build_object(
               'sheet_status', sh.status,
               'total', coalesce(sh.total, 0),
               'claims_waiting', coalesce(cl.waiting, 0),
               'claims_waiting_amount', coalesce(cl.waiting_amount, 0),
               'approvals_waiting', coalesce(sh.appr_wait, 0),
               'approvals_waiting_amount', coalesce(sh.appr_wait_amount, 0),
               'rejected', coalesce(sh.rejected, 0),
               'rejected_amount', coalesce(sh.rejected_amount, 0),
               'correction', sh.status = 'correction'),
             sh.verified_at
        from sheet sh full join claims cl on cl.d = sh.d;

  elsif p_kind = 'pickup_return' then
    -- PR-UI-01: counts come from private.hk4_summary (combined per-person), not count(*) on
    -- hk4_entries rows (which doubles after the pickup/return kind split). Approved sums over the
    -- four columns stay correct: a pickup row's return_* is always 0 and vice versa.
    return query
      with hk as (
        select x.work_date as d,
               coalesce(sum(x.pickup_parcels)   filter (where x.status = 'approved'), 0) as pp,
               coalesce(sum(x.pickup_merchants) filter (where x.status = 'approved'), 0) as pm,
               coalesce(sum(x.return_parcels)   filter (where x.status = 'approved'), 0) as rp,
               coalesce(sum(x.return_merchants) filter (where x.status = 'approved'), 0) as rm
          from public.hk4_entries x
         where x.hub_id = p_hub and x.work_date between p_from and p_to
         group by x.work_date),
      hs as (select hk.*, private.hk4_summary(p_hub, hk.d, false) as s from hk),
      o as (
        select w.work_date as d, w.pickup, w.pickup_return, d2.status as decision
          from public.wf_daily_ops w
          left join public.wf_ops_decisions d2 on d2.entry_id = w.id and d2.revision = w.revision
         where w.hub_id = p_hub and w.work_date between p_from and p_to
           and not exists (select 1 from hk where hk.d = w.work_date)),
      agg as (
        select o.d, count(*)::integer as n,
               count(*) filter (where decision = 'approved')::integer as ok,
               count(*) filter (where decision = 'returned')::integer as back,
               coalesce(sum(o.pickup) filter (where decision = 'approved'), 0) as pickup,
               coalesce(sum(o.pickup_return) filter (where decision = 'approved'), 0) as pickup_return
          from o group by o.d),
      lk as (
        select k.work_date as d, max(k.locked_at) as at
          from public.wf_register_day_lock k
         where k.hub_id = p_hub and k.register_kind = 'all' and k.unlocked_at is null
           and k.work_date between p_from and p_to
         group by k.work_date)
      select hs.d,
             case hs.s ->> 'state' when 'final' then 'final' when 'approved' then 'approved' when 'review' then 'review' else 'draft' end,
             (hs.s -> 'counts' ->> 'entries')::integer,
             jsonb_build_object('source', 'hk4',
               'pickup_parcels', hs.pp, 'pickup_merchants', hs.pm, 'return_parcels', hs.rp, 'return_merchants', hs.rm,
               'pickup', hs.pp, 'pickup_return', hs.rp,
               'approved', (hs.s -> 'counts' ->> 'approved')::integer,
               'waiting',  (hs.s -> 'counts' ->> 'waiting')::integer,
               'returned', (hs.s -> 'counts' ->> 'returned')::integer,
               'missing',  coalesce((hs.s -> 'counts' ->> 'pending')::integer, 0),
               'on_leave', coalesce((hs.s -> 'counts' ->> 'on_leave')::integer, 0),
               'closed',   coalesce((hs.s -> 'day' ->> 'closed')::boolean, false)),
             case when (hs.s -> 'day' ->> 'closed')::boolean then (hs.s -> 'day' ->> 'closed_at')::timestamptz end
        from hs
      union all
      select a.d,
             case when lk.at is not null and a.ok = a.n then 'final'
                  when a.ok = a.n then 'approved'
                  else 'review' end,
             a.n,
             jsonb_build_object('source', 'legacy', 'pickup', a.pickup, 'pickup_return', a.pickup_return,
                                'approved', a.ok, 'returned', a.back, 'waiting', a.n - a.ok - a.back),
             lk.at
        from agg a left join lk on lk.d = a.d;

  elsif p_kind = 'pending_return' then
    return query
      with latest as (
        select s.work_date as d, s.employee_id, s.pending_count,
               (a.snapshot_id is not null and a.return_reason is null) as ok,
               (a.return_reason is not null) as back
          from public.wf_pending_snapshots s
          left join public.wf_pending_approvals a on a.snapshot_id = s.id
         where s.hub_id = p_hub and s.work_date between p_from and p_to
           and not exists (select 1 from public.wf_pending_snapshots n
                            where n.employee_id = s.employee_id and n.work_date = s.work_date
                              and n.hub_id = s.hub_id and n.id > s.id)),
      pend as (
        select l.d, count(*)::integer as n, count(*) filter (where l.ok)::integer as ok,
               count(*) filter (where l.back)::integer as back,
               coalesce(sum(l.pending_count) filter (where l.ok), 0) as total,
               coalesce(sum(l.pending_count) filter (where not l.ok and not l.back), 0) as waiting_total
          from latest l group by l.d),
      ops as (
        select w.work_date as d, count(*)::integer as n,
               count(*) filter (where d2.status = 'approved')::integer as ok,
               coalesce(sum(w.delivery_return) filter (where d2.status = 'approved'), 0) as delivery_return,
               coalesce(sum(w.delivery) filter (where d2.status = 'approved'), 0) as delivery
          from public.wf_daily_ops w
          left join public.wf_ops_decisions d2 on d2.entry_id = w.id and d2.revision = w.revision
         where w.hub_id = p_hub and w.work_date between p_from and p_to
         group by w.work_date),
      lk as (
        select k.work_date as d, max(k.locked_at) as at
          from public.wf_register_day_lock k
         where k.hub_id = p_hub and k.register_kind in ('pending_return', 'all') and k.unlocked_at is null
           and k.work_date between p_from and p_to
         group by k.work_date),
      dd as (
        select coalesce(p.d, o.d) as d, coalesce(p.n, 0) as pn, coalesce(p.ok, 0) as pok, coalesce(p.back, 0) as pback,
               coalesce(p.total, 0) as total, coalesce(p.waiting_total, 0) as waiting_total,
               coalesce(o.n, 0) as onn, coalesce(o.ok, 0) as ook, coalesce(o.delivery, 0) as delivery, coalesce(o.delivery_return, 0) as delivery_return
          from pend p full join ops o on o.d = p.d),
      ros as (
        select dd.d, r.employee_id, r.on_leave
          from dd cross join lateral private.wf_pending_roster(p_hub, dd.d) r
         where not r.is_backup),
      miss as (
        select dd.d,
               count(r.employee_id)::integer as roster,
               count(r.employee_id) filter (where not r.on_leave
                 and not exists (select 1 from latest l where l.d = dd.d and l.employee_id = r.employee_id and l.ok))::integer as n,
               count(r.employee_id) filter (where exists (select 1 from latest l
                 where l.d = dd.d and l.employee_id = r.employee_id and l.back))::integer as rback
          from dd left join ros r on r.d = dd.d
         group by dd.d)
      select dd.d,
             case when dd.pn - dd.pok - dd.pback > 0 or dd.onn - dd.ook > 0 then 'review'
                  when coalesce(m.roster, 0) = 0 then case when dd.pback > 0 then 'review' else 'draft' end
                  when coalesce(m.rback, 0) > 0 then 'review'
                  when coalesce(m.n, 0) > 0 then 'draft'
                  when lk.at is not null then 'final'
                  when coalesce(m.n, 0) = 0 and dd.d < private.wf_today() - private.wf_backdate() then 'final'
                  when coalesce(m.n, 0) = 0 then 'approved'
                  else 'draft' end,
             dd.pn,
             jsonb_build_object('pending_total', dd.total, 'pending_waiting_total', dd.waiting_total,
                                'approved', dd.pok, 'returned', dd.pback,
                                'waiting', dd.pn - dd.pok - dd.pback,
                                'missing', coalesce(m.n, 0),
                                'roster', coalesce(m.roster, 0),
                                'no_roster', coalesce(m.roster, 0) = 0,
                                'delivery', dd.delivery, 'delivery_return', dd.delivery_return,
                                'return_entries', dd.onn,
                                'return_entries_waiting', dd.onn - dd.ook,
                                'closed', lk.at is not null or dd.d < private.wf_today() - private.wf_backdate()),
             coalesce(lk.at, case when dd.d < private.wf_today() - private.wf_backdate()
                                  then ((dd.d + private.wf_backdate() + 1)::timestamp at time zone 'Asia/Dhaka') end)
        from dd left join lk on lk.d = dd.d left join miss m on m.d = dd.d;
  end if;
end $$;
