-- HK-Expense-01 (PR #330) rollback: removes the hub expense register's database objects.
-- Covers migrations 20261202235919_hk_expense_register, 20261206120000_hk_expense_admin_grants,
-- 20261206121500_hk_expense_category_validation and 20261208160500_hk_expense_manager_role.
--
-- Order: if #323 (SCC) is also being rolled back, run docs/SCC_FINAL_01_ROLLBACK.sql first. This script does not
-- touch #323's 'hub-registers.expense' module row; without the page it is harmless (remove it as described in
-- 20261208160000_module_release_hub_expense.sql if the page is withdrawn for good).
-- Before running: empty the 'hk-expense-vouchers' bucket through the Storage API (direct deletes from storage.objects
-- are refused on Supabase). The bucket row is dropped only when it is empty.
-- Tested 2026-12-08 on throwaway databases built from main + #330 + #323 in both apply orders:
-- 0 hk_expense functions, 0 tables, 0 hk.expense.* permissions left; private.release_guard_gaps() stays {}.
-- Run as postgres. Do not run on Production without owner approval.
begin;
drop policy if exists hk_expense_voucher_insert on storage.objects;
drop policy if exists hk_expense_voucher_select on storage.objects;
drop function if exists public.hk_expense_submit(uuid,date,text,numeric,text,text[],boolean,uuid);
drop function if exists public.hk_expense_decide(uuid,uuid,text,text);
drop function if exists public.hk_expense_set_category(uuid,text,text,text,text,boolean,text,numeric);
drop function if exists public.hk_expense_set_rule(uuid,text,text,text,text);
drop function if exists public.hk_expense_book(uuid,date);
drop function if exists private.hk_expense_storage_access(text,boolean);
drop function if exists private.hk_expense_can_read(uuid,uuid);
drop function if exists private.hk_expense_guard(uuid,text,boolean);
drop function if exists private.hk_expense_can_submit(uuid,text);
drop function if exists private.hk_expense_roles(uuid,uuid);
drop function if exists private.hk_expense_catalog(uuid);
drop table if exists private.hk_expense_events, private.hk_expense_objects, private.hk_expenses,
  private.hk_expense_rules, private.hk_expense_zone_categories, private.hk_expense_categories;
delete from public.role_permissions rp using public.permissions p where rp.permission_id = p.id and p.code like 'hk.expense.%';
delete from public.permissions where code in ('hk.expense.view','hk.expense.approve','hk.expense.configure');
delete from storage.buckets b where b.id = 'hk-expense-vouchers'
  and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
delete from supabase_migrations.schema_migrations
 where name like '%hk_expense_register%' or name like '%hk_expense_admin_grants%'
    or name like '%hk_expense_category_validation%' or name like '%hk_expense_manager_role%';
notify pgrst, 'reload schema';
commit;
