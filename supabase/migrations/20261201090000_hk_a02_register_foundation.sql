-- =====================================================================
-- HK-A02 — Hub register foundation fix (follows the HK-A01 master audit, docs/project-control/HK-A01_MASTER_AUDIT.md)
--
--  1. Global register switch, enforced by the database (audit F-01).
--     "শীঘ্রই" (off) used to hide the writing page only. Now every write to a register's own tables is refused while its switch
--     is off, whatever page or RPC tries it. Reading is untouched: the archive, the day and the month of a switched-off register
--     still open. Settings stay writable so a register can be prepared before it is switched on (duty list, report time,
--     attendance hub times). The two server jobs of the registers skip a switched-off register instead of failing every minute.
--       attendance     att_day_sheets, att_day_lines, att_sheet_versions, att_sheet_checks, att_reopen_windows, att_month_subs, att_month_checks
--       pickup_return  hk4_entries, hk4_days
--       pending_return wf_pending_snapshots, wf_pending_approvals, wf_register_day_lock
--     delivery_cash and hub_expense have no writing page in this module: their data is the Accounts daily sheet, which this
--     migration does not touch (Accounts keeps working whatever the switch says).
--     NOT guarded on purpose: a person's own attendance mark (attendance_self_marks) and the attendance records — those belong to
--     attendance itself, Data Entry reads them, and they are not the register.
--
--  2. HK-04 (hk4_entries) is the pickup & merchant return book of the main register archive (audit F-03).
--     The archive, the day view and the dashboard read HK-04. Only approved numbers are on the register. A date that has no HK-04
--     entry but older daily numbers (wf_daily_ops, before HK-04) still shows those, marked source = legacy.
--
--  3. An incomplete day is never "final" (audit F-06).
--     HK-04: a closed day with anybody missing reads "incomplete", not "final". Pending: final only when nobody is missing and
--     nothing waits. Month cards also get the number of calendar days that have no register at all.
--
--  4. Approval is posting; there is no separate final submit.
--     A day closes by itself when its writing window is over (today minus workforce.ops_backdate_days), or earlier at the HK-04
--     report time / when the pending manager locks it. Old days without a report time used to stay open for ever and could not
--     even be reopened; now they close, and the zonal manager can reopen them with a reason as before.
--     Totals on the register count approved entries only (a waiting count was being added to the pending total).
--
--  5. Hygiene: private.wf_day_locked was executable by anon (unreachable, private schema is closed to anon) — revoked.
--
-- Nothing is deleted, approved, submitted or rewritten. Draft attendance sheets and waiting self-marks are not touched.
-- No table is created or altered. Function signatures and return shapes are unchanged (new jsonb keys only).
-- Rollback: docs/HK_A02_ROLLBACK.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. the switch, read by the database itself (no sign-in needed, so the server jobs can ask too)
-- ---------------------------------------------------------------------
create or replace function private.hub_register_on(p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
           (select case when jsonb_typeof(s.value -> p_kind) = 'boolean' then (s.value ->> p_kind)::boolean end
              from public.system_settings s where s.key = 'hub_registers.switches'),
           (private.hub_register_switch_defaults() ->> p_kind)::boolean,
           true)
$$;

-- one statement-level guard per register table; the register kind is the trigger argument
create or replace function private.hub_register_write_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.hub_register_on(tg_argv[0]) then
    raise exception 'This register is switched off (coming soon); old records can still be read — এই খাতা এখন বন্ধ (শীঘ্রই): পুরোনো খাতা দেখা যাবে, নতুন লেখা বা পরিবর্তন করা যাবে না'
      using errcode = '55000';
  end if;
  return null;
end $$;

do $$
declare r record;
begin
  for r in select * from (values
      ('att_day_sheets', 'attendance'), ('att_day_lines', 'attendance'), ('att_sheet_versions', 'attendance'),
      ('att_sheet_checks', 'attendance'), ('att_reopen_windows', 'attendance'), ('att_month_subs', 'attendance'),
      ('att_month_checks', 'attendance'),
      ('hk4_entries', 'pickup_return'), ('hk4_days', 'pickup_return'),
      ('wf_pending_snapshots', 'pending_return'), ('wf_pending_approvals', 'pending_return'), ('wf_register_day_lock', 'pending_return')
    ) v(tbl, kind) loop
    if to_regclass('public.' || r.tbl) is not null then
      execute format('drop trigger if exists hub_register_switch_guard on public.%I', r.tbl);
      execute format('create trigger hub_register_switch_guard before insert or update or delete or truncate on public.%I '
                     'for each statement execute function private.hub_register_write_guard(%L)', r.tbl, r.kind);
    end if;
  end loop;
end $$;

-- the two server jobs: a switched-off register is skipped (same name and signature, so the cron commands stay as they are)
do $$
begin
  if to_regprocedure('private.att_day_autosubmit_run(uuid)') is null then
    alter function private.att_day_autosubmit(uuid) rename to att_day_autosubmit_run;
  end if;
  if to_regprocedure('private.hk4_autoclose_run(uuid)') is null then
    alter function private.hk4_autoclose(uuid) rename to hk4_autoclose_run;
  end if;
