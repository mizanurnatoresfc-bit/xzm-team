-- HK-04 kind split rollback — undoes the seven migrations 20261202210000 … 20261202210600 (PR #326).
-- Puts back the one-row-per-(employee, date) register: the table shape and the ten function bodies that the split
-- replaced, and removes the functions the split added.
--
--   private.hk4_entry_json, hk4_rows, hk4_summary     ← 20261130110000_hk04_pickup_return_register.sql
--   public.hk4_save, hk4_decide, hk4_my, hk4_day, hk4_months, hk4_range  ← same file
--   private.hk_day_rows                               ← 20261202100000_hk_final02_accounts_books.sql
--
-- SAFE ONLY WHILE THE REGISTER IS EMPTY. After the split each side (pickup / return) is saved and decided on its
-- own, so twins can disagree; this file refuses to run when public.hk4_entries holds any row instead of guessing
-- how to merge them. With rows present, follow the reviewed merge steps in the header of
-- 20261202210000_hk04_kind_split.sql first.
--
-- For a database WITHOUT release-control wrappers on the hk4 functions (production, 9 Dec 2026; a fresh database).
-- STAGING has the #226 wrappers (private.hk4_save, private.hk4_save_kind): do not run this file there.
-- Once SCC-FINAL-01 (#323) is applied, run docs/SCC_FINAL_01_ROLLBACK.sql FIRST (it unwraps the hk4 RPCs), then
-- this file; scripts/test-hk04-rollback.sh rehearses that order whenever the wrappers are present.
--
-- Rehearsed in CI by scripts/test-hk04-rollback.sh: all migrations → this file → the seven migrations again → the
-- HK-04 SQL test.
begin;

do $$
begin
  if exists (select 1 from public.hk4_entries) then
    raise exception 'hk4_entries is not empty: merge the pickup/return twins first (see 20261202210000 header)';
  end if;
  if to_regprocedure('private.hk4_save(uuid,date,integer,integer,integer,integer,text,uuid,integer)') is not null then
    raise exception 'release-control wrappers found on hk4_save: this file is for databases without them';
  end if;
end $$;

-- 1. Functions: drop what the split added or replaced (signatures may have changed, so drop by name).
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'private' and p.proname in ('hk4_rows_kind', 'hk4_entry_kind_json', 'hk4_entry_combined_json',
                     'hk4_summary_kind', 'hk4_group_revision', 'hk4_decide', 'hk4_decide_one',
                     'hk4_entry_json', 'hk4_rows', 'hk4_summary', 'hk_day_rows'))
               or (n.nspname = 'public' and p.proname in ('hk4_save_kind', 'hk4_decide_kind',
                     'hk4_save', 'hk4_decide', 'hk4_my', 'hk4_day', 'hk4_months', 'hk4_range')) loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;

-- 2. Table: back to one row per (employee, date).
alter table public.hk4_entries drop constraint if exists hk4_entries_kind_side;
alter table public.hk4_entries drop constraint if exists hk4_entries_employee_date_kind_key;
drop index if exists public.hk4_entries_hub_day_kind;
alter table public.hk4_entries drop column if exists kind;
alter table public.hk4_entries add constraint hk4_entries_employee_id_work_date_key unique (employee_id, work_date);

-- 3. The ten earlier function bodies, exactly as they were on main before the split.
-- private.hk4_entry_json ← 20261130110000_hk04_pickup_return_register.sql
create function private.hk4_entry_json(x public.hk4_entries) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'work_date', x.work_date, 'status', x.status, 'revision', x.revision,
    'pickup_parcels', x.pickup_parcels, 'pickup_merchants', x.pickup_merchants, 'return_parcels', x.return_parcels, 'return_merchants', x.return_merchants,
    'note', x.note, 'return_reason', x.return_reason, 'written_by', x.written_by, 'corrected_by_manager', x.corrected_by_manager,
    'submitted_at', x.created_at, 'updated_at', x.updated_at)
$$;

