-- =====================================================================
-- HK-04 — পিকআপ ও মার্চেন্ট রিটার্ন খাতা (Pickup & merchant return register)
--
-- Owner brief (30 Nov 2026), HK-04:
--   * Rider panel: four inputs — pickup parcels, pickup merchants, return parcels, return merchants — and an optional
--     note. Zero is an answer; an empty box is NOT zero (it is refused). The rider's name comes from the login.
--   * Manager panel: sees what each rider sent, approves, corrects, sends back with a reason, or writes the book for the
--     rider. Approving, or writing and saving, is what puts the numbers on the main register. There is NO separate
--     "Final Submit".
--   * Smart dashboard: assigned · wrote himself · not yet sent · manager wrote · approved · sent back, with the names behind
--     every number.
--   * Main register: the day, the month (per person and per date, the four totals apart; a month's merchant number is the
--     sum of the daily numbers), older days.
--   * Zonal manager: assigns / removes the duty, sets the report time, watches every hub; at the report time the day's book
--     closes by itself; a closed book is opened again only with a reason. Every time is Bangladesh time (Asia/Dhaka).
--
-- What is reused (not copied): public.employees (the person, the hub, the leave), public.hubs / zones, the duty list
-- public.wf_register_duty (register_kind = 'pickup_return'), private.wf_leave_on (approved leave), private.has_permission
-- (ops.staff_daily.view / .edit for the hub manager, hr.attendance.configure for the zonal manager — the same grants the
-- existing daily-numbers and attendance-time functions use), private.wf_today, private.wf_backdate, private.notify.
--
-- What is NOT touched: HK-01 (hk_register_*, the archive), HK-02 (att_*), the Accounts (da_*) tables, Data Entry (de_*),
-- wf_daily_ops and every wf_* function. The four old daily numbers keep working exactly as before; this register keeps its own
-- rows because it needs two numbers (the merchant counts) that the old row never had, and because "empty" must stay different
-- from "zero" (the old row defaults to 0).
--
-- Rollback (no other object depends on these):
--   drop function public.hk4_day(uuid, date), public.hk4_my(uuid, date), public.hk4_save(uuid, date, integer, integer, integer, integer, text, uuid, integer),
--     public.hk4_decide(uuid, integer, boolean, text), public.hk4_entry_history(uuid), public.hk4_range(uuid, date, date), public.hk4_months(uuid),
--     public.hk4_overview(uuid, date), public.hk4_time_save(uuid, text), public.hk4_staff(uuid), public.hk4_duty_assign(uuid, uuid, boolean, text),
--     public.hk4_duty_retire(bigint), public.hk4_reopen(uuid, date, text, integer);
--   drop function private.hk4_*;  drop table public.hk4_entry_log, public.hk4_entries, public.hk4_day_log, public.hk4_days, public.hk4_times;
--   select cron.unschedule('hk4-autoclose');
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tables (row level security on, no direct grant: everything goes through the functions below)
-- ---------------------------------------------------------------------
-- One row per person per date. The row exists only once all four numbers are given (so "empty" can never be stored as 0).
create table if not exists public.hk4_entries (
  id               uuid primary key default gen_random_uuid(),
  hub_id           uuid not null references public.hubs(id),
  zone_id          uuid references public.zones(id),
  employee_id      uuid not null references public.employees(id),
  work_date        date not null,
  pickup_parcels   integer not null check (pickup_parcels   between 0 and 100000),
  pickup_merchants integer not null check (pickup_merchants between 0 and 100000),
  return_parcels   integer not null check (return_parcels   between 0 and 100000),
  return_merchants integer not null check (return_merchants between 0 and 100000),
  note             text check (note is null or length(note) <= 500),
  -- submitted = waiting for the manager · approved = on the main register · returned = sent back to the rider with a reason
  status           text not null default 'submitted' check (status in ('submitted', 'approved', 'returned')),
  revision         integer not null default 1 check (revision >= 1),
  -- who first wrote the row: the rider himself, or the manager on his behalf
  written_by       text not null default 'rider' check (written_by in ('rider', 'manager')),
  corrected_by_manager boolean not null default false,
  return_reason    text check (return_reason is null or length(return_reason) <= 500),
  decided_by       uuid, decided_at timestamptz,
  created_at       timestamptz not null default now(), created_by uuid,
  updated_at       timestamptz not null default now(), updated_by uuid,
  unique (employee_id, work_date),
  -- a merchant brings at least one parcel, and a parcel comes from a merchant
  check (pickup_merchants <= pickup_parcels and (pickup_parcels = 0) = (pickup_merchants = 0)),
  check (return_merchants <= return_parcels and (return_parcels = 0) = (return_merchants = 0)),
  check ((status = 'returned') = (return_reason is not null))
);
create index if not exists hk4_entries_hub_day on public.hk4_entries (hub_id, work_date);
create index if not exists hk4_entries_zone on public.hk4_entries (zone_id);
create index if not exists hk4_entries_employee on public.hk4_entries (employee_id, work_date);

