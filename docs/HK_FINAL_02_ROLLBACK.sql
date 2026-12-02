-- HK-FINAL-02 rollback — puts back the three function bodies that 20261202090000 and 20261202100000 replaced.
-- Nothing else to undo: neither migration created a table, a column, a trigger or a row.
--   public.wf_pending_month   ← body from 20261128120000_hub_registers_fixes.sql
--   private.hk_day_rows       ← body from 20261201150000_hk_final01_duty_lock_history.sql (HK-FINAL-01)
--   private.hk_dashboard_one  ← body from 20261201090000_hk_a02_register_foundation.sql
-- STAGING: public.wf_pending_month is the #226 wrapper there — run the first function as private.wf_pending_month instead.
-- Rolling back HK-FINAL-01 as well? Run this file first, then docs/HK_FINAL_01_ROLLBACK.sql.
begin;

create or replace function public.wf_pending_month(p_hub uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  zone uuid;
  today date := private.wf_today();
  current_month date := date_trunc('month', today::timestamp)::date;
  first_day date := date_trunc('month', p_month::timestamp)::date;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false) then
    raise exception 'You may not view this hub' using errcode = '42501';
  end if;

  if first_day is null or first_day > current_month
    or (first_day < current_month - interval '1 month'
      and not coalesce(private.has_permission('zonal.dashboard.view', zone, null), false)) then
    raise exception 'This month is outside your archive access' using errcode = '22023';
  end if;

  return (
    select coalesce(jsonb_agg(to_jsonb(report) order by report.date), '[]'::jsonb)
    from (
      select s.work_date as date,
        count(*) as submissions,
        sum(s.pending_count) filter (where a.return_reason is null) as submitted_count,
        count(*) filter (where a.snapshot_id is not null and a.return_reason is null) as approvals,
        sum(s.pending_count) filter (where a.snapshot_id is not null and a.return_reason is null) as approved_count,
        count(*) filter (where a.return_reason is not null) as returned
      from public.wf_pending_snapshots s
      left join public.wf_pending_approvals a on a.snapshot_id = s.id
      where s.hub_id = p_hub and s.work_date >= first_day
        and s.work_date < first_day + interval '1 month' and s.work_date <= today
        and not exists (
          -- HUB-SCOPED latest: only ignore a snapshot if a NEWER snapshot exists
          -- for the SAME employee+day AT THE SAME HUB. A transfer-created
          -- newer snapshot at another hub no longer silently deletes this hub's record.
          select 1 from public.wf_pending_snapshots newer
          where newer.employee_id = s.employee_id and newer.work_date = s.work_date
            and newer.hub_id = s.hub_id and newer.id > s.id
        )
      group by s.work_date
    ) report
  );
