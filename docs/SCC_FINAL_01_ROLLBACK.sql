-- SCC-FINAL-01 rollback: undoes supabase/migrations/20261202120000_module_release_scc_final.sql.
-- Run as the database owner (SQL editor / psql), on staging first. One transaction; nothing is half-undone.
--
-- What it does
--   1. Every public RPC wrapped by this migration (comment starts with 'Release guard (' and the private twin exists):
--      drop the wrapper and move the implementation back to public with its authenticated/service_role grants.
--      NOTE: att_month_sheet, wf_pending_month and wf_pending_hub_today come back UNGUARDED (their latest main body),
--      which is the state the overwrite had already left them in before this migration.
--   2. Drops module_release_health, release_guard_gaps and release_guard_wrap.
--   3. Removes the 11 registry rows added here, with their configuration, audit and evidence rows.
--      After this the client registry (web/src/lib/moduleRelease.ts) must be reverted too, or those pages show
--      "module not available" (they would resolve to an unknown module).
begin;

do $$
declare r record; v_ident text; v_auth boolean; v_service boolean;
begin
  for r in
    select pu.oid, pu.proname, pu.proargtypes
    from pg_proc pu join pg_namespace a on a.oid = pu.pronamespace and a.nspname = 'public'
    where obj_description(pu.oid, 'pg_proc') like 'Release guard (%'
      and exists (select 1 from pg_proc pr join pg_namespace b on b.oid = pr.pronamespace and b.nspname = 'private'
                  where pr.proname = pu.proname and pr.proargtypes = pu.proargtypes)
  loop
    v_ident := pg_get_function_identity_arguments(r.oid);
    v_auth := has_function_privilege('authenticated', r.oid, 'execute');
    v_service := has_function_privilege('service_role', r.oid, 'execute');
    execute format('drop function public.%I(%s)', r.proname, v_ident);
    execute format('alter function private.%I(%s) set schema public', r.proname, v_ident);
    execute format('revoke all on function public.%I(%s) from public, anon', r.proname, v_ident);
    if v_auth then execute format('grant execute on function public.%I(%s) to authenticated', r.proname, v_ident); end if;
    if v_service then execute format('grant execute on function public.%I(%s) to service_role', r.proname, v_ident); end if;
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

-- Only this release's own migration records. (Was: version = '20261202090000', which is main's
-- hk_final02_pending_month_duty, already on production: deleting it would make db push run it again.)
delete from supabase_migrations.schema_migrations
 where version in ('20261202120000', '20261206130000')
    or name like '%module_release_scc_final%' or name like '%module_release_reguard_after_main%';
commit;
