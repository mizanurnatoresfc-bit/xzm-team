-- =====================================================================
--  ROUTE-FINAL-01 — রুট সেন্টার: জমার পর লক, ফেরত নেওয়া, সময়ভিত্তিক অটোমেশন, ব্যাকআপ রাইডারের GPS চেক-ইন
--
--  Audit of the existing Route Centre (route_day_plan, morning_input, route_checkin_offline …) found these gaps; this
--  migration closes them and builds nothing new beside what is there:
--    1. Manager submit lock. After "send for approval" the hub manager could still change the plan (route_plan_save and
--       the PDF numbers only refused an APPROVED plan), so the zonal manager could approve something that changed under
--       their eyes. Now a SENT plan is locked for everybody who cannot approve it. The hub manager may take it back
--       (route_plan_recall) while nobody has decided it yet. The lock is a trigger, so it holds for every writer.
--    2. Nobody was told. Sending, sending back, taking back and reopening were silent; only publication notified. Each status
--       change now writes the plan's history (route_plan_events) and notifies the people who act next.
--    3. Time. The zone may set the time the plan is due (plan_due). A server job then reminds the hub managers whose plan is
--       not sent, may send a finished draft by itself (plan_auto_send, off by default), and tells the zonal managers about a
--       plan that waits for approval longer than plan_approve_min minutes. Each alert goes once per hub and day.
--    4. Backup rider + GPS. A rider who covers another route on today's PUBLISHED plan could not check in there (check-in
--       only knew the rider's own routes). Today's published routes now count too, and "my route today" lists them.
--
--  Works on both databases: the trigger, the new functions and the replaced ones (route_checkin, my_route_today,
--  route_plan_rules, route_plan_rules_save) have the same body in Production and Staging. Staging's module-release
--  wrappers around route_plan_save / route_plan_get are not touched.
--  No permission is granted to a role here: rider check-in still needs ops.route_visit.create (Super Admin decides).
--
--  Undo: docs/ROUTE_FINAL_01_ROLLBACK.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Settings and history
-- ---------------------------------------------------------------------
alter table public.route_zone_settings
  add column if not exists plan_due         time,                                                   -- the plan of the day is due at (Asia/Dhaka); null = no deadline
  add column if not exists plan_auto_send   boolean not null default false,                         -- at the due time a draft with parcels is sent by itself
  add column if not exists plan_approve_min integer not null default 30 check (plan_approve_min between 5 and 240);   -- approval waits longer = alert

alter table public.route_plan_events drop constraint if exists route_plan_events_kind_check;
alter table public.route_plan_events add constraint route_plan_events_kind_check check (kind in (
  'published', 'resent', 'cancelled', 'morning_returned', 'morning_changed',
  'submitted', 'auto_submitted', 'recalled', 'sent_back', 'reopened'));

-- once per hub, day and kind: the server job's reminders
create table if not exists private.route_plan_alerts (
  hub_id    uuid not null references public.hubs(id),
  plan_date date not null,
  kind      text not null check (kind in ('due', 'due_zone', 'approve', 'auto_sent')),
  sent_to   integer not null default 0,
  at        timestamptz not null default now(),
  primary key (hub_id, plan_date, kind)
);
alter table private.route_plan_alerts enable row level security;
revoke all on private.route_plan_alerts from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. The zone's plan rules know the times
-- ---------------------------------------------------------------------
create or replace function private.route_plan_rules(p_zone uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'avg_days', coalesce(s.plan_avg_days, 14), 'min_days', coalesce(s.plan_min_days, 3), 'over_pct', coalesce(s.plan_over_pct, 110),
    'near_km', coalesce(s.plan_near_km, 3), 'helper_max', coalesce(s.plan_helper_max, 20), 'show_rider', coalesce(s.plan_show_rider, true),
    'due', to_char(s.plan_due, 'HH24:MI'), 'auto_send', coalesce(s.plan_auto_send, false), 'approve_min', coalesce(s.plan_approve_min, 30))
  from (select 1) one left join public.route_zone_settings s on s.zone_id = p_zone
