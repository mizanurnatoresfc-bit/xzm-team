-- XZM-TEAM ERP — খোরাকি (the drivers' and helpers' daily allowance): one person, one day, once.
--
-- Before this file the rule was "once per vehicle, per person, per day" and it lived in two places that did
-- not know about each other:
--
--   * public.fleet_khoraki_post looked for a line of the same vehicle. A person on the crew of two vehicles on
--     the same day (moved from one to the other, or driver of one and helper of another) got the allowance on
--     the sheet twice.
--   * A crew request closed with a cost (public.vehicle_request_update, used by public.fleet_request_done) made
--     a "repair" line and put it on the hub's sheet. An allowance asked for that way and the manager's
--     "give the allowance" button could both pay the same day.
--
-- After this file there is one place where an allowance line is made (private.fleet_khoraki_line) and the
-- database itself refuses a second one:
--
--   1. vehicle_logs: at most one live khoraki line per person per day, whatever the vehicle (unique index).
--      A khoraki line always names its person; its person, day and kind never change; once it is on the sheet
--      its amount and its sheet line do not change; it is removed only after its sheet line was removed.
--   2. public.fleet_khoraki_post posts through that one place. Somebody who already has the day's allowance
--      (from this vehicle or another) is skipped, as before, and two managers pressing at the same moment
--      give one line, not an error.
--   3. The crew's own request for the day's allowance is a request of kind 'khoraki' (public.fleet_khoraki_request):
--      one per person per day, no amount typed in. Finishing it posts through the same one place with the
--      amount of the crew setting, so a request and the manager's button together still give one line.
--      Giving the allowance from the board closes the person's open request for that day.
--   4. An allowance cannot be asked for as an "other" request any more (that was the path that could pay twice).
--
-- No row is changed or deleted: production and staging have no khoraki line and no vehicle request yet
-- (read on 13 Dec 2026). The file stops, changing nothing, if it ever finds two live allowance lines for one
-- person on one day. Putting it back: docs/FLEET_KHORAKI_ONCE_ROLLBACK.sql.

-- ---------------------------------------------------------------- 1. one live allowance line per person per day
do $$
declare n integer;
begin
  select count(*) into n from (
    select 1 from public.vehicle_logs where kind = 'khoraki' and removed_at is null group by driver_id, log_date having count(*) > 1) d;
  if n > 0 then
    raise exception 'Stopped: % person-days already have more than one live allowance (khoraki) line. Nothing was changed; these must be looked at by a person first.', n;
  end if;
  select count(*) into n from public.vehicle_logs where kind = 'khoraki' and driver_id is null;
  if n > 0 then
    raise exception 'Stopped: % allowance (khoraki) lines name no person. Nothing was changed; these must be looked at by a person first.', n;
  end if;
end $$;

alter table public.vehicle_logs add constraint vehicle_logs_khoraki_person_check check (kind <> 'khoraki' or driver_id is not null);

create unique index if not exists vehicle_logs_khoraki_person_day_once on public.vehicle_logs (driver_id, log_date)
  where kind = 'khoraki' and removed_at is null;
-- The older index (vehicle, person, day) says less than the new one and is no longer needed.
drop index if exists public.vehicle_logs_khoraki_once;

-- What may never happen to an allowance line, whichever function (or person with database access) tries it.
create or replace function private.fleet_khoraki_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.kind = 'khoraki' and coalesce(new.amount, 0) <= 0 then
      raise exception 'A daily allowance must be greater than zero.' using errcode = '22023';
    end if;
    return new;
  end if;
  if (old.kind = 'khoraki') is distinct from (new.kind = 'khoraki') then
    raise exception 'A cost line cannot be turned into, or out of, a daily allowance.' using errcode = '22023';
  end if;
  if old.kind <> 'khoraki' then return new; end if;
  if new.driver_id is distinct from old.driver_id or new.log_date is distinct from old.log_date then
    raise exception 'The person and the day of a daily allowance cannot be changed.' using errcode = '22023';
  end if;
  if coalesce(new.amount, 0) <= 0 then
    raise exception 'A daily allowance must be greater than zero.' using errcode = '22023';
  end if;
  if old.da_expense_id is not null then
    if new.da_expense_id is distinct from old.da_expense_id or new.amount is distinct from old.amount then
      raise exception 'This allowance is on the daily sheet; correct it there.' using errcode = '42501';
    end if;
    if old.removed_at is null and new.removed_at is not null
       and exists (select 1 from public.da_expenses d where d.id = old.da_expense_id and d.removed_at is null) then
      raise exception 'This allowance is on the daily sheet; remove it there first.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists vehicle_logs_khoraki_guard on public.vehicle_logs;