end $$;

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
             case s.status when 'approved' then 'final' when 'submitted' then 'review' else 'draft' end,
             count(r.id)::integer,
             jsonb_build_object(
               'sheet_status', s.status,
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
               count(x.id)::integer as n, coalesce(sum(x.amount), 0) as total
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
                  when sh.status = 'approved' and coalesce(cl.waiting, 0) = 0 then 'final'
                  when sh.status in ('approved', 'submitted') then 'review'
                  else 'draft' end,
             coalesce(sh.n, 0),
             jsonb_build_object(
               'sheet_status', sh.status,
               'total', coalesce(sh.total, 0),
               'claims_waiting', coalesce(cl.waiting, 0),
               'claims_waiting_amount', coalesce(cl.waiting_amount, 0)),
             sh.verified_at
        from sheet sh full join claims cl on cl.d = sh.d;

  elsif p_kind = 'pickup_return' then
    -- HK-A02: the book is HK-04 (hk4_entries). Only approved numbers are on the register, and the day's word is HK-04's own
    -- (private.hk4_summary): a closed day with anybody missing, waiting or sent back is never "final".
    -- A date without any HK-04 entry but with older daily numbers (wf_daily_ops, before HK-04) still shows them (source = legacy).
    return query
      with hk as (
        select x.work_date as d, count(*)::integer as n,
               count(*) filter (where x.status = 'approved')::integer as ok,
               count(*) filter (where x.status = 'returned')::integer as back,
               count(*) filter (where x.status = 'submitted')::integer as wait,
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
             hs.n,
             jsonb_build_object('source', 'hk4',
               'pickup_parcels', hs.pp, 'pickup_merchants', hs.pm, 'return_parcels', hs.rp, 'return_merchants', hs.rm,
               'pickup', hs.pp, 'pickup_return', hs.rp,
               'approved', hs.ok, 'waiting', hs.wait, 'returned', hs.back,
               'missing', coalesce((hs.s -> 'counts' ->> 'pending')::integer, 0),
               'on_leave', coalesce((hs.s -> 'counts' ->> 'on_leave')::integer, 0),
               'closed', coalesce((hs.s -> 'day' ->> 'closed')::boolean, false)),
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
    -- HK-A02: only approved counts are on the register (waiting counts are shown apart, never added in). The day closes by itself
    -- when its writing window is over, or earlier when the manager locks it — no separate final submit. A day is "final" only
    -- when it is closed, nothing waits or was sent back, and every active staff member of the hub has an approved count.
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
      -- HK-FINAL-01: the people who owe a count are the MAIN pending/return duty roster of that day (not every active
      -- employee). Approved leave excuses a person. An empty roster is never "complete": the day stays draft / not final.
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
             -- an entry still waiting for review keeps the day under review; a returned entry does so only for someone on
             -- the roster (a returned count of a non-duty person cannot be resubmitted and must not hold the day for ever)
             case when dd.pn - dd.pok - dd.pback > 0 or dd.onn - dd.ook > 0 then 'review'
                  when coalesce(m.roster, 0) = 0 then case when dd.pback > 0 then 'review' else 'draft' end  -- no roster: never complete
                  when coalesce(m.rback, 0) > 0 then 'review'                 -- a roster person's count was sent back
                  when coalesce(m.n, 0) > 0 then 'draft'                      -- somebody on duty has no approved count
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

create or replace function private.hk_dashboard_one(p_kind text, p_hub uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  duty_ids uuid[];
  duty_rows jsonb;
  src_rows jsonb;                   -- per-employee: {employee_id, name, submitted bool, by_manager bool, approved bool, returned bool}
  counts jsonb; names jsonb;
begin
  -- all assigned (primary + backup) people, with name
  select array_agg(employee_id),
         coalesce(jsonb_agg(jsonb_build_object('employee_id', employee_id, 'name', name, 'is_backup', is_backup)
                            order by name), '[]'::jsonb)
    into duty_ids, duty_rows
    from private.hk_duty_names(p_kind, p_hub);
  duty_ids := coalesce(duty_ids, array[]::uuid[]);
  duty_rows := coalesce(duty_rows, '[]'::jsonb);

  -- per-book source scan — one row per employee_id who has an entry on p_date (whether assigned or not)
  if p_kind = 'attendance' then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into src_rows from (
      select jsonb_build_object(
        'employee_id', l.employee_id, 'name', e.full_name,
        'submitted', true,                                            -- a line exists ⇒ submitted
        -- att_day_sheets.submitted_by is the manager; if it is null (draft) treat as not manager-written
        'by_manager', (s.submitted_by is not null and s.submitted_by is distinct from e.profile_id),
        'approved',  (s.status = 'submitted' and l.final_status in ('present','late','half_day','leave','holiday','weekly_off')),
        'returned',  false                                            -- the manager wrote this line, so it is no longer returned
      ) as x
        from public.att_day_sheets s
        join public.att_day_lines l on l.sheet_id = s.id
        join public.employees e on e.id = l.employee_id
       where s.hub_id = p_hub and s.work_date = p_date and l.final_status is not null
      union all
      -- HK-02: a staff member's own attendance the manager turned down (wf_review_return_mark) and has not written since.
      select jsonb_build_object(
        'employee_id', m.employee_id, 'name', e.full_name,
        'submitted', true, 'by_manager', false, 'approved', false, 'returned', true
      ) as x
        from public.attendance_self_marks m
        join public.employees e on e.id = m.employee_id
       where m.hub_id = p_hub and m.work_date = p_date and m.status = 'rejected'
         and not exists (select 1 from public.att_day_sheets s2 join public.att_day_lines l2 on l2.sheet_id = s2.id
                          where s2.hub_id = p_hub and s2.work_date = p_date and l2.employee_id = m.employee_id and l2.final_status is not null)
    ) t;

  elsif p_kind = 'delivery_cash' then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into src_rows from (
      select jsonb_build_object(
        'employee_id', r.employee_id, 'name', e.full_name,
        'submitted', true,
        'by_manager', (r.created_by is not null and r.created_by is distinct from e.profile_id),
        'approved',  (s.status = 'approved'),
        'returned',  (s.status = 'returned')
      ) as x
        from public.da_sessions s
        join public.da_rider_lines r on r.session_id = s.id and r.removed_at is null
        join public.employees e on e.id = r.employee_id
       where s.hub_id = p_hub and s.account_date = p_date
    ) t;

  elsif p_kind = 'hub_expense' then
    -- expense book is hub-wide, not per-employee; the "assigned" list holds the duty people
    -- and submitted=true when a sheet exists and has >=1 expense, by_manager when the expense creator is not that employee
    select coalesce(jsonb_agg(x), '[]'::jsonb) into src_rows from (
      select jsonb_build_object(
        'employee_id', coalesce(x.created_by_emp, duty_ids[1]),
        'name', coalesce(ec.full_name, '—'),
        'submitted', true,
        'by_manager', (x.by_mgr),
        'approved', (x.sheet_status = 'approved'),
        'returned', (x.sheet_status = 'returned')
      ) as x
      from (
        select e2.id as created_by_emp, e2.full_name,
               (x.created_by is not null and x.created_by is distinct from e2.profile_id) as by_mgr,
               s.status as sheet_status
          from public.da_sessions s
          join public.da_expenses x on x.session_id = s.id and x.removed_at is null
          left join public.employees e2 on e2.profile_id = x.created_by
         where s.hub_id = p_hub and s.account_date = p_date
      ) x
      left join public.employees ec on ec.id = x.created_by_emp
    ) t;

  elsif p_kind = 'pickup_return' and exists (select 1 from public.hk4_entries x where x.hub_id = p_hub and x.work_date = p_date) then
    -- HK-A02: the pickup book is HK-04
    select coalesce(jsonb_agg(x), '[]'::jsonb) into src_rows from (
      select jsonb_build_object(
        'employee_id', h.employee_id, 'name', e.full_name,
        'submitted', true,
        'by_manager', h.written_by = 'manager',
        'approved',  h.status = 'approved',
        'returned',  h.status = 'returned'
      ) as x
        from public.hk4_entries h
        join public.employees e on e.id = h.employee_id
       where h.hub_id = p_hub and h.work_date = p_date
    ) t;

  elsif p_kind = 'pickup_return' then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into src_rows from (
      select jsonb_build_object(
        'employee_id', w.employee_id, 'name', e.full_name,
        'submitted', true,
        'by_manager', (w.created_by is not null and w.created_by is distinct from e.profile_id),
        'approved',  (d2.status = 'approved'),
        'returned',  (d2.status = 'returned')
      ) as x
        from public.wf_daily_ops w
        join public.employees e on e.id = w.employee_id
        left join public.wf_ops_decisions d2 on d2.entry_id = w.id and d2.revision = w.revision
       where w.hub_id = p_hub and w.work_date = p_date
    ) t;

  elsif p_kind = 'pending_return' then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into src_rows from (
      select jsonb_build_object(
        'employee_id', s.employee_id, 'name', e.full_name,
        'submitted', true,
        'by_manager', (s.submitted_by is not null and s.submitted_by is distinct from e.profile_id),
        'approved',  (a.snapshot_id is not null and a.return_reason is null),
        'returned',  (a.return_reason is not null)
      ) as x
        from public.wf_pending_snapshots s
        join public.employees e on e.id = s.employee_id
        left join public.wf_pending_approvals a on a.snapshot_id = s.id
       where s.hub_id = p_hub and s.work_date = p_date
         and not exists (select 1 from public.wf_pending_snapshots n
                          where n.employee_id = s.employee_id and n.work_date = s.work_date
                            and n.hub_id = s.hub_id and n.id > s.id)
    ) t;
  else
    src_rows := '[]'::jsonb;
  end if;

  -- compose 6 KPI counts + name lists from duty_rows (assigned side) and src_rows (submission side)
  with d as (
    select (r->>'employee_id')::uuid as eid, r->>'name' as nm
      from jsonb_array_elements(duty_rows) r
  ),
  s as (
    select (r->>'employee_id')::uuid as eid, r->>'name' as nm,
           (r->>'by_manager')::boolean as by_mgr,
           (r->>'approved')::boolean as apr,
           (r->>'returned')::boolean as ret
      from jsonb_array_elements(src_rows) r
  ),
  assigned as (select eid, nm from d),
  sub as (
    select distinct on (eid) eid, nm, by_mgr, apr, ret
      from s order by eid, by_mgr desc, apr desc, ret desc
  ),
  pend as (select a.eid, a.nm from assigned a left join sub u on u.eid = a.eid where u.eid is null)
  select
    jsonb_build_object(
      'total_assigned', (select count(*) from assigned),
      'submitted',      (select count(*) from sub),
      'pending',        (select count(*) from pend),
      'manager_wrote',  (select count(*) from sub where by_mgr),
      'approved',       (select count(*) from sub where apr),
      'returned',       (select count(*) from sub where ret)
    ),
    jsonb_build_object(
      'total_assigned', (select coalesce(jsonb_agg(jsonb_build_object('employee_id', eid, 'name', nm) order by nm), '[]'::jsonb) from assigned),
      'submitted',      (select coalesce(jsonb_agg(jsonb_build_object('employee_id', eid, 'name', nm) order by nm), '[]'::jsonb) from sub),
      'pending',        (select coalesce(jsonb_agg(jsonb_build_object('employee_id', eid, 'name', nm) order by nm), '[]'::jsonb) from pend),
      'manager_wrote',  (select coalesce(jsonb_agg(jsonb_build_object('employee_id', eid, 'name', nm) order by nm), '[]'::jsonb) from sub where by_mgr),
      'approved',       (select coalesce(jsonb_agg(jsonb_build_object('employee_id', eid, 'name', nm) order by nm), '[]'::jsonb) from sub where apr),
      'returned',       (select coalesce(jsonb_agg(jsonb_build_object('employee_id', eid, 'name', nm) order by nm), '[]'::jsonb) from sub where ret)
    )
    into counts, names;

  return jsonb_build_object('kind', p_kind, 'can_view', true, 'counts', counts, 'names', names);
end $$;

revoke all on function private.hk_day_rows(text, uuid, date, date) from public, anon, authenticated;
revoke all on function private.hk_dashboard_one(text, uuid, date) from public, anon, authenticated;
revoke all on function public.wf_pending_month(uuid, date) from public, anon;
grant execute on function public.wf_pending_month(uuid, date) to authenticated;
commit;
