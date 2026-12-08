-- Production calls the hub-manager role "manager"; staging calls it "hub_manager".
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
  from public.roles r
  join public.permissions p on p.code in ('hk.expense.view', 'hk.expense.approve')
 where r.code = 'manager'
on conflict do nothing;

-- Retain the original code so zonal rules targeting "manager" still match.
create or replace function private.hk_expense_roles(p_user uuid, p_hub uuid) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(distinct role_code), array[]::text[]) from (
    select aliases.role_code from public.user_roles ur join public.roles r on r.id = ur.role_id
    cross join lateral unnest(case when r.code = 'manager' then array[r.code, 'hub_manager'] else array[r.code] end) as aliases(role_code)
    join public.hubs h on h.id = p_hub
    where ur.user_id = p_user and ur.revoked_at is null and r.archived_at is null and r.status = 'active'
      and ur.valid_from <= private.wf_today() and (ur.valid_to is null or ur.valid_to >= private.wf_today())
      and (ur.scope_type = 'global' or (ur.scope_type = 'hub' and ur.hub_id = h.id)
        or (ur.scope_type = 'zone' and ur.zone_id = h.zone_id))
    union all
    select 'driver' from public.employees e join public.positions p on p.id = e.position_id
    where e.profile_id = p_user and e.hub_id = p_hub and e.status = 'active' and e.archived_at is null
      and (lower(p.code) ~ '(^|[^a-z])driver([^a-z]|$)' or lower(p.name) ~ '(^|[^a-z])driver([^a-z]|$)')
  ) scoped
$$;
