-- =====================================================================
-- HK-02 — Attendance register (হাজিরা খাতা) completion
--
-- Writing, approving, correcting, returning and submitting already run on the existing att_* functions
-- (20261122000800_att_final_sheet, 20261124000200_att_versions_windows): one manager submit sets
-- att_day_sheets.status = 'submitted', writes attendance_records (the main register) and HK-01 shows the day as চূড়ান্ত.
-- There is no second "final submit". This migration adds only what HK-01's dashboard and the books were missing:
--
--  1. "Assigned staff" of the attendance register = every active staff member of the hub (the people the sheet lists
--     by itself) plus anyone with an attendance duty row. Before, the dashboard counted duty rows only, so a hub
--     with no duty rows showed 0 assigned while its register listed everybody.
--  2. The dashboard's "সংশোধনে ফেরত" for attendance was fixed at 0. It now counts staff whose own attendance the
--     manager returned (wf_review_return_mark) and who have no written line yet.
--  3. The "applied on" date of an outside-company leave application cannot be after today (a guard on the line,
--     whoever writes it). No leave system is added; the date is the existing att_day_lines.absence_app_date.
--
-- Nothing else: no table, no column, no policy; HK-01's archive functions are untouched.
-- =====================================================================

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


-- The date a staff member applied for leave in the outside company's own system: a past or present date only.
create or replace function private.att_line_app_date_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.absence_app_date is not null and new.absence_app_date > private.wf_today() then
    raise exception 'The application date cannot be after today — আবেদনের তারিখ আজকের পরে হতে পারে না' using errcode = '22023';
  end if;
  return new;
end $$;

drop trigger if exists att_day_lines_app_date_guard on public.att_day_lines;
create trigger att_day_lines_app_date_guard
  before insert or update of absence_app_date on public.att_day_lines
  for each row execute function private.att_line_app_date_guard();

revoke all on function private.hk_duty_names(text, uuid) from public, anon, authenticated;
revoke all on function private.hk_dashboard_one(text, uuid, date) from public, anon, authenticated;
revoke all on function private.att_line_app_date_guard() from public, anon, authenticated;