create trigger vehicle_logs_khoraki_guard before insert or update on public.vehicle_logs
  for each row execute function private.fleet_khoraki_guard();

-- The one place where an allowance line is made. Gives the person's line for that day: the new one, or the one
-- that was already there (made = false). Two callers at the same moment get the same line.
create or replace function private.fleet_khoraki_line(p_vehicle uuid, p_employee uuid, p_date date, p_amount numeric,
                                                      out log_id uuid, out made boolean)
language plpgsql security definer set search_path = '' as $$
declare v public.vehicles;
begin
  if p_employee is null or p_date is null then raise exception 'An allowance needs a person and a day.' using errcode = '22023'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'A daily allowance must be greater than zero.' using errcode = '22023'; end if;
  if p_date > private.da_today() then raise exception 'The date cannot be in the future.' using errcode = '22023'; end if;
  select * into v from public.vehicles where id = p_vehicle;
  if v.id is null then raise exception 'Vehicle not found.' using errcode = 'P0002'; end if;
  insert into public.vehicle_logs (vehicle_id, hub_id, zone_id, kind, log_date, amount, driver_id, note, status, decided_by, decided_at)
  values (v.id, v.hub_id, v.zone_id, 'khoraki', p_date, p_amount, p_employee, 'দৈনিক খোরাকি', 'approved', auth.uid(), now())
  on conflict (driver_id, log_date) where kind = 'khoraki' and removed_at is null do nothing
  returning id into log_id;
  made := log_id is not null;
  if not made then
    select l.id into log_id from public.vehicle_logs l
     where l.driver_id = p_employee and l.log_date = p_date and l.kind = 'khoraki' and l.removed_at is null;
  end if;
end $$;

