-- =====================================================================
-- HK-A02 rollback — undoes 20261201090000_hk_a02_register_foundation.sql (one transaction).
-- Run only with Owner approval. No data is touched: HK-A02 changed no table and no row.
-- After rollback: the switch is again a display switch only; the archive's pickup book reads wf_daily_ops again; old HK-04 days
-- without a report time stay open; totals include waiting counts again. The anon revoke on private.wf_day_locked is kept (it was a bug).
-- =====================================================================
begin;

-- 1. switch guard
do $$
declare t text;
begin
  foreach t in array array['att_day_sheets', 'att_day_lines', 'att_sheet_versions', 'att_sheet_checks', 'att_reopen_windows', 'att_month_subs',
                           'att_month_checks', 'hk4_entries', 'hk4_days', 'wf_pending_snapshots', 'wf_pending_approvals', 'wf_register_day_lock'] loop
    if to_regclass('public.' || t) is not null then execute format('drop trigger if exists hub_register_switch_guard on public.%I', t); end if;
  end loop;
end $$;

-- 2. the two server jobs: drop the wrappers, give the original bodies their names back (the cron commands do not change)
drop function if exists private.att_day_autosubmit(uuid);
alter function private.att_day_autosubmit_run(uuid) rename to att_day_autosubmit;
drop function if exists private.hk4_autoclose(uuid);
alter function private.hk4_autoclose_run(uuid) rename to hk4_autoclose;

drop function if exists private.hub_register_write_guard();
drop function if exists private.hub_register_on(text);

