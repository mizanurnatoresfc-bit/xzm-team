-- RP-SUPER-03 · Release 01: Route Master version history. Every change of a hub route (hub_routes) keeps the earlier
-- version, so a zonal manager can see what changed, when and by whom. Additive only: a trigger on hub_routes plus a read function.
create table if not exists public.route_master_versions (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.hub_routes(id) on delete cascade,
  hub_id uuid not null references public.hubs(id),
  zone_id uuid not null references public.zones(id),
  version_no integer not null,
  snapshot jsonb not null,             -- the route as it was before the change (name, areas, status, distances; no personal data)
  changed_by uuid, changed_at timestamptz not null default now(),
  unique (route_id, version_no)
);
create index if not exists route_master_versions_hub on public.route_master_versions (hub_id);
create index if not exists route_master_versions_zone on public.route_master_versions (zone_id);
alter table public.route_master_versions enable row level security;
drop policy if exists rmv_read on public.route_master_versions;
create policy rmv_read on public.route_master_versions for select to authenticated
  using (private.has_permission('ops.route.view', zone_id, hub_id));

create or replace function private.route_master_version() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (to_jsonb(old) - 'updated_at' - 'updated_by' - 'road_path') is distinct from (to_jsonb(new) - 'updated_at' - 'updated_by' - 'road_path') then
    insert into public.route_master_versions (route_id, hub_id, zone_id, version_no, snapshot, changed_by)
    values (old.id, old.hub_id, old.zone_id,
      coalesce((select max(version_no) from public.route_master_versions where route_id = old.id), 0) + 1,
      jsonb_build_object('code', old.code, 'name', old.name, 'areas', old.areas, 'status', old.status, 'shift', old.shift, 'color', old.color,
        'distance_km', old.distance_km, 'road_km', old.road_km, 'road_minutes', old.road_minutes, 'stops_gps', old.stops_gps,
        'archived_at', old.archived_at, 'updated_at', old.updated_at, 'updated_by', old.updated_by),
      auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists route_master_version on public.hub_routes;
create trigger route_master_version after update on public.hub_routes for each row execute function private.route_master_version();

create or replace function public.route_master_history(p_route uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.hub_routes;
begin
  select * into r from public.hub_routes where id = p_route;
  if not found or not private.has_permission('ops.route.view', r.zone_id, r.hub_id) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('version', v.version_no, 'at', v.changed_at, 'by', coalesce(p.full_name, ''), 'route', v.snapshot) order by v.version_no desc)
    from public.route_master_versions v left join public.profiles p on p.id = v.changed_by where v.route_id = p_route), '[]'::jsonb);
end $$;
revoke all on function public.route_master_history(uuid) from public, anon;
grant execute on function public.route_master_history(uuid) to authenticated;
revoke all on function private.route_master_version() from public, anon;
