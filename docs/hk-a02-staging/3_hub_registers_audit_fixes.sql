-- =====================================================================
-- Hub registers — read-only audit follow-up (2026-11-30)
--
--   1. wf_pending_backup_save   a backup entry could (a) replace an approved count with an
--                               un-approved snapshot and (b) be written by any teammate.
--                               Now: refuses an already-approved target, a locked day, and a caller
--                               who is not on the pending_return duty list of the hub.
--   2. day lock                 was only enforced on the staff path (wf_pending_today). The manager
--                               save, backdate, mark-leave and backup paths now refuse a locked day too
--                               (private.wf_day_locked). The zonal reviewer opens a day with
--                               wf_register_day_lock_release, exactly as before.
--   3. wf_register_duty         NULL retired_at made the old unique key useless, so an active duty row
--                               could be duplicated. Existing duplicates are retired (oldest kept) and a
--                               partial unique index now guards active rows; the assign RPC is
--                               race-safe.
--   4. wf_pending_queue_summary `locked` used "order by register_kind desc limit 1", which could report
--                               "not locked" while an 'all' lock was active. Now uses wf_day_locked.
--
-- No table is dropped; no data is deleted (duplicate duty rows are retired, not removed).
-- Signatures and return shapes are unchanged, so the web client needs no change for 1–4.
-- =====================================================================

-- ---------------------------------------------------------------------
-- helper: is the pending/return register of this hub locked for this day?
-- ---------------------------------------------------------------------
create or replace function private.wf_day_locked(p_hub uuid, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.wf_register_day_lock l
                 where l.hub_id = p_hub and l.work_date = p_date
                   and l.register_kind in ('pending_return', 'all') and l.unlocked_at is null)
$$;

-- ---------------------------------------------------------------------
-- 3. duty rows: one active row per (hub, register, person, role)
-- ---------------------------------------------------------------------
update public.wf_register_duty d
   set retired_at = now()
  from (select id, row_number() over (partition by hub_id, register_kind, employee_id, is_backup order by id) as rn
          from public.wf_register_duty where retired_at is null) x
 where d.id = x.id and x.rn > 1;

create unique index if not exists wf_register_duty_active_uq
  on public.wf_register_duty (hub_id, register_kind, employee_id, is_backup)
  where retired_at is null;

create or replace function public.wf_register_duty_assign(
  p_hub uuid, p_kind text, p_employee uuid, p_is_backup boolean default false, p_note text default null
) returns bigint language plpgsql security definer set search_path = '' as $$
declare zone uuid; dup_id bigint; new_id bigint;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.edit', zone, p_hub), false) then
    raise exception 'You may not change duties for this hub' using errcode = '42501';
  end if;
  if p_kind not in ('delivery_cash','pickup_return','pending_return','attendance','hub_expense') then
    raise exception 'Unknown register kind' using errcode = '22023';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee and e.hub_id = p_hub
                 and e.archived_at is null and e.status = 'active') then
    raise exception 'Staff is not active at this hub' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('duty:' || p_hub::text || ':' || p_kind || ':' || p_employee::text, 0));

  select id into dup_id from public.wf_register_duty
    where hub_id = p_hub and register_kind = p_kind and employee_id = p_employee
      and is_backup = coalesce(p_is_backup, false) and retired_at is null;
  if dup_id is not null then return dup_id; end if;
  insert into public.wf_register_duty (hub_id, register_kind, employee_id, is_backup, assigned_by, note)
    values (p_hub, p_kind, p_employee, coalesce(p_is_backup, false), auth.uid(),
            nullif(btrim(p_note), ''))
    returning id into new_id;
  return new_id;
end $$;

