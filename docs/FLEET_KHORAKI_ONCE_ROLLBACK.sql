-- XZM-TEAM ERP — rollback of 20261214120000_fleet_khoraki_once_per_person_day.sql
--
-- Puts the two functions back word for word (public.fleet_khoraki_post from 20261116000700_fleet.sql,
-- public.vehicle_request_update from 20261115001100_vehicle_requests.sql) and removes what that file added.
-- After it the old rule is back: once per vehicle, per person, per day — a person on two vehicles, or an
-- allowance asked for as a request, can be paid twice again. Run it only on the Owner's word.
--
-- It stops, changing nothing, if an allowance request (kind 'khoraki') exists: the old table does not know
-- that kind, so those rows must be dealt with by a person first. No allowance line is touched: the old index
-- asks for less than the new one, so every line that is valid now is valid afterwards.
begin;

do $$
declare n integer;
begin
  select count(*) into n from public.vehicle_requests where kind = 'khoraki';
  if n > 0 then
    raise exception 'Stopped: % allowance requests (kind khoraki) exist. Nothing was changed; the old table cannot hold them.', n;
  end if;
end $$;

drop trigger if exists vehicle_requests_khoraki_guard on public.vehicle_requests;
drop trigger if exists vehicle_logs_khoraki_guard on public.vehicle_logs;
drop function if exists public.fleet_khoraki_request(uuid, text);

