-- =====================================================================
-- HK-FINAL-01 — Pending/Return duty, day lock and approval history (GitHub Issue #316)
--
--  HK-BUG-01  Duty-based day lock.
--             wf_register_day_lock_set counted EVERY active employee of the hub (114 in production) instead of the
--             pending/return duty roster. Now the people who owe a count are the MAIN duty roster of that day
--             (private.wf_pending_roster). An empty roster is refused ("not complete") — it is never shown or locked as a
--             finished register. Approved leave (leave_requests.status = 'approved') excuses a person. Nobody is assigned
--             automatically: the roster stays exactly what managers set on the duty page.
--             The archive (private.hk_day_rows, pending branch) uses the same roster: no roster ⇒ draft, never final.
--             private.hk_duty_names (dashboard) now leaves out inactive / archived staff.
--  HK-BUG-02  Permanent approval and correction history.
--             wf_pending_manager_save "reopen" DELETED the approval row. Now it updates it in place, and every insert / update /
--             delete of wf_pending_approvals is copied by a trigger into the append-only wf_pending_decision_log (with the
--             previous values). Every lock / unlock of a day is copied into the append-only wf_register_day_lock_events
--             (a re-lock used to wipe the earlier unlock reason). Both logs refuse UPDATE / DELETE / TRUNCATE.
--             New read RPC wf_pending_history(hub, date) for managers.
--  HK-BUG-03  Duty-based report submit permission.
--             wf_pending_today (staff path) had no duty check while wf_pending_backup_save required one. Rule now, for
--             all three paths:
--               * hub HAS a main roster for today → only roster people (main or backup) may submit their own count;
--                 a backup may cover only a MAIN roster person; a manager's on-behalf entry is for roster people only.
--               * hub has NO main roster yet → staff, backup (caller still on the duty list) and manager paths stay as
--                 before (live work is not blocked before the roster is set up), but the day cannot be locked and is
--                 never shown as complete.
--             A manager may now also write on behalf of a RETURNED entry (it used to be stuck until the staff resubmitted).
--
--  Concurrency: saves take a shared hub-day advisory lock, the day lock takes the exclusive one, so a count cannot slip in
--               between "nobody is missing" and the lock row.
--  Nothing is deleted. No existing snapshot, approval or lock is changed. Existing approvals / locks are copied once into
--  the new logs (marked backfill). Function signatures are unchanged; jsonb results only gain keys.
--  Rollback: docs/HK_FINAL_01_ROLLBACK.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. roster helper: who is on the pending/return duty of a hub on a date (active staff only)
-- ---------------------------------------------------------------------
create or replace function private.wf_pending_roster(p_hub uuid, p_date date)
returns table (employee_id uuid, name text, profile_id uuid, is_backup boolean, on_leave boolean)
language sql stable security definer set search_path = '' as $$
  select distinct on (e.id) e.id, e.full_name, e.profile_id, d.is_backup,
         exists (select 1 from public.leave_requests lr
                  where lr.employee_id = e.id and lr.status = 'approved'
                    and p_date between lr.from_date and lr.to_date)
    from public.wf_register_duty d
    join public.employees e on e.id = d.employee_id
   where d.hub_id = p_hub and d.register_kind = 'pending_return'
     and e.hub_id = p_hub and e.archived_at is null and e.status = 'active'
     and (d.assigned_at at time zone 'Asia/Dhaka')::date <= p_date
     and (d.retired_at is null or (d.retired_at at time zone 'Asia/Dhaka')::date > p_date)
   order by e.id, d.is_backup          -- main first
$$;

-- hub-day key shared by every pending write and the day lock
create or replace function private.wf_pending_day_key(p_hub uuid, p_date date)
returns bigint language sql immutable set search_path = '' as $$
  select pg_catalog.hashtextextended('pending-day:' || p_hub::text || ':' || p_date::text, 0)
$$;

-- dashboard duty names: inactive / archived people are not on duty any more
-- (body from 20261129180000_hk02_attendance_register.sql — attendance still lists every active staff member of the hub;
--  only the duty branch gains the active / not-archived filter)
create or replace function private.hk_duty_names(p_kind text, p_hub uuid)
returns table (employee_id uuid, name text, is_backup boolean, profile_id uuid)
language sql stable security definer set search_path = '' as $$
  select distinct on (u.id) u.id, u.full_name, u.is_backup, u.profile_id from (
    select e.id, e.full_name, d.is_backup, e.profile_id
      from public.wf_register_duty d
      join public.employees e on e.id = d.employee_id
     where d.hub_id = p_hub and d.register_kind = p_kind and d.retired_at is null
       and e.archived_at is null and e.status = 'active'
    union all
    select e.id, e.full_name, false, e.profile_id
      from public.employees e
     where p_kind = 'attendance' and e.hub_id = p_hub and e.archived_at is null and e.status = 'active'
  ) u
  order by u.id, u.is_backup;  -- primary first
$$;

-- ---------------------------------------------------------------------
-- 1. append-only history tables
-- ---------------------------------------------------------------------
create table if not exists public.wf_pending_decision_log (
  id bigint generated always as identity primary key,
  snapshot_id bigint not null references public.wf_pending_snapshots(id),
  op text not null check (op in ('approve', 'return', 'reopen', 'change', 'remove', 'backfill')),
  actor uuid,
  at timestamptz not null default now(),
  approved_by uuid,
  return_reason text,
  prev_approved_by uuid,
  prev_approved_at timestamptz,
  prev_return_reason text
);
alter table public.wf_pending_decision_log enable row level security;
revoke all on public.wf_pending_decision_log from public, anon, authenticated;
create index if not exists wf_pending_decision_log_snapshot on public.wf_pending_decision_log (snapshot_id);

create table if not exists public.wf_register_day_lock_events (
  id bigint generated always as identity primary key,
  hub_id uuid not null references public.hubs(id),
  work_date date not null,
  register_kind text not null,
  action text not null check (action in ('lock', 'unlock', 'backfill_lock', 'backfill_unlock')),
  actor uuid,
  reason text,
  at timestamptz not null default now()
);
alter table public.wf_register_day_lock_events enable row level security;
revoke all on public.wf_register_day_lock_events from public, anon, authenticated;
create index if not exists wf_register_day_lock_events_hub_day on public.wf_register_day_lock_events (hub_id, work_date);

create or replace function private.wf_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'History is append-only — ইতিহাস মুছা বা বদলানো যায় না' using errcode = '42501';
end $$;

drop trigger if exists wf_pending_decision_log_append_only on public.wf_pending_decision_log;
create trigger wf_pending_decision_log_append_only before update or delete or truncate on public.wf_pending_decision_log
  for each statement execute function private.wf_append_only();
drop trigger if exists wf_register_day_lock_events_append_only on public.wf_register_day_lock_events;
create trigger wf_register_day_lock_events_append_only before update or delete or truncate on public.wf_register_day_lock_events
  for each statement execute function private.wf_append_only();

-- every change of an approval row is copied into the log, whatever function made it
create or replace function private.wf_pending_approval_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.wf_pending_decision_log (snapshot_id, op, actor, approved_by, return_reason)
      values (new.snapshot_id, case when new.return_reason is null then 'approve' else 'return' end,
              coalesce(auth.uid(), new.approved_by), new.approved_by, new.return_reason);
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.wf_pending_decision_log (snapshot_id, op, actor, approved_by, return_reason,
                                                prev_approved_by, prev_approved_at, prev_return_reason)
      values (new.snapshot_id,
              case when old.return_reason is null and new.return_reason is not null then 'reopen' else 'change' end,
              coalesce(auth.uid(), new.approved_by), new.approved_by, new.return_reason,
              old.approved_by, old.approved_at, old.return_reason);
    return new;
  else
    insert into public.wf_pending_decision_log (snapshot_id, op, actor, prev_approved_by, prev_approved_at, prev_return_reason)
      values (old.snapshot_id, 'remove', auth.uid(), old.approved_by, old.approved_at, old.return_reason);
    return old;
  end if;
end $$;

drop trigger if exists wf_pending_approvals_audit on public.wf_pending_approvals;
create trigger wf_pending_approvals_audit after insert or update or delete on public.wf_pending_approvals
  for each row execute function private.wf_pending_approval_audit();

create or replace function private.wf_day_lock_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or (old.unlocked_at is not null and new.unlocked_at is null) then
    insert into public.wf_register_day_lock_events (hub_id, work_date, register_kind, action, actor)
      values (new.hub_id, new.work_date, new.register_kind, 'lock', coalesce(auth.uid(), new.locked_by));
  elsif old.unlocked_at is null and new.unlocked_at is not null then
    insert into public.wf_register_day_lock_events (hub_id, work_date, register_kind, action, actor, reason)
      values (new.hub_id, new.work_date, new.register_kind, 'unlock', coalesce(auth.uid(), new.unlocked_by), new.unlock_reason);
  end if;
  return new;
end $$;

drop trigger if exists wf_register_day_lock_audit on public.wf_register_day_lock;
create trigger wf_register_day_lock_audit after insert or update on public.wf_register_day_lock
  for each row execute function private.wf_day_lock_audit();

-- one-time copy of what exists today (production: 0 approvals, 0 locks on 2026-12-01)
insert into public.wf_pending_decision_log (snapshot_id, op, actor, at, approved_by, return_reason)
  select a.snapshot_id, 'backfill', a.approved_by, a.approved_at, a.approved_by, a.return_reason
    from public.wf_pending_approvals a
   where not exists (select 1 from public.wf_pending_decision_log g where g.snapshot_id = a.snapshot_id);
insert into public.wf_register_day_lock_events (hub_id, work_date, register_kind, action, actor, at)
  select l.hub_id, l.work_date, l.register_kind, 'backfill_lock', l.locked_by, l.locked_at
    from public.wf_register_day_lock l
   where not exists (select 1 from public.wf_register_day_lock_events g
                      where g.hub_id = l.hub_id and g.work_date = l.work_date and g.register_kind = l.register_kind);
insert into public.wf_register_day_lock_events (hub_id, work_date, register_kind, action, actor, reason, at)
  select l.hub_id, l.work_date, l.register_kind, 'backfill_unlock', l.unlocked_by, l.unlock_reason, l.unlocked_at
    from public.wf_register_day_lock l
   where l.unlocked_at is not null
     and not exists (select 1 from public.wf_register_day_lock_events g
                      where g.hub_id = l.hub_id and g.work_date = l.work_date and g.register_kind = l.register_kind
                        and g.action = 'backfill_unlock');

-- ---------------------------------------------------------------------
-- 2. HK-BUG-01: the day lock counts the MAIN duty roster; an empty roster is refused
-- ---------------------------------------------------------------------
create or replace function public.wf_register_day_lock_set(
  p_hub uuid, p_date date, p_kind text default 'pending_return'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  zone uuid; today date := private.wf_today();
  roster_n integer; leave_n integer; missing_n integer; waiting_n integer;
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

  -- exclusive hub-day lock: no pending write can land between the checks below and the lock row
  perform pg_catalog.pg_advisory_xact_lock(private.wf_pending_day_key(p_hub, p_date));

  select count(*) filter (where true), count(*) filter (where r.on_leave)
    into roster_n, leave_n
    from private.wf_pending_roster(p_hub, p_date) r where not r.is_backup;
  if roster_n = 0 then
    raise exception 'দায়িত্বপ্রাপ্ত কর্মীর তালিকা খালি — আগে পেন্ডিং খাতার দায়িত্ব দিন; খালি তালিকা সম্পন্ন খাতা নয় (no duty roster)'
      using errcode = '22023';
  end if;

  select count(*) into missing_n
    from private.wf_pending_roster(p_hub, p_date) r
   where not r.is_backup and not r.on_leave
     and not exists (
       select 1 from public.wf_pending_snapshots s
       join public.wf_pending_approvals a on a.snapshot_id = s.id and a.return_reason is null
       where s.employee_id = r.employee_id and s.work_date = p_date and s.hub_id = p_hub
         and not exists (select 1 from public.wf_pending_snapshots n
                          where n.employee_id = s.employee_id and n.work_date = s.work_date and n.hub_id = s.hub_id
                            and n.id > s.id));
  if missing_n > 0 then
    raise exception '% জন দায়িত্বপ্রাপ্ত কর্মীর অনুমোদিত গণনা নেই (% on duty have no approved count)', missing_n, missing_n
      using errcode = '22023';
  end if;

  -- anybody's latest entry still waiting for review (also non-roster / backup entries) blocks the lock
  select count(*) into waiting_n
    from public.wf_pending_snapshots s
    left join public.wf_pending_approvals a on a.snapshot_id = s.id
   where s.hub_id = p_hub and s.work_date = p_date and a.snapshot_id is null
     and not exists (select 1 from public.wf_pending_snapshots n
                      where n.employee_id = s.employee_id and n.work_date = s.work_date and n.hub_id = s.hub_id
                        and n.id > s.id);
  if waiting_n > 0 then
    raise exception '%টি এন্ট্রি যাচাই বাকি (% entries wait for review)', waiting_n, waiting_n using errcode = '22023';
  end if;

  insert into public.wf_register_day_lock (hub_id, work_date, register_kind, locked_by)
    values (p_hub, p_date, p_kind, auth.uid())
    on conflict (hub_id, work_date, register_kind) do update
      set locked_by = excluded.locked_by, locked_at = now(),
          unlocked_at = null, unlocked_by = null, unlock_reason = null
      -- the earlier unlock (reason, who, when) is kept in wf_register_day_lock_events
    where public.wf_register_day_lock.unlocked_at is not null;
  if not found then
    raise exception 'এই দিন আগেই লক করা আছে (already locked)' using errcode = '22023';
  end if;
  return jsonb_build_object('locked', true, 'date', p_date, 'roster', roster_n, 'on_leave', leave_n);
end $$;

-- ---------------------------------------------------------------------
-- 3. HK-BUG-03: staff path — roster people only, once the hub has a roster
-- ---------------------------------------------------------------------
create or replace function public.wf_pending_today(p_count integer default null, p_work_date date default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  staff public.employees := private.wf_me();
  today date := private.wf_today();
  latest public.wf_pending_snapshots;
  decision public.wf_pending_approvals;
  roster_set boolean;
  my_role text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if staff.id is null or staff.hub_id is null then
    if p_count is null then return null; end if;
    raise exception 'An active hub assignment is required' using errcode = '42501';
  end if;

  select exists (select 1 from private.wf_pending_roster(staff.hub_id, today) r where not r.is_backup)
    into roster_set;
  select case when r.is_backup then 'backup' else 'main' end into my_role
    from private.wf_pending_roster(staff.hub_id, today) r where r.employee_id = staff.id;

  if p_count is not null then
    if p_work_date is distinct from today or p_count not between 0 and 100000 then
      raise exception 'Enter a count between 0 and 100000 for today' using errcode = '22023';
    end if;
    if roster_set and my_role is null then
      raise exception 'আপনি আজ পেন্ডিং ও রিটার্ন খাতার দায়িত্বে নেই — ম্যানেজারকে জানান (not on today''s duty roster)'
        using errcode = '42501';
    end if;
    perform pg_catalog.pg_advisory_xact_lock_shared(private.wf_pending_day_key(staff.hub_id, today));
    if private.wf_day_locked(staff.hub_id, today) then
      raise exception 'আজকের খাতা লক হয়ে গেছে' using errcode = '42501';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(staff.id::text || ':' || today::text, 0));
  end if;

  select * into latest from public.wf_pending_snapshots
    where employee_id = staff.id and work_date = today and hub_id = staff.hub_id order by id desc limit 1;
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
    'return_reason', decision.return_reason,
    'roster_set', roster_set,
    'duty', my_role,
    'can_submit', (not roster_set or my_role is not null),
    'locked', private.wf_day_locked(staff.hub_id, today)
  );
end $$;

-- ---------------------------------------------------------------------
-- 3. backup path — caller on the roster, target a MAIN roster person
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
  if not exists (select 1 from private.wf_pending_roster(me.hub_id, today) r where r.employee_id = me.id) then
    raise exception 'You are not on the pending/return duty list of this hub' using errcode = '42501';
  end if;
  -- with a main roster in place a backup covers a MAIN duty person only; a hub without a main roster keeps the
  -- earlier rule (any active teammate) so live work is not blocked before the roster is set up
  if exists (select 1 from private.wf_pending_roster(me.hub_id, today) r where not r.is_backup)
     and not exists (select 1 from private.wf_pending_roster(me.hub_id, today) r
                      where r.employee_id = tgt.id and not r.is_backup) then
    raise exception 'ব্যাকআপ শুধু মূল দায়িত্বপ্রাপ্ত কর্মীর হয়ে লেখা যায় (backup covers main duty staff only)' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock_shared(private.wf_pending_day_key(me.hub_id, today));
  if private.wf_day_locked(me.hub_id, today) then
    raise exception 'আজকের খাতা লক হয়ে গেছে' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(tgt.id::text || ':' || today::text, 0));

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
  -- a backup entry still waits for the manager (not auto-approved)
  return jsonb_build_object('snapshot_id', snap_id::text, 'count', p_count);
