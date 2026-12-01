-- =====================================================================
-- ROLLBACK for 20261201150000_hk_final01_duty_lock_history.sql (HK-FINAL-01, Issue #316)
-- Restores the function bodies that were live before HK-FINAL-01 (copied verbatim from the migrations named below).
-- The two history tables are KEPT on purpose (append-only audit data must not be lost); only their writers are removed.
-- Run as one transaction on the target database. Read first; never run on production without owner approval.
-- =====================================================================
begin;
drop trigger if exists wf_pending_approvals_audit on public.wf_pending_approvals;
drop trigger if exists wf_register_day_lock_audit on public.wf_register_day_lock;
drop function if exists public.wf_pending_history(uuid, date);

-- from 20261128120000_hub_registers_fixes.sql
create or replace function public.wf_register_day_lock_set(
  p_hub uuid, p_date date, p_kind text default 'pending_return'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  zone uuid; today date := private.wf_today();
  missing_count integer;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.edit', zone, p_hub), false) then
    raise exception 'You may not lock this day' using errcode = '42501';
  end if;
  if p_date is null or p_date > today or p_date < today - private.wf_backdate() then
    raise exception 'Date is outside the lock window' using errcode = '22023';
  end if;
  if p_kind not in ('pending_return', 'all') then
    raise exception 'Unknown register kind' using errcode = '22023';
  end if;
  -- Refuse the lock while any active staff of this hub still has no approved entry for the day.
  select count(*) into missing_count
    from public.employees e
    where e.hub_id = p_hub and e.archived_at is null and e.status = 'active'
      and not exists (
        select 1 from public.wf_pending_snapshots s
        join public.wf_pending_approvals a on a.snapshot_id = s.id and a.return_reason is null
        where s.employee_id = e.id and s.work_date = p_date and s.hub_id = p_hub
      );
  if missing_count > 0 then
    raise exception '% staff still have no approved entry', missing_count using errcode = '22023';
  end if;
  insert into public.wf_register_day_lock (hub_id, work_date, register_kind, locked_by)
    values (p_hub, p_date, p_kind, auth.uid())
    on conflict (hub_id, work_date, register_kind) do update
      set locked_by = excluded.locked_by, locked_at = now(),
          unlocked_at = null, unlocked_by = null, unlock_reason = null;
  return jsonb_build_object('locked', true, 'date', p_date);
end $$;

-- from 20261128120000_hub_registers_fixes.sql
create or replace function public.wf_pending_today(p_count integer default null, p_work_date date default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  staff public.employees := private.wf_me();
  today date := private.wf_today();
  latest public.wf_pending_snapshots;
  decision public.wf_pending_approvals;
  locked boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if staff.id is null or staff.hub_id is null then
    if p_count is null then return null; end if;
    raise exception 'An active hub assignment is required' using errcode = '42501';
  end if;

  if p_count is not null then
    if p_work_date is distinct from today or p_count not between 0 and 100000 then
      raise exception 'Enter a count between 0 and 100000 for today' using errcode = '22023';
    end if;
    select exists (select 1 from public.wf_register_day_lock
                   where hub_id = staff.hub_id and work_date = today
                     and register_kind in ('pending_return', 'all') and unlocked_at is null)
      into locked;
    if locked then
      raise exception 'আজকের খাতা লক হয়ে গেছে' using errcode = '42501';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(staff.id::text || ':' || today::text, 0));
  end if;

  select * into latest from public.wf_pending_snapshots
    where employee_id = staff.id and work_date = today order by id desc limit 1;
  select * into decision from public.wf_pending_approvals where snapshot_id = latest.id;

  if p_count is not null then
    if decision.snapshot_id is not null and decision.return_reason is null then
      raise exception 'আজকের গণনা অনুমোদিত হয়ে গেছে' using errcode = '42501';
    end if;
    if decision.return_reason is not null
       or (latest.pending_count, latest.hub_id) is distinct from (p_count, staff.hub_id) then
      insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
      values (staff.id, staff.hub_id, today, p_count, auth.uid()) returning * into latest;
      decision := null;
    end if;
  end if;

  return jsonb_build_object(
    'date', today, 'count', latest.pending_count,
    'approved_at', case when decision.snapshot_id is not null and decision.return_reason is null
                        then decision.approved_at end,
    'return_reason', decision.return_reason
  );
end $$;

-- from 20261130120000_hub_registers_audit_fixes.sql
create or replace function public.wf_pending_backup_save(
  p_for_employee uuid, p_count integer, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.employees := private.wf_me();
  tgt public.employees;
  today date := private.wf_today();
  reason text := nullif(btrim(p_reason), '');
  latest public.wf_pending_snapshots;
  snap_id bigint;
begin
  if me.id is null or me.hub_id is null then
    raise exception 'An active hub assignment is required' using errcode = '42501';
  end if;
  if p_count is null or p_count not between 0 and 100000 then
    raise exception 'Enter a count between 0 and 100000' using errcode = '22023';
  end if;
  if reason is null or length(reason) > 500 then
    raise exception 'Enter a reason naming the duty you covered' using errcode = '22023';
  end if;
  select * into tgt from public.employees where id = p_for_employee;
  if not found or tgt.hub_id is distinct from me.hub_id or tgt.status <> 'active'
     or tgt.archived_at is not null or tgt.id = me.id then
    raise exception 'That staff is not an active teammate at your hub' using errcode = '42501';
  end if;
  -- only someone who is on the pending/return duty list of this hub may cover for a teammate
  if not exists (select 1 from public.wf_register_duty d
                 where d.hub_id = me.hub_id and d.register_kind = 'pending_return'
                   and d.employee_id = me.id and d.retired_at is null) then
    raise exception 'You are not on the pending/return duty list of this hub' using errcode = '42501';
  end if;
  if private.wf_day_locked(me.hub_id, today) then
    raise exception 'আজকের খাতা লক হয়ে গেছে' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(tgt.id::text || ':' || today::text, 0));

  -- an approved count is final until the manager reopens it (SEV-001) — a backup entry may not replace it
  select * into latest from public.wf_pending_snapshots
    where employee_id = tgt.id and work_date = today and hub_id = me.hub_id order by id desc limit 1;
  if latest.id is not null and exists (select 1 from public.wf_pending_approvals a
                                       where a.snapshot_id = latest.id and a.return_reason is null) then
    raise exception 'আজকের গণনা অনুমোদিত হয়ে গেছে' using errcode = '42501';
  end if;

  insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by, proxy_reason)
    values (tgt.id, me.hub_id, today, p_count, auth.uid(),
            'backup: ' || coalesce(me.full_name, auth.uid()::text) || ' — ' || reason)
    returning id into snap_id;
  -- Backup entries still await manager approval (not auto-approved) — ম্যানেজার যাচাই করবেন
  return jsonb_build_object('snapshot_id', snap_id::text, 'count', p_count);
end $$;

-- from 20261130120000_hub_registers_audit_fixes.sql
create or replace function public.wf_pending_manager_save(
  p_hub uuid, p_employee uuid, p_date date, p_snapshot bigint,
  p_count integer default null, p_reason text default null,
  p_return boolean default false, p_unlock boolean default false
) returns void language plpgsql security definer set search_path = '' as $$
declare
  zone uuid;
  latest public.wf_pending_snapshots;
  reason text := nullif(btrim(p_reason), '');
  new_id bigint;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false)
     or not coalesce(private.has_permission('ops.staff_daily.edit', zone, p_hub), false)
     or not exists (select 1 from public.employees e where e.id = p_employee and e.hub_id = p_hub
       and e.archived_at is null and e.status = 'active' and e.profile_id is distinct from auth.uid()) then
    raise exception 'You may not update this entry' using errcode = '42501';
  end if;
  if p_date is distinct from private.wf_today() then
    raise exception 'Reload the current day' using errcode = '22023';
  end if;
  if private.wf_day_locked(p_hub, p_date) then
    raise exception 'আজকের খাতা লক হয়ে গেছে' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_employee::text || ':' || p_date::text, 0));

  select * into latest from public.wf_pending_snapshots
    where employee_id = p_employee and work_date = p_date and hub_id = p_hub
    order by id desc limit 1;
  if latest.id is distinct from p_snapshot then
    raise exception 'The entry changed. Reload the list' using errcode = '40001';
  end if;

  if p_snapshot is null then
    if p_count is null or p_count not between 0 and 100000 or reason is null or length(reason) > 500 then
      raise exception 'Enter the count and its source or reason' using errcode = '22023';
    end if;
    insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by, proxy_reason)
      values (p_employee, p_hub, p_date, p_count, auth.uid(), reason)
      returning id into new_id;
    -- HIGH-005: proxy entries are inherently approved (the manager just entered them)
    insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
      values (new_id, auth.uid(), null);
  elsif p_unlock then
    -- SEV-001 pairing: manager explicitly reopens an approved snapshot so staff can resubmit
    if reason is null or length(reason) > 500 then
      raise exception 'Enter a reason to reopen' using errcode = '22023';
    end if;
    delete from public.wf_pending_approvals where snapshot_id = p_snapshot;
    insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
      values (p_snapshot, auth.uid(), reason);
  else
    if p_return is null or (p_return and (reason is null or length(reason) > 500)) then
      raise exception 'Enter a reason for returning the count' using errcode = '22023';
    end if;
    insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
      values (p_snapshot, auth.uid(), case when p_return then reason end)
      on conflict (snapshot_id) do nothing;
    if not found then
      raise exception 'This entry has already been reviewed' using errcode = '40001';
    end if;
  end if;
