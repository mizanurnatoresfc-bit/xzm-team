-- =====================================================================
-- HK-01 — Main register DASHBOARD (read-only, additive)
--
-- Adds ONE new public function:
--   hk_register_dashboard(p_hub uuid, p_date date, p_kind text default null)
--     -> jsonb : for each of the five খাতা, 6 KPIs on the given date AND
--                the name list behind each KPI (so the UI can expand a
--                number into the staff who make it up).
--
-- The six KPIs per book:
--   total_assigned        দায়িত্বপ্রাপ্ত  — wf_register_duty (not retired) for the book at this hub
--   submitted             জমা দিয়েছে     — assigned people who have a row on p_date in the book's source
--   pending               জমা বাকি        — assigned − submitted
--   manager_wrote         ম্যানেজার নিজে লিখেছে — rows where created_by IS NOT NULL and != employee.profile_id
--   approved              অনুমোদন করেছে   — rows in approved / final state for the book
--   returned              সংশোধনের জন্য ফেরত — rows in returned state for the book
--
-- NOTHING about this migration touches HK-02's writing path, attendance
-- workflow, existing RPCs, tables, triggers or policies.  It only READS
-- `att_day_sheets`, `att_day_lines`, `wf_daily_ops`, `wf_ops_decisions`,
-- `wf_pending_snapshots`, `wf_pending_approvals`, `da_sessions`,
-- `da_rider_lines`, `da_expenses`, `da_expense_claims`, `wf_register_duty`,
-- `employees` and `hubs`. The function is `STABLE SECURITY DEFINER` —
-- Postgres refuses any write from inside it, which is proven by the
-- test (see TEST_REPORT HK-01 Dashboard section).
--
-- Permission: same as the archive — the caller must hold the book's view
-- permission for the hub.  For books the caller cannot read, the KPI
-- block for that book is returned with every number as null and the
-- `can_view` flag false, so the dashboard still renders with no error.
-- =====================================================================

create or replace function private.hk_duty_names(p_kind text, p_hub uuid)
returns table (employee_id uuid, name text, is_backup boolean, profile_id uuid)
language sql stable security definer set search_path = '' as $$
  select distinct on (e.id) e.id, e.full_name, d.is_backup, e.profile_id
    from public.wf_register_duty d
    join public.employees e on e.id = d.employee_id
   where d.hub_id = p_hub and d.register_kind = p_kind and d.retired_at is null
   order by e.id, d.is_backup;  -- primary first
$$;

create or replace function public.hk_register_dashboard(p_hub uuid, p_date date, p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  kinds text[] := array['delivery_cash', 'pickup_return', 'pending_return', 'attendance', 'hub_expense'];
  k text;
  result jsonb := jsonb_build_object('hub_id', p_hub, 'work_date', p_date, 'books', '[]'::jsonb);
  books jsonb := '[]'::jsonb;
  can boolean;
begin
  if auth.uid() is null or p_hub is null or p_date is null
     or not exists (select 1 from public.hubs where id = p_hub) then
    raise exception 'invalid arguments — অবৈধ অনুরোধ' using errcode = '22023';
  end if;
  if p_date > (private.wf_today() + 1) then
    raise exception 'future date — ভবিষ্যতের তারিখ' using errcode = '22023';
  end if;

  foreach k in array kinds loop
    if p_kind is not null and p_kind <> k then continue; end if;
    can := private.hk_can(k, p_hub);
    if not can then
      books := books || jsonb_build_object(
        'kind', k, 'can_view', false,
        'counts', jsonb_build_object(
          'total_assigned', null, 'submitted', null, 'pending', null,
          'manager_wrote', null, 'approved', null, 'returned', null),
        'names', jsonb_build_object(
          'total_assigned', '[]'::jsonb, 'submitted', '[]'::jsonb, 'pending', '[]'::jsonb,
          'manager_wrote', '[]'::jsonb, 'approved', '[]'::jsonb, 'returned', '[]'::jsonb));
      continue;
    end if;
    books := books || private.hk_dashboard_one(k, p_hub, p_date);
  end loop;

  result := jsonb_set(result, '{books}', books, true);
  return result;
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
        'returned',  false                                            -- attendance has no per-line "returned" state
      ) as x
        from public.att_day_sheets s
        join public.att_day_lines l on l.sheet_id = s.id
        join public.employees e on e.id = l.employee_id
       where s.hub_id = p_hub and s.work_date = p_date and l.final_status is not null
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

revoke all on function public.hk_register_dashboard(uuid, date, text) from public, anon;
grant execute on function public.hk_register_dashboard(uuid, date, text) to authenticated;
revoke all on function private.hk_duty_names(text, uuid) from public, anon, authenticated;
revoke all on function private.hk_dashboard_one(text, uuid, date) from public, anon, authenticated;

comment on function public.hk_register_dashboard(uuid, date, text) is
  'HK-01 dashboard: five books × six KPIs + per-KPI name lists for one hub on one date. Read-only.';
