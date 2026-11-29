-- XZM-TEAM Phase 2 security patch candidate
-- REVIEWED, NOT APPLIED.
-- Do not execute until the full Production/Staging migration ledger mapping is reconciled
-- and this exact patch has passed a clean disposable-database replay.

begin;

-- A separate permission for the upcoming Basic / Batch / member percentage and
-- final-approval workflow. Existing data_entry.team.edit grants are deliberately
-- left unchanged to avoid breaking current team-management screens.
insert into public.permissions (code, module, resource, action, description)
values (
  'data_entry.allocation.manage',
  'data_entry',
  'allocation',
  'manage',
  'Configure Basic and Batch allocation percentages and approve allocation snapshots'
)
on conflict do nothing;

do $$
declare
  v_permission uuid;
  v_role uuid;
  v_fn regprocedure;
begin
  select id into v_permission
  from public.permissions
  where code = 'data_entry.allocation.manage';

  select id into v_role
  from public.roles
  where code::text = 'zonal_manager'
    and status = 'active'
    and archived_at is null;

  if v_permission is null then
    raise exception 'Required permission data_entry.allocation.manage was not created';
  end if;
  if v_role is null then
    raise exception 'Active zonal_manager role was not found';
  end if;

  -- Role scope comes from the user's zonal_manager user-role assignment.
  -- Super Admin retains the existing is_super global override.
  insert into public.role_permissions (role_id, permission_id)
  values (v_role, v_permission)
  on conflict do nothing;

  -- Trigger-only functions do not need caller EXECUTE privileges for trigger
  -- invocation. Remove inherited PUBLIC access and any direct app-role grants.
  foreach v_fn in array array[
    to_regprocedure('private.data_entry_member_rank_zone_check()'),
    to_regprocedure('private.data_entry_refresh_on_self_mark()'),
    to_regprocedure('private.data_entry_refresh_on_shift_report()')
  ] loop
    if v_fn is not null then
      execute format(
        'revoke all on function %s from public, anon, authenticated',
        v_fn
      );
      if has_function_privilege('anon', v_fn, 'EXECUTE')
         or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
        raise exception 'EXECUTE remains granted on trigger function %', v_fn;
      end if;
    end if;
  end loop;

  if not exists (
    select 1
    from public.role_permissions rp
    where rp.role_id = v_role
      and rp.permission_id = v_permission
  ) then
    raise exception 'Zonal Manager allocation permission grant was not persisted';
  end if;
end
$$;

commit;

-- Every future Basic / Batch configuration or approval RPC must independently:
-- 1. Resolve the submitted hub to an active zone.
-- 2. Check private.has_permission('data_entry.allocation.manage', zone_id, null).
-- 3. Validate all referenced members belong to that same zone and hub scope.
-- 4. Enforce revision checks and write an immutable audit snapshot.
-- Do not rely on hiding controls in the client.
