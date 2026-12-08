-- SCC-FINAL-01: backend enforcement for the modules main shipped after the control center, and the structural
-- invariant that caught the overwritten guards. A later migration that "create or replace"s a guarded public RPC
-- leaves an unguarded public function next to its private implementation; the first block fails on exactly that.
begin;

-- 1. Every public RPC whose implementation lives in private under the same signature must check release policy.
--    hub_ops_summary and my_employee_id are older, unrelated public/private helper pairs.
select tests.ok(not exists (
  select 1 from pg_proc pu join pg_namespace a on a.oid = pu.pronamespace and a.nspname = 'public'
  join pg_proc pr on pr.proname = pu.proname and pr.proargtypes = pu.proargtypes
  join pg_namespace b on b.oid = pr.pronamespace and b.nspname = 'private'
  where position('module_release_require' in pu.prosrc) = 0
    and pu.proname not in ('hub_ops_summary', 'my_employee_id')),
  'no public RPC lost its release guard to a later create or replace');

select tests.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and position('module_release_require' in p.prosrc) > 0
    and p.proname ~ '^(data_entry_|hk4_|hk_register_|wf_register_duty_)') >= 79,
  'Data Entry, HK-04, register archive and register duty RPCs are guarded');
-- New RPCs in a guarded family have no private twin, so the check above cannot see them: every signed-in-callable
-- public RPC of these families must check release policy itself.
select tests.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname ~ '^(data_entry_|hk4_|hk_register_|wf_register_duty_)'
    and has_function_privilege('authenticated', p.oid, 'execute')
    and position('module_release_require' in p.prosrc) = 0),
  'every Data Entry, HK-04, register archive and register duty RPC callable by users checks release policy');
select tests.ok(position('module_release_require' in prosrc) > 0, 'hk4_save_kind (per-kind HK-04 save) is guarded')
  from pg_proc where oid = 'public.hk4_save_kind(uuid, date, text, integer, integer, text, uuid, integer)'::regprocedure;
-- The guard must sit over main's newest implementation: 20261202210600 writes the group-revision body to
-- private.hk4_save when a guard exists, and the re-guard migration must not replace it with the older shim.
select tests.ok(position('hk4_group_revision' in prosrc) > 0, 'guarded hk4_save keeps the group-revision implementation')
  from pg_proc where oid = 'private.hk4_save(uuid, date, integer, integer, integer, integer, text, uuid, integer)'::regprocedure;
-- att_sheet_get must be guarded over main's newest HK-02 body in every migration order (see 20261206130000).
select tests.ok(position('late_informed' in prosrc) > 0 and position('att_hub_time_json' in prosrc) > 0,
  'guarded att_sheet_get keeps the newest HK-02 implementation')
  from pg_proc where oid = 'private.att_sheet_get(uuid, date)'::regprocedure;
select tests.ok(position('module_release_require' in prosrc) > 0, 'att_sheet_get is guarded')
  from pg_proc where oid = 'public.att_sheet_get(uuid, date)'::regprocedure;
select tests.ok(position('module_release_require' in prosrc) > 0, 'att_month_sheet guard restored')
  from pg_proc where oid = 'public.att_month_sheet(uuid, date)'::regprocedure;
select tests.ok(position('module_release_require' in prosrc) > 0, 'wf_pending_month guard restored')
  from pg_proc where oid = 'public.wf_pending_month(uuid, date)'::regprocedure;

-- 2. Wrappers keep the original contract: grants, no anon, defaults, set-returning shape.
select tests.ok(has_function_privilege('authenticated', 'public.data_entry_shift_control(uuid, date)', 'execute')
  and not has_function_privilege('anon', 'public.data_entry_shift_control(uuid, date)', 'execute')
  and not has_function_privilege('authenticated', 'private.data_entry_shift_control(uuid, date)', 'execute'),
  'wrapper is callable by signed-in users only; the implementation is not callable directly');
select tests.ok((select proretset from pg_proc where oid = 'public.data_entry_rank_list(uuid)'::regprocedure),
  'set-returning RPCs stay set-returning');
select tests.ok(pg_get_function_arguments('public.att_month_sheet(uuid, date)'::regprocedure) like '%DEFAULT NULL%',
  'argument defaults are preserved');
select tests.ok(private.release_guard_wrap('public.hk4_day(uuid, date)'::regprocedure, array['hub-registers.pickup-return'])
  = 'already guarded', 'release_guard_wrap is idempotent');

-- 3. The new modules are registered as live and published by default.
select tests.ok((select count(*) from private.release_module where legacy_live and id in ('data-entry', 'data-entry.live',
  'data-entry.team', 'data-entry.work', 'data-entry.performance', 'hub-registers.duties', 'hub-registers.attendance',
  'hub-registers.pickup-return', 'registers', 'routes.tab-pdfs', 'hr.formats')) = 11, 'new live modules registered');