-- private.hk4_rows ← 20261130110000_hk04_pickup_return_register.sql
create function private.hk4_rows(p_hub uuid, p_date date) returns table (
  employee_id uuid, name text, code text, position_name text, is_backup boolean, assigned boolean, on_leave boolean, is_self boolean,
  entry_id uuid, pickup_parcels integer, pickup_merchants integer, return_parcels integer, return_merchants integer,
  status text, revision integer, written_by text, corrected_by_manager boolean, note text, return_reason text,
  submitted_at timestamptz, updated_at timestamptz, decided_by_name text, decided_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with a as (select * from private.hk4_assigned(p_hub, p_date)),
  ids as (select a.employee_id from a union select x.employee_id from public.hk4_entries x where x.hub_id = p_hub and x.work_date = p_date)
  select e.id, e.full_name, e.employee_code::text,
         (select coalesce(nullif(po.name_bn, ''), po.name) from public.positions po where po.id = e.position_id),
         coalesce(a.is_backup, false), a.employee_id is not null, private.wf_leave_on(e.id, p_date) is not null,
         e.profile_id is not null and e.profile_id = auth.uid(),
         x.id, x.pickup_parcels, x.pickup_merchants, x.return_parcels, x.return_merchants,
         x.status, x.revision, x.written_by, x.corrected_by_manager, x.note, x.return_reason,
         x.created_at, x.updated_at, (select pr.full_name from public.profiles pr where pr.id = x.decided_by), x.decided_at
    from ids
    join public.employees e on e.id = ids.employee_id
    left join a on a.employee_id = ids.employee_id
    left join public.hk4_entries x on x.employee_id = ids.employee_id and x.work_date = p_date and x.hub_id = p_hub
   order by e.full_name, e.id
$$;

-- private.hk4_summary ← 20261130110000_hk04_pickup_return_register.sql
create function private.hk4_summary(p_hub uuid, p_date date, p_names boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_info jsonb := private.hk4_day_info(p_hub, p_date);
  c jsonb; n jsonb := '{}'::jsonb; t jsonb;
begin
  select jsonb_build_object(
      'total_assigned', count(*),
      'self_written',   count(*) filter (where r.entry_id is not null and r.written_by = 'rider'),
      'pending',        count(*) filter (where r.entry_id is null and not r.on_leave),
      'manager_wrote',  count(*) filter (where r.entry_id is not null and r.written_by = 'manager'),
      'approved',       count(*) filter (where r.status = 'approved'),
      'returned',       count(*) filter (where r.status = 'returned'),
      'waiting',        count(*) filter (where r.status = 'submitted'),
      'on_leave',       count(*) filter (where r.entry_id is null and r.on_leave),
      'entries',        count(*) filter (where r.entry_id is not null)),
    jsonb_build_object(
      'pickup_parcels',   coalesce(sum(r.pickup_parcels)   filter (where r.status = 'approved'), 0),
      'pickup_merchants', coalesce(sum(r.pickup_merchants) filter (where r.status = 'approved'), 0),
      'return_parcels',   coalesce(sum(r.return_parcels)   filter (where r.status = 'approved'), 0),
      'return_merchants', coalesce(sum(r.return_merchants) filter (where r.status = 'approved'), 0))
    into c, t
    from private.hk4_rows(p_hub, p_date) r;
  if p_names then
    select jsonb_build_object(
      'total_assigned', coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name), '[]'::jsonb),
      'self_written',   coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name) filter (where r.entry_id is not null and r.written_by = 'rider'), '[]'::jsonb),
      'pending',        coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name) filter (where r.entry_id is null and not r.on_leave), '[]'::jsonb),
      'manager_wrote',  coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name) filter (where r.entry_id is not null and r.written_by = 'manager'), '[]'::jsonb),
      'approved',       coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name) filter (where r.status = 'approved'), '[]'::jsonb),
      'returned',       coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name) filter (where r.status = 'returned'), '[]'::jsonb),
      'waiting',        coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name) filter (where r.status = 'submitted'), '[]'::jsonb),
      'on_leave',       coalesce(jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'name', r.name) order by r.name) filter (where r.entry_id is null and r.on_leave), '[]'::jsonb))
      into n from private.hk4_rows(p_hub, p_date) r;
  end if;
  return jsonb_build_object(
    'counts', c, 'names', n, 'totals', t, 'day', v_info,
    'state', private.hk4_state((v_info ->> 'closed')::boolean, (c ->> 'total_assigned')::integer, (c ->> 'entries')::integer,
                               (c ->> 'waiting')::integer, (c ->> 'returned')::integer, (c ->> 'pending')::integer));
end $$;