end $$;

-- ---------------------------------------------------------------------
-- 2 + 3. manager path — reopen keeps history; on-behalf entry for roster people; a returned entry can be rewritten
-- ---------------------------------------------------------------------
create or replace function public.wf_pending_manager_save(
  p_hub uuid, p_employee uuid, p_date date, p_snapshot bigint,
  p_count integer default null, p_reason text default null,
  p_return boolean default false, p_unlock boolean default false
) returns void language plpgsql security definer set search_path = '' as $$
declare
  zone uuid;
  latest public.wf_pending_snapshots;
  decision public.wf_pending_approvals;
  reason text := nullif(btrim(p_reason), '');
  new_id bigint;
  roster_set boolean;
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

  perform pg_catalog.pg_advisory_xact_lock_shared(private.wf_pending_day_key(p_hub, p_date));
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
  select * into decision from public.wf_pending_approvals where snapshot_id = latest.id;

  if p_snapshot is null or (p_count is not null and not coalesce(p_unlock, false)) then
    -- on-behalf entry: nothing written yet, or the latest entry was sent back
    if p_snapshot is not null and decision.return_reason is null then
      raise exception 'Only a returned entry can be rewritten — শুধু ফেরত দেওয়া এন্ট্রি নতুন করে লেখা যায়' using errcode = '22023';
    end if;
    if p_count is null or p_count not between 0 and 100000 or reason is null or length(reason) > 500 then
      raise exception 'Enter the count and its source or reason' using errcode = '22023';
    end if;
    select exists (select 1 from private.wf_pending_roster(p_hub, p_date) r where not r.is_backup) into roster_set;
    if roster_set and not exists (select 1 from private.wf_pending_roster(p_hub, p_date) r where r.employee_id = p_employee) then
      raise exception 'এই কর্মী আজ পেন্ডিং খাতার দায়িত্বে নেই (staff is not on today''s duty roster)' using errcode = '42501';
    end if;
    insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by, proxy_reason)
      values (p_employee, p_hub, p_date, p_count, auth.uid(), reason)
      returning id into new_id;
    -- the manager wrote it, so it is approved at once (logged by the approvals trigger)
    insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
      values (new_id, auth.uid(), null);
  elsif p_unlock then
    if reason is null or length(reason) > 500 then
      raise exception 'Enter a reason to reopen' using errcode = '22023';
    end if;
    -- HK-BUG-02: reopen updates the decision in place; the earlier approval stays in wf_pending_decision_log
    update public.wf_pending_approvals
       set approved_by = auth.uid(), approved_at = now(), return_reason = reason
     where snapshot_id = p_snapshot and return_reason is null;
    if not found then
      raise exception 'Only an approved entry can be reopened' using errcode = '40001';
    end if;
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
-- 4. manager summary: duty-based counts + name lists for every number (Smart dashboard)
-- ---------------------------------------------------------------------
create or replace function public.wf_pending_queue_summary(p_hub uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare zone uuid; today date := private.wf_today(); result jsonb;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false) then
    raise exception 'You may not view this hub' using errcode = '42501';
  end if;

  with ros as (
    select * from private.wf_pending_roster(p_hub, today)
  ), subs as (
    select distinct on (s.employee_id) s.employee_id, s.id as snap, s.pending_count, s.submitted_by,
           a.snapshot_id is not null and a.return_reason is null as approved,
           a.return_reason is not null as returned
      from public.wf_pending_snapshots s
      left join public.wf_pending_approvals a on a.snapshot_id = s.id
     where s.hub_id = p_hub and s.work_date = today
     order by s.employee_id, s.id desc
  ), people as (
    select coalesce(r.employee_id, u.employee_id) as id,
           coalesce(r.name, e.full_name) as name,
           coalesce(r.profile_id, e.profile_id) as profile_id,
           case when r.employee_id is null then 'outside' when r.is_backup then 'backup' else 'main' end as role,
           coalesce(r.on_leave, false) as on_leave,
           u.snap, u.pending_count, u.submitted_by,
           coalesce(u.approved, false) as approved, coalesce(u.returned, false) as returned
      from ros r
      full join subs u on u.employee_id = r.employee_id
      left join public.employees e on e.id = u.employee_id
  ), lists as (
    select
      count(*) filter (where role = 'main')::integer as total_main,
      count(*) filter (where role = 'backup')::integer as backups,
      count(*) filter (where role = 'main' and on_leave)::integer as on_leave_n,
      count(*) filter (where role = 'main' and not on_leave)::integer as due_n,
      count(*) filter (where role = 'main' and not on_leave and approved)::integer as due_ok,
      count(*) filter (where approved)::integer as approved_n,
      count(*) filter (where snap is not null and not approved and not returned)::integer as review_n,
      count(*) filter (where returned)::integer as returned_n,
      count(*) filter (where role = 'main' and not on_leave and snap is null)::integer as missing_n,
      count(*) filter (where snap is not null and submitted_by is not distinct from profile_id)::integer as self_n,
      count(*) filter (where snap is not null and submitted_by is distinct from profile_id)::integer as mgr_n,
      count(*) filter (where role = 'outside')::integer as outside_n,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name)
               filter (where role = 'main' and not on_leave and snap is null), '[]'::jsonb) as missing_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'count', pending_count) order by name)
               filter (where approved), '[]'::jsonb) as approved_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'count', pending_count) order by name)
               filter (where snap is not null and not approved and not returned), '[]'::jsonb) as review_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'count', pending_count) order by name)
               filter (where returned), '[]'::jsonb) as returned_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name)
               filter (where role = 'main' and on_leave), '[]'::jsonb) as leave_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'count', pending_count) order by name)
               filter (where snap is not null and submitted_by is not distinct from profile_id), '[]'::jsonb) as self_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'count', pending_count) order by name)
               filter (where snap is not null and submitted_by is distinct from profile_id), '[]'::jsonb) as mgr_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role) order by name)
               filter (where role in ('main', 'backup')), '[]'::jsonb) as roster_l,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'role', role, 'on_leave', on_leave)), '[]'::jsonb) as roles_l
    from people
  )
  select jsonb_build_object(
    'date', today,
    'roster_set', l.total_main > 0,
    'total_staff', l.total_main,              -- MAIN duty roster (was: every active employee)
    'backup_count', l.backups,
    'on_leave', l.on_leave_n,
    'approved', l.approved_n,
    'review_pending', l.review_n,
    'returned', l.returned_n,
    'not_submitted_count', l.missing_n,
    'not_submitted_people', l.missing_l,
    'self_written', l.self_n,
    'manager_written', l.mgr_n,
    'outside_roster', l.outside_n,
    'completion', case when l.due_n > 0 then round(100.0 * l.due_ok / l.due_n)::integer end,
    'lists', jsonb_build_object('roster', l.roster_l, 'approved', l.approved_l, 'review', l.review_l,
                                'returned', l.returned_l, 'missing', l.missing_l, 'on_leave', l.leave_l,
                                'self', l.self_l, 'manager', l.mgr_l),
    'roles', l.roles_l,
    'locked', private.wf_day_locked(p_hub, today)
  ) into result from lists l;
  return result;
