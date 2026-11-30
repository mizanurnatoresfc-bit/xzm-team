-- Rollback for 20261130120000_hub_registers_audit_fixes and 20261130130000_hub_register_switches (production ndgnhvbpmtxrpplgsslz).
-- Restores the six functions to the versions that were live before (same code as 20261128120000_hub_registers_fixes.sql; the live copies carried no comments).
-- Nothing is deleted by the migrations, so no data needs restoring: the duty-index step retired no row (0 duplicates on the day of release).
-- Run in this order inside one transaction.
begin;
drop function if exists public.hub_register_switch_set(text, boolean);
drop function if exists public.hub_register_switches();
drop function if exists private.hub_register_switch_defaults();
delete from public.system_settings where key = 'hub_registers.switches';
drop index if exists public.wf_register_duty_active_uq;
CREATE OR REPLACE FUNCTION public.wf_pending_backdate_save(p_hub uuid, p_employee uuid, p_date date, p_count integer, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_employee::text || ':' || p_date::text, 0));

  insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by, proxy_reason)
    values (p_employee, p_hub, p_date, p_count, auth.uid(), 'backdated: ' || reason)
    returning id into snap_id;
  insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
    values (snap_id, auth.uid(), null);
end $function$
;
CREATE OR REPLACE FUNCTION public.wf_pending_backup_save(p_for_employee uuid, p_count integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.employees := private.wf_me();
  tgt public.employees;
  today date := private.wf_today();
  reason text := nullif(btrim(p_reason), '');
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

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(tgt.id::text || ':' || today::text, 0));
  insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by, proxy_reason)
    values (tgt.id, me.hub_id, today, p_count, auth.uid(),
            'backup: ' || coalesce(me.full_name, auth.uid()::text) || ' — ' || reason)
    returning id into snap_id;
  -- Backup entries still await manager approval (not auto-approved) — ম্যানেজার যাচাই করবেন
  return jsonb_build_object('snapshot_id', snap_id::text, 'count', p_count);
end $function$
;
CREATE OR REPLACE FUNCTION public.wf_pending_manager_save(p_hub uuid, p_employee uuid, p_date date, p_snapshot bigint, p_count integer DEFAULT NULL::integer, p_reason text DEFAULT NULL::text, p_return boolean DEFAULT false, p_unlock boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.wf_pending_mark_leave(p_hub uuid, p_date date, p_employees uuid[], p_reason text DEFAULT 'ছুটি / অনুপস্থিত'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.wf_pending_queue_summary(p_hub uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    'locked', coalesce((select unlocked_at is null from public.wf_register_day_lock
                         where hub_id = p_hub and work_date = today
                           and register_kind in ('pending_return','all')
                         order by register_kind desc limit 1), false)
  );
end $function$
;
CREATE OR REPLACE FUNCTION public.wf_register_duty_assign(p_hub uuid, p_kind text, p_employee uuid, p_is_backup boolean DEFAULT false, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  select id into dup_id from public.wf_register_duty
    where hub_id = p_hub and register_kind = p_kind and employee_id = p_employee
      and is_backup = coalesce(p_is_backup, false) and retired_at is null;
  if dup_id is not null then return dup_id; end if;
  insert into public.wf_register_duty (hub_id, register_kind, employee_id, is_backup, assigned_by, note)
    values (p_hub, p_kind, p_employee, coalesce(p_is_backup, false), auth.uid(),
            nullif(btrim(p_note), ''))
    returning id into new_id;
  return new_id;
end $function$
;
drop function if exists private.wf_day_locked(uuid, date);
grant execute on function public.wf_pending_backup_save(uuid, integer, text) to authenticated;
grant execute on function public.wf_pending_manager_save(uuid, uuid, date, bigint, integer, text, boolean, boolean) to authenticated;
grant execute on function public.wf_pending_backdate_save(uuid, uuid, date, integer, text) to authenticated;
grant execute on function public.wf_pending_mark_leave(uuid, date, uuid[], text) to authenticated;
grant execute on function public.wf_pending_queue_summary(uuid) to authenticated;
grant execute on function public.wf_register_duty_assign(uuid, text, uuid, boolean, text) to authenticated;
commit;
