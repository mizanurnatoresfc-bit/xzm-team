-- SCC-FINAL-01 follow-up: put the release guard back on HK-04 RPCs that later migrations replaced.
--
-- The module-release migrations are dated 2026-11-28 / 2026-12-02, but main has later migrations
-- (20261202210000..20261202210600, HK-04 PR-UI-01) that `create or replace` public.hk4_day, hk4_months,
-- hk4_my, hk4_range and hk4_save. Run in file order on a fresh database (or on production with
-- `db push`), those later files overwrite the guard wrappers, and private.release_guard_gaps() lists them.
-- Staging was patched by hand (restore_scc_hk04_staging_guards, hk04_kind_range_guarded_staging);
-- this file makes the repository do the same, after every HK-04 migration.
--
-- private.release_guard_wrap is idempotent: an RPC that already calls module_release_require is left alone.
-- supabase/tests/99_release_control_scc_final.sql asserts that no guard gap is left after all migrations,
-- so a later migration that drops a guard again fails the database CI.
--
-- Rollback: docs/SCC_FINAL_01_ROLLBACK.sql unwraps every 'Release guard (...)' function, these included.
select private.release_guard_wrap(f::regprocedure, m) from (values
  ('public.hk4_day(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_months(uuid)', array['hub-registers.pickup-return']),
  ('public.hk4_my(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_range(uuid, date, date)', array['hub-registers.pickup-return']),
  ('public.hk4_save(uuid, date, integer, integer, integer, integer, text, uuid, integer)', array['hub-registers.pickup-return'])
) as g(f, m);

notify pgrst, 'reload schema';
