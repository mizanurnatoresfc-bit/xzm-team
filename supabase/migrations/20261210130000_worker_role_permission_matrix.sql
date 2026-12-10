-- Worker role permission matrix (owner approved 2026-12-10; docs/project-control/ROLE_PERMISSION_MATRIX.md §3).
--
-- 1. Seeds the roles `loader`, `driver`, `helper`, `data_entry`. They were made by hand on production
--    (Role Builder); `on conflict (code) do nothing` keeps those rows as they are and makes staging, CI
--    and any new database match.
-- 2. ADD-ONLY grants per the matrix. Nothing is removed from any role.
--      all five (staff, driver, helper, loader, data_entry): org.organization.view, org.hub.view, ops.issue.create
--      staff, driver, data_entry: hk.expense.view   — only where that permission exists (it comes with HK-Expense-01,
--                                                      #330, which also gives it to the granting manager roles;
--                                                      creating it here would stop hub managers from giving these roles)
--      driver: sorting.fuel.create    (zone scope: zone office path; hub scope: own slips only, see
--                                      20261210140000_sorting_fuel_hub_driver.sql)
--      loader: sorting.parcel.view    (hub scope: the handovers of their own hub)
--    The three list-tool permissions every role carries are given to the four roles too.
-- 3. A home dashboard for each of the four roles, copied from `staff` (only where the role has none yet).
--
-- Escalation check: giving a role needs system.user_role.create (admin only) and every permission of the role
-- (private.can_assign_role). Every permission granted here is held by admin, zonal_manager and hub_manager,
-- so the matrix adds no new barrier for anyone who could give these roles before.
-- Rollback: delete the role_permissions rows listed above for these five roles; the four roles may stay
--           (or be archived) — they are referenced by user_roles once given.

insert into public.roles (code, name, name_bn, description, is_system, is_super) values
  ('loader',     'Loader',     'লোডার',      'Sorting + Loader: loads and unloads at the sorting center and hub', true, false),
  ('driver',     'Driver',     'ড্রাইভার',    'Drives a company vehicle: own vehicle, trips, fuel slips',          true, false),
  ('helper',     'Helper',     'হেল্পার',     'Vehicle helper: own vehicle and trips',                            true, false),
  ('data_entry', 'Data Entry', 'ডাটা এন্ট্রি', 'Data entry team member: own data entry work',                       true, false)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
  from public.roles r
  join public.permissions p on
       (r.code in ('staff', 'driver', 'helper', 'loader', 'data_entry')
          and p.code in ('org.organization.view', 'org.hub.view', 'ops.issue.create'))
    or (r.code in ('staff', 'driver', 'data_entry') and p.code = 'hk.expense.view')
    or (r.code = 'driver' and p.code = 'sorting.fuel.create')
    or (r.code = 'loader' and p.code = 'sorting.parcel.view')
    or (r.code in ('driver', 'helper', 'loader', 'data_entry')
          and p.code in ('system.list_tools.view', 'system.list_view.configure', 'system.list_mark.edit'))
on conflict do nothing;

insert into public.role_dashboards (role_id, panels, default_view)
select r.id, d.panels, d.default_view
  from public.roles r
  join public.roles s on s.code = 'staff'
  join public.role_dashboards d on d.role_id = s.id
 where r.code in ('driver', 'helper', 'loader', 'data_entry')
on conflict (role_id) do nothing;