-- ---------------------------------------------------------------- 2. the manager's button, through the one place
-- The day's allowance for the vehicle's crew: one line per person, once per day (whatever the vehicle).
create or replace function public.fleet_khoraki_post(p_vehicle uuid, p_date date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.vehicles; a record; k record; v_date date := coalesce(p_date, private.da_today()); v_out jsonb := '[]'::jsonb; r jsonb;
begin
  select * into v from public.vehicles where id = p_vehicle and archived_at is null;
  if v.id is null then raise exception 'Vehicle not found.' using errcode = 'P0002'; end if;
  if not private.fleet_on('khoraki') then raise exception 'The daily allowance is switched off in the vehicle settings.' using errcode = '22023'; end if;
  if not private.has_permission('vehicle.khoraki.post', v.zone_id, v.hub_id) then raise exception 'Not authorised to post the daily allowance.' using errcode = '42501'; end if;
  if v_date > private.da_today() then raise exception 'The date cannot be in the future.' using errcode = '22023'; end if;
  for a in select x.employee_id, x.role, x.daily_allowance, em.full_name, em.profile_id from public.vehicle_assignments x join public.employees em on em.id = x.employee_id
            where x.vehicle_id = v.id and x.effective_from <= v_date and (x.effective_to is null or x.effective_to >= v_date)
              and coalesce(x.daily_allowance, 0) > 0 order by x.role loop
    select * into k from private.fleet_khoraki_line(v.id, a.employee_id, v_date, a.daily_allowance);
    if not k.made then
      v_out := v_out || jsonb_build_object('name', a.full_name, 'role', a.role, 'skipped', true);
      continue;
    end if;
    begin
      r := private.fleet_post(k.log_id);
    exception when others then
      r := jsonb_build_object('posted', false, 'error', sqlerrm);
    end;
    -- the person's own request for this day is answered by this line
    update public.vehicle_requests set status = 'done', log_id = k.log_id, cost = a.daily_allowance, done_at = now()
     where kind = 'khoraki' and by_employee = a.employee_id and for_date = v_date and status in ('open', 'accepted');
    perform private.notify(a.profile_id, 'খোরাকি উঠেছে: ৳' || a.daily_allowance::text, v.name || ' · ' || to_char(v_date, 'DD Mon'), '/app/fleet/mine', 'vehicle');
    v_out := v_out || (jsonb_build_object('name', a.full_name, 'role', a.role, 'amount', a.daily_allowance) || r);
  end loop;
  return v_out;
end $$;

-- ---------------------------------------------------------------- 3. the crew's own request for the day's allowance
alter table public.vehicle_requests add column if not exists for_date date;
alter table public.vehicle_requests drop constraint if exists vehicle_requests_kind_check;
alter table public.vehicle_requests add constraint vehicle_requests_kind_check check (kind in ('parts', 'service', 'problem', 'other', 'khoraki'));
alter table public.vehicle_requests add constraint vehicle_requests_khoraki_check
  check (kind <> 'khoraki' or (for_date is not null and by_employee is not null));
-- one request per person per day; a rejected or cancelled one does not count
create unique index if not exists vehicle_requests_khoraki_once on public.vehicle_requests (by_employee, for_date)
  where kind = 'khoraki' and status not in ('rejected', 'cancelled');

create or replace function private.fleet_request_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if (old.kind = 'khoraki') is distinct from (new.kind = 'khoraki') then
      raise exception 'A request cannot be turned into, or out of, an allowance request.' using errcode = '22023';
    end if;
    if old.kind = 'khoraki' and (new.by_employee is distinct from old.by_employee or new.for_date is distinct from old.for_date) then
      raise exception 'The person and the day of an allowance request cannot be changed.' using errcode = '22023';
    end if;
  end if;
  -- An allowance asked for as another kind of request would be paid as a cost, outside the once-a-day rule.
  if new.kind <> 'khoraki' and (new.data ?| array['meal_date', 'meal_amount', 'khoraki'] or new.title ~* '(খোরাকি|khoraki)') then
    raise exception 'Ask for the daily allowance (খোরাকি) with the allowance request, not as another request.' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists vehicle_requests_khoraki_guard on public.vehicle_requests;
create trigger vehicle_requests_khoraki_guard before insert or update on public.vehicle_requests
  for each row execute function private.fleet_request_guard();

-- A driver or helper asks for today's allowance. No amount: it is the one in the crew setting.
create or replace function public.fleet_khoraki_request(p_vehicle uuid, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v public.vehicles; a public.vehicle_assignments; v_me uuid := private.my_employee_id(); v_date date := private.da_today(); v_id uuid; v_no text;
begin
  select * into v from public.vehicles where id = p_vehicle and archived_at is null;
  if v.id is null then raise exception 'Vehicle not found.' using errcode = 'P0002'; end if;
  if not private.fleet_on('khoraki') then raise exception 'The daily allowance is switched off in the vehicle settings.' using errcode = '22023'; end if;
  select * into a from public.vehicle_assignments x
   where x.vehicle_id = v.id and x.employee_id = v_me and x.effective_to is null and x.effective_from <= v_date
   order by x.effective_from desc limit 1;
  if v_me is null or a.id is null then
    raise exception 'Only the vehicle''s own driver or helper can ask for the allowance.' using errcode = '42501';
  end if;
  if coalesce(a.daily_allowance, 0) <= 0 then raise exception 'No daily allowance is set for you on this vehicle.' using errcode = '22023'; end if;
  if exists (select 1 from public.vehicle_logs l where l.driver_id = v_me and l.log_date = v_date and l.kind = 'khoraki' and l.removed_at is null) then
    raise exception 'Today''s allowance has already been given.' using errcode = '23505';
  end if;
  v_no := 'VQ-' || lpad(nextval('public.vehicle_request_seq')::text, 5, '0');
  insert into public.vehicle_requests (no, vehicle_id, hub_id, zone_id, kind, title, data, priority, by_employee, for_date)
  values (v_no, v.id, v.hub_id, v.zone_id, 'khoraki',
          'খোরাকি · ' || case a.role when 'helper' then 'হেল্পার' else 'ড্রাইভার' end || ' · ' || to_char(v_date, 'DD Mon YYYY'),
          case when nullif(trim(coalesce(p_note, '')), '') is null then '{}'::jsonb else jsonb_build_object('note', trim(p_note)) end,
          'normal', v_me, v_date)
  on conflict (by_employee, for_date) where kind = 'khoraki' and status not in ('rejected', 'cancelled') do nothing
  returning id into v_id;
  if v_id is null then raise exception 'You have already asked for today''s allowance.' using errcode = '23505'; end if;
  perform private.vehicle_notify_managers(v.id, 'vehicle.khoraki.post', 'খোরাকির আবেদন: ' || v.name || coalesce(' (' || v.reg_no || ')', ''),
    v_no || ' · ' || private.my_display_name() || ' · ৳' || a.daily_allowance::text, '/app/fleet');
  return v_id;
end $$;

-- accepted · done (with the cost, which becomes a vehicle_logs line) · rejected · cancelled
-- An allowance request is decided by whoever may give the allowance, and "done" gives the day's allowance through
-- private.fleet_khoraki_line: the amount of the crew setting, and no second line if the day was already given.
create or replace function public.vehicle_request_update(p_id uuid, p_status text, p_note text default null, p_cost numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.vehicle_requests; v public.vehicles; e public.employees; v_decider boolean; v_log uuid; v_title text; v_cost numeric := p_cost; v_amount numeric;
begin
  select * into q from public.vehicle_requests where id = p_id for update;
  if q.id is null then raise exception 'Request not found.' using errcode = 'P0002'; end if;
  if p_status not in ('accepted', 'done', 'rejected', 'cancelled') then raise exception 'Unknown status.' using errcode = '22023'; end if;
  if q.status in ('done', 'rejected', 'cancelled') then raise exception 'This request is closed.' using errcode = '22023'; end if;
  select * into v from public.vehicles where id = q.vehicle_id;
  if q.kind = 'khoraki' then
    v_decider := private.has_permission('vehicle.khoraki.post', v.zone_id, v.hub_id);
  else
    v_decider := private.has_permission('vehicle.log.approve', v.zone_id, v.hub_id) or private.has_permission('vehicle.requisition.approve', v.zone_id, v.hub_id)
              or private.vehicle_served_perm(v.id, 'vehicle.log.approve');
  end if;
  if p_status = 'cancelled' then
    if not (q.created_by = auth.uid() or v_decider) then raise exception 'Not authorised.' using errcode = '42501'; end if;
  else
    if not v_decider then raise exception 'Not authorised to decide vehicle requests.' using errcode = '42501'; end if;
    if p_status = 'rejected' and length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Write why.' using errcode = '22023'; end if;
  end if;
  if p_status = 'done' and q.kind = 'khoraki' then
    if not private.fleet_on('khoraki') then raise exception 'The daily allowance is switched off in the vehicle settings.' using errcode = '22023'; end if;
    select x.daily_allowance into v_amount from public.vehicle_assignments x
     where x.vehicle_id = v.id and x.employee_id = q.by_employee and x.effective_from <= q.for_date and (x.effective_to is null or x.effective_to >= q.for_date)
     order by x.effective_from desc limit 1;
    if coalesce(v_amount, 0) <= 0 then raise exception 'No daily allowance is set for this person on that day.' using errcode = '22023'; end if;
    if p_cost is not null and p_cost <> v_amount then
      raise exception 'The daily allowance is ৳% (the crew setting); it cannot be changed here.', v_amount using errcode = '22023';
    end if;
    select k.log_id into v_log from private.fleet_khoraki_line(v.id, q.by_employee, q.for_date, v_amount) k;
    select l.amount into v_cost from public.vehicle_logs l where l.id = v_log;   -- what the day's line really carries
  elsif p_status = 'done' and coalesce(p_cost, 0) > 0 then
    insert into public.vehicle_logs (vehicle_id, hub_id, zone_id, kind, log_date, amount, driver_id, note, status)
    values (v.id, v.hub_id, v.zone_id, case q.kind when 'parts' then 'parts' when 'service' then 'service' else 'repair' end, private.da_today(), p_cost,
            private.vehicle_holder(v.id), q.no || ' · ' || q.title || coalesce(' · ' || nullif(trim(p_note), ''), ''), 'approved')
    returning id into v_log;
    if q.kind = 'service' then
      update public.vehicles set last_service_on = private.da_today(), last_service_km = greatest(coalesce(last_service_km, 0), odometer) where id = v.id;
    end if;
  end if;
  update public.vehicle_requests
     set status = p_status, cost = coalesce(v_cost, cost), log_id = coalesce(v_log, log_id),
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

-- ---------------------------------------------------------------- grants
revoke all on function public.fleet_khoraki_request(uuid, text) from public, anon;
grant execute on function public.fleet_khoraki_request(uuid, text) to authenticated;
revoke all on function private.fleet_khoraki_line(uuid, uuid, date, numeric), private.fleet_khoraki_guard(), private.fleet_request_guard()
  from public, anon, authenticated;
