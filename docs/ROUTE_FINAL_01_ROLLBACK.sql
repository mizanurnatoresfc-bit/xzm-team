-- ROUTE-FINAL-01 rollback — undoes supabase/migrations/20261202130000_route_final01_lock_automation.sql
-- Run as the database owner, in one transaction. Data written meanwhile (plan history lines of the new kinds, alerts) is kept
-- where it can be: history lines of the new kinds are removed only because the old kind check would refuse them.
begin;

-- 1. the clock
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin perform cron.unschedule('route-plan-tick'); exception when others then null; end;
  end if;
end $$;
drop function if exists private.route_plan_tick(timestamptz);
drop function if exists private.route_plan_alert_once(uuid, date, text);
drop table if exists private.route_plan_alerts;
drop function if exists public.route_plan_timeline(uuid, date);

-- 2. lock, take back, status messages
drop trigger if exists route_day_plans_submit_lock on public.route_day_plans;
drop trigger if exists route_day_riders_submit_lock on public.route_day_riders;
drop trigger if exists route_day_plans_status_events on public.route_day_plans;
drop function if exists private.route_plan_submit_lock();
drop function if exists private.route_plan_status_events();
drop function if exists public.route_plan_recall(uuid, text);

-- the plan history goes back to its old kinds
alter table public.route_plan_events drop constraint if exists route_plan_events_kind_check;
alter table public.route_plan_events disable trigger route_plan_events_no_delete;
delete from public.route_plan_events where kind in ('submitted', 'auto_submitted', 'recalled', 'sent_back', 'reopened');
alter table public.route_plan_events enable trigger route_plan_events_no_delete;
alter table public.route_plan_events add constraint route_plan_events_kind_check
  check (kind in ('published', 'resent', 'cancelled', 'morning_returned', 'morning_changed'));

-- 3. the previous bodies (copied unchanged from the migrations named above each)
-- from 20261127040000_route_checkin_offline.sql
create or replace function public.route_checkin(p_stop uuid, p_lat numeric, p_lng numeric, p_accuracy numeric default null, p_note text default null,
  p_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := private.my_employee_id(); s public.hub_route_stops; v_rules jsonb; v_d double precision; v_near boolean; v_radius integer;
  v_old public.route_stop_visits; v_at timestamptz := coalesce(p_at, now()); v_day date := (coalesce(p_at, now()) at time zone 'Asia/Dhaka')::date;
begin
  if v_emp is null then raise exception 'No active staff profile is linked to this login.' using errcode = '42501'; end if;
  if p_at is not null and p_at > now() + interval '5 minutes' then raise exception 'The check-in time is in the future: check the phone clock.' using errcode = '22023'; end if;
  if p_at is not null and p_at < now() - interval '48 hours' then raise exception 'The check-in is too old to be accepted (more than 48 hours).' using errcode = '22023'; end if;
  select * into s from public.hub_route_stops where id = p_stop and archived_at is null;
  if s.id is null then raise exception 'Stop not found.' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.rider_routes x join public.hub_routes r on r.id = x.route_id and r.archived_at is null
                  where x.route_id = s.route_id and x.employee_id = v_emp and x.effective_to is null) then
    raise exception 'This stop is not on your route.' using errcode = '42501';
  end if;
  if not private.has_permission('ops.route_visit.create', s.zone_id, s.hub_id) then
    raise exception 'Not authorised to check in on the route yet.' using errcode = '42501';
  end if;
  v_rules := private.route_rules(s.zone_id);
  if not (v_rules ->> 'checkin_open')::boolean then raise exception 'Route check-in is switched off for this zone.' using errcode = 'P0001'; end if;
  if s.lat is null then raise exception 'This stop has no location yet: ask the manager to set it.' using errcode = 'P0001'; end if;
  if p_lat is null or p_lng is null or not private.geo_in_bd(p_lat, p_lng) then raise exception 'The phone location is missing or wrong.' using errcode = '22023'; end if;
  if p_accuracy is not null and p_accuracy > 1000 then raise exception 'The phone location is too rough (more than 1 km). Turn on GPS and try again.' using errcode = '22023'; end if;
  v_d := private.geo_m(s.lat, s.lng, p_lat, p_lng);
  v_radius := coalesce(s.radius_m, (v_rules ->> 'stop_radius_m')::integer);
  v_near := v_d <= v_radius + least(coalesce(p_accuracy, 0), 100);
  select * into v_old from public.route_stop_visits where stop_id = s.id and employee_id = v_emp and work_date = v_day;
  -- already checked in near this stop that day: that visit stands, a later press from far away does not undo it
  if v_old.id is not null and v_old.near and not v_near then
    return jsonb_build_object('distance_m', v_old.distance_m, 'near', true, 'radius_m', v_radius, 'kept', true);
  end if;
  -- a reading older than the one already saved (it came late) does not replace it
  if v_old.id is not null and v_old.visited_at > v_at then
    return jsonb_build_object('distance_m', v_old.distance_m, 'near', v_old.near, 'radius_m', v_radius, 'kept', true);
  end if;
  insert into public.route_stop_visits as v (route_id, stop_id, employee_id, hub_id, zone_id, work_date, visited_at, lat, lng, accuracy_m, distance_m, near, note)
  values (s.route_id, s.id, v_emp, s.hub_id, s.zone_id, v_day, v_at, round(p_lat, 7), round(p_lng, 7), round(p_accuracy)::integer, round(v_d)::integer, v_near,
          nullif(trim(coalesce(p_note, '')), ''))
  on conflict (stop_id, employee_id, work_date) do update set visited_at = excluded.visited_at, lat = excluded.lat, lng = excluded.lng,
    accuracy_m = excluded.accuracy_m, distance_m = excluded.distance_m, near = excluded.near, note = coalesce(excluded.note, v.note);
  return jsonb_build_object('distance_m', round(v_d)::integer, 'near', v_near, 'radius_m', v_radius, 'at', v_at);