-- Append-only history of every change of a row (who, when, from what to what).
create table if not exists public.hk4_entry_log (
  id        uuid primary key default gen_random_uuid(),
  entry_id  uuid not null references public.hk4_entries(id),
  revision  integer not null,
  action    text not null check (action in ('submitted', 'edited', 'resubmitted', 'approved', 'returned', 'written', 'corrected')),
  from_vals jsonb, to_vals jsonb not null,
  note      text,
  by_user   uuid,
  at        timestamptz not null default clock_timestamp()
);
create index if not exists hk4_entry_log_entry on public.hk4_entry_log (entry_id, at);

-- The report time of a hub, with the day it starts to count (an older day keeps the time it had). A null time = no automatic close.
create table if not exists public.hk4_times (
  id             uuid primary key default gen_random_uuid(),
  hub_id         uuid not null references public.hubs(id),
  zone_id        uuid references public.zones(id),
  effective_from date not null,
  report_time    time check (report_time is null or report_time between time '06:00' and time '23:59'),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (hub_id, effective_from)
);
create index if not exists hk4_times_hub on public.hk4_times (hub_id, effective_from desc);
create index if not exists hk4_times_zone on public.hk4_times (zone_id);

-- A day that was closed (by the clock) or opened again by the zonal manager. No row = never closed yet, the clock decides.
create table if not exists public.hk4_days (
  hub_id       uuid not null references public.hubs(id),
  work_date    date not null,
  zone_id      uuid references public.zones(id),
  status       text not null check (status in ('closed', 'open')),     -- open = opened again for a while
  closed_at    timestamptz,
  closed_mode  text check (closed_mode is null or closed_mode in ('auto')),
  reopened_at  timestamptz, reopened_by uuid, reopen_reason text, reopen_until timestamptz,
  primary key (hub_id, work_date)
);
create index if not exists hk4_days_zone on public.hk4_days (zone_id);

create table if not exists public.hk4_day_log (
  id        bigint generated always as identity primary key,
  hub_id    uuid not null references public.hubs(id),
  work_date date not null,
  action    text not null check (action in ('closed', 'reopened')),
  reason    text, by_user uuid,
  at        timestamptz not null default clock_timestamp()
);
create index if not exists hk4_day_log_hub on public.hk4_day_log (hub_id, work_date);