end $$;

create or replace function private.att_day_autosubmit(p_hub uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not private.hub_register_on('attendance') then return 0; end if;     -- switched off: the job writes nothing
  return private.att_day_autosubmit_run(p_hub);
end $$;

create or replace function private.hk4_autoclose(p_hub uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not private.hub_register_on('pickup_return') then return 0; end if;
  return private.hk4_autoclose_run(p_hub);
end $$;

-- ---------------------------------------------------------------------
-- 3 + 4. HK-04: the day closes when its writing window is over; a closed day with anybody missing is "incomplete"
-- ---------------------------------------------------------------------
create or replace function private.hk4_day_info(p_hub uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  d public.hk4_days; v_close timestamptz := private.hk4_close_at(p_hub, p_date); v_closed boolean; v_reopened boolean := false; v_at timestamptz;
  -- the first moment after the last day on which the day may still be written (private.hk4_writable uses the same window)
  v_window timestamptz := ((p_date + private.wf_backdate() + 1)::timestamp at time zone 'Asia/Dhaka');
  v_mode text;
begin
  select * into d from public.hk4_days k where k.hub_id = p_hub and k.work_date = p_date;
  if d.hub_id is not null and d.status = 'open' and d.reopen_until > now() then
    v_closed := false; v_reopened := true;
  elsif d.hub_id is not null and d.status = 'open' then
    v_closed := true; v_at := d.reopen_until; v_mode := 'reopen_ended';        -- the time it was opened for has run out
  elsif d.hub_id is not null then
    v_closed := true; v_at := d.closed_at; v_mode := 'auto';
  elsif v_close is not null and now() >= v_close then
    v_closed := true; v_at := v_close; v_mode := 'time';                       -- the report time passed
  elsif p_date is not null and now() >= v_window then
    v_closed := true; v_at := v_window; v_mode := 'window';                    -- no report time, but the writing window is over
  else
    v_closed := false;
  end if;
  return jsonb_build_object(
    'closed', v_closed, 'reopened', v_reopened,
    'reopen_until', case when v_reopened then d.reopen_until end,
    'closed_at', case when v_closed then v_at end,
    'closed_by', case when v_closed then v_mode end,
    'close_at', v_close,
    'time', to_char(private.hk4_time(p_hub, p_date), 'HH24:MI'));
end $$;

create or replace function private.hk4_state(p_closed boolean, p_total integer, p_entries integer, p_waiting integer, p_returned integer, p_missing integer) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_waiting + p_returned > 0 then 'review'                               -- something waits for the manager or the rider
    when p_closed and p_missing > 0 then 'incomplete'                           -- closed, but somebody never wrote: NOT final
    when p_entries = 0 and (p_closed or p_total = 0) then 'empty'
    when p_closed then 'final'                                                  -- closed, everybody in, everything approved
    when p_entries = 0 then 'draft'
    when p_missing = 0 then 'approved'
    else 'draft' end
$$;

-- ---------------------------------------------------------------------
-- 2 + 3 + 4. the main register archive (HK-01): HK-04 as the pickup book, approved-only totals, honest day words
-- (bodies copied from 20261129100000_hk01_register_archive.sql / 20261129180000_hk02_attendance_register.sql; only the
--  pickup_return and pending_return parts differ)
-- ---------------------------------------------------------------------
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
      miss as (
        select dd.d, count(e.id)::integer as n
          from dd
          join public.employees e on e.hub_id = p_hub and e.archived_at is null and e.status = 'active'
                                 and coalesce(e.joining_date, (e.created_at at time zone 'Asia/Dhaka')::date) <= dd.d
         where not exists (select 1 from latest l where l.d = dd.d and l.employee_id = e.id and l.ok)
         group by dd.d)
      select dd.d,
             case when dd.pn - dd.pok > 0 or dd.onn - dd.ook > 0 then 'review'
                  when lk.at is not null then 'final'
                  when coalesce(m.n, 0) = 0 and dd.d < private.wf_today() - private.wf_backdate() then 'final'
                  when coalesce(m.n, 0) = 0 then 'approved'
                  else 'draft' end,
             dd.pn,
             jsonb_build_object('pending_total', dd.total, 'pending_waiting_total', dd.waiting_total,
                                'approved', dd.pok, 'returned', dd.pback,
                                'waiting', dd.pn - dd.pok - dd.pback,
                                'missing', coalesce(m.n, 0),
                                'delivery', dd.delivery, 'delivery_return', dd.delivery_return,
                                'return_entries', dd.onn,
                                'return_entries_waiting', dd.onn - dd.ook,
                                'closed', lk.at is not null or dd.d < private.wf_today() - private.wf_backdate()),
             coalesce(lk.at, case when dd.d < private.wf_today() - private.wf_backdate()
                                  then ((dd.d + private.wf_backdate() + 1)::timestamp at time zone 'Asia/Dhaka') end)
        from dd left join lk on lk.d = dd.d left join miss m on m.d = dd.d;
  end if;
end $$;

-- ---- months that hold data; HK-A02 adds the calendar days of the month that have no register at all ----
create or replace function public.hk_register_months(p_hub uuid, p_kind text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare today date := private.wf_today();
begin
  perform private.hk_guard(p_kind, p_hub);
  return (
    with r as (select * from private.hk_day_rows(p_kind, p_hub, date '2000-01-01', today)),
    f as (select min(r.day) as first_day from r),
    m as (
      select date_trunc('month', r.day::timestamp)::date as month,
             count(*) as days,
             count(*) filter (where r.state = 'final')    as final_days,
             count(*) filter (where r.state = 'approved') as approved_days,
             count(*) filter (where r.state = 'review')   as review_days,
             count(*) filter (where r.state = 'draft')    as draft_days
        from r group by 1),
    c as (
      -- calendar days of the month from the book's first day up to today
      select m.*, greatest(0, least((m.month + interval '1 month - 1 day')::date, today) - greatest(m.month, f.first_day) + 1) as calendar_days
        from m cross join f)
    select coalesce(jsonb_agg(jsonb_build_object(
             'month', c.month, 'days', c.days, 'final_days', c.final_days, 'approved_days', c.approved_days,
             'review_days', c.review_days, 'draft_days', c.draft_days,
             'calendar_days', c.calendar_days, 'missing_days', greatest(0, c.calendar_days - c.days))
             order by c.month desc), '[]'::jsonb)
      from c);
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

  elsif p_kind = 'pickup_return' and exists (select 1 from public.hk4_entries x where x.hub_id = p_hub and x.work_date = p_date) then
    -- HK-A02: the HK-04 day — everybody assigned that day (also who never wrote, or was on leave) and every entry with its review
    select coalesce(jsonb_agg(jsonb_build_object(
             'employee_id', r.employee_id, 'name', r.name, 'code', r.code,
             'pickup', r.pickup_parcels, 'pickup_merchants', r.pickup_merchants,
             'pickup_return', r.return_parcels, 'return_merchants', r.return_merchants,
             'review', case when r.entry_id is null then (case when r.on_leave then 'leave' else 'missing' end)
                            when r.status = 'submitted' then 'waiting' else r.status end,
             'review_note', r.return_reason, 'note', r.note, 'written_by', r.written_by, 'corrected', r.corrected_by_manager)
             order by r.name, r.employee_id), '[]'::jsonb) into rows_json
      from private.hk4_rows(p_hub, p_date) r;
    extra := jsonb_build_object('source', 'hk4', 'day', private.hk4_day_info(p_hub, p_date));

  elsif p_kind = 'pickup_return' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'employee_id', e.id, 'name', e.full_name, 'pickup', w.pickup, 'pickup_return', w.pickup_return,
             'review', coalesce(d.status, 'waiting'), 'review_note', d.note, 'note', w.note)
             order by e.full_name, e.id), '[]'::jsonb) into rows_json
      from public.wf_daily_ops w
      join public.employees e on e.id = w.employee_id
      left join public.wf_ops_decisions d on d.entry_id = w.id and d.revision = w.revision
     where w.hub_id = p_hub and w.work_date = p_date;
    extra := jsonb_build_object('source', 'legacy');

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

-- ---------------------------------------------------------------------
-- grants: signed-in people only for the public functions; the private helpers stay private
-- ---------------------------------------------------------------------
revoke all on function private.hub_register_on(text) from public, anon, authenticated;
revoke all on function private.hub_register_write_guard() from public, anon, authenticated;
revoke all on function private.att_day_autosubmit(uuid) from public, anon, authenticated;
revoke all on function private.att_day_autosubmit_run(uuid) from public, anon, authenticated;
revoke all on function private.hk4_autoclose(uuid) from public, anon, authenticated;
revoke all on function private.hk4_autoclose_run(uuid) from public, anon, authenticated;
revoke all on function private.hk4_day_info(uuid, date) from public, anon, authenticated;
revoke all on function private.hk4_state(boolean, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke all on function private.hk_day_rows(text, uuid, date, date) from public, anon, authenticated;
revoke all on function private.hk_dashboard_one(text, uuid, date) from public, anon, authenticated;
do $$ begin   -- private.wf_day_locked comes from 20261130120000 (#288); a database without it has nothing to revoke
  if to_regprocedure('private.wf_day_locked(uuid, date)') is not null then
    revoke all on function private.wf_day_locked(uuid, date) from public, anon, authenticated;
  end if;
end $$;
revoke all on function public.hk_register_months(uuid, text) from public, anon;
revoke all on function public.hk_register_day(uuid, text, date) from public, anon;
grant execute on function public.hk_register_months(uuid, text) to authenticated;
grant execute on function public.hk_register_day(uuid, text, date) to authenticated;
