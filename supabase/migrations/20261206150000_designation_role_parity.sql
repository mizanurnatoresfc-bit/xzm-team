-- Employee = User: a login carries the role of its employee's designation (post).
--
-- Found on production 2026-12-06 (read-only check): logins of active employees whose post's default role is
-- NOT on their account — 18 "Commission Rider" logins hold only `staff` (no `rider`), 20 "Sorting + Loader"
-- logins hold only `staff` (no `loader`). A post's role is given only when its login is first made
-- (hub_login_list / user_admin_assign_role); a later post change, or a login made by hand, never caught up.
--
-- This adds no module and changes no data by itself:
--   1. rbac_designation_role_gaps(p_hub)  read-only list of those logins, only where the caller may manage users.
--   2. rbac_designation_role_sync(p_employee)  ADD-ONLY: gives one login its post's role at the employee's hub
--      (zone for zonal roles) through the existing public.user_admin_assign_role, so every existing escalation
--      check (can_assign_role: the granter must hold every permission of the role) still applies. Nothing is
--      revoked: other roles a person holds stay. Each grant is audited by the existing user_roles audit trigger.
-- Rollback: drop function public.rbac_designation_role_sync(uuid); drop function public.rbac_designation_role_gaps(uuid);
--           drop function private.designation_role_scope(uuid, uuid);

-- The scope a post's role is given at: zone for a zonal role (or when the employee has no hub), else the hub.
create or replace function private.designation_role_scope(p_role uuid, p_hub uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when p_hub is null or exists (select 1 from public.roles r where r.id = p_role and r.code ~ '^zonal')
              then 'zone' else 'hub' end
$$;
revoke all on function private.designation_role_scope(uuid, uuid) from public, anon, authenticated;

create or replace function public.rbac_designation_role_gaps(p_hub uuid default null)
returns table (employee_id uuid, employee_code text, full_name text, hub_id uuid, position_name text,
               user_id uuid, expected_role_id uuid, expected_role_code text, held_roles text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'লগইন করুন' using errcode = '42501'; end if;
  return query
  select e.id, e.employee_code::text, e.full_name, e.hub_id, p.name, e.profile_id, p.default_role_id, r.code::text,
         coalesce((select array_agg(distinct r2.code::text order by r2.code::text)
                     from public.user_roles ur2 join public.roles r2 on r2.id = ur2.role_id
                    where ur2.user_id = e.profile_id and ur2.revoked_at is null
                      and (ur2.valid_to is null or ur2.valid_to >= current_date)), '{}')
  from public.employees e
  join public.positions p on p.id = e.position_id and p.default_role_id is not null
  join public.roles r on r.id = p.default_role_id and r.archived_at is null and r.status = 'active'
  join public.profiles pr on pr.id = e.profile_id and pr.archived_at is null
  where e.status = 'active' and e.archived_at is null
    and (p_hub is null or e.hub_id = p_hub)
    and (private.has_permission('system.user.view', e.zone_id, e.hub_id)
         or private.has_permission('system.user_hub.create', e.zone_id, e.hub_id))
    and not exists (select 1 from public.user_roles ur
                     where ur.user_id = e.profile_id and ur.role_id = p.default_role_id and ur.revoked_at is null
                       and ur.valid_from <= current_date and (ur.valid_to is null or ur.valid_to >= current_date))
  order by e.hub_id, p.name, e.full_name;
end $$;
revoke all on function public.rbac_designation_role_gaps(uuid) from public, anon;
grant execute on function public.rbac_designation_role_gaps(uuid) to authenticated;

create or replace function public.rbac_designation_role_sync(p_employee uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  e record;
  v_scope text;
begin
  if auth.uid() is null then raise exception 'লগইন করুন' using errcode = '42501'; end if;
  select x.id, x.profile_id, x.zone_id, x.hub_id, p.default_role_id as role_id
    into e
    from public.employees x left join public.positions p on p.id = x.position_id
   where x.id = p_employee and x.status = 'active' and x.archived_at is null;
  if not found then raise exception 'সক্রিয় কর্মী পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if e.profile_id is null then raise exception 'এই কর্মীর লগইন নেই' using errcode = 'P0001'; end if;
  if e.role_id is null then raise exception 'এই পদের জন্য কোনো Role ঠিক করা নেই' using errcode = 'P0001'; end if;
  if exists (select 1 from public.user_roles ur
              where ur.user_id = e.profile_id and ur.role_id = e.role_id and ur.revoked_at is null
                and ur.valid_from <= current_date and (ur.valid_to is null or ur.valid_to >= current_date)) then
    return null;                                    -- already in step: nothing to do
  end if;
  v_scope := private.designation_role_scope(e.role_id, e.hub_id);
  perform set_config('app.change_reason', 'পদ অনুযায়ী Role (Employee = User)', true);
  -- Every authorisation and escalation rule lives in user_admin_assign_role (check_role_scope / can_assign_role).
  return public.user_admin_assign_role(e.profile_id, e.role_id, v_scope,
           case when v_scope = 'zone' then e.zone_id end, case when v_scope = 'hub' then e.hub_id end, null);
end $$;
revoke all on function public.rbac_designation_role_sync(uuid) from public, anon;
grant execute on function public.rbac_designation_role_sync(uuid) to authenticated;