do $$
declare t text;
begin
  foreach t in array array['hk4_entries', 'hk4_entry_log', 'hk4_times', 'hk4_days', 'hk4_day_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('drop trigger if exists %I on public.%I', t || '_no_delete', t);
    execute format('create trigger %I before delete on public.%I for each row execute function private.prevent_delete()', t || '_no_delete', t);
  end loop;
end $$;
drop trigger if exists hk4_entry_log_append_only on public.hk4_entry_log;
create or replace function private.hk4_log_frozen() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'The history cannot be changed — ইতিহাস বদলানো যায় না' using errcode = '42501'; end $$;
create trigger hk4_entry_log_append_only before update on public.hk4_entry_log for each row execute function private.hk4_log_frozen();
drop trigger if exists hk4_day_log_append_only on public.hk4_day_log;
create trigger hk4_day_log_append_only before update on public.hk4_day_log for each row execute function private.hk4_log_frozen();

-- ---------------------------------------------------------------------
-- 2. Who may do what (the database decides; the page only shows or hides buttons)
-- ---------------------------------------------------------------------
-- see the hub's register (hub manager and above)
create or replace function private.hk4_may_view(p_hub uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.has_permission('ops.staff_daily.view', private.hub_zone(p_hub), p_hub), false)
$$;
-- the zonal manager of the hub's zone (report time, opening a closed day, watching every hub)
create or replace function private.hk4_zonal(p_hub uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.has_permission('hr.attendance.configure', private.hub_zone(p_hub), null), false)
$$;
-- approve / correct / send back / write for a rider: the hub manager (ops.staff_daily.edit) or the zonal manager
create or replace function private.hk4_may_review(p_hub uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.hk4_may_view(p_hub)
     and (coalesce(private.has_permission('ops.staff_daily.edit', private.hub_zone(p_hub), p_hub), false) or private.hk4_zonal(p_hub))
$$;

-- ---------------------------------------------------------------------
-- 3. The clock: report time, closed or open, may a rider still write
-- ---------------------------------------------------------------------
create or replace function private.hk4_time(p_hub uuid, p_date date) returns time
language sql stable security definer set search_path = '' as $$
  select (select t.report_time from public.hk4_times t where t.hub_id = p_hub and t.effective_from <= p_date order by t.effective_from desc limit 1)
$$;

create or replace function private.hk4_close_at(p_hub uuid, p_date date) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when t.v is null then null else ((p_date + t.v) at time zone 'Asia/Dhaka') end from (select private.hk4_time(p_hub, p_date) as v) t
$$;

-- {closed, reopened, reopen_until, closed_at, close_at, time}: "closed" is worked out from the clock itself, so the book is
-- closed the moment the report time passes — the minute-by-minute job below only writes it down.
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

-- may entries of this day still be written / decided: not closed, not in the future, and recent (or opened again on purpose)
create or replace function private.hk4_writable(p_hub uuid, p_date date) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare i jsonb := private.hk4_day_info(p_hub, p_date); v_today date := private.wf_today();
begin
  if p_date is null or p_date > v_today or (i ->> 'closed')::boolean then return false; end if;
  return (i ->> 'reopened')::boolean or p_date >= v_today - private.wf_backdate();
end $$;

-- ---------------------------------------------------------------------
-- 4. The people of a day and the numbers
-- ---------------------------------------------------------------------
-- Everybody assigned to the book of this hub on that date (duty rows that were in force that day; backup people too).
create or replace function private.hk4_assigned(p_hub uuid, p_date date) returns table (employee_id uuid, is_backup boolean)
language sql stable security definer set search_path = '' as $$
  select distinct on (d.employee_id) d.employee_id, d.is_backup
    from public.wf_register_duty d
    join public.employees e on e.id = d.employee_id and e.archived_at is null and e.status = 'active'
   where d.hub_id = p_hub and d.register_kind = 'pickup_return'
     and (d.assigned_at at time zone 'Asia/Dhaka')::date <= p_date
     and (d.retired_at is null or (d.retired_at at time zone 'Asia/Dhaka')::date > p_date)
   order by d.employee_id, d.is_backup
$$;

-- one row per person of the day (assigned, or holding an entry), with the entry if there is one
create or replace function private.hk4_rows(p_hub uuid, p_date date) returns table (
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

-- the day's word: empty · draft (started) · review (something waits or is sent back) · approved (all in, not closed) · final (closed)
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

-- the six numbers of the dashboard (+ waiting and leave), the names behind each, the day's totals (approved rows only) and the state
create or replace function private.hk4_summary(p_hub uuid, p_date date, p_names boolean default true) returns jsonb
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

create or replace function private.hk4_entry_json(x public.hk4_entries) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'work_date', x.work_date, 'status', x.status, 'revision', x.revision,
    'pickup_parcels', x.pickup_parcels, 'pickup_merchants', x.pickup_merchants, 'return_parcels', x.return_parcels, 'return_merchants', x.return_merchants,
    'note', x.note, 'return_reason', x.return_reason, 'written_by', x.written_by, 'corrected_by_manager', x.corrected_by_manager,
    'submitted_at', x.created_at, 'updated_at', x.updated_at)
$$;

create or replace function private.hk4_notify_managers(p_hub uuid, p_title text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid; v_zone uuid := private.hub_zone(p_hub);
begin
  for m in select * from private.wf_role_hub_managers(p_hub) union select * from private.wf_role_zone_managers(v_zone) loop
    perform private.notify(m, p_title, p_body, '/app/hub-registers/pickup-return', 'workforce');
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 5. Rider panel
-- ---------------------------------------------------------------------
-- The caller's own page for one hub and day: the name (from the login), the day's clock, the entry, and may it be written now.
create or replace function public.hk4_my(p_hub uuid, p_date date default null) returns jsonb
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

-- ---------------------------------------------------------------------
-- 6. Writing: the rider's own entry, or the manager's entry for a rider
-- ---------------------------------------------------------------------
create or replace function public.hk4_save(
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

-- ---------------------------------------------------------------------
-- 7. The manager's decision: approve (puts the numbers on the main register) or send back with a reason
-- ---------------------------------------------------------------------
create or replace function public.hk4_decide(p_entry uuid, p_revision integer, p_approve boolean, p_reason text default null) returns jsonb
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

-- who changed what (the manager's page and the rider's own row)
create or replace function public.hk4_entry_history(p_entry uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare x public.hk4_entries;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into x from public.hk4_entries where id = p_entry;
  if x.id is null or not (private.hk4_may_view(x.hub_id) or private.is_self_employee(x.employee_id)) then
    raise exception 'You may not see this — দেখার অনুমতি নেই' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('revision', l.revision, 'action', l.action, 'from', l.from_vals, 'to', l.to_vals, 'note', l.note,
            'by', (select coalesce(e.full_name, pr.full_name) from public.profiles pr left join public.employees e on e.profile_id = pr.id where pr.id = l.by_user limit 1),
            'at', l.at) order by l.at) from public.hk4_entry_log l where l.entry_id = x.id), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 8. Manager panel: one hub, one day
-- ---------------------------------------------------------------------
create or replace function public.hk4_day(p_hub uuid, p_date date default null) returns jsonb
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

-- ---------------------------------------------------------------------
-- 9. The main register over a span: every date, every person, the four totals apart (approved rows only)
-- ---------------------------------------------------------------------
create or replace function public.hk4_range(p_hub uuid, p_from date, p_to date) returns jsonb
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

-- months that hold anything, newest first (the archive's year/month list)
create or replace function public.hk4_months(p_hub uuid) returns jsonb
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

-- ---------------------------------------------------------------------
-- 10. Zonal manager: every hub at a glance, the report time, opening a closed day
-- ---------------------------------------------------------------------
create or replace function public.hk4_overview(p_zone uuid default null, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today()); v_hubs jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if v_date > v_today then raise exception 'A future date — আগামী তারিখ' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(x.j order by x.j ->> 'name'), '[]'::jsonb) into v_hubs from (
    select jsonb_build_object(
        'hub_id', h.id, 'name', private.hub_name(h.id), 'zone_id', h.zone_id,
        'zone_name', (select coalesce(nullif(z.name_bn, ''), z.name) from public.zones z where z.id = h.zone_id),
        'can_set_time', private.hk4_zonal(h.id), 'can_reopen', private.hk4_zonal(h.id),
        'time', (select jsonb_build_object('set', t.v is not null, 'time', to_char(t.v, 'HH24:MI'),
                  'since', (select k.effective_from from public.hk4_times k where k.hub_id = h.id order by k.effective_from desc limit 1))
                  from (select private.hk4_time(h.id, v_date) as v) t),
        'state', s ->> 'state', 'day', s -> 'day', 'counts', s -> 'counts', 'totals', s -> 'totals') as j
      from private.wf_hubs('ops.staff_daily.view', p_zone, null) w
      join public.hubs h on h.id = w.hub_id
      cross join lateral (select private.hk4_summary(h.id, v_date, false) as s) q
  ) x;
  return jsonb_build_object('today', v_today, 'date', v_date, 'hubs', v_hubs);
end $$;

-- The report time. It counts from today if it is still ahead, otherwise from tomorrow (a time already past would close today's open book at once).
create or replace function public.hk4_time_save(p_hub uuid, p_time text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_zone uuid; v_time time; v_today date := private.wf_today(); v_eff date;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select h.zone_id into v_zone from public.hubs h where h.id = p_hub and h.archived_at is null;
  if not found then raise exception 'Hub not found — হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.hk4_zonal(p_hub) then
    raise exception 'Only the zonal manager sets the report time — রিপোর্টের সময় জোনাল ম্যানেজার ঠিক করেন' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_time, '')), '') is not null then
    begin v_time := btrim(p_time)::time; exception when others then
      raise exception 'The time is written wrongly — সময় ঠিকভাবে লিখুন' using errcode = '22023'; end;
    if v_time < time '06:00' or v_time > time '23:59' then
      raise exception 'The report time is between 06:00 and 23:59 — রিপোর্টের সময় সকাল ০৬:০০ থেকে রাত ১১:৫৯ এর মধ্যে' using errcode = '22023'; end if;
  end if;
  v_eff := case when v_time is null or v_time > (now() at time zone 'Asia/Dhaka')::time then v_today else v_today + 1 end;
  insert into public.hk4_times (hub_id, zone_id, effective_from, report_time, created_by, updated_by)
  values (p_hub, v_zone, v_eff, v_time, auth.uid(), auth.uid())
  on conflict (hub_id, effective_from) do update set report_time = excluded.report_time, updated_at = now(), updated_by = auth.uid();
  return jsonb_build_object('hub_id', p_hub, 'time', to_char(v_time, 'HH24:MI'), 'effective_from', v_eff);
end $$;

-- open a closed day again, with a reason, for a while (it closes again by itself when the hours are over)
create or replace function public.hk4_reopen(p_hub uuid, p_date date, p_reason text, p_hours integer default 12) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_reason text := private.wf_clean(p_reason); v_zone uuid; v_today date := private.wf_today(); v_until timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select h.zone_id into v_zone from public.hubs h where h.id = p_hub and h.archived_at is null;
  if not found then raise exception 'Hub not found — হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.hk4_zonal(p_hub) then
    raise exception 'Only the zonal manager opens a closed register — বন্ধ খাতা জোনাল ম্যানেজার খোলেন' using errcode = '42501'; end if;
  if p_date is null or p_date > v_today or p_date < v_today - 92 then
    raise exception 'Choose a date up to today, not older than three months — আজ পর্যন্ত, তিন মাসের বেশি পুরোনো নয়' using errcode = '22023'; end if;
  if v_reason is null or length(v_reason) < 3 then raise exception 'Write why it is opened — কেন খুলছেন লিখুন' using errcode = '22023'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 72 then raise exception 'Hours: 1 to 72 — ১ থেকে ৭২ ঘণ্টা' using errcode = '22023'; end if;
  if not (private.hk4_day_info(p_hub, p_date) ->> 'closed')::boolean then
    raise exception 'This day is not closed — দিনটি বন্ধ নয়' using errcode = '22023'; end if;
  v_until := now() + make_interval(hours => p_hours);
  insert into public.hk4_days (hub_id, work_date, zone_id, status, closed_at, closed_mode, reopened_at, reopened_by, reopen_reason, reopen_until)
  values (p_hub, p_date, v_zone, 'open', null, null, now(), auth.uid(), v_reason, v_until)
  on conflict (hub_id, work_date) do update set status = 'open', reopened_at = now(), reopened_by = auth.uid(), reopen_reason = v_reason, reopen_until = v_until;
  insert into public.hk4_day_log (hub_id, work_date, action, reason, by_user) values (p_hub, p_date, 'reopened', v_reason, auth.uid());
  perform private.hk4_notify_managers(p_hub, 'পিকআপ ও ফেরত খাতা সংশোধনের জন্য খোলা হয়েছে',
    coalesce(private.hub_name(p_hub), '') || ' · ' || to_char(p_date, 'DD-MM-YYYY') || ' · ' || p_hours || ' ঘণ্টা — ' || v_reason);
  return jsonb_build_object('hub_id', p_hub, 'date', p_date, 'reopen_until', v_until);
end $$;

-- ---------------------------------------------------------------------
-- 11. Duty: who is on the book of a hub (the existing duty list wf_register_duty, kind pickup_return)
-- ---------------------------------------------------------------------
create or replace function private.hk4_may_assign(p_hub uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.hk4_may_view(p_hub) and (private.hk4_zonal(p_hub) or coalesce(private.has_permission('ops.staff_daily.edit', private.hub_zone(p_hub), p_hub), false))
$$;

create or replace function public.hk4_staff(p_hub uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_view(p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501'; end if;
  return jsonb_build_object(
    'can_edit', private.hk4_may_assign(p_hub),
    'assigned', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'employee_id', e.id, 'name', e.full_name, 'code', e.employee_code::text,
                 'position', (select coalesce(nullif(po.name_bn, ''), po.name) from public.positions po where po.id = e.position_id),
                 'is_backup', d.is_backup, 'note', d.note, 'assigned_at', d.assigned_at) order by d.is_backup, e.full_name)
               from public.wf_register_duty d join public.employees e on e.id = d.employee_id
              where d.hub_id = p_hub and d.register_kind = 'pickup_return' and d.retired_at is null), '[]'::jsonb),
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('employee_id', e.id, 'name', e.full_name, 'code', e.employee_code::text,
                 'position', (select coalesce(nullif(po.name_bn, ''), po.name) from public.positions po where po.id = e.position_id)) order by e.full_name)
               from public.employees e
              where e.hub_id = p_hub and e.archived_at is null and e.status = 'active'
                and not exists (select 1 from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return'
                                  and d.employee_id = e.id and d.retired_at is null)), '[]'::jsonb));
