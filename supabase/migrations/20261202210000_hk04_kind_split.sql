-- =====================================================================
-- HK-04 PR-UI-01 — split one row per (employee, date) into two rows per (employee, date, kind):
--   * kind = 'pickup'  → pickup_parcels, pickup_merchants (the row's return_* columns are always 0)
--   * kind = 'return'  → return_parcels, return_merchants (the row's pickup_* columns are always 0)
--
-- Why: the owner (PR-UI-01, 02 Dec 2026) wants two compact cards on the rider's panel with their own
-- Submit buttons, their own waiting/approved/returned status, and their own manager approval. Keeping
-- one row with four numbers and one status cannot carry two independent approval states; splitting by
-- kind does — with ONE append-only entry row per side, decided on its own, counted on its own.
--
-- Additive + safe: every existing row is copied into a 'return' twin (same numbers, same status, same
-- revision, same audit trail) and the original row is relabelled 'pickup' with its return numbers zeroed.
-- The legacy nine-arg `hk4_save(uuid,date,int,int,int,int,text,uuid,int)` is KEPT as a thin shim so the
-- live frontend keeps working until PR-UI-01 PR-2 (the two-card UI) ships; both sides are written with
-- the new kind-aware core. `hk4_my` and `hk4_day` return BOTH the new per-kind shape AND the legacy
-- aggregated shape, again so the old UI keeps running during the gap.
--
-- Rollback (nothing new depends on it yet):
--   alter table public.hk4_entries drop constraint if exists hk4_entries_kind_side;
--   alter table public.hk4_entries drop constraint if exists hk4_entries_employee_date_kind_key;
--   alter table public.hk4_entries alter column kind drop not null;
--   -- Merge each twin pair back into one row:
--   begin; alter table public.hk4_entries disable trigger hk4_entries_no_delete;
--     update public.hk4_entries p
--        set return_parcels = r.return_parcels, return_merchants = r.return_merchants
--       from public.hk4_entries r
--      where p.employee_id = r.employee_id and p.work_date = r.work_date
--        and p.kind = 'pickup' and r.kind = 'return';
--     delete from public.hk4_entries where kind = 'return';
--   alter table public.hk4_entries enable trigger hk4_entries_no_delete; commit;
--   alter table public.hk4_entries add constraint hk4_entries_employee_id_work_date_key unique (employee_id, work_date);
--   alter table public.hk4_entries drop column kind;
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Schema: add the kind column, split the rows, lock the new shape
-- ---------------------------------------------------------------------
alter table public.hk4_entries add column if not exists kind text
  check (kind is null or kind in ('pickup', 'return'));

-- Split every un-kinded row into pickup + return twins. The prevent_delete trigger stays on throughout —
-- we only INSERT and UPDATE (the old row keeps its id as the pickup side), so no deletes are issued.
do $$
declare r public.hk4_entries;
begin
  for r in select * from public.hk4_entries where kind is null loop
    -- Insert the return twin FIRST (while the unique constraint is still on (employee_id, work_date)
    -- we would collide, so we drop the old unique next — but PostgreSQL defers unique checks only
    -- within one statement, not across statements. So drop the constraint before the split.
    null;
  end loop;
end $$;

-- Drop the one-row-per-day unique so twins can live side by side; the per-kind unique below replaces it.
alter table public.hk4_entries drop constraint if exists hk4_entries_employee_id_work_date_key;

-- Now do the actual split (loop-free, two statements):
-- (a) copy every un-kinded row into a new 'return' row carrying only the return numbers,
insert into public.hk4_entries (
  hub_id, zone_id, employee_id, work_date, kind,
  pickup_parcels, pickup_merchants, return_parcels, return_merchants,
  note, status, revision, written_by, corrected_by_manager, return_reason,
  decided_by, decided_at, created_at, created_by, updated_at, updated_by)
select
  hub_id, zone_id, employee_id, work_date, 'return',
  0, 0, return_parcels, return_merchants,
  note, status, revision, written_by, corrected_by_manager, return_reason,
  decided_by, decided_at, created_at, created_by, updated_at, updated_by
  from public.hk4_entries where kind is null;
-- (b) relabel every original row as 'pickup' and zero its return side.
update public.hk4_entries set kind = 'pickup', return_parcels = 0, return_merchants = 0 where kind is null;

alter table public.hk4_entries alter column kind set not null;
-- replicate every original log row onto the new 'return' twin, so each side carries its own history.
insert into public.hk4_entry_log (entry_id, revision, action, from_vals, to_vals, note, by_user, at)
select r.id, l.revision, l.action, l.from_vals, l.to_vals, l.note, l.by_user, l.at
  from public.hk4_entries p
  join public.hk4_entries r on r.employee_id = p.employee_id and r.work_date = p.work_date and r.kind = 'return'
  join public.hk4_entry_log l on l.entry_id = p.id
 where p.kind = 'pickup'
   and not exists (select 1 from public.hk4_entry_log l2 where l2.entry_id = r.id);
-- also stamp an initial "split from PR-UI-01" line on both twins so the audit trail is explicit.
insert into public.hk4_entry_log (entry_id, revision, action, from_vals, to_vals, note)
select x.id, x.revision + 1, 'edited', jsonb_build_object('status', x.status),
       jsonb_build_object('status', x.status, 'kind', x.kind, 'split', true),
       'PR-UI-01 split: one-row-per-day entries were split into pickup + return twins'
  from public.hk4_entries x
 where not exists (select 1 from public.hk4_entry_log l where l.entry_id = x.id and l.action = 'edited' and l.note like 'PR-UI-01 split%');

alter table public.hk4_entries add constraint hk4_entries_employee_date_kind_key
  unique (employee_id, work_date, kind);

-- A pickup row only uses its pickup side; a return row only uses its return side. Prevents regressions.
alter table public.hk4_entries add constraint hk4_entries_kind_side check (
  (kind = 'pickup' and return_parcels = 0 and return_merchants = 0)
  or (kind = 'return' and pickup_parcels = 0 and pickup_merchants = 0));

create index if not exists hk4_entries_hub_day_kind on public.hk4_entries (hub_id, work_date, kind);

-- ---------------------------------------------------------------------
-- 2. The row-level reader is now split by kind. Everything downstream reads this.
-- ---------------------------------------------------------------------
create or replace function private.hk4_rows_kind(p_hub uuid, p_date date, p_kind text) returns table (
  employee_id uuid, name text, code text, position_name text, is_backup boolean, assigned boolean, on_leave boolean, is_self boolean,
  entry_id uuid, parcels integer, merchants integer,
  status text, revision integer, written_by text, corrected_by_manager boolean, note text, return_reason text,
  submitted_at timestamptz, updated_at timestamptz, decided_by_name text, decided_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with a as (select * from private.hk4_assigned(p_hub, p_date)),
  ids as (
    select a.employee_id from a
    union
    select x.employee_id from public.hk4_entries x where x.hub_id = p_hub and x.work_date = p_date and x.kind = p_kind)
  select e.id, e.full_name, e.employee_code::text,
         (select coalesce(nullif(po.name_bn, ''), po.name) from public.positions po where po.id = e.position_id),
         coalesce(a.is_backup, false), a.employee_id is not null, private.wf_leave_on(e.id, p_date) is not null,
         e.profile_id is not null and e.profile_id = auth.uid(),
         x.id,
         case when p_kind = 'pickup' then x.pickup_parcels else x.return_parcels end,
         case when p_kind = 'pickup' then x.pickup_merchants else x.return_merchants end,
         x.status, x.revision, x.written_by, x.corrected_by_manager, x.note, x.return_reason,
         x.created_at, x.updated_at, (select pr.full_name from public.profiles pr where pr.id = x.decided_by), x.decided_at
    from ids
    join public.employees e on e.id = ids.employee_id
    left join a on a.employee_id = ids.employee_id
    left join public.hk4_entries x on x.employee_id = ids.employee_id and x.work_date = p_date and x.hub_id = p_hub and x.kind = p_kind
   order by e.full_name, e.id
$$;

-- Legacy combined view: one row per person for the day with BOTH numbers (used by the old aggregated shape
-- while PR-2 frontend is still being rolled out). It joins the two twin rows per person back into one view.
create or replace function private.hk4_rows(p_hub uuid, p_date date) returns table (
  employee_id uuid, name text, code text, position_name text, is_backup boolean, assigned boolean, on_leave boolean, is_self boolean,
  entry_id uuid, pickup_parcels integer, pickup_merchants integer, return_parcels integer, return_merchants integer,
  status text, revision integer, written_by text, corrected_by_manager boolean, note text, return_reason text,
  submitted_at timestamptz, updated_at timestamptz, decided_by_name text, decided_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with a as (select * from private.hk4_assigned(p_hub, p_date)),
  ids as (
    select a.employee_id from a
    union
    select x.employee_id from public.hk4_entries x where x.hub_id = p_hub and x.work_date = p_date)
  select e.id, e.full_name, e.employee_code::text,
         (select coalesce(nullif(po.name_bn, ''), po.name) from public.positions po where po.id = e.position_id),
         coalesce(a.is_backup, false), a.employee_id is not null, private.wf_leave_on(e.id, p_date) is not null,
         e.profile_id is not null and e.profile_id = auth.uid(),
         coalesce(xp.id, xr.id),
         coalesce(xp.pickup_parcels, 0), coalesce(xp.pickup_merchants, 0),
         coalesce(xr.return_parcels, 0), coalesce(xr.return_merchants, 0),
         -- combined status: 'approved' only if both twins are approved; 'submitted' if any still waits; 'returned' if any was sent back; else the lone twin's status
         case
           when xp.status = 'approved' and xr.status = 'approved' then 'approved'
           when xp.status = 'returned' or xr.status = 'returned' then 'returned'
           when xp.status = 'submitted' or xr.status = 'submitted' then 'submitted'
           else coalesce(xp.status, xr.status) end,
         greatest(coalesce(xp.revision, 0), coalesce(xr.revision, 0)),
         coalesce(xp.written_by, xr.written_by),
         coalesce(xp.corrected_by_manager, false) or coalesce(xr.corrected_by_manager, false),
         coalesce(xp.note, xr.note),
         coalesce(xp.return_reason, xr.return_reason),
         least(xp.created_at, xr.created_at),
         greatest(xp.updated_at, xr.updated_at),
         coalesce((select pr.full_name from public.profiles pr where pr.id = xp.decided_by),
                  (select pr.full_name from public.profiles pr where pr.id = xr.decided_by)),
         greatest(xp.decided_at, xr.decided_at)
    from ids
    join public.employees e on e.id = ids.employee_id
    left join a on a.employee_id = ids.employee_id
    left join public.hk4_entries xp on xp.employee_id = ids.employee_id and xp.work_date = p_date and xp.hub_id = p_hub and xp.kind = 'pickup'
    left join public.hk4_entries xr on xr.employee_id = ids.employee_id and xr.work_date = p_date and xr.hub_id = p_hub and xr.kind = 'return'
   order by e.full_name, e.id
$$;

-- ---------------------------------------------------------------------
-- 3. Entry JSON (new shape carries parcels/merchants + kind; legacy shape keeps four numbers)
-- ---------------------------------------------------------------------
create or replace function private.hk4_entry_kind_json(x public.hk4_entries) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'work_date', x.work_date, 'kind', x.kind,
    'status', x.status, 'revision', x.revision,
    'parcels',   case when x.kind = 'pickup' then x.pickup_parcels   else x.return_parcels   end,
    'merchants', case when x.kind = 'pickup' then x.pickup_merchants else x.return_merchants end,
    'note', x.note, 'return_reason', x.return_reason,
    'written_by', x.written_by, 'corrected_by_manager', x.corrected_by_manager,
    'submitted_at', x.created_at, 'updated_at', x.updated_at)
$$;

-- Legacy combined JSON kept for the old UI: picks up BOTH twins for the same (employee, date) and shows
-- the four numbers as before. Used by hk4_my's 'entry' field and hk4_day's people[].entry field.
create or replace function private.hk4_entry_combined_json(p_employee uuid, p_date date, p_hub uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with xp as (select * from public.hk4_entries where employee_id = p_employee and work_date = p_date and hub_id = p_hub and kind = 'pickup'),
       xr as (select * from public.hk4_entries where employee_id = p_employee and work_date = p_date and hub_id = p_hub and kind = 'return')
  select case when (select id from xp) is null and (select id from xr) is null then null else
    jsonb_build_object(
      'id', coalesce((select id from xp), (select id from xr)),
      'work_date', p_date,
      'pickup_parcels',   coalesce((select pickup_parcels from xp), 0),
      'pickup_merchants', coalesce((select pickup_merchants from xp), 0),
      'return_parcels',   coalesce((select return_parcels from xr), 0),
      'return_merchants', coalesce((select return_merchants from xr), 0),
      'status', case
        when coalesce((select status from xp), 'approved') = 'approved' and coalesce((select status from xr), 'approved') = 'approved' then 'approved'
        when (select status from xp) = 'returned' or (select status from xr) = 'returned' then 'returned'
        when (select status from xp) = 'submitted' or (select status from xr) = 'submitted' then 'submitted'
        else coalesce((select status from xp), (select status from xr)) end,
      'revision', greatest(coalesce((select revision from xp), 0), coalesce((select revision from xr), 0)),
      'note', coalesce((select note from xp), (select note from xr)),
      'return_reason', coalesce((select return_reason from xp), (select return_reason from xr)),
      'written_by', coalesce((select written_by from xp), (select written_by from xr)),
      'corrected_by_manager', coalesce((select corrected_by_manager from xp), false) or coalesce((select corrected_by_manager from xr), false),
      'submitted_at', least((select created_at from xp), (select created_at from xr)),
      'updated_at', greatest((select updated_at from xp), (select updated_at from xr)))
  end
$$;

-- ---------------------------------------------------------------------
-- 4. Per-kind summary + combined summary. Dashboards show both.
-- ---------------------------------------------------------------------
create or replace function private.hk4_summary_kind(p_hub uuid, p_date date, p_kind text, p_names boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c jsonb; n jsonb := '{}'::jsonb; t jsonb;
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
      'parcels',   coalesce(sum(r.parcels)   filter (where r.status = 'approved'), 0),
      'merchants', coalesce(sum(r.merchants) filter (where r.status = 'approved'), 0))
    into c, t
    from private.hk4_rows_kind(p_hub, p_date, p_kind) r;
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
      into n from private.hk4_rows_kind(p_hub, p_date, p_kind) r;
  end if;
  return jsonb_build_object('counts', c, 'names', n, 'totals', t);
end $$;

-- The combined summary keeps the legacy shape (totals with all 4 numbers) and adds per-kind blocks.
create or replace function private.hk4_summary(p_hub uuid, p_date date, p_names boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_info jsonb := private.hk4_day_info(p_hub, p_date);
  v_pickup jsonb := private.hk4_summary_kind(p_hub, p_date, 'pickup', p_names);
  v_return jsonb := private.hk4_summary_kind(p_hub, p_date, 'return', p_names);
  c jsonb; n jsonb := '{}'::jsonb; t jsonb;
begin
  -- combined counts: per-person max across the two kinds, so "pending" means "no entry for either"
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
    'pickup', v_pickup, 'return', v_return,
    'state', private.hk4_state((v_info ->> 'closed')::boolean, (c ->> 'total_assigned')::integer, (c ->> 'entries')::integer,
                               (c ->> 'waiting')::integer, (c ->> 'returned')::integer, (c ->> 'pending')::integer));
end $$;

-- The old private.hk4_entry_json still takes a whole row; it keeps working for a single-kind row by
-- reading parcels/merchants from the matching side. Kept so hk4_entry_history's old join still works.
create or replace function private.hk4_entry_json(x public.hk4_entries) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'work_date', x.work_date, 'kind', x.kind,
    'status', x.status, 'revision', x.revision,
    'pickup_parcels', x.pickup_parcels, 'pickup_merchants', x.pickup_merchants,
    'return_parcels', x.return_parcels, 'return_merchants', x.return_merchants,
    'parcels',   case when x.kind = 'pickup' then x.pickup_parcels   else x.return_parcels   end,
    'merchants', case when x.kind = 'pickup' then x.pickup_merchants else x.return_merchants end,
    'note', x.note, 'return_reason', x.return_reason,
    'written_by', x.written_by, 'corrected_by_manager', x.corrected_by_manager,
    'submitted_at', x.created_at, 'updated_at', x.updated_at)
$$;
