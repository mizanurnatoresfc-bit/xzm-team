-- =====================================================================
-- HK-01 — Main register archive (read-only)
--
-- The five main খাতা (hub registers) get one archive each: year -> month -> date.
-- This migration ONLY READS existing data. No table is created, altered or written;
-- no existing function is replaced; Accounts (da_*) tables are read, never changed.
--
--   delivery_cash  ডেলিভারি ও টাকা খাতা          <- da_sessions + da_rider_lines
--   pickup_return  পিকআপ ও মার্চেন্ট ফেরত খাতা     <- wf_daily_ops (+ wf_ops_decisions)
--   pending_return পেন্ডিং ও রিটার্ন খাতা          <- wf_pending_snapshots/approvals + wf_daily_ops.delivery_return
--   attendance     হাজিরা খাতা                    <- att_day_sheets + att_day_lines
--   hub_expense    হাবের খরচের খাতা               <- da_expenses + da_expense_claims (waiting)
--
-- Public API (the HK-01 / HK-02 contract — see docs/project-control/audits/HK-01_MAIN_REGISTER_ARCHIVE.md):
--   hk_register_overview(p_hub)                    -> jsonb array, five books
--   hk_register_months(p_hub, p_kind)              -> jsonb array of months that hold data
--   hk_register_days(p_hub, p_kind, p_month)       -> jsonb array of days of one month
--   hk_register_day(p_hub, p_kind, p_date)         -> jsonb, one day in full
--
-- Day state (never "complete" unless a person finalised it):
--   final    a responsible person closed it: attendance sheet submitted · accounts sheet verified ·
--            ops/pending day locked with nothing waiting or returned
--   approved every entry reviewed and approved, but nobody locked / closed the day
--   review   entries exist, some still waiting for review or returned, or the sheet is submitted but not verified
--   draft    work started, not submitted (attendance draft sheet · accounts sheet open / sent back for correction)
--
-- Permission: the caller must hold the book's view permission for the hub (global, its zone, or the hub).
--   attendance      hr.attendance.view
--   pickup/pending  ops.staff_daily.view
--   delivery/expense da.sheet.view
-- Zonal managers without those grants are not widened here: zonal.dashboard.view is NOT a book permission.
-- =====================================================================

-- ---- who may read which book of one hub -----------------------------
create or replace function private.hk_can(p_kind text, p_hub uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare zone uuid; perm text;
begin
  if auth.uid() is null then return false; end if;
  perm := case p_kind
    when 'attendance'     then 'hr.attendance.view'
    when 'pickup_return'  then 'ops.staff_daily.view'
    when 'pending_return' then 'ops.staff_daily.view'
    when 'delivery_cash'  then 'da.sheet.view'
    when 'hub_expense'    then 'da.sheet.view'
    else null end;
  if perm is null then return false; end if;
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found then return false; end if;
  return coalesce(private.has_permission(perm, zone, p_hub), false);
end $$;

create or replace function private.hk_guard(p_kind text, p_hub uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind is null or p_kind not in ('delivery_cash', 'pickup_return', 'pending_return', 'attendance', 'hub_expense') then
    raise exception 'Unknown register — অজানা খাতা' using errcode = '22023';
  end if;
  if p_hub is null or not private.hk_can(p_kind, p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501';
  end if;
end $$;

-- ---- one row per day that holds anything, for one book ---------------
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

-- ---- 1. the five books at a glance ----------------------------------
create or replace function public.hk_register_overview(p_hub uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := private.wf_today();
  kinds text[] := array['delivery_cash', 'pickup_return', 'pending_return', 'attendance', 'hub_expense'];
  k text; result jsonb := '[]'::jsonb; ok boolean; first_day date; last_day date; n integer; fin integer; last_state text;
begin
  if auth.uid() is null or p_hub is null or not exists (select 1 from public.hubs where id = p_hub) then
    raise exception 'You may not view this hub — এই হাব দেখার অনুমতি নেই' using errcode = '42501';
  end if;
  foreach k in array kinds loop
    ok := private.hk_can(k, p_hub);
    first_day := null; last_day := null; n := 0; fin := 0; last_state := null;
    if ok then
      select min(r.day), max(r.day), count(*)::integer, count(*) filter (where r.state = 'final')::integer
        into first_day, last_day, n, fin
        from private.hk_day_rows(k, p_hub, date '2000-01-01', today) r;
      select r.state into last_state from private.hk_day_rows(k, p_hub, coalesce(last_day, today), coalesce(last_day, today)) r limit 1;
    end if;
    result := result || jsonb_build_array(jsonb_build_object(
      'kind', k, 'can_view', ok,
      'first_date', first_day, 'last_date', last_day,
      'days', n, 'final_days', fin, 'last_state', last_state,
      -- live = the viewer may read it AND at least one day of real data is in it. Never claimed otherwise.
      'live', ok and n > 0));
  end loop;
  return result;
end $$;

-- ---- 2. months that hold data (the page groups them by year) --------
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

-- ---- 3. the days of one month ---------------------------------------
create or replace function public.hk_register_days(p_hub uuid, p_kind text, p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare today date := private.wf_today(); first_day date; last_day date;
begin
  perform private.hk_guard(p_kind, p_hub);
  if p_month is null then raise exception 'Choose a month — মাস বাছুন' using errcode = '22023'; end if;
  first_day := date_trunc('month', p_month::timestamp)::date;
  last_day := least((first_day + interval '1 month - 1 day')::date, today);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'date', r.day, 'state', r.state, 'entries', r.entries, 'figures', r.figures, 'closed_at', r.locked_at)
      order by r.day), '[]'::jsonb)
    from private.hk_day_rows(p_kind, p_hub, first_day, last_day) r);
end $$;

-- ---- 4. one day in full ----------------------------------------------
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

-- ---- grants: signed-in people only; the private helpers stay private -------
revoke all on function private.hk_can(text, uuid) from public, anon, authenticated;
revoke all on function private.hk_guard(text, uuid) from public, anon, authenticated;
revoke all on function private.hk_day_rows(text, uuid, date, date) from public, anon, authenticated;
revoke all on function public.hk_register_overview(uuid) from public, anon;
revoke all on function public.hk_register_months(uuid, text) from public, anon;
revoke all on function public.hk_register_days(uuid, text, date) from public, anon;
revoke all on function public.hk_register_day(uuid, text, date) from public, anon;
grant execute on function public.hk_register_overview(uuid) to authenticated;
grant execute on function public.hk_register_months(uuid, text) to authenticated;
grant execute on function public.hk_register_days(uuid, text, date) to authenticated;
grant execute on function public.hk_register_day(uuid, text, date) to authenticated;
