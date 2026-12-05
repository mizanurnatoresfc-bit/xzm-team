-- =====================================================================
-- HK-04 PR-UI-01 follow-up: the combined per-day totals must come from each kind's own approved
-- rows, not from the combined "both twins approved" view.
--
-- Bug: private.hk4_summary's totals block summed (r.pickup_parcels filter where r.status='approved')
-- over the combined private.hk4_rows view. In that view r.status is the per-person combined status,
-- which is 'approved' only when BOTH twins are approved. So a rider whose pickup is approved but
-- whose return is still waiting had their pickup numbers DROPPED from the day's totals — while
-- hk4_range's register-level totals (which sum approved pickup rows directly, regardless of return)
-- correctly counted them. The test "the month's merchant number is the SUM of the daily merchant
-- numbers" caught the mismatch.
--
-- Fix: the combined totals in hk4_summary now read from v_pickup.totals and v_return.totals (the
-- per-kind summaries, which filter each side's approved rows independently). Combined counts stay
-- as they were (a person-level view still makes sense for the dashboard numbers), only the four
-- totals block changes shape.
-- =====================================================================

create or replace function private.hk4_summary(p_hub uuid, p_date date, p_names boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_info jsonb := private.hk4_day_info(p_hub, p_date);
  v_pickup jsonb := private.hk4_summary_kind(p_hub, p_date, 'pickup', p_names);
  v_return jsonb := private.hk4_summary_kind(p_hub, p_date, 'return', p_names);
  c jsonb; n jsonb := '{}'::jsonb; t jsonb;
begin
  -- combined per-person counts (one row per employee from private.hk4_rows): approved only when
  -- both twins approved, returned if any twin returned, waiting if any still submitted.
  select jsonb_build_object(
      'total_assigned', count(*),
      'self_written',   count(*) filter (where r.entry_id is not null and r.written_by = 'rider'),
      'pending',        count(*) filter (where r.entry_id is null and not r.on_leave),
      'manager_wrote',  count(*) filter (where r.entry_id is not null and r.written_by = 'manager'),
      'approved',       count(*) filter (where r.status = 'approved'),
      'returned',       count(*) filter (where r.status = 'returned'),
      'waiting',        count(*) filter (where r.status = 'submitted'),
      'on_leave',       count(*) filter (where r.entry_id is null and r.on_leave),
      'entries',        count(*) filter (where r.entry_id is not null))
    into c
    from private.hk4_rows(p_hub, p_date) r;
  -- combined four-number totals: take each side from its own kind summary so an approved pickup
  -- whose return is still waiting is still counted (matches hk4_range register totals).
  t := jsonb_build_object(
    'pickup_parcels',   (v_pickup -> 'totals' ->> 'parcels')::integer,
    'pickup_merchants', (v_pickup -> 'totals' ->> 'merchants')::integer,
    'return_parcels',   (v_return -> 'totals' ->> 'parcels')::integer,
    'return_merchants', (v_return -> 'totals' ->> 'merchants')::integer);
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
