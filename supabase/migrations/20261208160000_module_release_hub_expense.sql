-- SCC follow-up: register the hub expense register page (HK-Expense-01, PR #330) with the System Control Center.
--
-- #330 adds the page /app/hub-registers/expense. The control center closes every page it does not know
-- ("এই মডিউলটি এখন চালু নেই") for everyone, so once both changes are on main the page must have a module of its own.
-- The web side is web/src/lib/moduleRelease.ts ('/app/hub-registers/expense' -> 'hub-registers.expense').
--
-- legacy_live = true: the module starts published, like the other register pages, so this registration changes
-- nobody's access. Whether the expense register takes entries is still decided by its own switch
-- (private.hub_register_on('hub_expense'), off until a Super Admin turns it on) and by the hk.expense.* permissions.
-- A Super Admin can now also switch the page off, limit it to hubs or to one platform from the control center.
--
-- The hk_expense_* RPCs are not wrapped with a release guard here: this file must also run where #330 is not
-- applied yet, and those RPCs already refuse writes while the register switch is off.
--
-- Independent of the three SCC-FINAL-01 migrations (docs/SCC_FINAL_01_ROLLBACK.sql does not touch it).
-- Rollback: delete from private.release_config / release_evidence / release_audit where module = 'hub-registers.expense';
--           delete from private.release_module where id = 'hub-registers.expense';
--           and remove the two 'hub-registers.expense' lines from web/src/lib/moduleRelease.ts in the same release.
insert into private.release_module (id, parent) values
  ('hub-registers.expense', 'hub-registers')
on conflict (id) do nothing;
update private.release_module set legacy_live = true where id = 'hub-registers.expense';
