-- SCC-FINAL-01 follow-up: guard hk4_save_kind, the per-kind HK-04 write RPC added by main (#326,
-- 20261202210100_hk04_kind_rpcs.sql) after the release guards were written.
--
-- It is granted to authenticated and takes the hub, so without a guard a signed-in user could still save
-- pickup/return entries through the API while a Super Admin has HK-04 ('hub-registers.pickup-return')
-- switched off, limited to other hubs or set to one platform. The page itself saves through hk4_save, which
-- is guarded; this closes the direct-API path. New RPCs have no private twin, so release_guard_gaps() cannot
-- see them; 99_release_control_scc_final.sql now also checks every public RPC of the guarded families.
--
-- private.release_guard_wrap is idempotent. Rollback: docs/SCC_FINAL_01_ROLLBACK.sql unwraps it with the rest.
select private.release_guard_wrap(
  'public.hk4_save_kind(uuid, date, text, integer, integer, text, uuid, integer)'::regprocedure,
  array['hub-registers.pickup-return']);

notify pgrst, 'reload schema';