-- ---------------------------------------------------------------------
-- 1 + 2. backup save: duty, approval and lock checks
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 2. manager save: a locked day is closed for every mode (approve / return / proxy / reopen)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 2. backdate: the day being corrected must not be locked
-- ---------------------------------------------------------------------
create or replace function public.wf_pending_backdate_save(
  p_hub uuid, p_employee uuid, p_date date, p_count integer, p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  zone uuid;
  today date := private.wf_today();
  window_days integer := private.wf_backdate();
  reason text := nullif(btrim(p_reason), '');
  snap_id bigint;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.edit', zone, p_hub), false) then
    raise exception 'You may not update this entry' using errcode = '42501';
  end if;
  if p_date is null or p_date > today or p_date < today - window_days then
    raise exception 'Date is outside the correction window' using errcode = '22023';
  end if;
  if p_count is null or p_count not between 0 and 100000 then
    raise exception 'Enter a count between 0 and 100000' using errcode = '22023';
  end if;
  if reason is null or length(reason) > 500 then
    raise exception 'Enter a correction reason' using errcode = '22023';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee and e.hub_id = p_hub
                   and e.archived_at is null and e.profile_id is distinct from auth.uid()) then
    raise exception 'Staff is not assigned to this hub' using errcode = '42501';
  end if;
  if private.wf_day_locked(p_hub, p_date) then
    raise exception 'এই দিনের খাতা লক হয়ে গেছে' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_employee::text || ':' || p_date::text, 0));

  insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by, proxy_reason)
    values (p_employee, p_hub, p_date, p_count, auth.uid(), 'backdated: ' || reason)
    returning id into snap_id;
  insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
    values (snap_id, auth.uid(), null);
end $$;

-- ---------------------------------------------------------------------
-- 2. bulk leave: the day must not be locked
-- ---------------------------------------------------------------------
create or replace function public.wf_pending_mark_leave(
  p_hub uuid, p_date date, p_employees uuid[], p_reason text default 'ছুটি / অনুপস্থিত'
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  zone uuid;
  today date := private.wf_today();
  reason text := coalesce(nullif(btrim(p_reason), ''), 'ছুটি / অনুপস্থিত');
  touched integer := 0;
  e_id uuid;
  latest public.wf_pending_snapshots;
  snap_id bigint;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.edit', zone, p_hub), false) then
    raise exception 'You may not update this entry' using errcode = '42501';
  end if;
  if p_date is distinct from today then
    raise exception 'Reload the current day' using errcode = '22023';
  end if;
  if private.wf_day_locked(p_hub, today) then
    raise exception 'আজকের খাতা লক হয়ে গেছে' using errcode = '42501';
  end if;

  foreach e_id in array coalesce(p_employees, array[]::uuid[]) loop
    if not exists (select 1 from public.employees e where e.id = e_id and e.hub_id = p_hub
                     and e.archived_at is null and e.status = 'active'
                     and e.profile_id is distinct from auth.uid()) then
      continue;
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(e_id::text || ':' || today::text, 0));
    select * into latest from public.wf_pending_snapshots
      where employee_id = e_id and work_date = today and hub_id = p_hub order by id desc limit 1;
    -- Skip staff who already have an approved zero entry.
    if latest.id is not null and latest.pending_count = 0
       and exists (select 1 from public.wf_pending_approvals a
                   where a.snapshot_id = latest.id and a.return_reason is null) then
      continue;
    end if;
    insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by, proxy_reason)
      values (e_id, p_hub, today, 0, auth.uid(), reason)
      returning id into snap_id;
    insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
      values (snap_id, auth.uid(), null);
    touched := touched + 1;
  end loop;
  return touched;
end $$;

-- ---------------------------------------------------------------------
-- 4. queue summary: `locked` from the single helper
-- ---------------------------------------------------------------------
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

-- grants are re-stated because create-or-replace keeps them, but a fresh database must not rely on that
revoke all on function public.wf_register_duty_assign(uuid, text, uuid, boolean, text) from public, anon;
revoke all on function public.wf_pending_backup_save(uuid, integer, text) from public, anon;
revoke all on function public.wf_pending_manager_save(uuid, uuid, date, bigint, integer, text, boolean, boolean) from public, anon;
revoke all on function public.wf_pending_backdate_save(uuid, uuid, date, integer, text) from public, anon;
revoke all on function public.wf_pending_mark_leave(uuid, date, uuid[], text) from public, anon;
revoke all on function public.wf_pending_queue_summary(uuid) from public, anon;
grant execute on function public.wf_register_duty_assign(uuid, text, uuid, boolean, text) to authenticated;
grant execute on function public.wf_pending_backup_save(uuid, integer, text) to authenticated;
grant execute on function public.wf_pending_manager_save(uuid, uuid, date, bigint, integer, text, boolean, boolean) to authenticated;
grant execute on function public.wf_pending_backdate_save(uuid, uuid, date, integer, text) to authenticated;
grant execute on function public.wf_pending_mark_leave(uuid, date, uuid[], text) to authenticated;
grant execute on function public.wf_pending_queue_summary(uuid) to authenticated;