end $$;

-- from 20261130120000_hub_registers_audit_fixes.sql
create or replace function public.wf_pending_queue_summary(p_hub uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare zone uuid; today date := private.wf_today(); total integer; done integer; pending integer; returned integer;
  waiting jsonb;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false) then
    raise exception 'You may not view this hub' using errcode = '42501';
  end if;

  with people as (
    select e.id, e.full_name
    from public.employees e
    where e.hub_id = p_hub and e.archived_at is null and e.status = 'active'
  ), latest as (
    select p.id as employee_id, p.full_name, s.id as snap, s.pending_count,
           a.return_reason, (a.snapshot_id is not null and a.return_reason is null) as approved
    from people p
    left join lateral (
      select x.* from public.wf_pending_snapshots x
      where x.employee_id = p.id and x.work_date = today and x.hub_id = p_hub
      order by x.id desc limit 1
    ) s on true
    left join public.wf_pending_approvals a on a.snapshot_id = s.id
  )
  select count(*), count(*) filter (where approved),
         count(*) filter (where snap is not null and not approved and return_reason is null),
         count(*) filter (where return_reason is not null),
         coalesce(jsonb_agg(jsonb_build_object('id', employee_id, 'name', full_name)
                            order by full_name) filter (where snap is null), '[]'::jsonb)
    into total, done, pending, returned, waiting from latest;

  return jsonb_build_object(
    'date', today,
    'total_staff', total,
    'approved', done,
    'review_pending', pending,
    'returned', returned,
    'not_submitted_count', total - done - pending - returned,
    'not_submitted_people', waiting,
    'locked', private.wf_day_locked(p_hub, today)
  );
