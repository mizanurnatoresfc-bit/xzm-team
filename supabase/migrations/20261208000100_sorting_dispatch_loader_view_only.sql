-- Loader view-only on sorting dispatch (consistent across both layers).
--
-- Rule: a Loader on sorting_staff can SEE own duty, today's load and trip status, but does not
-- start the vehicle. Only Sorter and Supervisor on sorting_staff dispatch. The existing
-- `sorting.parcel.create` permission branch is preserved untouched — a user who holds that
-- permission at the route's zone (hub_manager, zonal_manager, admin, operations_manager,
-- delivery_manager, pickup_manager, head_office_manager) may still dispatch, Loader or not.
-- A Loader whose `sorting.parcel.create` is for ANOTHER zone cannot dispatch THIS route (the
-- existing `has_permission` check is zone-scoped). No new permission is created.
--
-- Two public functions change together so backend and frontend agree:
--   • sorting_dispatch_start — drops 'loader' from the sorting_staff role branch; the
--     has_permission branch is unchanged.
--   • sorting_my_routes — adds a per-route `can_dispatch` boolean computed from the SAME
--     two-branch rule, so the frontend hides the button iff the backend would refuse.
--
-- Additive, no table/RLS change; grants unchanged.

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
      and s.role in ('sorter', 'supervisor')                       -- ← was ('loader','sorter','supervisor')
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

revoke all on function public.sorting_dispatch_start(uuid, date) from public, anon;
grant execute on function public.sorting_dispatch_start(uuid, date) to authenticated;


-- sorting_my_routes: route listing unchanged (loader/sorter/supervisor on sorting_staff still SEE
-- their routes). New per-route `can_dispatch` boolean: true iff the caller would pass the same two
-- branches sorting_dispatch_start checks (zone-scoped has_permission OR sorter/supervisor role).
-- Frontend uses this instead of a client-side role test so backend and UI never disagree.
create or replace function public.sorting_my_routes(p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d  date := coalesce(p_date, private.da_today());
  me uuid := private.my_employee_id();
begin
  if me is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'route_id', r.id, 'route_code', r.code, 'route_name', r.name, 'center_id', c.id, 'center_name', c.name,
             'my_role', duty.role, 'vehicle', v.name, 'driver', e.full_name,
             'hubs', (select count(*) from public.sorting_route_hubs h where h.route_id = r.id),
             'loads', ld.loads, 'parcels', ld.parcels, 'bags', ld.bags,
             'trip_id', t.id, 'departed_at', t.departed_at, 'completed_at', t.completed_at,
             'can_dispatch',
               duty.role in ('sorter', 'supervisor')
               or private.has_permission('sorting.parcel.create', r.zone_id, null))
           order by c.name, r.code)
    from public.sorting_routes r
    join public.sorting_centers c on c.id = r.center_id and c.archived_at is null
    cross join lateral (
      select s.role from public.sorting_staff s
      where s.center_id = r.center_id and s.employee_id = me and s.role in ('loader', 'sorter', 'supervisor')
        and s.effective_from <= d and (s.effective_to is null or s.effective_to >= d)
      order by s.effective_from desc limit 1) duty
    cross join lateral (
      select count(*) loads, coalesce(sum(x.parcel_count), 0) parcels, coalesce(sum(x.bag_count), 0) bags
      from public.sorting_handovers x
      where x.route_id = r.id and x.center_id = r.center_id and x.work_date = d
        and x.direction = 'sorting_to_hub' and x.status = 'sent') ld
    left join public.vehicles v on v.id = r.vehicle_id
    left join public.employees e on e.id = r.driver_id
    left join public.sorting_dispatches t on t.route_id = r.id and t.work_date = d
    where r.archived_at is null and r.status = 'active'), '[]'::jsonb);
end $$;

revoke all on function public.sorting_my_routes(date) from public, anon;
grant execute on function public.sorting_my_routes(date) to authenticated;