-- private.hk_day_rows ← 20261202100000_hk_final02_accounts_books.sql
create function private.hk_day_rows(p_kind text, p_hub uuid, p_from date, p_to date)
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
             -- HK-FINAL-02: a sheet sent back for correction is under review, not an empty draft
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
               -- HK-FINAL-02: an expense above the self limit waits for the zonal approver (da_expense_approve)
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

-- public.hk4_save ← 20261130110000_hk04_pickup_return_register.sql
create function public.hk4_save(
  p_hub uuid, p_date date, p_pickup_parcels integer, p_pickup_merchants integer, p_return_parcels integer, p_return_merchants integer,
  p_note text default null, p_employee uuid default null, p_revision integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me public.employees := private.wf_me(); v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today());
  v_zone uuid; v_target uuid; v_self boolean; v_note text := private.wf_clean(p_note);
  cur public.hk4_entries; v_id uuid; v_rev integer; v_emp public.employees; v_info jsonb; v_old jsonb; v_action text;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select h.zone_id into v_zone from public.hubs h where h.id = p_hub;
  if not found then raise exception 'Hub not found — হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  -- an empty box is not zero
  if p_pickup_parcels is null   then raise exception 'Write the pickup parcels (0 if none) — পিকআপ পার্সেল লিখুন (না থাকলে ০)' using errcode = '22023'; end if;
  if p_pickup_merchants is null then raise exception 'Write the pickup merchants (0 if none) — পিকআপ মার্চেন্ট লিখুন (না থাকলে ০)' using errcode = '22023'; end if;
  if p_return_parcels is null   then raise exception 'Write the return parcels (0 if none) — রিটার্ন পার্সেল লিখুন (না থাকলে ০)' using errcode = '22023'; end if;
  if p_return_merchants is null then raise exception 'Write the return merchants (0 if none) — রিটার্ন মার্চেন্ট লিখুন (না থাকলে ০)' using errcode = '22023'; end if;
  if least(p_pickup_parcels, p_pickup_merchants, p_return_parcels, p_return_merchants) < 0
     or greatest(p_pickup_parcels, p_pickup_merchants, p_return_parcels, p_return_merchants) > 100000 then
    raise exception 'Each number is 0 to 100000 — প্রতিটি সংখ্যা ০ থেকে ১,০০,০০০ এর মধ্যে' using errcode = '22023'; end if;
  if p_pickup_merchants > p_pickup_parcels or (p_pickup_parcels = 0) <> (p_pickup_merchants = 0) then
    raise exception 'Pickup: merchants cannot be more than parcels, and parcels need a merchant — পিকআপ: মার্চেন্ট পার্সেলের বেশি হতে পারে না, আবার পার্সেল থাকলে অন্তত ১ মার্চেন্ট লাগবে' using errcode = '22023'; end if;
  if p_return_merchants > p_return_parcels or (p_return_parcels = 0) <> (p_return_merchants = 0) then
    raise exception 'Return: merchants cannot be more than parcels, and parcels need a merchant — রিটার্ন: মার্চেন্ট পার্সেলের বেশি হতে পারে না, আবার পার্সেল থাকলে অন্তত ১ মার্চেন্ট লাগবে' using errcode = '22023'; end if;
  if v_date > v_today then raise exception 'A future date cannot be written — আগামী তারিখ লেখা যায় না' using errcode = '22023'; end if;

  v_self := p_employee is null or (me.id is not null and p_employee = me.id);
  v_target := case when v_self then me.id else p_employee end;
  if v_target is null then raise exception 'No active staff profile is linked to your login — আপনার লগইনের সাথে সক্রিয় কর্মী প্রোফাইল যুক্ত নেই' using errcode = '42501'; end if;
  select * into v_emp from public.employees where id = v_target;
  if v_self then
    if not exists (select 1 from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return' and d.employee_id = v_target
                      and d.retired_at is null and v_emp.hub_id = p_hub) then
      raise exception 'You are not assigned to this register — এই খাতায় আপনাকে দায়িত্ব দেওয়া হয়নি' using errcode = '42501'; end if;
  else
    if not private.hk4_may_review(p_hub) then
      raise exception 'You may not write for another person — অন্যের পক্ষে লেখার অনুমতি আপনার নেই' using errcode = '42501'; end if;
    if v_emp.id is null or v_emp.hub_id is distinct from p_hub or v_emp.archived_at is not null or v_emp.status <> 'active'
       or not (exists (select 1 from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return' and d.employee_id = v_target and d.retired_at is null)
               or exists (select 1 from public.hk4_entries z where z.employee_id = v_target and z.work_date = v_date and z.hub_id = p_hub)) then
      raise exception 'This person is not on the register of this hub — এই ব্যক্তি এই হাবের খাতায় নেই' using errcode = '42501'; end if;
  end if;

  v_info := private.hk4_day_info(p_hub, v_date);
  if (v_info ->> 'closed')::boolean then
    raise exception 'This day''s register is closed — only the zonal manager can open it again with a reason — দিনের খাতা বন্ধ, জোনাল ম্যানেজার কারণসহ খুললে তবেই লেখা যাবে' using errcode = '42501'; end if;
  if not private.hk4_writable(p_hub, v_date) then
    raise exception 'This day is too old to write — ask the zonal manager to open it — দিনটি অনেক পুরোনো, জোনাল ম্যানেজারকে খুলতে বলুন' using errcode = '42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended('hk4:' || v_target::text || ':' || v_date::text, 0));
  select * into cur from public.hk4_entries where employee_id = v_target and work_date = v_date for update;
  if cur.id is not null and cur.hub_id is distinct from p_hub then
    raise exception 'This person already has an entry on that day in another hub — একই দিনে অন্য হাবে এন্ট্রি আছে' using errcode = '42501'; end if;
  if p_revision is distinct from cur.revision then
    raise exception 'This entry changed — open it again — এন্ট্রি বদলেছে, আবার খুলুন' using errcode = '40001'; end if;

  if cur.id is null then
    insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, pickup_parcels, pickup_merchants, return_parcels, return_merchants, note,
                                    status, written_by, decided_by, decided_at, created_by, updated_by)
    values (p_hub, v_zone, v_target, v_date, p_pickup_parcels, p_pickup_merchants, p_return_parcels, p_return_merchants, v_note,
            case when v_self then 'submitted' else 'approved' end, case when v_self then 'rider' else 'manager' end,
            case when v_self then null else auth.uid() end, case when v_self then null else now() end, auth.uid(), auth.uid())
    returning id into v_id;
    v_rev := 1; v_action := case when v_self then 'submitted' else 'written' end; v_old := null;
  else
    v_id := cur.id; v_rev := cur.revision + 1;
    v_old := jsonb_build_object('pickup_parcels', cur.pickup_parcels, 'pickup_merchants', cur.pickup_merchants,
                                'return_parcels', cur.return_parcels, 'return_merchants', cur.return_merchants, 'status', cur.status);
    if v_self then
      if cur.status = 'approved' then
        raise exception 'This entry is approved — ask the manager to correct it — এন্ট্রি অনুমোদিত, বদলাতে ম্যানেজারকে বলুন' using errcode = '42501'; end if;
      v_action := case when cur.status = 'returned' then 'resubmitted' else 'edited' end;
      update public.hk4_entries set pickup_parcels = p_pickup_parcels, pickup_merchants = p_pickup_merchants, return_parcels = p_return_parcels,
             return_merchants = p_return_merchants, note = v_note, status = 'submitted', revision = v_rev, return_reason = null,
             decided_by = null, decided_at = null, updated_at = now(), updated_by = auth.uid()
       where id = cur.id;
    else
      v_action := case when cur.written_by = 'manager' then 'written' else 'corrected' end;
      update public.hk4_entries set pickup_parcels = p_pickup_parcels, pickup_merchants = p_pickup_merchants, return_parcels = p_return_parcels,
             return_merchants = p_return_merchants, note = coalesce(v_note, cur.note), status = 'approved', revision = v_rev, return_reason = null,
             corrected_by_manager = cur.written_by = 'rider', decided_by = auth.uid(), decided_at = now(), updated_at = now(), updated_by = auth.uid()
       where id = cur.id;
    end if;
  end if;
  insert into public.hk4_entry_log (entry_id, revision, action, from_vals, to_vals, note, by_user)
  values (v_id, v_rev, v_action, v_old,
          jsonb_build_object('pickup_parcels', p_pickup_parcels, 'pickup_merchants', p_pickup_merchants, 'return_parcels', p_return_parcels,
                             'return_merchants', p_return_merchants, 'status', case when v_self then 'submitted' else 'approved' end), v_note, auth.uid());
  if not v_self then
    perform private.notify(v_emp.profile_id, case when cur.id is null then 'ম্যানেজার আপনার পিকআপ ও ফেরত খাতা লিখেছেন' else 'ম্যানেজার আপনার পিকআপ ও ফেরত সংখ্যা সংশোধন করেছেন' end,
      to_char(v_date, 'DD-MM-YYYY'), '/app/hub-registers/pickup-return', 'workforce');
  end if;
  return (select private.hk4_entry_json(x) from public.hk4_entries x where x.id = v_id);