-- 4. Behaviour: module OFF refuses at the API with 42501; ON leaves the RPC's own checks in charge.
create function pg_temp.release_error(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

select tests.fixture();
insert into public.hubs(zone_id, code, name) values (tests.id('zone_a'), 'DEMO', 'DEMO Hub');
insert into tests.ids select 'demo', id from public.hubs where code = 'DEMO';
select tests.grant_role(tests.id('hub_mgr'), 'hub_manager', 'hub', null, tests.id('demo'));

select tests.login(tests.id('hub_mgr'));
select tests.ok(pg_temp.release_error(format('select public.hk4_day(%L, current_date)', tests.id('demo'))) is distinct from 'Module release access denied',
  'hk4_day passes release policy while published');
select tests.ok(pg_temp.release_error(format('select public.data_entry_shift_control(%L, current_date)', tests.id('demo'))) is distinct from 'Module release access denied',
  'data_entry_shift_control passes release policy while published');
select tests.ok(pg_temp.release_error(format('select public.hk_register_overview(%L)', tests.id('demo'))) is distinct from 'Module release access denied',
  'hk_register_overview passes release policy while published');

select tests.login(tests.id('super'));
select public.module_release_save('data-entry', 0, '{"stage":"disabled","enabled":false}');
select public.module_release_save('hub-registers.pickup-return', 0, '{"stage":"maintenance"}');
select public.module_release_save('registers', 0, jsonb_build_object('hubs', jsonb_build_array(tests.id('hub_a1'))));
select tests.login(tests.id('hub_mgr'));
select tests.ok(pg_temp.release_error(format('select public.data_entry_shift_control(%L, current_date)', tests.id('demo'))) = 'Module release access denied', 'Data Entry OFF refuses at the API');
select tests.ok(pg_temp.release_error('select public.data_entry_shift_mine()') = 'Module release access denied', 'Data Entry OFF refuses hub-less Data Entry RPCs too');
select tests.ok(pg_temp.release_error(format('select public.hk4_day(%L, current_date)', tests.id('demo'))) = 'Module release access denied', 'HK-04 in maintenance refuses at the API');
select tests.ok(pg_temp.release_error(format('select public.hk_register_overview(%L)', tests.id('demo'))) = 'Module release access denied', 'register archive limited to another hub refuses this hub');

-- Web-only / Android-only cannot be bypassed through the API: a direct call has no verified platform,
-- so a one-platform module is refused (the intersection rule of module_release_require).
select tests.login(tests.id('super'));
select public.module_release_save('hub-registers.duties', 0, '{"platforms":["web"]}');
select tests.login(tests.id('hub_mgr'));
select tests.ok(pg_temp.release_error(format('select public.wf_register_duty_list(%L)', tests.id('demo'))) = 'Module release access denied', 'web-only module is refused on the direct API');

-- Anonymous callers never reach the implementation.
select tests.login_anon();
select tests.throws(format('select public.hk4_day(%L, current_date)', tests.id('demo')), 'anon cannot call guarded RPCs', '42501');

-- Server-side callers without a user (cron, service_role, migrations) are trusted as before.
select tests.logout();
select tests.ok(pg_temp.release_error(format('select public.data_entry_shift_control(%L, current_date)', tests.id('demo'))) is distinct from 'Module release access denied',
  'server-side caller is not blocked by release policy');

-- Rollback restores access and is audited.
select tests.login(tests.id('super'));
select public.module_release_save('data-entry', (public.module_release_history('data-entry')->0->>'id')::bigint, null,
  (public.module_release_history('data-entry')->0->>'id')::bigint);
select tests.ok(jsonb_array_length(public.module_release_history('data-entry')) = 2, 'change and rollback are both in the audit history');
select tests.login(tests.id('hub_mgr'));
select tests.ok(pg_temp.release_error(format('select public.data_entry_shift_control(%L, current_date)', tests.id('demo'))) is distinct from 'Module release access denied',
  'rollback re-opens Data Entry');


-- Session-to-Hub: a hub the caller is not assigned to cannot be used to satisfy a role-scoped release.
select tests.login(tests.id('super'));
select public.module_release_save('registers',
  (select (m->>'revision')::bigint from jsonb_array_elements(public.module_release_admin()->'modules') m where m->>'id' = 'registers'),
  jsonb_build_object('hubs', null, 'roles', jsonb_build_array((select id from public.roles where code = 'hub_manager'))));
select tests.login(tests.id('hub_mgr'));
select tests.ok(pg_temp.release_error(format('select public.hk_register_overview(%L)', tests.id('demo'))) is distinct from 'Module release access denied',
  'own hub with the allowed role passes');
select tests.ok(pg_temp.release_error(format('select public.module_release_require(%L, %L)', 'registers', tests.id('demo'))) is null, 'module_release_require passes for the assigned hub');
select tests.ok(pg_temp.release_error(format('select public.hk_register_overview(%L)', tests.id('hub_b1'))) = 'Module release access denied',
  'a hub the caller is not assigned to cannot carry their hub role into the release check');

-- System Health is Super Admin only and reports guard integrity.
select tests.throws('select public.module_release_health()', 'System Health is Super Admin only', '42501');
select tests.login(tests.id('super'));
select tests.ok(jsonb_array_length(h->'guard_gaps') = 0 and (h->>'modules')::int >= 160 and jsonb_array_length(h->'recent') >= 1
  and h->'off' ? 'hub-registers.pickup-return' and h->'limited' @> '[{"id":"hub-registers.duties","web_only":true}]',
  'System Health: no guard gaps, module count, recent audit, off and web-only modules') from public.module_release_health() h;
select tests.ok((h->>'demo_hub')::boolean, 'System Health sees the DEMO hub') from public.module_release_health() h;

select tests.login(tests.id('hub_mgr'));
-- Non-admins cannot change or read release configuration.
select tests.throws($q$select public.module_release_save('data-entry', 0, '{}')$q$, 'only Super Admin changes release settings', '42501');
select tests.throws('select public.module_release_admin()', 'only Super Admin reads the control center', '42501');
select tests.logout();
rollback;
