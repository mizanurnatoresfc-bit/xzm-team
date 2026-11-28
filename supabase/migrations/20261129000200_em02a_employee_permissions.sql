-- =====================================================================
-- EM-02A — the employee permissions each Employee Management surface needs. Add-only, idempotent.
--
--  Manager      controls the staff of their OWN HUB      (role scope = hub)
--  Zonal Manager controls the staff of their OWN ZONE    (role scope = zone, enforced by guard_zonal_role_scope)
--  Staff        has no employee permission: their own profile is reached through the "own row" policies.
--
-- Only permissions that a listed action really needs are given, each with the function that checks it.
-- Nothing is revoked, so any extra right an Owner already gave a role stays. The scope (own hub / own zone) is not
-- decided here: it comes from the role assignment, and has_permission() / RLS apply it per row.
--
--   Manager                                    needed by
--     hr.employee.view                         the Staff / Official lists of the own hub (RLS employees_read)
--     hr.request.view                          the hub's waiting requests (RLS hr_requests_read)
--     hr.request.create                        "new staff" and "left the job" requests (hr_staff_join_request, hr_staff_leave_request)
--     hr.application.create                    "new staff" request (second gate of hr_staff_join_request) and the ID form
--     hr.referral.view                         people other staff proposed for this hub (আমার লোক, referral_prospects.target_hub_id)
--
--   Zonal Manager                              needed by
--     hr.employee.view                         the Staff / Official lists of the zone's hubs
--     hr.request.view / hr.request.approve     the request inbox and approving join / exit / transfer requests (hr_request_decide, hr_staff_transfer)
--     hr.application.create / .view / .approve Add New directly and issuing the Employee ID (hr_approve_application, hr_correct_employee_code)
--     hr.status.edit                           Active / Inactive (hr_change_status)
--     hr.transfer.edit                         Transfer (hr_transfer_employee)
--     hr.employee.archive                      Delete wrong entry (hr_remove_wrong_entry); it still refuses anyone with work records
--     hr.referral.view / hr.referral.edit      আমার লোক of the zone and approving "people I brought" (hr_reference_decide)
--     hr.company_format.view                   Company Format (already given by EM-02)
--
-- NOT given: hr.employee.edit, hr.employee.export, hr.employee_sensitive.*, hr.company_format.view to Manager/Staff,
-- hr.profile_field.configure, hr.request.configure, anything under compensation / salary / leave / attendance.
-- =====================================================================

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
  from (values
    ('hub_manager',   'hr.employee.view'),
    ('hub_manager',   'hr.request.view'),
    ('hub_manager',   'hr.request.create'),
    ('hub_manager',   'hr.application.create'),
    ('hub_manager',   'hr.referral.view'),
    ('manager',       'hr.employee.view'),
    ('manager',       'hr.request.view'),
    ('manager',       'hr.request.create'),
    ('manager',       'hr.application.create'),
    ('manager',       'hr.referral.view'),
    ('zonal_manager', 'hr.employee.view'),
    ('zonal_manager', 'hr.request.view'),
    ('zonal_manager', 'hr.request.approve'),
    ('zonal_manager', 'hr.application.create'),
    ('zonal_manager', 'hr.application.view'),
    ('zonal_manager', 'hr.application.approve'),
    ('zonal_manager', 'hr.status.edit'),
    ('zonal_manager', 'hr.transfer.edit'),
    ('zonal_manager', 'hr.employee.archive'),
    ('zonal_manager', 'hr.referral.view'),
    ('zonal_manager', 'hr.referral.edit'),
    ('zonal_manager', 'hr.company_format.view')
  ) v(role_code, perm_code)
  join public.roles r on r.code = v.role_code
  join public.permissions p on p.code = v.perm_code
on conflict do nothing;

-- Fail closed: Company Format must never sit on a Staff or Manager role. If it does, stop (and so roll back) rather than ship it.
do $$
declare v_bad text;
begin
  select string_agg(r.code || ' has ' || p.code, '; ') into v_bad
    from public.role_permissions rp
    join public.roles r on r.id = rp.role_id
    join public.permissions p on p.id = rp.permission_id
   where r.code in ('staff', 'rider', 'hub_manager', 'manager')
     and p.code in ('hr.company_format.view', 'hr.profile_field.configure', 'hr.request.configure');
  if v_bad is not null then
    raise exception 'Company Format must stay closed to Staff and Manager roles: %', v_bad using errcode = 'P0001';
  end if;
end $$;

-- Rollback (nothing else depends on these rows): delete exactly the rows above from public.role_permissions.
-- Only do so for permissions the role did not have before EM-02A; the list of what was added is in the TEST_REPORT.