end $$;

-- from 20261119030000_route_settings.sql
create or replace function public.my_route_today() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_emp uuid := private.my_employee_id();
begin
  if v_emp is null then return jsonb_build_object('routes', '[]'::jsonb); end if;
  return jsonb_build_object('date', current_date,
    'routes', coalesce((select jsonb_agg(private.route_json(r.id) || jsonb_build_object(
        'hub', (select jsonb_build_object('name', h.name, 'lat', h.latitude, 'lng', h.longitude) from public.hubs h where h.id = r.hub_id),
        'rules', private.route_rules(r.zone_id) - 'saved' - 'updated_at',
        'can_checkin', private.has_permission('ops.route_visit.create', r.zone_id, r.hub_id) and (private.route_rules(r.zone_id) ->> 'checkin_open')::boolean,
        'visits', coalesce((select jsonb_agg(jsonb_build_object('stop_id', v.stop_id, 'at', v.visited_at, 'distance_m', v.distance_m, 'near', v.near))
                   from public.route_stop_visits v where v.route_id = r.id and v.employee_id = v_emp and v.work_date = current_date), '[]'::jsonb)
      ) order by r.code)
      from public.rider_routes x join public.hub_routes r on r.id = x.route_id and r.archived_at is null
     where x.employee_id = v_emp and x.effective_to is null), '[]'::jsonb));
end $$;

-- from 20261122000500_route_day_plan.sql
create or replace function private.route_plan_rules(p_zone uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'avg_days', coalesce(s.plan_avg_days, 14), 'min_days', coalesce(s.plan_min_days, 3), 'over_pct', coalesce(s.plan_over_pct, 110),
    'near_km', coalesce(s.plan_near_km, 3), 'helper_max', coalesce(s.plan_helper_max, 20), 'show_rider', coalesce(s.plan_show_rider, true))
  from (select 1) one left join public.route_zone_settings s on s.zone_id = p_zone
$$;

-- from 20261122000500_route_day_plan.sql
create or replace function public.route_plan_rules_save(p_zone uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not exists (select 1 from public.zones where id = p_zone) then raise exception 'Unknown zone.' using errcode = '22023'; end if;
  if not private.has_permission('ops.route_plan.configure', p_zone, null) then
    raise exception 'Not authorised to change the plan rules of this zone.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'The rules must be an object.' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('avg_days', 'min_days', 'over_pct', 'near_km', 'helper_max', 'show_rider') then
      raise exception 'Unknown plan rule: %.', k using errcode = '22023';
    end if;
  end loop;
  begin
    insert into public.route_zone_settings as s (zone_id, plan_avg_days, plan_min_days, plan_over_pct, plan_near_km, plan_helper_max, plan_show_rider)
    values (p_zone, coalesce((p ->> 'avg_days')::integer, 14), coalesce((p ->> 'min_days')::integer, 3), coalesce((p ->> 'over_pct')::integer, 110),
      coalesce((p ->> 'near_km')::numeric, 3), coalesce((p ->> 'helper_max')::integer, 20), coalesce((p ->> 'show_rider')::boolean, true))
    on conflict (zone_id) do update set
      plan_avg_days = coalesce((p ->> 'avg_days')::integer, s.plan_avg_days),
      plan_min_days = coalesce((p ->> 'min_days')::integer, s.plan_min_days),
      plan_over_pct = coalesce((p ->> 'over_pct')::integer, s.plan_over_pct),
      plan_near_km = coalesce((p ->> 'near_km')::numeric, s.plan_near_km),
      plan_helper_max = coalesce((p ->> 'helper_max')::integer, s.plan_helper_max),
      plan_show_rider = coalesce((p ->> 'show_rider')::boolean, s.plan_show_rider);
  exception
    when check_violation or numeric_value_out_of_range then raise exception 'A plan rule is outside its allowed range.' using errcode = '22023';
    when invalid_text_representation or datatype_mismatch then raise exception 'A plan rule has the wrong kind of value.' using errcode = '22023';
  end;
  return private.route_plan_rules(p_zone);
end $$;

drop function if exists private.route_rider_routes(uuid, date);   -- only after route_checkin / my_route_today are replaced

-- 4. the settings columns (only when nothing reads them any more)
alter table public.route_zone_settings drop column if exists plan_due, drop column if exists plan_auto_send, drop column if exists plan_approve_min;
commit;