end $$;

-- public.hk4_decide ← 20261130110000_hk04_pickup_return_register.sql
create function public.hk4_decide(p_entry uuid, p_revision integer, p_approve boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x public.hk4_entries; v_reason text := private.wf_clean(p_reason); v_to text; v_emp public.employees;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into x from public.hk4_entries where id = p_entry for update;
  if x.id is null or not private.hk4_may_review(x.hub_id) or private.is_self_employee(x.employee_id) then
    raise exception 'You may not decide this entry — এই এন্ট্রির সিদ্ধান্ত নেওয়ার অনুমতি আপনার নেই' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Approve or send back — অনুমোদন বা ফেরত বাছুন' using errcode = '22023'; end if;
  if x.revision is distinct from p_revision then
    raise exception 'This entry changed — open it again — এন্ট্রি বদলেছে, আবার খুলুন' using errcode = '40001'; end if;
  if not private.hk4_writable(x.hub_id, x.work_date) then
    raise exception 'This day''s register is closed — দিনের খাতা বন্ধ' using errcode = '42501'; end if;
  if p_approve then
    if x.status <> 'submitted' then raise exception 'Only an entry that waits can be approved — শুধু অপেক্ষমাণ এন্ট্রি অনুমোদন করা যায়' using errcode = '22023'; end if;
    v_to := 'approved'; v_reason := null;
  else
    if v_reason is null or length(v_reason) < 3 then raise exception 'Write why it is sent back — কেন ফেরত দিচ্ছেন লিখুন' using errcode = '22023'; end if;
    if x.written_by = 'manager' or x.status = 'returned' then
      raise exception 'This entry cannot be sent back — correct it instead — এই এন্ট্রি ফেরত দেওয়া যায় না, সংশোধন করুন' using errcode = '22023'; end if;
    v_to := 'returned';
  end if;
  update public.hk4_entries set status = v_to, return_reason = v_reason, decided_by = auth.uid(), decided_at = now(), revision = x.revision + 1,
         updated_at = now(), updated_by = auth.uid() where id = x.id;
  insert into public.hk4_entry_log (entry_id, revision, action, from_vals, to_vals, note, by_user)
  values (x.id, x.revision + 1, v_to, jsonb_build_object('status', x.status),
          jsonb_build_object('pickup_parcels', x.pickup_parcels, 'pickup_merchants', x.pickup_merchants, 'return_parcels', x.return_parcels,
                             'return_merchants', x.return_merchants, 'status', v_to), v_reason, auth.uid());
  select * into v_emp from public.employees where id = x.employee_id;
  perform private.notify(v_emp.profile_id, case when p_approve then 'পিকআপ ও ফেরত এন্ট্রি অনুমোদিত' else 'পিকআপ ও ফেরত এন্ট্রি ফেরত দেওয়া হয়েছে' end,
    coalesce(v_reason, to_char(x.work_date, 'DD-MM-YYYY')), '/app/hub-registers/pickup-return', 'workforce');
  return (select private.hk4_entry_json(y) from public.hk4_entries y where y.id = x.id);
end $$;

-- public.hk4_my ← 20261130110000_hk04_pickup_return_register.sql
create function public.hk4_my(p_hub uuid, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.employees := private.wf_me(); v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today());
  v_assigned boolean := false; v_info jsonb; x public.hk4_entries; v_can boolean := false; v_why text := 'ok'; v_month jsonb; v_recent jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) then
    raise exception 'Hub not found — হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if v_date > v_today then raise exception 'A future date — আগামী তারিখ' using errcode = '22023'; end if;
  if e.id is not null then
    v_assigned := exists (select 1 from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return'
                            and d.employee_id = e.id and d.retired_at is null and e.hub_id = p_hub);
  end if;
  if not v_assigned then
    return jsonb_build_object('assigned', false, 'date', v_date, 'today', v_today, 'employee', case when e.id is not null then jsonb_build_object('id', e.id, 'name', e.full_name) end);
  end if;
  v_info := private.hk4_day_info(p_hub, v_date);
  select * into x from public.hk4_entries where employee_id = e.id and work_date = v_date;
  if (v_info ->> 'closed')::boolean then v_why := 'closed';
  elsif not private.hk4_writable(p_hub, v_date) then v_why := 'too_old';
  elsif x.id is not null and x.status = 'approved' then v_why := case when x.written_by = 'manager' then 'manager_wrote' when x.corrected_by_manager then 'corrected' else 'approved' end;
  else v_can := true; end if;
  select jsonb_build_object('days', count(*), 'pickup_parcels', coalesce(sum(m.pickup_parcels), 0), 'pickup_merchants', coalesce(sum(m.pickup_merchants), 0),
           'return_parcels', coalesce(sum(m.return_parcels), 0), 'return_merchants', coalesce(sum(m.return_merchants), 0))
    into v_month from public.hk4_entries m
   where m.employee_id = e.id and m.status = 'approved' and m.work_date >= date_trunc('month', v_date::timestamp)::date and m.work_date <= v_date;
  select coalesce(jsonb_agg(private.hk4_entry_json(r) order by r.work_date desc), '[]'::jsonb) into v_recent
    from (select * from public.hk4_entries q where q.employee_id = e.id and q.hub_id = p_hub order by q.work_date desc limit 7) r;
  return jsonb_build_object(
    'assigned', true, 'date', v_date, 'today', v_today,
    'employee', jsonb_build_object('id', e.id, 'name', e.full_name, 'code', e.employee_code::text),
    'hub', jsonb_build_object('id', p_hub, 'name', private.hub_name(p_hub)),
    'day', v_info, 'on_leave', private.wf_leave_on(e.id, v_date) is not null,
    'entry', case when x.id is not null then private.hk4_entry_json(x) end,
    'can_write', v_can, 'why', v_why, 'month', v_month, 'recent', v_recent);
