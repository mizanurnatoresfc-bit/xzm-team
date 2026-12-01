-- RP-SUPER-02 · Release 01: central address alias dictionary + area of each imported parcel.
-- Reuses: hub_routes (route master), route_places (area catalog), route_day_files (import history; removed_at = rollback),
-- private.has_permission (hub/zone scope) and, where installed, public.module_release_require (Module Control).
-- Privacy: an alias phrase holds letters only (Bangla/English; no digits, phone, e-mail); parcels are kept by parcel id
-- (the courier's number, not personal data). No customer name, phone or address is stored.

-- Module Control: enforce the route-plan module switch where the Module Control release is installed; a no-op elsewhere.
create or replace function private.route_module_check(p_hub uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if to_regprocedure('public.module_release_require(text,uuid)') is not null then
    execute 'select public.module_release_require($1, $2)' using 'routes.tab-plan', p_hub;
  end if;
end $$;

create or replace function private.route_hub_zone(p_hub uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select zone_id from public.hubs where id = p_hub and archived_at is null
$$;

-- An alias phrase: lower case, single spaces, 2-60 characters, Bangla or English letters only (no digit in either script).
create or replace function private.route_alias_phrase(p text) returns text language plpgsql immutable set search_path = '' as $$
declare v text := lower(trim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')));
begin
  if char_length(v) not between 2 and 60 then raise exception 'The area phrase must be 2 to 60 characters'; end if;
  if v ~ '[0-9০-৯]' or v !~ '^[a-z\u0980-\u09ff .''-]+$' then
    raise exception 'The area phrase may hold only Bangla or English letters (no number, phone or e-mail)'; end if;
  return v;
end $$;

-- 1. Alias dictionary. A manager's correction is pending; a zonal approval makes it live. A correction of an approved alias by a
--    non-approver is kept as a pending revision (proposed_place_id): the approved mapping stays in use until it is approved.
create table if not exists public.route_area_aliases (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  zone_id uuid not null references public.zones(id),
  phrase text not null check (char_length(phrase) between 2 and 60),
  place_id uuid not null references public.route_places(id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  proposed_place_id uuid references public.route_places(id),
  proposed_by uuid, proposed_at timestamptz,
  decided_by uuid, decided_at timestamptz, decide_note text,
  archived_at timestamptz,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);
create unique index if not exists route_area_aliases_live on public.route_area_aliases (hub_id, phrase) where archived_at is null;
create index if not exists route_area_aliases_zone on public.route_area_aliases (zone_id);
create index if not exists route_area_aliases_place on public.route_area_aliases (place_id);
create index if not exists route_area_aliases_proposed on public.route_area_aliases (proposed_place_id);
alter table public.route_area_aliases enable row level security;
drop policy if exists raa_read on public.route_area_aliases;
create policy raa_read on public.route_area_aliases for select to authenticated
  using (private.has_permission('ops.route_plan.view', zone_id, hub_id));

-- 2. The area of each imported parcel, once per hub and day across every PDF (cross-PDF de-duplication).
--    The first file that brings a parcel owns its row; rolling that file back removes it.
create table if not exists public.route_day_parcel_areas (
  hub_id uuid not null references public.hubs(id),
  zone_id uuid not null references public.zones(id),
  plan_date date not null,
  parcel_id bigint not null,
  place_id uuid references public.route_places(id),            -- null = still in the review queue
  is_old boolean not null default false,                       -- an old parcel (from an earlier list) is never new work
  file_id uuid not null references public.route_day_files(id) on delete cascade,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  primary key (hub_id, plan_date, parcel_id)
);
create index if not exists route_day_parcel_areas_zone on public.route_day_parcel_areas (zone_id);
create index if not exists route_day_parcel_areas_place on public.route_day_parcel_areas (place_id);
create index if not exists route_day_parcel_areas_file on public.route_day_parcel_areas (file_id);
alter table public.route_day_parcel_areas enable row level security;
drop policy if exists rdpa_read on public.route_day_parcel_areas;
create policy rdpa_read on public.route_day_parcel_areas for select to authenticated
  using (private.has_permission('ops.route_plan.view', zone_id, hub_id));

-- 3. Read the dictionary.
create or replace function public.route_alias_list(p_hub uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_zone uuid := private.route_hub_zone(p_hub);
begin
  if v_zone is null or not private.has_permission('ops.route_plan.view', v_zone, p_hub) then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform private.route_module_check(p_hub);
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'phrase', a.phrase, 'place_id', a.place_id, 'status', a.status,
      'proposed_place_id', a.proposed_place_id, 'decided_at', a.decided_at) order by a.phrase)
    from public.route_area_aliases a where a.hub_id = p_hub and a.archived_at is null and a.status <> 'rejected'), '[]'::jsonb);
end $$;

-- 4. Learn from a correction.
create or replace function public.route_alias_learn(p_hub uuid, p_phrase text, p_place uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_zone uuid := private.route_hub_zone(p_hub); v_phrase text; v_ok boolean; r public.route_area_aliases;
begin
  perform private.route_module_check(p_hub);
  if v_zone is null or not (private.has_permission('ops.route_plan.create', v_zone, p_hub) or private.has_permission('ops.route_plan.edit', v_zone, p_hub)) then
    raise exception 'Not authorised' using errcode = '42501'; end if;
  v_phrase := private.route_alias_phrase(p_phrase);
  if not exists (select 1 from public.route_places where id = p_place and not hidden) then raise exception 'Unknown area'; end if;
  v_ok := private.has_permission('ops.route_plan.approve', v_zone, p_hub);
  select * into r from public.route_area_aliases where hub_id = p_hub and phrase = v_phrase and archived_at is null for update;
  if not found then
    insert into public.route_area_aliases (hub_id, zone_id, phrase, place_id, status, decided_by, decided_at)
      values (p_hub, v_zone, v_phrase, p_place, case when v_ok then 'approved' else 'pending' end, case when v_ok then auth.uid() end, case when v_ok then now() end)
      returning * into r;
  elsif v_ok then          -- an approver's correction is live at once and clears any waiting revision
    update public.route_area_aliases set place_id = p_place, status = 'approved', proposed_place_id = null, proposed_by = null, proposed_at = null,
      decided_by = auth.uid(), decided_at = now(), updated_at = now(), updated_by = auth.uid() where id = r.id;
  elsif r.status = 'approved' then   -- protected: only a pending revision
    if r.place_id <> p_place then
      update public.route_area_aliases set proposed_place_id = p_place, proposed_by = auth.uid(), proposed_at = now(), updated_at = now(), updated_by = auth.uid() where id = r.id;
    end if;
  else                     -- still pending (or rejected): the newer correction replaces it and waits again
    update public.route_area_aliases set place_id = p_place, status = 'pending', updated_at = now(), updated_by = auth.uid() where id = r.id;
  end if;
  return r.id;
end $$;

-- 5. Zonal decision: a new alias, or the pending revision of an approved one.
create or replace function public.route_alias_decide(p_id uuid, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
declare r public.route_area_aliases;
begin
  select * into r from public.route_area_aliases where id = p_id and archived_at is null for update;
  if not found or not private.has_permission('ops.route_plan.approve', r.zone_id, r.hub_id) then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform private.route_module_check(r.hub_id);
  if r.proposed_place_id is not null then
    update public.route_area_aliases set place_id = case when p_ok then r.proposed_place_id else place_id end,
      proposed_place_id = null, proposed_by = null, proposed_at = null, decided_by = auth.uid(), decided_at = now(),
      decide_note = left(p_note, 300), updated_at = now(), updated_by = auth.uid() where id = p_id;
  else
    update public.route_area_aliases set status = case when p_ok then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
      decide_note = left(p_note, 300), updated_at = now(), updated_by = auth.uid() where id = p_id;
  end if;
end $$;

-- 6. Save the area of every parcel of an imported file. p_rows: [{"id": parcel id, "place_id": uuid|null, "old": bool}]
--    Checks: every parcel of the file exactly once and nothing else; the old count equals the PDF header (when it has one).
--    A parcel already brought by another file of the same hub and day is skipped (counted once) and reported back.
create or replace function public.route_parcel_areas_save(p_file uuid, p_rows jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.route_day_files; v_ids bigint[]; v_rows integer; v_distinct integer; v_old integer; v_saved integer;
begin
  select * into f from public.route_day_files where id = p_file and removed_at is null;
  if not found then raise exception 'Unknown file'; end if;
  perform private.route_module_check(f.hub_id);
  if not (private.has_permission('ops.route_plan.create', f.zone_id, f.hub_id) or private.has_permission('ops.route_plan.edit', f.zone_id, f.hub_id)) then
    raise exception 'Not authorised' using errcode = '42501'; end if;
  -- concurrent uploads for the same hub and day wait for each other, so parcel ownership is decided once
  perform pg_advisory_xact_lock(hashtext('route_parcel_areas'), hashtext(f.hub_id::text || f.plan_date::text));
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'Rows must be a list of at most 2000 parcels'; end if;
  select array_agg(distinct x) into v_ids from unnest(f.parcel_ids) x;
  select count(*), count(distinct (r->>'id')::bigint), count(*) filter (where coalesce((r->>'old')::boolean, false))
    into v_rows, v_distinct, v_old from jsonb_array_elements(p_rows) r;
  if v_rows <> v_distinct then raise exception 'A parcel is listed twice'; end if;
  if v_distinct <> coalesce(cardinality(v_ids), 0)
     or exists (select 1 from jsonb_array_elements(p_rows) r where not ((r->>'id')::bigint = any (v_ids))) then
    raise exception 'The areas do not cover exactly the parcels of this file (% of %)', v_distinct, coalesce(cardinality(v_ids), 0); end if;
  if f.counts ? 'declared_old' and v_old <> (f.counts->>'declared_old')::int then
    raise exception 'Old parcels (%) do not match the PDF header (%)', v_old, f.counts->>'declared_old'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r where nullif(r->>'place_id', '') is not null
             and not exists (select 1 from public.route_places p where p.id = (r->>'place_id')::uuid)) then raise exception 'Unknown area'; end if;
  insert into public.route_day_parcel_areas (hub_id, zone_id, plan_date, parcel_id, place_id, is_old, file_id)
    select f.hub_id, f.zone_id, f.plan_date, (r->>'id')::bigint, nullif(r->>'place_id', '')::uuid, coalesce((r->>'old')::boolean, false), p_file
    from jsonb_array_elements(p_rows) r
  on conflict (hub_id, plan_date, parcel_id) do update set place_id = excluded.place_id, is_old = excluded.is_old, file_id = excluded.file_id
    where public.route_day_parcel_areas.file_id = excluded.file_id       -- the owning file may change its parcels;
       or exists (select 1 from public.route_day_files o where o.id = public.route_day_parcel_areas.file_id and o.removed_at is not null);
                                                                         -- a rolled-back owner's parcels pass to the next live file
  select count(*) into v_saved from public.route_day_parcel_areas where file_id = p_file;
  return jsonb_build_object('parcels', v_distinct, 'saved', v_saved, 'already_counted', v_distinct - v_saved);
end $$;

-- 7. Area history of a hub over the last N days (7/30/90, at most 180; Asia/Dhaka), each parcel once.
create or replace function public.route_area_history(p_hub uuid, p_days integer default 30) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_zone uuid := private.route_hub_zone(p_hub); v_from date := (now() at time zone 'Asia/Dhaka')::date - greatest(1, least(coalesce(p_days, 30), 180));
begin
  if v_zone is null or not private.has_permission('ops.route_plan.view', v_zone, p_hub) then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform private.route_module_check(p_hub);
  return coalesce((select jsonb_agg(jsonb_build_object('place_id', place_id, 'days', days, 'new', n, 'old', o) order by n desc)
    from (select a.place_id, count(distinct a.plan_date) days, count(*) filter (where not a.is_old) n, count(*) filter (where a.is_old) o
          from public.route_day_parcel_areas a join public.route_day_files f on f.id = a.file_id and f.removed_at is null
          where a.hub_id = p_hub and a.plan_date > v_from group by a.place_id) t), '[]'::jsonb);
end $$;

revoke all on function public.route_alias_list(uuid), public.route_alias_learn(uuid, text, uuid), public.route_alias_decide(uuid, boolean, text),
  public.route_parcel_areas_save(uuid, jsonb), public.route_area_history(uuid, integer) from public, anon;
grant execute on function public.route_alias_list(uuid), public.route_alias_learn(uuid, text, uuid), public.route_alias_decide(uuid, boolean, text),
  public.route_parcel_areas_save(uuid, jsonb), public.route_area_history(uuid, integer) to authenticated;
revoke all on function private.route_hub_zone(uuid), private.route_module_check(uuid), private.route_alias_phrase(text) from public, anon;