end $$;

-- ---------------------------------------------------------------------
-- 5. history read: every decision and every lock / unlock of one hub-day
-- ---------------------------------------------------------------------
create or replace function public.wf_pending_history(p_hub uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare zone uuid;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null or p_date is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false) then
    raise exception 'You may not view this hub' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'date', p_date,
    'decisions', coalesce((select jsonb_agg(jsonb_build_object(
        'at', g.at, 'op', g.op, 'employee', e.full_name, 'count', s.pending_count,
        'actor', coalesce((select x.full_name from public.employees x where x.profile_id = g.actor order by x.archived_at nulls first limit 1), 'system'), 'reason', g.return_reason,
        'prev_reason', g.prev_return_reason, 'prev_at', g.prev_approved_at) order by g.at, g.id)
      from public.wf_pending_decision_log g
      join public.wf_pending_snapshots s on s.id = g.snapshot_id
      join public.employees e on e.id = s.employee_id
     where s.hub_id = p_hub and s.work_date = p_date), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'at', s.submitted_at, 'employee', e.full_name, 'count', s.pending_count,
        'by', coalesce((select x.full_name from public.employees x where x.profile_id = s.submitted_by order by x.archived_at nulls first limit 1), 'system'), 'self', s.submitted_by is not distinct from e.profile_id,
        'note', s.proxy_reason) order by s.id)
      from public.wf_pending_snapshots s
      join public.employees e on e.id = s.employee_id
     where s.hub_id = p_hub and s.work_date = p_date), '[]'::jsonb),
    'locks', coalesce((select jsonb_agg(jsonb_build_object(
        'at', k.at, 'action', k.action, 'actor', coalesce((select x.full_name from public.employees x where x.profile_id = k.actor order by x.archived_at nulls first limit 1), 'system'), 'reason', k.reason) order by k.at, k.id)
      from public.wf_register_day_lock_events k
     where k.hub_id = p_hub and k.work_date = p_date), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------
-- 7. archive (HK-01 main register): pending branch uses the duty roster — body copied from 20261201090000, only that branch differs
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

-- ---------------------------------------------------------------------
-- 6. grants
-- ---------------------------------------------------------------------
revoke all on function private.wf_pending_roster(uuid, date) from public, anon, authenticated;
revoke all on function private.wf_pending_day_key(uuid, date) from public, anon, authenticated;
revoke all on function private.hk_duty_names(text, uuid) from public, anon, authenticated;
revoke all on function private.wf_append_only() from public, anon, authenticated;
revoke all on function private.wf_pending_approval_audit() from public, anon, authenticated;
revoke all on function private.wf_day_lock_audit() from public, anon, authenticated;
revoke all on function private.hk_day_rows(text, uuid, date, date) from public, anon, authenticated;
revoke all on function public.wf_register_day_lock_set(uuid, date, text) from public, anon;
revoke all on function public.wf_pending_today(integer, date) from public, anon;
revoke all on function public.wf_pending_backup_save(uuid, integer, text) from public, anon;
revoke all on function public.wf_pending_manager_save(uuid, uuid, date, bigint, integer, text, boolean, boolean) from public, anon;
revoke all on function public.wf_pending_queue_summary(uuid) from public, anon;
revoke all on function public.wf_pending_history(uuid, date) from public, anon;
grant execute on function public.wf_register_day_lock_set(uuid, date, text) to authenticated;
grant execute on function public.wf_pending_today(integer, date) to authenticated;
grant execute on function public.wf_pending_backup_save(uuid, integer, text) to authenticated;
grant execute on function public.wf_pending_manager_save(uuid, uuid, date, bigint, integer, text, boolean, boolean) to authenticated;
grant execute on function public.wf_pending_queue_summary(uuid) to authenticated;
grant execute on function public.wf_pending_history(uuid, date) to authenticated;