end $$;

-- public.hk4_day ← 20261130110000_hk04_pickup_return_register.sql
create function public.hk4_day(p_hub uuid, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today()); s jsonb; v_people jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_view(p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501'; end if;
  if v_date > v_today then raise exception 'A future date — আগামী তারিখ' using errcode = '22023'; end if;
  s := private.hk4_summary(p_hub, v_date, true);
  select coalesce(jsonb_agg(jsonb_build_object(
      'employee_id', r.employee_id, 'name', r.name, 'code', r.code, 'position', r.position_name, 'is_backup', r.is_backup, 'assigned', r.assigned,
      'on_leave', r.on_leave, 'is_self', r.is_self,
      'entry', case when r.entry_id is null then null else jsonb_build_object('id', r.entry_id, 'status', r.status, 'revision', r.revision,
          'pickup_parcels', r.pickup_parcels, 'pickup_merchants', r.pickup_merchants, 'return_parcels', r.return_parcels, 'return_merchants', r.return_merchants,
          'written_by', r.written_by, 'corrected_by_manager', r.corrected_by_manager, 'note', r.note, 'return_reason', r.return_reason,
          'submitted_at', r.submitted_at, 'updated_at', r.updated_at, 'decided_by', r.decided_by_name, 'decided_at', r.decided_at) end)
      order by r.name, r.employee_id), '[]'::jsonb)
    into v_people from private.hk4_rows(p_hub, v_date) r;
  return jsonb_build_object(
    'hub', jsonb_build_object('id', p_hub, 'name', private.hub_name(p_hub), 'zone_id', private.hub_zone(p_hub)),
    'date', v_date, 'today', v_today,
    'day', s -> 'day', 'state', s ->> 'state', 'counts', s -> 'counts', 'names', s -> 'names', 'totals', s -> 'totals',
    'writable', private.hk4_writable(p_hub, v_date),
    'can', jsonb_build_object('review', private.hk4_may_review(p_hub), 'zonal', private.hk4_zonal(p_hub)),
    'people', v_people);
end $$;

-- public.hk4_months ← 20261130110000_hk04_pickup_return_register.sql
create function public.hk4_months(p_hub uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_view(p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(m order by m ->> 'month' desc) from (
    select jsonb_build_object('month', date_trunc('month', x.work_date::timestamp)::date,
      'days', count(distinct x.work_date) filter (where x.status = 'approved'),
      'waiting', count(*) filter (where x.status <> 'approved'),
      'pickup_parcels', coalesce(sum(x.pickup_parcels) filter (where x.status = 'approved'), 0),
      'pickup_merchants', coalesce(sum(x.pickup_merchants) filter (where x.status = 'approved'), 0),
      'return_parcels', coalesce(sum(x.return_parcels) filter (where x.status = 'approved'), 0),
      'return_merchants', coalesce(sum(x.return_merchants) filter (where x.status = 'approved'), 0)) as m
      from public.hk4_entries x where x.hub_id = p_hub group by date_trunc('month', x.work_date::timestamp)) q), '[]'::jsonb);
end $$;

-- public.hk4_range ← 20261130110000_hk04_pickup_return_register.sql
create function public.hk4_range(p_hub uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.wf_today(); v_to date := least(p_to, private.wf_today()); v_days jsonb; v_staff jsonb; v_tot jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_view(p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Choose the dates — তারিখ বাছুন' using errcode = '22023'; end if;
  if v_to - p_from > 62 then raise exception 'At most two months at a time — একবারে সর্বোচ্চ দুই মাস' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'state', s ->> 'state', 'closed', (s -> 'day' ->> 'closed')::boolean,
            'counts', s -> 'counts', 'totals', s -> 'totals') order by d.day), '[]'::jsonb)
    into v_days
    from (select g::date as day from generate_series(p_from, v_to, interval '1 day') g) d
    cross join lateral (select private.hk4_summary(p_hub, d.day, false) as s) q;
  select coalesce(jsonb_agg(jsonb_build_object(
            'employee_id', t.employee_id, 'name', t.name, 'code', t.code, 'days', t.days, 'waiting', t.waiting, 'returned', t.returned,
            'pickup_parcels', t.pp, 'pickup_merchants', t.pm, 'return_parcels', t.rp, 'return_merchants', t.rm) order by t.name, t.employee_id), '[]'::jsonb)
    into v_staff
    from (select e.id as employee_id, e.full_name as name, e.employee_code::text as code,
                 count(*) filter (where x.status = 'approved') as days, count(*) filter (where x.status = 'submitted') as waiting, count(*) filter (where x.status = 'returned') as returned,
                 coalesce(sum(x.pickup_parcels) filter (where x.status = 'approved'), 0) as pp, coalesce(sum(x.pickup_merchants) filter (where x.status = 'approved'), 0) as pm,
                 coalesce(sum(x.return_parcels) filter (where x.status = 'approved'), 0) as rp, coalesce(sum(x.return_merchants) filter (where x.status = 'approved'), 0) as rm
            from public.hk4_entries x join public.employees e on e.id = x.employee_id
           where x.hub_id = p_hub and x.work_date between p_from and v_to
           group by e.id, e.full_name, e.employee_code) t;
  select jsonb_build_object(
           'pickup_parcels', coalesce(sum(x.pickup_parcels), 0), 'pickup_merchants', coalesce(sum(x.pickup_merchants), 0),
           'return_parcels', coalesce(sum(x.return_parcels), 0), 'return_merchants', coalesce(sum(x.return_merchants), 0),
           'entries', count(*), 'days', count(distinct x.work_date))
    into v_tot from public.hk4_entries x where x.hub_id = p_hub and x.status = 'approved' and x.work_date between p_from and v_to;
  return jsonb_build_object('hub_id', p_hub, 'from', p_from, 'to', v_to, 'today', v_today, 'days', v_days, 'staff', v_staff, 'totals', v_tot);
end $$;

-- 4. Grants, as the register migrations set them: public → signed-in users only; private → nobody directly.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname as ns from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname in ('public', 'private') and p.proname like 'hk4\_%')
               or (n.nspname = 'private' and p.proname = 'hk_day_rows') loop
    if f.ns = 'public' then
      execute format('revoke all on function %s from public, anon', f.sig);
      execute format('grant execute on function %s to authenticated', f.sig);
    else
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
