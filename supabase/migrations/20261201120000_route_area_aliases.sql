-- RP-SUPER-02 · Release 01: central address alias dictionary + area-wise parcel counts per imported PDF.
-- Reuses: hub_routes (route master), route_places (area catalog), route_day_files (import history; removed_at = rollback),
-- and private.has_permission (hub/zone scope).
-- Privacy: only a normalised area phrase (no name, phone or parcel id) and aggregate counts are stored. No customer data.

-- 1. Alias dictionary: a hub's own spelling of an area → a catalog place. Learned from a manager's correction (pending),
--    used for everyone only after a zonal approval (approved).
create table if not exists public.route_area_aliases (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  zone_id uuid not null references public.zones(id),
  phrase text not null check (char_length(phrase) between 2 and 60),
  place_id uuid not null references public.route_places(id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  learned_by uuid default auth.uid(),
  decided_by uuid, decided_at timestamptz, decide_note text,
  archived_at timestamptz,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);
create unique index if not exists route_area_aliases_live on public.route_area_aliases (hub_id, phrase) where archived_at is null;
create index if not exists route_area_aliases_zone on public.route_area_aliases (zone_id);
create index if not exists route_area_aliases_place on public.route_area_aliases (place_id);
alter table public.route_area_aliases enable row level security;
drop policy if exists raa_read on public.route_area_aliases;
create policy raa_read on public.route_area_aliases for select to authenticated
  using (private.has_permission('ops.route_plan.view', zone_id, hub_id));
-- no insert/update/delete policies: writes go through the functions below

-- 2. Area-wise counts of one imported PDF (aggregate only). Rolled back with the file (route_day_files.removed_at).
create table if not exists public.route_day_area_counts (
  file_id uuid not null references public.route_day_files(id) on delete cascade,
  hub_id uuid not null references public.hubs(id),
  zone_id uuid not null references public.zones(id),
  plan_date date not null,
  place_id uuid references public.route_places(id),          -- null = still unknown (in the review queue)
  new_parcels integer not null default 0 check (new_parcels >= 0),
  old_parcels integer not null default 0 check (old_parcels >= 0),
  created_at timestamptz not null default now(), created_by uuid default auth.uid()
);
create unique index if not exists route_day_area_counts_one on public.route_day_area_counts (file_id, coalesce(place_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists route_day_area_counts_hub_day on public.route_day_area_counts (hub_id, plan_date);
create index if not exists route_day_area_counts_zone on public.route_day_area_counts (zone_id);
create index if not exists route_day_area_counts_place on public.route_day_area_counts (place_id);
alter table public.route_day_area_counts enable row level security;
drop policy if exists rdac_read on public.route_day_area_counts;
create policy rdac_read on public.route_day_area_counts for select to authenticated
  using (private.has_permission('ops.route_plan.view', zone_id, hub_id));

-- helper: the zone of a hub, refusing an unknown hub
create or replace function private.route_hub_zone(p_hub uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select zone_id from public.hubs where id = p_hub and archived_at is null
$$;

-- 3. Read the hub's aliases (approved ones are used by the matcher; pending ones are shown to the approver).
create or replace function public.route_alias_list(p_hub uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_zone uuid := private.route_hub_zone(p_hub);
begin
  if v_zone is null or not private.has_permission('ops.route_plan.view', v_zone, p_hub) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'phrase', a.phrase, 'place_id', a.place_id, 'status', a.status,
      'learned_at', a.created_at, 'decided_at', a.decided_at) order by a.phrase)
    from public.route_area_aliases a where a.hub_id = p_hub and a.archived_at is null and a.status <> 'rejected'), '[]'::jsonb);
end $$;

-- 4. Learn from a correction. A hub manager's correction is pending; an approver's is approved at once.
create or replace function public.route_alias_learn(p_hub uuid, p_phrase text, p_place uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_zone uuid := private.route_hub_zone(p_hub); v_phrase text := lower(trim(regexp_replace(coalesce(p_phrase, ''), '\s+', ' ', 'g')));
        v_ok boolean; v_id uuid;
begin
  if v_zone is null or not (private.has_permission('ops.route_plan.create', v_zone, p_hub) or private.has_permission('ops.route_plan.edit', v_zone, p_hub)) then
    raise exception 'Not authorised' using errcode = '42501'; end if;
  if char_length(v_phrase) not between 2 and 60 then raise exception 'The area phrase must be 2 to 60 characters'; end if;
  if v_phrase ~ '\d{4,}' then raise exception 'The area phrase must not contain long numbers'; end if;   -- no phone or parcel id
  if not exists (select 1 from public.route_places where id = p_place and not hidden) then raise exception 'Unknown area'; end if;
  v_ok := private.has_permission('ops.route_plan.approve', v_zone, p_hub);
  insert into public.route_area_aliases (hub_id, zone_id, phrase, place_id, status, decided_by, decided_at)
    values (p_hub, v_zone, v_phrase, p_place, case when v_ok then 'approved' else 'pending' end, case when v_ok then auth.uid() end, case when v_ok then now() end)
  on conflict (hub_id, phrase) where archived_at is null do update
    set place_id = excluded.place_id, status = excluded.status, decided_by = excluded.decided_by, decided_at = excluded.decided_at,
        updated_at = now(), updated_by = auth.uid()
  returning id into v_id;
  return v_id;
end $$;

-- 5. Zonal approval (or rejection) of a learned alias.
create or replace function public.route_alias_decide(p_id uuid, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
declare r public.route_area_aliases;
begin
  select * into r from public.route_area_aliases where id = p_id and archived_at is null;
  if not found or not private.has_permission('ops.route_plan.approve', r.zone_id, r.hub_id) then raise exception 'Not authorised' using errcode = '42501'; end if;
  update public.route_area_aliases set status = case when p_ok then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
    decide_note = left(p_note, 300), updated_at = now(), updated_by = auth.uid() where id = p_id;
end $$;

-- 6. Save the area-wise counts of an imported file (replaces the file's earlier counts).
create or replace function public.route_area_counts_save(p_file uuid, p_rows jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare f public.route_day_files; v_n integer;
begin
  select * into f from public.route_day_files where id = p_file and removed_at is null;
  if not found then raise exception 'Unknown file'; end if;
  if not (private.has_permission('ops.route_plan.create', f.zone_id, f.hub_id) or private.has_permission('ops.route_plan.edit', f.zone_id, f.hub_id)) then
    raise exception 'Not authorised' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Rows must be a list of at most 500 areas'; end if;
  delete from public.route_day_area_counts where file_id = p_file;
  insert into public.route_day_area_counts (file_id, hub_id, zone_id, plan_date, place_id, new_parcels, old_parcels)
    select p_file, f.hub_id, f.zone_id, f.plan_date, nullif(x->>'place_id', '')::uuid,
           greatest(0, coalesce((x->>'new')::int, 0)), greatest(0, coalesce((x->>'old')::int, 0))
    from jsonb_array_elements(p_rows) x;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- 7. Area history of a hub: parcels per area for the last N days (7/30/90), only from files that were not rolled back.
create or replace function public.route_area_history(p_hub uuid, p_days integer default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_zone uuid := private.route_hub_zone(p_hub); v_from date := (now() at time zone 'Asia/Dhaka')::date - greatest(1, least(coalesce(p_days, 30), 180));
begin
  if v_zone is null or not private.has_permission('ops.route_plan.view', v_zone, p_hub) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('place_id', place_id, 'days', days, 'new', n, 'old', o) order by n desc)
    from (select c.place_id, count(distinct c.plan_date) days, sum(c.new_parcels) n, sum(c.old_parcels) o
          from public.route_day_area_counts c join public.route_day_files f on f.id = c.file_id and f.removed_at is null
          where c.hub_id = p_hub and c.plan_date > v_from group by c.place_id) t), '[]'::jsonb);
end $$;

revoke all on function public.route_alias_list(uuid), public.route_alias_learn(uuid, text, uuid), public.route_alias_decide(uuid, boolean, text),
  public.route_area_counts_save(uuid, jsonb), public.route_area_history(uuid, integer) from public, anon;
grant execute on function public.route_alias_list(uuid), public.route_alias_learn(uuid, text, uuid), public.route_alias_decide(uuid, boolean, text),
  public.route_area_counts_save(uuid, jsonb), public.route_area_history(uuid, integer) to authenticated;
revoke all on function private.route_hub_zone(uuid) from public, anon;