-- The day's allowance for the vehicle's crew: one line per person, once per day.
create or replace function public.fleet_khoraki_post(p_vehicle uuid, p_date date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.vehicles; a record; v_date date := coalesce(p_date, private.da_today()); v_log uuid; v_out jsonb := '[]'::jsonb; r jsonb;
begin
  select * into v from public.vehicles where id = p_vehicle and archived_at is null;
  if v.id is null then raise exception 'Vehicle not found.' using errcode = 'P0002'; end if;
  if not private.fleet_on('khoraki') then raise exception 'The daily allowance is switched off in the vehicle settings.' using errcode = '22023'; end if;
  if not private.has_permission('vehicle.khoraki.post', v.zone_id, v.hub_id) then raise exception 'Not authorised to post the daily allowance.' using errcode = '42501'; end if;
  if v_date > private.da_today() then raise exception 'The date cannot be in the future.' using errcode = '22023'; end if;
  for a in select x.employee_id, x.role, x.daily_allowance, em.full_name, em.profile_id from public.vehicle_assignments x join public.employees em on em.id = x.employee_id
            where x.vehicle_id = v.id and x.effective_from <= v_date and (x.effective_to is null or x.effective_to >= v_date)
              and coalesce(x.daily_allowance, 0) > 0 order by x.role loop
    if exists (select 1 from public.vehicle_logs l where l.vehicle_id = v.id and l.driver_id = a.employee_id and l.log_date = v_date and l.kind = 'khoraki' and l.removed_at is null) then
      v_out := v_out || jsonb_build_object('name', a.full_name, 'role', a.role, 'skipped', true);
      continue;
    end if;
    insert into public.vehicle_logs (vehicle_id, hub_id, zone_id, kind, log_date, amount, driver_id, note, status, decided_by, decided_at)
    values (v.id, v.hub_id, v.zone_id, 'khoraki', v_date, a.daily_allowance, a.employee_id, 'দৈনিক খোরাকি', 'approved', auth.uid(), now())
    returning id into v_log;
    begin
      r := private.fleet_post(v_log);
    exception when others then
      r := jsonb_build_object('posted', false, 'error', sqlerrm);
    end;
    perform private.notify(a.profile_id, 'খোরাকি উঠেছে: ৳' || a.daily_allowance::text, v.name || ' · ' || to_char(v_date, 'DD Mon'), '/app/fleet/mine', 'vehicle');
    v_out := v_out || (jsonb_build_object('name', a.full_name, 'role', a.role, 'amount', a.daily_allowance) || r);
  end loop;
  return v_out;
end $$;

-- accepted · done (with the cost, which becomes a vehicle_logs line) · rejected · cancelled
create or replace function public.vehicle_request_update(p_id uuid, p_status text, p_note text default null, p_cost numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.vehicle_requests; v public.vehicles; e public.employees; v_decider boolean; v_log uuid; v_title text;
begin
  select * into q from public.vehicle_requests where id = p_id for update;
  if q.id is null then raise exception 'Request not found.' using errcode = 'P0002'; end if;
  if p_status not in ('accepted', 'done', 'rejected', 'cancelled') then raise exception 'Unknown status.' using errcode = '22023'; end if;
  if q.status in ('done', 'rejected', 'cancelled') then raise exception 'This request is closed.' using errcode = '22023'; end if;
  select * into v from public.vehicles where id = q.vehicle_id;
  v_decider := private.has_permission('vehicle.log.approve', v.zone_id, v.hub_id) or private.has_permission('vehicle.requisition.approve', v.zone_id, v.hub_id)
            or private.vehicle_served_perm(v.id, 'vehicle.log.approve');
  if p_status = 'cancelled' then
    if not (q.created_by = auth.uid() or v_decider) then raise exception 'Not authorised.' using errcode = '42501'; end if;
  else
    if not v_decider then raise exception 'Not authorised to decide vehicle requests.' using errcode = '42501'; end if;
    if p_status = 'rejected' and length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Write why.' using errcode = '22023'; end if;
  end if;
  if p_status = 'done' and coalesce(p_cost, 0) > 0 then
    insert into public.vehicle_logs (vehicle_id, hub_id, zone_id, kind, log_date, amount, driver_id, note, status)
    values (v.id, v.hub_id, v.zone_id, case q.kind when 'parts' then 'parts' when 'service' then 'service' else 'repair' end, private.da_today(), p_cost,
            private.vehicle_holder(v.id), q.no || ' · ' || q.title || coalesce(' · ' || nullif(trim(p_note), ''), ''), 'approved')
    returning id into v_log;
    if q.kind = 'service' then
      update public.vehicles set last_service_on = private.da_today(), last_service_km = greatest(coalesce(last_service_km, 0), odometer) where id = v.id;
    end if;
  end if;
  update public.vehicle_requests
     set status = p_status, cost = coalesce(p_cost, cost), log_id = coalesce(v_log, log_id),
         decided_by = case when p_status in ('accepted', 'rejected') then auth.uid() else decided_by end,
         decided_at = case when p_status in ('accepted', 'rejected') then now() else decided_at end,
         decision_note = coalesce(nullif(trim(p_note), ''), decision_note),
         done_at = case when p_status = 'done' then now() else done_at end
   where id = p_id;
  select * into e from public.employees where id = q.by_employee;
  v_title := q.no || ' ' || case p_status when 'accepted' then 'গ্রহণ হয়েছে — কাজ হবে' when 'done' then 'কাজ শেষ' when 'rejected' then 'না বলা হয়েছে' else 'বাতিল' end;
  perform private.notify(e.profile_id, v_title, q.title || coalesce(' · ' || nullif(trim(p_note), ''), ''), '/app/vehicles/mine', 'vehicle');
  if q.created_by is distinct from e.profile_id then perform private.notify(q.created_by, v_title, q.title, '/app/vehicles/requests?q=' || p_id::text, 'vehicle'); end if;
end $$;

drop function if exists private.fleet_khoraki_line(uuid, uuid, date, numeric);
drop function if exists private.fleet_request_guard();
drop function if exists private.fleet_khoraki_guard();

create unique index if not exists vehicle_logs_khoraki_once on public.vehicle_logs (vehicle_id, driver_id, log_date)
  where kind = 'khoraki' and removed_at is null;
drop index if exists public.vehicle_logs_khoraki_person_day_once;
alter table public.vehicle_logs drop constraint if exists vehicle_logs_khoraki_person_check;

drop index if exists public.vehicle_requests_khoraki_once;
alter table public.vehicle_requests drop constraint if exists vehicle_requests_khoraki_check;
alter table public.vehicle_requests drop constraint if exists vehicle_requests_kind_check;
alter table public.vehicle_requests add constraint vehicle_requests_kind_check check (kind in ('parts', 'service', 'problem', 'other'));
alter table public.vehicle_requests drop column if exists for_date;

commit;