end $$;

create or replace function public.hk4_duty_assign(p_hub uuid, p_employee uuid, p_is_backup boolean default false, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_emp public.employees;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_assign(p_hub) then
    raise exception 'You may not change the duty of this hub — এই হাবের দায়িত্ব বদলানোর অনুমতি নেই' using errcode = '42501'; end if;
  select * into v_emp from public.employees e where e.id = p_employee and e.hub_id = p_hub and e.archived_at is null and e.status = 'active';
  if v_emp.id is null then raise exception 'The person is not an active staff of this hub — ব্যক্তি এই হাবের সক্রিয় কর্মী নন' using errcode = '42501'; end if;
  select d.id into v_id from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return' and d.employee_id = p_employee
     and d.is_backup = coalesce(p_is_backup, false) and d.retired_at is null;
  if v_id is not null then return v_id; end if;
  insert into public.wf_register_duty (hub_id, register_kind, employee_id, is_backup, assigned_by, note)
  values (p_hub, 'pickup_return', p_employee, coalesce(p_is_backup, false), auth.uid(), private.wf_clean(p_note, 200))
  returning id into v_id;
  perform private.notify(v_emp.profile_id, 'পিকআপ ও মার্চেন্ট ফেরত খাতার দায়িত্ব পেয়েছেন', private.hub_name(p_hub), '/app/hub-registers/pickup-return', 'workforce');
  return v_id;
end $$;

create or replace function public.hk4_duty_retire(p_duty bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.wf_register_duty; v_emp public.employees;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into d from public.wf_register_duty where id = p_duty and register_kind = 'pickup_return';
  if d.id is null or d.retired_at is not null then raise exception 'Duty not found — দায়িত্ব পাওয়া যায়নি' using errcode = '22023'; end if;
  if not private.hk4_may_assign(d.hub_id) then
    raise exception 'You may not change the duty of this hub — এই হাবের দায়িত্ব বদলানোর অনুমতি নেই' using errcode = '42501'; end if;
  update public.wf_register_duty set retired_at = now(), retired_by = auth.uid() where id = d.id;
  select * into v_emp from public.employees e where e.id = d.employee_id;
  perform private.notify(v_emp.profile_id, 'পিকআপ ও মার্চেন্ট ফেরত খাতার দায়িত্ব সরানো হয়েছে', private.hub_name(d.hub_id), '/app/hub-registers/pickup-return', 'workforce');
end $$;

-- ---------------------------------------------------------------------
-- 12. The report time passes: the day closes by itself (the books above already treat it as closed; this writes it down)
-- ---------------------------------------------------------------------
create or replace function private.hk4_autoclose(p_hub uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0; i jsonb; v_at timestamptz; c jsonb;
begin
  for r in
    select h.id as hub_id, h.zone_id, g::date as day
      from public.hubs h
      cross join generate_series(private.wf_today() - 3, private.wf_today(), interval '1 day') g
     where h.archived_at is null and (p_hub is null or h.id = p_hub)
       and exists (select 1 from public.wf_register_duty x where x.hub_id = h.id and x.register_kind = 'pickup_return')
     order by g, h.id
  loop
    i := private.hk4_day_info(r.hub_id, r.day);
    continue when not (i ->> 'closed')::boolean;
    continue when exists (select 1 from public.hk4_days k where k.hub_id = r.hub_id and k.work_date = r.day and k.status = 'closed');
    v_at := coalesce((i ->> 'closed_at')::timestamptz, now());
    insert into public.hk4_days (hub_id, work_date, zone_id, status, closed_at, closed_mode)
    values (r.hub_id, r.day, r.zone_id, 'closed', v_at, 'auto')
    on conflict (hub_id, work_date) do update set status = 'closed', closed_at = excluded.closed_at, closed_mode = 'auto' where public.hk4_days.status = 'open';
    insert into public.hk4_day_log (hub_id, work_date, action, reason) values (r.hub_id, r.day, 'closed', 'auto');
    c := private.hk4_summary(r.hub_id, r.day, false) -> 'counts';
    if (c ->> 'pending')::integer + (c ->> 'waiting')::integer + (c ->> 'returned')::integer > 0 then
      perform private.hk4_notify_managers(r.hub_id, 'পিকআপ ও ফেরত খাতা বন্ধ হয়েছে',
        coalesce(private.hub_name(r.hub_id), '') || ' · ' || to_char(r.day, 'DD-MM-YYYY') || ' · রিপোর্ট বাকি ' || (c ->> 'pending')
        || ', অনুমোদন বাকি ' || (c ->> 'waiting') || ', ফেরত ' || (c ->> 'returned'));
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin perform cron.unschedule('hk4-autoclose'); exception when others then null; end;
    perform cron.schedule('hk4-autoclose', '* * * * *', $c$select private.hk4_autoclose()$c$);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 13. Who may call what: signed-in people only; the private helpers are for the functions
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname as ns from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.proname like 'hk4\_%' loop
    if f.ns = 'public' then
      execute format('revoke all on function %s from public, anon', f.sig);
      execute format('grant execute on function %s to authenticated', f.sig);
    else
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    end if;
  end loop;
end $$;