end $$;

-- from 20261129180000_hk02_attendance_register.sql
create or replace function private.hk_duty_names(p_kind text, p_hub uuid)
returns table (employee_id uuid, name text, is_backup boolean, profile_id uuid)
language sql stable security definer set search_path = '' as $$
  select distinct on (u.id) u.id, u.full_name, u.is_backup, u.profile_id from (
    select e.id, e.full_name, d.is_backup, e.profile_id
      from public.wf_register_duty d
      join public.employees e on e.id = d.employee_id
     where d.hub_id = p_hub and d.register_kind = p_kind and d.retired_at is null
    union all
    select e.id, e.full_name, false, e.profile_id
      from public.employees e
     where p_kind = 'attendance' and e.hub_id = p_hub and e.archived_at is null and e.status = 'active'
  ) u
  order by u.id, u.is_backup;  -- primary first
$$;

-- from 20261201090000_hk_a02_register_foundation.sql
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

drop function if exists private.wf_pending_approval_audit();
drop function if exists private.wf_day_lock_audit();
drop function if exists private.wf_pending_roster(uuid, date);
drop function if exists private.wf_pending_day_key(uuid, date);
-- kept: public.wf_pending_decision_log, public.wf_register_day_lock_events, private.wf_append_only() (guards the kept tables)
commit;
