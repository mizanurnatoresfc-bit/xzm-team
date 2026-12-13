-- DEMO-PILOT-01 follow-up: an on-duty sorter / loader / supervisor could start today's trip (sorting_dispatch_start allows
-- them through sorting_staff) but could not see their routes: RLS shows a `staff` login no sorting center, route or load.
-- This read-only function lists, for the caller only, the active routes of the centers where they are on duty that day,
-- with that day's sent loads and the trip if it has started. The same duty rule as sorting_dispatch_start; nothing else.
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
             'trip_id', t.id, 'departed_at', t.departed_at, 'completed_at', t.completed_at)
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
