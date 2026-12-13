-- Fuel slips by a hub-scoped driver (owner decision 2026-12-10, option (b) of ROLE_PERMISSION_MATRIX.md §5.5).
--
-- public.sorting_fuel_save checked `sorting.fuel.create` only at ZONE level, so a driver whose role is given at their
-- hub (as the Employee = User sync does) could never write a fuel slip. This keeps the zone path exactly as it was and
-- adds a narrow hub path. A caller who holds `sorting.fuel.create` only at a hub:
--   * must hold it at a hub that one of this sorting center's routes serves (sorting_route_hubs);
--   * writes their OWN slip only (no other employee's ID; they must have an employee record);
--   * may charge the cost only to a hub where they hold the permission themselves;
--   * may change only a request they created.
-- Everything else in the function body is unchanged. Grants (authenticated only, not anon) carry over with
-- create or replace. Rollback: re-run section 9 `sorting_fuel_save` of 20261115000100_login_sorting_routes.sql.

create or replace function public.sorting_fuel_save(
  p_center uuid, p_amount numeric, p_kind text default 'fuel', p_route uuid default null, p_vehicle uuid default null,
  p_employee_code text default null, p_fuel_date date default null, p_litres numeric default null, p_rate numeric default null,
  p_odometer numeric default null, p_pump text default null, p_slip_no text default null, p_slip_path text default null,
  p_note text default null, p_charge_hub uuid default null, p_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_zone uuid := private.center_zone(p_center); v_emp uuid; v_id uuid; r public.sorting_fuel_requests; v_hub_only boolean := false;
begin
  if v_zone is null then raise exception 'Sorting center not found.' using errcode = 'P0002'; end if;
  if not private.has_permission('sorting.fuel.create', v_zone, null) then
    -- Hub path: the permission held at a hub this center's routes serve (e.g. a driver given the role at their hub).
    if not exists (select 1 from public.sorting_route_hubs rh join public.sorting_routes sr on sr.id = rh.route_id
                    where sr.center_id = p_center and private.has_permission('sorting.fuel.create', null, rh.hub_id)) then
      raise exception 'Not authorised to write fuel or expense requests.' using errcode = '42501';
    end if;
    v_hub_only := true;
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Give the amount.' using errcode = '22023'; end if;
  if p_route is not null and not exists (select 1 from public.sorting_routes where id = p_route and center_id = p_center) then
    raise exception 'The route is not on this sorting center.' using errcode = '22023';
  end if;
  if p_charge_hub is not null and not exists (
       select 1 from public.sorting_route_hubs rh join public.sorting_routes sr on sr.id = rh.route_id
        where rh.hub_id = p_charge_hub and rh.can_charge and sr.center_id = p_center and (p_route is null or sr.id = p_route)) then
    raise exception 'This hub''s accounts may not be charged for this route. Turn on "cost from hub" on the route first.' using errcode = '22023';
  end if;
  if nullif(trim(p_employee_code), '') is not null then
    select id into v_emp from public.employees where employee_code = trim(p_employee_code)::extensions.citext and archived_at is null;
    if v_emp is null then raise exception 'No staff with this ID.' using errcode = '22023'; end if;
  else
    v_emp := private.my_employee_id();
  end if;
  if v_hub_only then
    if v_emp is null or v_emp is distinct from private.my_employee_id() then
      raise exception 'You can write only your own fuel or expense request.' using errcode = '42501';
    end if;
    if p_charge_hub is not null and not private.has_permission('sorting.fuel.create', null, p_charge_hub) then
      raise exception 'You can charge only your own hub.' using errcode = '42501';
    end if;
  end if;
  if p_id is null then
    insert into public.sorting_fuel_requests (center_id, zone_id, route_id, vehicle_id, employee_id, kind, fuel_date, litres, rate, amount,
      odometer_km, pump_name, slip_no, slip_path, note, charge_to, charge_hub_id)
    values (p_center, v_zone, p_route, p_vehicle, v_emp, coalesce(p_kind, 'fuel'), p_fuel_date, p_litres, p_rate, p_amount,
      p_odometer, nullif(trim(p_pump), ''), nullif(trim(p_slip_no), ''), p_slip_path, nullif(trim(p_note), ''),
      case when p_charge_hub is null then 'center' else 'hub' end, p_charge_hub)
    returning id into v_id;
  else
    select * into r from public.sorting_fuel_requests where id = p_id for update;
    if r.id is null or r.center_id <> p_center then raise exception 'Request not found.' using errcode = 'P0002'; end if;
    if v_hub_only and r.created_by is distinct from auth.uid() then
      raise exception 'You can change only your own request.' using errcode = '42501';
    end if;
    if r.status <> 'submitted' then raise exception 'Only a request waiting for approval can be changed.' using errcode = '22023'; end if;
    update public.sorting_fuel_requests set route_id = p_route, vehicle_id = p_vehicle, employee_id = v_emp, kind = coalesce(p_kind, kind),
      fuel_date = p_fuel_date, litres = p_litres, rate = p_rate, amount = p_amount, odometer_km = p_odometer,
      pump_name = nullif(trim(p_pump), ''), slip_no = nullif(trim(p_slip_no), ''), slip_path = coalesce(p_slip_path, slip_path),
      note = nullif(trim(p_note), ''), charge_to = case when p_charge_hub is null then 'center' else 'hub' end, charge_hub_id = p_charge_hub
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;