-- 3. HK-04 day clock and day word, as in 20261130110000_hk04_pickup_return_register.sql
create or replace function private.hk4_day_info(p_hub uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d public.hk4_days; v_close timestamptz := private.hk4_close_at(p_hub, p_date); v_closed boolean; v_reopened boolean := false; v_at timestamptz;
begin
  select * into d from public.hk4_days k where k.hub_id = p_hub and k.work_date = p_date;
  if d.hub_id is not null and d.status = 'open' and d.reopen_until > now() then
    v_closed := false; v_reopened := true;
  elsif d.hub_id is not null and d.status = 'open' then
    v_closed := true; v_at := d.reopen_until;                       -- the time it was opened for has run out
  elsif d.hub_id is not null then
    v_closed := true; v_at := d.closed_at;
  else
    v_closed := v_close is not null and now() >= v_close; v_at := v_close;
  end if;
  return jsonb_build_object(
    'closed', v_closed, 'reopened', v_reopened,
    'reopen_until', case when v_reopened then d.reopen_until end,
    'closed_at', case when v_closed then v_at end,
    'close_at', v_close,
    'time', to_char(private.hk4_time(p_hub, p_date), 'HH24:MI'));
end $$;

create or replace function private.hk4_state(p_closed boolean, p_total integer, p_entries integer, p_waiting integer, p_returned integer, p_missing integer) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_entries = 0 and (p_closed or p_total = 0) then 'empty'
    when p_waiting + p_returned > 0 then 'review'
    when p_closed then 'final'
    when p_entries = 0 then 'draft'
    when p_missing = 0 then 'approved'
    else 'draft' end
$$;

-- 4. the archive, as in 20261129100000_hk01_register_archive.sql and 20261129180000_hk02_attendance_register.sql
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
    return query
      with o as (
        select w.work_date as d, w.pickup, w.pickup_return, d2.status as decision
          from public.wf_daily_ops w
          left join public.wf_ops_decisions d2 on d2.entry_id = w.id and d2.revision = w.revision
         where w.hub_id = p_hub and w.work_date between p_from and p_to),
      agg as (
        select d, count(*)::integer as n,
               count(*) filter (where decision = 'approved')::integer as ok,
               count(*) filter (where decision = 'returned')::integer as back,
               sum(pickup) as pickup, sum(pickup_return) as pickup_return
          from o group by d),
      lk as (
        select k.work_date as d, max(k.locked_at) as at
          from public.wf_register_day_lock k
         where k.hub_id = p_hub and k.register_kind = 'all' and k.unlocked_at is null
           and k.work_date between p_from and p_to
         group by k.work_date)
      select a.d,
             case when lk.at is not null and a.ok = a.n then 'final'
                  when a.ok = a.n then 'approved'
                  else 'review' end,
             a.n,
             jsonb_build_object('pickup', a.pickup, 'pickup_return', a.pickup_return,
                                'approved', a.ok, 'returned', a.back, 'waiting', a.n - a.ok - a.back),
             lk.at
        from agg a left join lk on lk.d = a.d;

  elsif p_kind = 'pending_return' then
    return query
      with latest as (
        select s.work_date as d, s.id, s.pending_count,
               (a.snapshot_id is not null and a.return_reason is null) as ok,
               (a.return_reason is not null) as back
          from public.wf_pending_snapshots s
          left join public.wf_pending_approvals a on a.snapshot_id = s.id
         where s.hub_id = p_hub and s.work_date between p_from and p_to
           and not exists (select 1 from public.wf_pending_snapshots n
                            where n.employee_id = s.employee_id and n.work_date = s.work_date
                              and n.hub_id = s.hub_id and n.id > s.id)),
      pend as (
        select d, count(*)::integer as n, count(*) filter (where ok)::integer as ok,
               count(*) filter (where back)::integer as back,
               coalesce(sum(pending_count) filter (where not back), 0) as total
          from latest group by d),
      ops as (
        select w.work_date as d, count(*)::integer as n,
               count(*) filter (where d2.status = 'approved')::integer as ok,
               sum(w.delivery_return) as delivery_return, sum(w.delivery) as delivery
          from public.wf_daily_ops w
          left join public.wf_ops_decisions d2 on d2.entry_id = w.id and d2.revision = w.revision
         where w.hub_id = p_hub and w.work_date between p_from and p_to
         group by w.work_date),
      lk as (
        select k.work_date as d, max(k.locked_at) as at
          from public.wf_register_day_lock k
         where k.hub_id = p_hub and k.register_kind in ('pending_return', 'all') and k.unlocked_at is null
           and k.work_date between p_from and p_to
         group by k.work_date)
      select coalesce(p.d, o.d),
             case when coalesce(p.n, 0) = 0 then 'review'
                  when p.ok = p.n and coalesce(o.ok, 0) = coalesce(o.n, 0) and lk.at is not null then 'final'
                  when p.ok = p.n and coalesce(o.ok, 0) = coalesce(o.n, 0) then 'approved'
                  else 'review' end,
             coalesce(p.n, 0),
             jsonb_build_object('pending_total', coalesce(p.total, 0),
                                'approved', coalesce(p.ok, 0), 'returned', coalesce(p.back, 0),
                                'waiting', coalesce(p.n, 0) - coalesce(p.ok, 0) - coalesce(p.back, 0),
                                'delivery', coalesce(o.delivery, 0), 'delivery_return', coalesce(o.delivery_return, 0),
                                'return_entries', coalesce(o.n, 0),
                                'return_entries_waiting', coalesce(o.n, 0) - coalesce(o.ok, 0)),
             lk.at
        from pend p full join ops o on o.d = p.d left join lk on lk.d = coalesce(p.d, o.d);
  end if;
end $$;

create or replace function public.hk_register_months(p_hub uuid, p_kind text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare today date := private.wf_today();
begin
  perform private.hk_guard(p_kind, p_hub);
  return (
    select coalesce(jsonb_agg(m order by m->>'month' desc), '[]'::jsonb) from (
      select jsonb_build_object(
        'month', date_trunc('month', r.day::timestamp)::date,
        'days', count(*),
        'final_days',    count(*) filter (where r.state = 'final'),
        'approved_days', count(*) filter (where r.state = 'approved'),
        'review_days',   count(*) filter (where r.state = 'review'),
        'draft_days',    count(*) filter (where r.state = 'draft')) as m
      from private.hk_day_rows(p_kind, p_hub, date '2000-01-01', today) r
      group by date_trunc('month', r.day::timestamp)
    ) x);
end $$;

create or replace function public.hk_register_day(p_hub uuid, p_kind text, p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := private.wf_today();
  head record; rows_json jsonb := '[]'::jsonb; extra jsonb := '{}'::jsonb;
begin
  perform private.hk_guard(p_kind, p_hub);
  if p_date is null or p_date > today then
    raise exception 'Choose a date up to today — আজ পর্যন্ত তারিখ বাছুন' using errcode = '22023';
  end if;
  select * into head from private.hk_day_rows(p_kind, p_hub, p_date, p_date) limit 1;
  if head.day is null then
    return jsonb_build_object('kind', p_kind, 'date', p_date, 'exists', false, 'state', null, 'rows', '[]'::jsonb);
  end if;

  if p_kind = 'attendance' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'employee_id', e.id, 'name', e.full_name, 'status', l.final_status, 'late_time', l.late_time,
             'staff_kind', l.staff_kind, 'application_date', l.absence_app_date, 'note', l.note)
             order by e.full_name, e.id), '[]'::jsonb) into rows_json
      from public.att_day_sheets s
      join public.att_day_lines l on l.sheet_id = s.id
      join public.employees e on e.id = l.employee_id
     where s.hub_id = p_hub and s.work_date = p_date;
    select jsonb_build_object('sheet_status', s.status, 'submitted_at', s.submitted_at) into extra
      from public.att_day_sheets s where s.hub_id = p_hub and s.work_date = p_date;

  elsif p_kind = 'delivery_cash' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'employee_id', r.employee_id, 'name', r.rider_name, 'delivery_qty', r.delivery_qty, 'pickup_qty', r.pickup_qty,
             'amount', r.amount, 'paid_amount', r.paid_amount, 'due', r.due, 'mobile_banking', r.mobile_banking, 'remarks', r.remarks)
             order by r.rider_name, r.no), '[]'::jsonb) into rows_json
      from public.da_sessions s join public.da_rider_lines r on r.session_id = s.id and r.removed_at is null
     where s.hub_id = p_hub and s.account_date = p_date;
    select jsonb_build_object('sheet_status', s.status, 'submitted_by', s.submitted_by_name, 'submitted_at', s.submitted_at,
             'verified_by', s.verified_by_name, 'verified_at', s.verified_at, 'verify_note', s.verify_note) into extra
      from public.da_sessions s where s.hub_id = p_hub and s.account_date = p_date;

  elsif p_kind = 'hub_expense' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'no', x.no, 'name', x.expense_name, 'category', x.category, 'amount', x.amount, 'bill_no', x.bill_no,
             'reference_no', x.reference_no, 'employee', x.employee_name, 'kind', x.kind, 'remarks', x.remarks)
             order by x.no), '[]'::jsonb) into rows_json
      from public.da_sessions s join public.da_expenses x on x.session_id = s.id and x.removed_at is null
     where s.hub_id = p_hub and s.account_date = p_date;
    select jsonb_build_object(
             'sheet_status', (select s.status from public.da_sessions s where s.hub_id = p_hub and s.account_date = p_date),
             'claims_waiting', coalesce((select jsonb_agg(jsonb_build_object(
                 'no', c.no, 'employee', c.employee_name, 'name', c.expense_name, 'amount', c.amount) order by c.no)
               from public.da_expense_claims c
              where c.hub_id = p_hub and c.status = 'submitted' and c.bill_date = p_date), '[]'::jsonb)) into extra;

  elsif p_kind = 'pickup_return' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'employee_id', e.id, 'name', e.full_name, 'pickup', w.pickup, 'pickup_return', w.pickup_return,
             'review', coalesce(d.status, 'waiting'), 'review_note', d.note, 'note', w.note)
             order by e.full_name, e.id), '[]'::jsonb) into rows_json
      from public.wf_daily_ops w
      join public.employees e on e.id = w.employee_id
      left join public.wf_ops_decisions d on d.entry_id = w.id and d.revision = w.revision
     where w.hub_id = p_hub and w.work_date = p_date;

  elsif p_kind = 'pending_return' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'employee_id', e.id, 'name', e.full_name, 'count', s.pending_count, 'proxy_reason', s.proxy_reason,
             'review', case when a.snapshot_id is null then 'waiting' when a.return_reason is null then 'approved' else 'returned' end,
             'return_reason', a.return_reason)
             order by e.full_name, e.id), '[]'::jsonb) into rows_json
      from public.wf_pending_snapshots s
      join public.employees e on e.id = s.employee_id
      left join public.wf_pending_approvals a on a.snapshot_id = s.id
     where s.hub_id = p_hub and s.work_date = p_date
       and not exists (select 1 from public.wf_pending_snapshots n
                        where n.employee_id = s.employee_id and n.work_date = s.work_date and n.hub_id = s.hub_id and n.id > s.id);
    select jsonb_build_object('returns', coalesce((select jsonb_agg(jsonb_build_object(
             'employee_id', e.id, 'name', e.full_name, 'delivery', w.delivery, 'delivery_return', w.delivery_return,
             'review', coalesce(d.status, 'waiting'), 'review_note', d.note) order by e.full_name, e.id)
           from public.wf_daily_ops w
           join public.employees e on e.id = w.employee_id
           left join public.wf_ops_decisions d on d.entry_id = w.id and d.revision = w.revision
          where w.hub_id = p_hub and w.work_date = p_date), '[]'::jsonb)) into extra;
  end if;

  return jsonb_build_object(
    'kind', p_kind, 'date', p_date, 'exists', true,
    'hub_name', (select coalesce(nullif(h.name_bn, ''), h.name) from public.hubs h where h.id = p_hub),
    'state', head.state, 'entries', head.entries, 'figures', head.figures, 'closed_at', head.locked_at,
    'rows', rows_json, 'extra', coalesce(extra, '{}'::jsonb));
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

revoke all on function private.att_day_autosubmit(uuid) from public, anon, authenticated;
revoke all on function private.hk4_autoclose(uuid) from public, anon, authenticated;
revoke all on function private.hk4_day_info(uuid, date) from public, anon, authenticated;
revoke all on function private.hk4_state(boolean, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke all on function private.hk_day_rows(text, uuid, date, date) from public, anon, authenticated;
revoke all on function private.hk_dashboard_one(text, uuid, date) from public, anon, authenticated;
grant execute on function public.hk_register_months(uuid, text) to authenticated;
grant execute on function public.hk_register_day(uuid, text, date) to authenticated;
commit;