$$;

create or replace function public.route_plan_rules_save(p_zone uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text; v_due time; v_set_due boolean := false;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not exists (select 1 from public.zones where id = p_zone) then raise exception 'Unknown zone.' using errcode = '22023'; end if;
  if not private.has_permission('ops.route_plan.configure', p_zone, null) then
    raise exception 'Not authorised to change the plan rules of this zone.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'The rules must be an object.' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('avg_days', 'min_days', 'over_pct', 'near_km', 'helper_max', 'show_rider', 'due', 'auto_send', 'approve_min') then
      raise exception 'Unknown plan rule: %.', k using errcode = '22023';
    end if;
  end loop;
  if p ? 'due' then
    v_set_due := true;
    if jsonb_typeof(p -> 'due') = 'null' or coalesce(p ->> 'due', '') = '' then v_due := null;
    elsif p ->> 'due' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v_due := (p ->> 'due')::time;
    else raise exception 'The due time is written as HH:MM (24 hours).' using errcode = '22023';
    end if;
  end if;
  begin
    insert into public.route_zone_settings as s (zone_id, plan_avg_days, plan_min_days, plan_over_pct, plan_near_km, plan_helper_max, plan_show_rider,
      plan_due, plan_auto_send, plan_approve_min)
    values (p_zone, coalesce((p ->> 'avg_days')::integer, 14), coalesce((p ->> 'min_days')::integer, 3), coalesce((p ->> 'over_pct')::integer, 110),
      coalesce((p ->> 'near_km')::numeric, 3), coalesce((p ->> 'helper_max')::integer, 20), coalesce((p ->> 'show_rider')::boolean, true),
      v_due, coalesce((p ->> 'auto_send')::boolean, false), coalesce((p ->> 'approve_min')::integer, 30))
    on conflict (zone_id) do update set
      plan_avg_days = coalesce((p ->> 'avg_days')::integer, s.plan_avg_days),
      plan_min_days = coalesce((p ->> 'min_days')::integer, s.plan_min_days),
      plan_over_pct = coalesce((p ->> 'over_pct')::integer, s.plan_over_pct),
      plan_near_km = coalesce((p ->> 'near_km')::numeric, s.plan_near_km),
      plan_helper_max = coalesce((p ->> 'helper_max')::integer, s.plan_helper_max),
      plan_show_rider = coalesce((p ->> 'show_rider')::boolean, s.plan_show_rider),
      plan_due = case when v_set_due then v_due else s.plan_due end,
      plan_auto_send = coalesce((p ->> 'auto_send')::boolean, s.plan_auto_send),
      plan_approve_min = coalesce((p ->> 'approve_min')::integer, s.plan_approve_min);
  exception
    when check_violation or numeric_value_out_of_range then raise exception 'A plan rule is outside its allowed range.' using errcode = '22023';
    when invalid_text_representation or datatype_mismatch then raise exception 'A plan rule has the wrong kind of value.' using errcode = '22023';
  end;
  return private.route_plan_rules(p_zone);
end $$;

-- ---------------------------------------------------------------------
-- 3. Submit lock: a sent plan changes only by somebody who may approve it
-- ---------------------------------------------------------------------
create or replace function private.route_plan_submit_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_status text; v_zone uuid; v_hub uuid;
begin
  if auth.uid() is null then return new; end if;          -- server jobs and migrations
  if tg_table_name = 'route_day_plans' then
    if old.status <> 'sent' or new.status <> 'sent' or new.archived_at is not null then return new; end if;
    -- the morning link (morning_sub_id / morning_revision) and the stamp columns may still move
    if (new.arrived, new.carried, new.sent, new.cancelled, new.pickups, new.source, new.route_parcels, new.unassigned, new.note, new.version)
       is not distinct from (old.arrived, old.carried, old.sent, old.cancelled, old.pickups, old.source, old.route_parcels, old.unassigned, old.note, old.version) then
      return new;
    end if;
    v_zone := old.zone_id; v_hub := old.hub_id;
  else
    select p.status, p.zone_id, p.hub_id into v_status, v_zone, v_hub from public.route_day_plans p where p.id = new.plan_id;
    if v_status is distinct from 'sent' then return new; end if;
  end if;
  if private.has_permission('ops.route_plan.approve', v_zone, v_hub) then return new; end if;
  raise exception 'This plan is sent for approval and locked. Take it back first, or wait for the zonal manager.' using errcode = '55000';
end $$;

drop trigger if exists route_day_plans_submit_lock on public.route_day_plans;
create trigger route_day_plans_submit_lock before update on public.route_day_plans
  for each row execute function private.route_plan_submit_lock();
drop trigger if exists route_day_riders_submit_lock on public.route_day_riders;
create trigger route_day_riders_submit_lock before insert or update on public.route_day_riders
  for each row execute function private.route_plan_submit_lock();

-- The hub manager takes a sent plan back to change it (nobody has decided it yet).
create or replace function public.route_plan_recall(p_plan uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.route_day_plans;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into v from public.route_day_plans where id = p_plan and archived_at is null for update;
  if v.id is null or not private.has_permission('ops.route_plan.edit', v.zone_id, v.hub_id) then
    raise exception 'Not authorised to take this plan back.' using errcode = '42501';
  end if;
  if v.status <> 'sent' then raise exception 'Only a plan that waits for approval can be taken back.' using errcode = '22023'; end if;
  if length(coalesce(p_reason, '')) > 500 then raise exception 'The note is too long (500 letters at most).' using errcode = '22023'; end if;
  perform set_config('route_plan.recall_note', coalesce(nullif(trim(p_reason), ''), ''), true);
  update public.route_day_plans set status = 'draft' where id = v.id;
  perform set_config('route_plan.recall_note', '', true);
end $$;

-- ---------------------------------------------------------------------
-- 4. Every status change is written down and the next person is told
-- ---------------------------------------------------------------------
create or replace function private.route_plan_status_events() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_kind text; v_name text; v_hub text; m uuid; v_note text; v_link text;
begin
  if new.status is not distinct from old.status or new.archived_at is not null then return new; end if;
  v_kind := case
    when old.status = 'draft' and new.status = 'sent' then case when auth.uid() is null then 'auto_submitted' else 'submitted' end
    when old.status = 'sent' and new.status = 'draft' then case when new.decided_at is distinct from old.decided_at then 'sent_back' else 'recalled' end
    when old.status = 'approved' and new.status = 'draft' then 'reopened'
    else null end;                                          -- approval itself is written by route_plan_decide ('published')
  if v_kind is null then return new; end if;
  v_name := case when auth.uid() is null then 'স্বয়ংক্রিয় (সার্ভার)' else coalesce((select pr.full_name from public.profiles pr where pr.id = auth.uid()), 'user') end;
  v_note := case v_kind when 'recalled' then nullif(current_setting('route_plan.recall_note', true), '')
                        when 'sent_back' then new.decide_note when 'reopened' then new.decide_note else null end;
  -- clock_timestamp: two steps in one transaction (a test, a job) still come out in their real order
  insert into public.route_plan_events (plan_id, hub_id, plan_date, version_no, kind, note, actor, actor_name, created_at)
  values (new.id, new.hub_id, new.plan_date, nullif(new.published_version, 0), v_kind, v_note, auth.uid(), v_name, clock_timestamp());

  select h.name into v_hub from public.hubs h where h.id = new.hub_id;
  v_link := '/app/routes?tab=plan&zone=' || new.zone_id::text || '&hub=' || new.hub_id::text;
  if v_kind in ('submitted', 'auto_submitted', 'recalled') then
    for m in select * from private.wf_role_zone_managers(new.zone_id) loop
      perform private.notify(m,
        case v_kind when 'recalled' then 'রুট প্ল্যান ফেরত নেওয়া হয়েছে' else 'রুট প্ল্যান অনুমোদনের অপেক্ষায়' end,
        v_hub || ' · ' || to_char(new.plan_date, 'DD Mon') || case v_kind when 'auto_submitted' then ' · সময় শেষে নিজে জমা' when 'recalled' then ' · হাব ম্যানেজার বদলাচ্ছেন' else '' end,
        v_link, 'route_plan');
    end loop;
  else
    for m in select * from private.wf_role_hub_managers(new.hub_id) loop
      perform private.notify(m,
        case v_kind when 'sent_back' then 'রুট প্ল্যান ফেরত এসেছে' else 'রুট প্ল্যান আবার খোলা হয়েছে' end,
        v_hub || ' · ' || to_char(new.plan_date, 'DD Mon') || coalesce(' · ' || v_note, ''), v_link, 'route_plan');
    end loop;
  end if;
  return new;
end $$;

drop trigger if exists route_day_plans_status_events on public.route_day_plans;
create trigger route_day_plans_status_events after update of status on public.route_day_plans
  for each row execute function private.route_plan_status_events();

-- ---------------------------------------------------------------------
-- 5. The clock: remind, send by itself (if the zone wants it), tell the approver
-- ---------------------------------------------------------------------
create or replace function private.route_plan_alert_once(p_hub uuid, p_date date, p_kind text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.route_plan_alerts (hub_id, plan_date, kind) values (p_hub, p_date, p_kind) on conflict do nothing;
  return found;
end $$;

create or replace function private.route_plan_tick(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_day date := (p_now at time zone 'Asia/Dhaka')::date; z record; h record; p public.route_day_plans; v_due timestamptz;
  m uuid; v_n integer := 0; v_link text; v_cnt integer; v_auto boolean;
begin
  for z in select s.zone_id, s.plan_due, s.plan_auto_send, s.plan_approve_min from public.route_zone_settings s where s.plan_due is not null loop
    v_due := (v_day + z.plan_due) at time zone 'Asia/Dhaka';
    if p_now < v_due then continue; end if;
    -- hubs that plan: active, with at least one live route
    for h in select hb.id, hb.name from public.hubs hb
              where hb.zone_id = z.zone_id and hb.archived_at is null and hb.status = 'active'
                and exists (select 1 from public.hub_routes r where r.hub_id = hb.id and r.archived_at is null and r.status = 'active') loop
      p := null;
      select * into p from public.route_day_plans x where x.hub_id = h.id and x.plan_date = v_day and x.archived_at is null;
      v_link := '/app/routes?tab=plan&zone=' || z.zone_id::text || '&hub=' || h.id::text;
      if p.id is null or p.status = 'draft' then
        -- (nested IFs: SQL does not promise to stop an AND early, and an alert must only be marked when it is really sent)
        v_auto := false;
        if p.id is not null and z.plan_auto_send then
          if exists (select 1 from public.route_day_riders l where l.plan_id = p.id and l.removed_at is null and (l.parcels > 0 or l.pickups > 0)) then
            if private.route_plan_alert_once(h.id, v_day, 'auto_sent') then
              update public.route_day_plans set status = 'sent', sent_by = null, sent_by_name = 'স্বয়ংক্রিয় (সময় শেষ)', sent_at = p_now,
                decided_by = null, decided_by_name = null, decided_at = null, decide_note = null where id = p.id;
              v_n := v_n + 1; v_auto := true;
            end if;
          end if;
        end if;
        if not v_auto then
          if private.route_plan_alert_once(h.id, v_day, 'due') then
            v_cnt := 0;
            for m in select * from private.wf_role_hub_managers(h.id) loop
              perform private.notify(m, 'রুট প্ল্যান জমার সময় পেরিয়েছে',
                h.name || ' · ' || to_char(z.plan_due, 'HH24:MI') || '-এর মধ্যে পাঠানোর কথা ছিল', v_link, 'route_plan');
              v_cnt := v_cnt + 1;
            end loop;
            update private.route_plan_alerts set sent_to = v_cnt where hub_id = h.id and plan_date = v_day and kind = 'due';
            v_n := v_n + 1;
          end if;
          -- the zonal manager hears it once the approval time has passed as well
          if p_now >= v_due + make_interval(mins => z.plan_approve_min) then
            if private.route_plan_alert_once(h.id, v_day, 'due_zone') then
              for m in select * from private.wf_role_zone_managers(z.zone_id) loop
                perform private.notify(m, 'রুট প্ল্যান এখনো আসেনি', h.name || ' · ' || case when p.id is null then 'শুরুই হয়নি' else 'খসড়া' end, v_link, 'route_plan');
              end loop;
              v_n := v_n + 1;
            end if;
          end if;
        end if;
      elsif p.status = 'sent' then
        if p_now >= greatest(v_due, coalesce(p.sent_at, p_now)) + make_interval(mins => z.plan_approve_min) then
          if private.route_plan_alert_once(h.id, v_day, 'approve') then
            for m in select * from private.wf_role_zone_managers(z.zone_id) loop
              perform private.notify(m, 'রুট প্ল্যান অনুমোদন বাকি', h.name || ' · ' || z.plan_approve_min || ' মিনিটের বেশি অপেক্ষায়', v_link, 'route_plan');
            end loop;
            v_n := v_n + 1;
          end if;
        end if;
      end if;
    end loop;
  end loop;
  return v_n;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin perform cron.unschedule('route-plan-tick'); exception when others then null; end;
    perform cron.schedule('route-plan-tick', '*/5 * * * *', $c$select private.route_plan_tick()$c$);
  end if;
end $$;

-- What the plan page shows about the clock and the history of the day.
create or replace function public.route_plan_timeline(p_hub uuid, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_date date := coalesce(p_date, private.wf_today()); v_zone uuid; v_rules jsonb; v_plan public.route_day_plans;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select zone_id into v_zone from public.hubs where id = p_hub and archived_at is null;
  if v_zone is null then raise exception 'Hub not found.' using errcode = 'P0002'; end if;
  if not private.has_permission('ops.route_plan.view', v_zone, p_hub) then raise exception 'Not authorised to see the parcel plan of this hub.' using errcode = '42501'; end if;
  v_rules := private.route_plan_rules(v_zone);
  select * into v_plan from public.route_day_plans where hub_id = p_hub and plan_date = v_date and archived_at is null;
  return jsonb_build_object('date', v_date, 'due', v_rules ->> 'due', 'auto_send', (v_rules ->> 'auto_send')::boolean, 'approve_min', (v_rules ->> 'approve_min')::integer,
    'due_at', case when v_rules ->> 'due' is not null then ((v_date + (v_rules ->> 'due')::time) at time zone 'Asia/Dhaka') end,
    'status', v_plan.status, 'sent_at', v_plan.sent_at, 'sent_by', v_plan.sent_by_name,
    'can_recall', v_plan.status = 'sent' and private.has_permission('ops.route_plan.edit', v_zone, p_hub),
    'locked', v_plan.status = 'sent' and not private.has_permission('ops.route_plan.approve', v_zone, p_hub),
    'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'version', e.version_no, 'note', e.note, 'by', e.actor_name, 'at', e.created_at) order by e.created_at desc)
                          from public.route_plan_events e where e.plan_id = v_plan.id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 6. Backup rider: today's published routes count for "my route" and the GPS check-in
-- ---------------------------------------------------------------------
-- The routes a person rides on a day: their own routes, plus those today's published plan gives them (cover for an absent rider).
create or replace function private.route_rider_routes(p_emp uuid, p_day date) returns table (route_id uuid, regular boolean, parcels integer)
language sql stable security definer set search_path = '' as $$
  with own as (
    select x.route_id from public.rider_routes x join public.hub_routes r on r.id = x.route_id and r.archived_at is null
     where x.employee_id = p_emp and x.effective_to is null),
  planned as (
    select (d ->> 'route_id')::uuid as route_id, sum(coalesce((d ->> 'parcels')::integer, 0))::integer as parcels
      from public.route_plan_recipients rc join public.route_day_plans p on p.id = rc.plan_id and p.archived_at is null
      cross join lateral jsonb_array_elements(rc.detail) d
     where rc.employee_id = p_emp and rc.plan_date = p_day and rc.status = 'active' and rc.role <> 'manager'
       and nullif(d ->> 'route_id', '') is not null
     group by 1)
  select r.id, exists (select 1 from own o where o.route_id = r.id), (select pl.parcels from planned pl where pl.route_id = r.id)
    from public.hub_routes r
   where r.archived_at is null and (r.id in (select route_id from own) or r.id in (select route_id from planned))
$$;

create or replace function public.my_route_today() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_emp uuid := private.my_employee_id(); v_day date := private.wf_today();
begin
  if v_emp is null then return jsonb_build_object('routes', '[]'::jsonb); end if;
  return jsonb_build_object('date', v_day,
    'routes', coalesce((select jsonb_agg(private.route_json(r.id) || jsonb_build_object(
        'hub', (select jsonb_build_object('name', h.name, 'lat', h.latitude, 'lng', h.longitude) from public.hubs h where h.id = r.hub_id),
        'rules', private.route_rules(r.zone_id) - 'saved' - 'updated_at',
        'can_checkin', private.has_permission('ops.route_visit.create', r.zone_id, r.hub_id) and (private.route_rules(r.zone_id) ->> 'checkin_open')::boolean,
        'regular', mr.regular, 'today_parcels', mr.parcels,
        'visits', coalesce((select jsonb_agg(jsonb_build_object('stop_id', v.stop_id, 'at', v.visited_at, 'distance_m', v.distance_m, 'near', v.near))
                   from public.route_stop_visits v where v.route_id = r.id and v.employee_id = v_emp and v.work_date = v_day), '[]'::jsonb)
      ) order by not mr.regular, r.code)
      from private.route_rider_routes(v_emp, v_day) mr join public.hub_routes r on r.id = mr.route_id), '[]'::jsonb));
end $$;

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
  -- the rider's own route, or a route today's published plan gives them (backup for an absent rider)
  if not exists (select 1 from private.route_rider_routes(v_emp, v_day) mr where mr.route_id = s.route_id) then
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
  if v_old.id is not null and v_old.near and not v_near then
    return jsonb_build_object('distance_m', v_old.distance_m, 'near', true, 'radius_m', v_radius, 'kept', true);
  end if;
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

-- ---------------------------------------------------------------------
-- 7. Who may call what
-- ---------------------------------------------------------------------
revoke all on function private.route_plan_submit_lock(), private.route_plan_status_events(), private.route_plan_alert_once(uuid, date, text),
  private.route_plan_tick(timestamptz), private.route_rider_routes(uuid, date) from public, anon, authenticated;
revoke all on function public.route_plan_recall(uuid, text), public.route_plan_timeline(uuid, date), public.route_plan_rules_save(uuid, jsonb),
  public.my_route_today(), public.route_checkin(uuid, numeric, numeric, numeric, text, timestamptz) from public, anon;
grant execute on function public.route_plan_recall(uuid, text), public.route_plan_timeline(uuid, date), public.route_plan_rules_save(uuid, jsonb),
  public.my_route_today(), public.route_checkin(uuid, numeric, numeric, numeric, text, timestamptz) to authenticated;
