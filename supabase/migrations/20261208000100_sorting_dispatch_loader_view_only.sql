-- Loader view-only on sorting dispatch.
-- The frontend (MySortingRoutes) shows a Loader their duty, today's load and the trip status,
-- but the Loader does not start the vehicle. Only Sorter and Supervisor in sorting_staff, plus
-- anyone granted sorting.parcel.create at the route's zone (hub manager and above), may dispatch.
-- A Loader call to sorting_dispatch_start now returns SQLSTATE 42501, the same code the RPC uses
-- for every other "no permission" denial. No other role's permission changes; no table changes;
-- RLS unchanged; sorting_my_routes still lists the route for Loaders (they must still SEE it).

create or replace function public.sorting_dispatch_start(p_route uuid, p_date date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  r public.sorting_routes;
  trip uuid;
  crew_helper uuid;
begin
  select * into r from public.sorting_routes where id = p_route and archived_at is null and status = 'active' for update;
  if r.id is null or not (
    private.has_permission('sorting.parcel.create', r.zone_id, null)
    or exists (select 1 from public.sorting_staff s where s.center_id = r.center_id
      and s.employee_id = private.my_employee_id()
      and s.role in ('sorter', 'supervisor')                       -- ← was ('loader', 'sorter', 'supervisor')
      and s.effective_from <= p_date and (s.effective_to is null or s.effective_to >= p_date))
  ) then raise exception 'এই রুট ছাড়ার অনুমতি নেই' using errcode = '42501'; end if;

  select id into trip from public.sorting_dispatches where route_id = p_route and work_date = p_date;
  if trip is not null then return trip; end if;
  if p_date is distinct from private.da_today() then raise exception 'আজকের ট্রিপ বেছে নিন'; end if;
  if r.driver_id is null or not exists (select 1 from public.vehicles v where v.id = r.vehicle_id
    and v.zone_id = r.zone_id and v.status = 'active' and v.archived_at is null) then
    raise exception 'রুটে সক্রিয় গাড়ি ও ড্রাইভার সেট করুন';
  end if;
  select a.employee_id into crew_helper from public.vehicle_assignments a
  where a.vehicle_id = r.vehicle_id and a.role = 'helper' and a.effective_from <= p_date
    and (a.effective_to is null or a.effective_to >= p_date)
  order by a.effective_from desc, a.id limit 1;

  perform pg_advisory_xact_lock(38192, 1);
  if exists (select 1 from public.sorting_dispatches d where d.completed_at is null
    and (d.driver_id = r.driver_id or d.helper_id = r.driver_id
      or (crew_helper is not null and crew_helper in (d.driver_id, d.helper_id)))) then
    raise exception 'এই ড্রাইভার বা হেল্পারের অন্য ট্রিপ চলছে';
  end if;

  perform x.id from public.sorting_handovers x where x.route_id = p_route and x.work_date = p_date for update;
  if not exists (select 1 from public.sorting_route_hubs h where h.route_id = p_route) or exists (
    select 1 from public.sorting_route_hubs h where h.route_id = p_route and (
      select count(*) from public.sorting_handovers x where x.route_id = p_route
        and x.center_id = r.center_id and x.hub_id = h.hub_id and x.work_date = p_date
        and x.direction = 'sorting_to_hub' and x.status = 'sent'
        and (x.vehicle_id is null or x.vehicle_id = r.vehicle_id)
        and (x.driver_id is null or x.driver_id = r.driver_id)
    ) <> 1
  ) then raise exception 'প্রতিটি স্টপের জন্য একটি করে সম্পূর্ণ লোড এন্ট্রি দিন'; end if;

  insert into public.sorting_dispatches (route_id, work_date, vehicle_id, driver_id, helper_id, dispatched_by)
  values (p_route, p_date, r.vehicle_id, r.driver_id, crew_helper, auth.uid()) returning id into trip;
  insert into public.sorting_dispatch_stops (dispatch_id, handover_id, position)
  select trip, x.id, row_number() over (order by h.seq, h.id)::integer
  from public.sorting_route_hubs h join public.sorting_handovers x on x.route_id = h.route_id and x.hub_id = h.hub_id
  where h.route_id = p_route and x.center_id = r.center_id and x.work_date = p_date
    and x.direction = 'sorting_to_hub' and x.status = 'sent'
    and (x.vehicle_id is null or x.vehicle_id = r.vehicle_id)
    and (x.driver_id is null or x.driver_id = r.driver_id);

  perform private.sorting_dispatch_notify(trip, 1, true);
  return trip;
end $$;

-- Grants unchanged; function already in schema, replaced in place.
revoke all on function public.sorting_dispatch_start(uuid, date) from public, anon;
grant execute on function public.sorting_dispatch_start(uuid, date) to authenticated;
