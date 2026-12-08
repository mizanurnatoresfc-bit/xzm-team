-- HK-Expense-01 follow-up: the Administrator role holds the three expense permissions too.
-- private.can_assign_role only lets a granter hand out a role whose every permission they hold themselves.
-- Without this, an Administrator can no longer assign Hub Manager, Zonal Manager, Staff, Rider or Driver
-- (20_rbac_escalation and 99_user_admin fail). Same pattern as every earlier module (fleet, notices, route, EM-02).
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p
  on p.code in ('hk.expense.view', 'hk.expense.approve', 'hk.expense.configure')
where r.code = 'admin'
on conflict do nothing;
