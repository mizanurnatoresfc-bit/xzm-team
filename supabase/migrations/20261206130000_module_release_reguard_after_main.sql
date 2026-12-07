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

-- hk4_save needs one step first. 20261202210600_hk04_group_revision.sql is guard-aware: when private.hk4_save
-- exists it writes the newest (group-revision) implementation THERE and leaves public.hk4_save alone. In file
-- order, public.hk4_save is by then the older 20261202210300 shim (it overwrote the wrapper), so wrapping it
-- as-is would drop private.hk4_save and keep the older shim as the implementation. Promote the newest body to
-- public first; the wrap below then moves exactly that body back to private. No-op where public.hk4_save is
-- already guarded (staging) or already the newest body (production, where main's migrations ran first).
do $$
declare
  v_sig constant text := 'uuid, date, integer, integer, integer, integer, text, uuid, integer';
  v_pub regprocedure := to_regprocedure('public.hk4_save(' || v_sig || ')');
  v_priv regprocedure := to_regprocedure('private.hk4_save(' || v_sig || ')');
  v_pub_src text; v_priv_src text; v_auth boolean; v_service boolean;
begin
  if v_pub is null or v_priv is null then return; end if;
  select prosrc into v_pub_src from pg_proc where oid = v_pub;
  select prosrc into v_priv_src from pg_proc where oid = v_priv;
  if position('module_release_require' in v_pub_src) > 0 then return; end if;
  if position('hk4_group_revision' in v_pub_src) > 0 or position('hk4_group_revision' in v_priv_src) = 0 then return; end if;
  v_auth := has_function_privilege('authenticated', v_pub, 'execute');
  v_service := exists (select 1 from pg_roles where rolname = 'service_role') and has_function_privilege('service_role', v_pub, 'execute');
  execute format('drop function public.hk4_save(%s)', v_sig);
  execute format('alter function private.hk4_save(%s) set schema public', v_sig);
  execute format('revoke all on function public.hk4_save(%s) from public, anon, authenticated', v_sig);
  if v_auth then execute format('grant execute on function public.hk4_save(%s) to authenticated', v_sig); end if;
  if v_service then execute format('grant execute on function public.hk4_save(%s) to service_role', v_sig); end if;
end $$;

select private.release_guard_wrap(f::regprocedure, m) from (values
  ('public.hk4_day(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_months(uuid)', array['hub-registers.pickup-return']),
  ('public.hk4_my(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_range(uuid, date, date)', array['hub-registers.pickup-return']),
  ('public.hk4_save(uuid, date, integer, integer, integer, integer, text, uuid, integer)', array['hub-registers.pickup-return'])
) as g(f, m);

notify pgrst, 'reload schema';
