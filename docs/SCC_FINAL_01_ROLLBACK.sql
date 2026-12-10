-- SCC-FINAL-01 rollback: undoes the three SCC-FINAL-01 migrations
--   supabase/migrations/20261202120000_module_release_scc_final.sql
--   supabase/migrations/20261206130000_module_release_reguard_after_main.sql
--   supabase/migrations/20261206140000_module_release_guard_hk4_save_kind.sql
-- Run as the database owner (SQL editor / psql), on staging first. One transaction; nothing is half-undone.
-- Checked by scripts/test-scc-rollback.sh (database CI): rollback, compare with a database that never had the
-- three migrations, apply them again, compare with the state before the rollback.
--
-- What it does
--   1. Every public RPC that IS a release_guard_wrap wrapper is unwrapped: the wrapper is dropped and the
--      implementation moves back from private to public with the wrapper's authenticated/service_role grants.
--      A wrapper is recognised by its body (it calls module_release_require and delegates to private.<same name>
--      with the same arguments), not by its comment alone: `create or replace` keeps a comment, so an unguarded
--      function can still carry an old 'Release guard (...)' comment and must not be dropped.
--      Stale 'Release guard (...)' comments on the restored functions are cleared.
--      This covers hk4_save_kind (20261206140000) and the five HK-04 RPCs of 20261206130000 with the rest.
--      NOTE: att_month_sheet, wf_pending_month and wf_pending_hub_today come back UNGUARDED (their latest main body),
--      which is the state the overwrite had already left them in before this migration.
--      NOTE: public.hk4_decide comes back as main's group implementation itself (main has a one-line public shim
--      over private.hk4_decide; same behaviour, same grants).
--   2. The inline guards of the earlier module-release migrations (20261128...) are NOT touched: they have no
--      private twin and no wrapper body.
--   3. Drops module_release_health, release_guard_gaps and release_guard_wrap.
--   4. Removes the 11 registry rows added here, with their configuration, audit and evidence rows.
--      After this the client registry (web/src/lib/moduleRelease.ts) must be reverted too, or those pages show
--      "module not available" (they would resolve to an unknown module).
--   5. Removes this release's own three migration records, so a later `db push` applies all three again.
begin;

do $$
declare r record; v_ident text; v_auth boolean; v_service boolean;
begin
  for r in
    select pu.oid, pu.proname, pu.proargtypes
    from pg_proc pu join pg_namespace a on a.oid = pu.pronamespace and a.nspname = 'public'
    where obj_description(pu.oid, 'pg_proc') like 'Release guard (%'
      and position('module_release_require' in pu.prosrc) > 0
      and position('private.' || quote_ident(pu.proname) || '(' in pu.prosrc) > 0
      and exists (select 1 from pg_proc pr join pg_namespace b on b.oid = pr.pronamespace and b.nspname = 'private'
                  where pr.proname = pu.proname and pr.proargtypes = pu.proargtypes)
  loop
    v_ident := pg_get_function_identity_arguments(r.oid);
    v_auth := has_function_privilege('authenticated', r.oid, 'execute');
    v_service := has_function_privilege('service_role', r.oid, 'execute');
    execute format('drop function public.%I(%s)', r.proname, v_ident);
    execute format('alter function private.%I(%s) set schema public', r.proname, v_ident);
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', r.proname, v_ident);
    if v_auth then execute format('grant execute on function public.%I(%s) to authenticated', r.proname, v_ident); end if;
    if v_service then execute format('grant execute on function public.%I(%s) to service_role', r.proname, v_ident); end if;
  end loop;
  -- No function may keep a 'Release guard' comment once the wrappers are gone (public or private).
  for r in
    select p.oid, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and obj_description(p.oid, 'pg_proc') like 'Release guard (%'
      and position('module_release_require' in p.prosrc) = 0
  loop
    execute format('comment on function %I.%I(%s) is null', r.nspname, r.proname, pg_get_function_identity_arguments(r.oid));
  end loop;
end $$;

drop function if exists public.module_release_health();
drop function if exists private.release_guard_gaps();
drop function if exists private.release_guard_wrap(regprocedure, text[]);

delete from private.release_config where module in ('data-entry.live', 'data-entry.team', 'data-entry.work', 'data-entry.performance',
  'hub-registers.duties', 'hub-registers.attendance', 'hub-registers.pickup-return', 'routes.tab-pdfs', 'hr.formats', 'data-entry', 'registers');
delete from private.release_evidence where module in ('data-entry.live', 'data-entry.team', 'data-entry.work', 'data-entry.performance',
  'hub-registers.duties', 'hub-registers.attendance', 'hub-registers.pickup-return', 'routes.tab-pdfs', 'hr.formats', 'data-entry', 'registers');
delete from private.release_audit where module in ('data-entry.live', 'data-entry.team', 'data-entry.work', 'data-entry.performance',
  'hub-registers.duties', 'hub-registers.attendance', 'hub-registers.pickup-return', 'routes.tab-pdfs', 'hr.formats', 'data-entry', 'registers');
delete from private.release_module where id in ('data-entry.live', 'data-entry.team', 'data-entry.work', 'data-entry.performance',
  'hub-registers.duties', 'hub-registers.attendance', 'hub-registers.pickup-return', 'routes.tab-pdfs', 'hr.formats');
delete from private.release_module where id in ('data-entry', 'registers');

-- Only this release's own migration records, all three. Matched by version (db push) and by name (MCP / dashboard
-- applies record their own timestamp as the version). Nothing else is deleted: version '20261202090000' is main's
-- hk_final02_pending_month_duty and must stay.
delete from supabase_migrations.schema_migrations
 where version in ('20261202120000', '20261206130000', '20261206140000')
    or name like '%module_release_scc_final%'
    or name like '%module_release_reguard_after_main%'
    or name like '%module_release_guard_hk4_save_kind%';

notify pgrst, 'reload schema';
commit;
