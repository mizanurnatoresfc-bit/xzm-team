-- P0 performance: the hot paths. Migration 20261214090000_p0_performance_hot_paths.sql.
--
-- That migration changes HOW seven functions work, never WHAT they answer. This test proves it the direct way:
--   1. ask the new functions everything (every permission x every scope x every kind of person; the Employee Management
--      contract; the attendance counts; the "is this date open" rule; a full run of wrong and right passwords);
--   2. put the previous functions back with docs/P0_PERF_ROLLBACK.sql (so the rollback file is tested too);
--   3. ask the previous functions the same questions;
--   4. the two sets of answers must be identical, character for character.
-- The people include every case the permission rule knows: Super Admin, roles at global / zone / hub scope, two roles,
-- no role, inactive, locked, forced password change, an ended role, a revoked role, and personal permissions
-- (taken away, given at hub / zone / global / "role" scope, given and taken away together, ended, revoked, not started).
begin;
select tests.fixture();
select tests.hr_fixture();

-- ---------------------------------------------------------------- the business clock (as in the workforce tests)
create or replace function private.wf_today() returns date language sql stable as
  $$ select coalesce(nullif(current_setting('tests.today', true), ''), (now() at time zone 'Asia/Dhaka')::date::text)::date $$;
create function tests.fm() returns date language sql stable as $$ select date_trunc('month', ((now() at time zone 'Asia/Dhaka')::date - 60))::date $$;

-- ---------------------------------------------------------------- people
insert into tests.ids values
  ('p_deny',    tests.make_user('p.deny@test.local',    'Taken Away')),
  ('p_hub',     tests.make_user('p.hub@test.local',     'Given At Hub')),
  ('p_zone',    tests.make_user('p.zone@test.local',    'Given At Zone')),
  ('p_role',    tests.make_user('p.role@test.local',    'Given With Roles')),
  ('p_both',    tests.make_user('p.both@test.local',    'Given And Taken')),
  ('p_old',     tests.make_user('p.old@test.local',     'Ended Revoked Future')),
  ('p_locked',  tests.make_user('p.locked@test.local',  'Locked')),
  ('p_pwd',     tests.make_user('p.pwd@test.local',     'Must Change Password')),
  ('p_ended',   tests.make_user('p.ended@test.local',   'Role Ended')),
  ('p_two',     tests.make_user('p.two@test.local',     'Two Roles')),
  ('p_superov', tests.make_user('p.superov@test.local', 'Super With Personal Rows')),
  ('p_login_new', tests.make_user('p.login.new@test.local', 'Login Run')),
  ('p_login_old', tests.make_user('p.login.old@test.local', 'Login Run'));

select tests.grant_role(tests.id('p_deny'),    'hub_manager',   'hub',  null, tests.id('hub_a1'));
select tests.grant_role(tests.id('p_hub'),     'rider',         'hub',  null, tests.id('hub_a1'));
select tests.grant_role(tests.id('p_zone'),    'rider',         'hub',  null, tests.id('hub_a1'));
select tests.grant_role(tests.id('p_role'),    'hub_manager',   'hub',  null, tests.id('hub_a1'));
select tests.grant_role(tests.id('p_role'),    'rider',         'hub',  null, tests.id('hub_b1'));
select tests.grant_role(tests.id('p_both'),    'zonal_manager', 'zone', tests.id('zone_a'));
select tests.grant_role(tests.id('p_old'),     'rider',         'hub',  null, tests.id('hub_a1'));
select tests.grant_role(tests.id('p_locked'),  'zonal_manager', 'zone', tests.id('zone_a'));
select tests.grant_role(tests.id('p_pwd'),     'zonal_manager', 'zone', tests.id('zone_a'));
select tests.grant_role(tests.id('p_two'),     'hub_manager',   'hub',  null, tests.id('hub_a1'));
select tests.grant_role(tests.id('p_two'),     'zonal_manager', 'zone', tests.id('zone_b'));
select tests.grant_role(tests.id('p_superov'), 'super_admin');
select tests.grant_role(tests.id('p_login_new'), 'hub_manager', 'hub',  null, tests.id('hub_a1'));
select tests.grant_role(tests.id('p_login_old'), 'hub_manager', 'hub',  null, tests.id('hub_a1'));
-- a role that ended yesterday and a role taken back: neither counts
insert into public.user_roles (user_id, role_id, scope_type, zone_id, valid_from, valid_to)
  select tests.id('p_ended'), id, 'zone', tests.id('zone_a'), current_date - 30, current_date - 1 from public.roles where code = 'zonal_manager';
insert into public.user_roles (user_id, role_id, scope_type, hub_id, revoked_at)
  select tests.id('p_ended'), id, 'hub', tests.id('hub_a1'), now() from public.roles where code = 'hub_manager';
update public.profiles set locked_until = now() + interval '1 hour' where id = tests.id('p_locked');
update public.profiles set must_change_password = true where id = tests.id('p_pwd');

-- personal permissions, written as the owner (the screen's own rules are tested in the advanced permissions test)
create function tests.ov(p_who text, p_perm text, p_effect text, p_scope text, p_zone uuid default null, p_hub uuid default null,
                         p_from date default current_date, p_to date default null, p_revoked boolean default false)
returns void language sql as $$
  insert into public.user_permission_overrides (user_id, permission_id, effect, scope_type, zone_id, hub_id, valid_from, valid_to, reason, revoked_at)
  select tests.id(p_who), p.id, p_effect, p_scope, p_zone, p_hub, p_from, p_to, 'test', case when p_revoked then now() end
    from public.permissions p where p.code = p_perm
$$;
select tests.ov('p_deny',    'hr.attendance.create', 'deny',  'global');
select tests.ov('p_hub',     'da.sheet.approve',     'grant', 'hub',  null, tests.id('hub_b1'));
select tests.ov('p_zone',    'hr.employee.edit',     'grant', 'zone', tests.id('zone_b'));
select tests.ov('p_role',    'da.sheet.approve',     'grant', 'role');
select tests.ov('p_both',    'system.audit.view',    'grant', 'global');
select tests.ov('p_both',    'system.audit.view',    'deny',  'global');
select tests.ov('p_both',    'hr.employee.view',     'deny',  'global');
select tests.ov('p_both',    'hr.employee.view',     'grant', 'hub',  null, tests.id('hub_b1'));
select tests.ov('p_old',     'da.sheet.approve',     'grant', 'global', null, null, current_date - 10, current_date - 1);
select tests.ov('p_old',     'hr.employee.edit',     'grant', 'global', null, null, current_date, null, true);
select tests.ov('p_old',     'system.audit.view',    'grant', 'global', null, null, current_date + 5);
select tests.ov('p_old',     'hr.employee.view',     'grant', 'hub',  null, tests.id('hub_a2'));
select tests.ov('p_superov', 'hr.attendance.create', 'deny',  'global');
select tests.ov('p_two',     'org.hub.view',         'deny',  'global', null, null, current_date - 10, current_date - 1);

-- employees, so the attendance counts have something to count
insert into tests.ids values
  ('e_hub',  tests.active_employee('Hub A1 Mgr',  '951', tests.id('hub_a1'), '01711000951', '9510101010', 15000, tests.id('hub_mgr'))),
  ('e_deny', tests.active_employee('Taken Away',  '952', tests.id('hub_a1'), '01711000952', '9520101010', 15000, tests.id('p_deny'))),
  ('e_hubg', tests.active_employee('Given At Hub','953', tests.id('hub_a1'), '01711000953', '9530101010', 15000, tests.id('p_hub'))),
  ('e_two',  tests.active_employee('Two Roles',   '954', tests.id('hub_b1'), '01711000954', '9540101010', 15000, tests.id('p_two'))),
  ('e_free', tests.active_employee('No Login',    '955', tests.id('hub_a2'), '01711000955', '9550101010'));
-- an earlier-dates window for Zone A (open till the end of the test month), so "is this date open" has both of its branches
insert into public.wf_book_windows (zone_id, month, date_from, date_to, open_until, note)
  values (tests.id('zone_a'), (tests.fm() - interval '1 month')::date, (tests.fm() - interval '1 month')::date + 4, (tests.fm() - interval '1 month')::date + 19, tests.fm() + 27, 'test');

-- ---------------------------------------------------------------- the questions
create temp table q_scope (k text primary key, z uuid, h uuid);
insert into q_scope values
  ('00', null, null),
  ('z_a', tests.id('zone_a'), null), ('z_b', tests.id('zone_b'), null),
  ('h_a1', null, tests.id('hub_a1')), ('h_a2', null, tests.id('hub_a2')), ('h_b1', null, tests.id('hub_b1')),
  ('za_hb1', tests.id('zone_a'), tests.id('hub_b1')), ('zb_ha1', tests.id('zone_b'), tests.id('hub_a1')),
  ('z_x', '00000000-0000-4000-8000-00000000dead', null), ('h_x', null, '00000000-0000-4000-8000-00000000dead');
create temp table q_code (code text);
insert into q_code select code from public.permissions union all select 'no.such.permission' union all select null;
create temp table q_who (name text primary key, id uuid);
insert into q_who select i.name, i.id from tests.ids i join public.profiles p on p.id = i.id;
insert into q_who values ('(nobody)', null);
create temp table snap (tag text, who text, what text, v text, primary key (tag, who, what));

create function tests.try_text(p_sql text) returns text language plpgsql as $$
declare v text;
begin execute p_sql into v; return v; exception when others then return 'ERR ' || sqlstate || ' ' || sqlerrm; end $$;

-- Everything one person is told, by whichever functions are installed right now. Run as the owner with the person's JWT
-- (the functions read auth.uid(); as "authenticated" the private ones could not be called directly).
create function tests.snap(p_tag text, p_day integer) returns void language plpgsql as $$
declare w record;
begin
  perform set_config('tests.today', (tests.fm() + (p_day - 1))::text, true);
  for w in select * from q_who order by name loop
    perform set_config('request.jwt.claims',
      case when w.id is null then '' else json_build_object('sub', w.id, 'role', 'authenticated')::text end, true);
    if p_day = 10 then   -- the permission answers do not depend on the date: asked once
    insert into snap
    select p_tag, w.name, 'has',
           string_agg(case when private.has_permission(c.code, s.z, s.h) then '1' else '0' end, '' order by c.code nulls first, s.k)
      from q_code c cross join q_scope s;
    insert into snap
    select p_tag, w.name, 'has_default_args',
           string_agg(case when private.has_permission(c.code) then '1' else '0' end, '' order by c.code nulls first)
      from q_code c;
    insert into snap
    select p_tag, w.name, 'anywhere',
           string_agg(case when private.has_permission_anywhere(c.code) then '1' else '0' end, '' order by c.code nulls first)
      from q_code c;
    insert into snap values (p_tag, w.name, 'super', private.is_super_admin()::text);
    insert into snap values (p_tag, w.name, 'employee_mgmt_access', tests.try_text('select public.employee_mgmt_access()::text'));
    end if;
    insert into snap values (p_tag, w.name, 'wf_pending_counts day ' || p_day, tests.try_text('select public.wf_pending_counts()::text'));
  end loop;
  perform set_config('request.jwt.claims', '', true);
  insert into snap
  select p_tag, '(rule)', 'wf_date_open day ' || p_day,
         string_agg(case when private.wf_date_open(z.id, d::date) then '1' else '0' end, '' order by z.code, d)
    from (select id, code from public.zones union all select '00000000-0000-4000-8000-00000000dead'::uuid, 'zz') z
   cross join generate_series(tests.fm() - 40, tests.fm() + 40, interval '1 day') d;
end $$;

-- A run of sign-in attempts on one account: wrong password until the lock, one more, then a right one; an unknown e-mail;
-- the e-mail in capitals. The answer of every call and the state of the account after it, times left out.
-- p_tag picks the account ('new' / 'old': two accounts set up alike), so the second run starts from the same state.
create function tests.login_run(p_tag text) returns text language plpgsql as $$
declare v text := ''; r record; i integer; v_max integer;
  v_id uuid := tests.id('p_login_' || p_tag); v_mail text := 'p.login.' || p_tag || '@test.local'; v_none text := 'nobody.' || p_tag || '@test.local';
begin
  select coalesce((select (value)::text::int from public.system_settings where key = 'security.max_failed_logins'), 5) into v_max;
  for i in 1 .. v_max + 1 loop
    select * into r from public.record_login_attempt(case when i = 2 then upper(v_mail) else v_mail end, false, 'staff', 'bad_password', '10.0.0.1', 'test');
    v := v || format('[fail %s -> locked=%s until=%s count=%s | account: count=%s locked=%s minutes=%s]', i, r.locked, r.locked_until is not null, r.failed_count,
           (select failed_login_count from public.profiles where id = v_id),
           (select coalesce(locked_until > now(), false) from public.profiles where id = v_id),
           (select round(extract(epoch from locked_until - now()) / 60) from public.profiles where id = v_id));
  end loop;
  select * into r from public.record_login_attempt(v_mail, true, 'staff');
  v := v || format('[ok -> locked=%s until=%s count=%s | account: count=%s locked_until=%s signed_in=%s]', r.locked, r.locked_until is not null, r.failed_count,
         (select failed_login_count from public.profiles where id = v_id),
         (select locked_until is not null from public.profiles where id = v_id),
         (select last_login_at is not null from public.profiles where id = v_id));
  select * into r from public.record_login_attempt(v_none, false, 'staff', 'bad_password');
  v := v || format('[unknown -> locked=%s until=%s count=%s]', r.locked, r.locked_until is not null, r.failed_count);
  v := v || format('[events: %s]', (select string_agg(coalesce(e.user_id = v_id, false)::text || '/' || e.success::text || '/' || coalesce(e.failure_reason, '-'), ',' order by e.id)
                                      from public.login_events e where lower(e.email::text) in (v_mail, v_none)));
  return v;
end $$;

-- ---------------------------------------------------------------- 1. the new functions
select tests.ok(to_regprocedure('private.grant_check(text,boolean,uuid,uuid)') is not null, 'the migration is in place (private.grant_check exists)');
select tests.ok(not has_function_privilege('authenticated', 'private.grant_check(text,boolean,uuid,uuid)', 'execute')
            and not has_function_privilege('anon', 'private.grant_check(text,boolean,uuid,uuid)', 'execute'),
  'private.grant_check cannot be called from the API roles');
-- The sign-in functions run with search_path = '' and compare the e-mail as text there; the index must fit THAT lookup.
create function tests.plan_of(p_sql text) returns text language plpgsql set search_path = '' as $$
declare r record; v text := '';
begin
  perform set_config('enable_seqscan', 'off', true);
  for r in execute 'explain (costs off) ' || p_sql loop v := v || r."QUERY PLAN" || E'\n'; end loop;
  perform set_config('enable_seqscan', 'on', true);
  return v;
end $$;
select tests.ok(tests.plan_of($$select * from public.profiles where email = 'x@test.local'::extensions.citext for update$$) like '%profiles_email_text_idx%',
  'the sign-in lookup by e-mail can use the new index (as the functions run it: search_path empty)');
create temp table acl as
  select p.oid::regprocedure::text as fn, p.proacl::text as acl, p.prosecdef, p.proconfig::text as cfg, p.provolatile, pg_get_function_result(p.oid) as res
    from pg_proc p
   where p.oid in ('private.has_permission(text,uuid,uuid)'::regprocedure, 'private.has_permission_anywhere(text)'::regprocedure,
                   'private.is_super_admin()'::regprocedure, 'public.employee_mgmt_access()'::regprocedure,
                   'private.wf_date_open(uuid,date)'::regprocedure, 'public.wf_pending_counts()'::regprocedure,
                   'public.record_login_attempt(text,boolean,text,text,text,text)'::regprocedure);

select tests.snap('new', 10);   -- the 10th: this month's attendance book is open
select tests.snap('new', 20);   -- the 20th: closed; only the earlier-dates window of Zone A is open
create temp table login_new_keep as select tests.login_run('new') as v;
select tests.ok((select v from login_new_keep) like '%[fail 1 -> locked=f%' and (select v from login_new_keep) like '%-> locked=t until=t%'
            and (select v from login_new_keep) like '%[ok -> locked=f until=f count=0 | account: count=0 locked_until=f signed_in=t]%'
            and (select v from login_new_keep) like '%[unknown -> locked=f until=f count=0]%',
  'sign-in attempts: wrong passwords count up and lock the account, a right one clears it, an unknown e-mail is only written down');

-- a few facts stated outright, so a mistake shared by old and new would still be caught
select set_config('request.jwt.claims', json_build_object('sub', tests.id('p_deny'), 'role', 'authenticated')::text, true);
select tests.ok(not private.has_permission('hr.attendance.create', null, tests.id('hub_a1')) and not private.has_permission_anywhere('hr.attendance.create')
            and private.has_permission('hr.employee.view', null, tests.id('hub_a1')), 'a permission taken away from one person is gone everywhere; the rest of the role stays');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('p_hub'), 'role', 'authenticated')::text, true);
select tests.ok(private.has_permission('da.sheet.approve', null, tests.id('hub_b1')) and not private.has_permission('da.sheet.approve', null, tests.id('hub_a1'))
            and not private.has_permission('da.sheet.approve') and private.has_permission_anywhere('da.sheet.approve'), 'a permission given at one hub holds at that hub only');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('p_zone'), 'role', 'authenticated')::text, true);
select tests.ok(private.has_permission('hr.employee.edit', tests.id('zone_b')) and private.has_permission('hr.employee.edit', null, tests.id('hub_b1'))
            and not private.has_permission('hr.employee.edit', tests.id('zone_a')) and not private.has_permission('hr.employee.edit', null, tests.id('hub_a1')),
  'a permission given at a zone holds for the zone and its hubs only');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('p_role'), 'role', 'authenticated')::text, true);
select tests.ok(private.has_permission('da.sheet.approve', null, tests.id('hub_a1')) and private.has_permission('da.sheet.approve', null, tests.id('hub_b1'))
            and not private.has_permission('da.sheet.approve', null, tests.id('hub_a2')), 'a permission given "with the roles" follows every scope of the roles held');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('p_both'), 'role', 'authenticated')::text, true);
select tests.ok(not private.has_permission_anywhere('system.audit.view') and not private.has_permission_anywhere('hr.employee.view')
            and private.has_permission('org.hub.view', tests.id('zone_a')), 'given and taken away together: taken away wins');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('p_old'), 'role', 'authenticated')::text, true);
select tests.ok(not private.has_permission_anywhere('da.sheet.approve') and not private.has_permission_anywhere('hr.employee.edit')
            and not private.has_permission_anywhere('system.audit.view') and private.has_permission('hr.employee.view', null, tests.id('hub_a2')),
  'an ended, a revoked and a not yet started personal permission do not count; one in force does');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('p_superov'), 'role', 'authenticated')::text, true);
select tests.ok(private.is_super_admin() and private.has_permission('hr.attendance.create', null, tests.id('hub_b1')) and private.has_permission('no.such.permission'),
  'a Super Admin holds everything everywhere; personal rows do not apply');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('zonal_a'), 'role', 'authenticated')::text, true);
select tests.ok(private.has_permission('hr.employee.view', tests.id('zone_a')) and private.has_permission('hr.employee.view', null, tests.id('hub_a2'))
            and private.has_permission('hr.employee.view', tests.id('zone_a'), tests.id('hub_a1'))
            and not private.has_permission('hr.employee.view', tests.id('zone_a'), tests.id('hub_b1'))
            and not private.has_permission('hr.employee.view', tests.id('zone_b')) and not private.has_permission('hr.employee.view')
            and not private.is_super_admin() and not private.has_permission('no.such.permission', tests.id('zone_a')) and not private.has_permission(null, tests.id('zone_a')),
  'a zone role holds for the zone and its hubs; when a hub is named the hub decides; not outside, not without a scope');
select set_config('request.jwt.claims', '', true);
select tests.ok((select bool_and(v !~ '1') from snap where tag = 'new' and who in ('(nobody)', 'inactive', 'noroles', 'p_locked', 'p_pwd', 'p_ended') and what in ('has', 'has_default_args', 'anywhere'))
            and (select bool_and(v = 'false') from snap where tag = 'new' and who in ('(nobody)', 'inactive', 'noroles', 'p_locked', 'p_pwd', 'p_ended') and what = 'super'),
  'nobody signed in, inactive, no role, locked, forced password change, ended / revoked role: no permission at all');
select tests.ok((select bool_and(v !~ '0') from snap where tag = 'new' and who in ('super', 'p_superov') and what in ('has', 'has_default_args', 'anywhere')),
  'the Super Admin is answered yes for every code and scope');
select tests.ok((select count(*) from snap where tag = 'new' and what = 'has' and v ~ '1' and v ~ '0') >= 10, 'the people in between hold some permissions and lack others');

-- ---------------------------------------------------------------- 2. the previous functions, through the rollback file
\ir ../../docs/P0_PERF_ROLLBACK.sql
select tests.ok(to_regprocedure('private.grant_check(text,boolean,uuid,uuid)') is null
            and not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'profiles_email_text_idx'),
  'the rollback file runs and removes the helper function and the index');
select tests.ok((select prosrc like '%private.my_grants() g%' from pg_proc where oid = 'private.has_permission(text,uuid,uuid)'::regprocedure),
  'the rollback file puts the previous permission check back');
select tests.ok(not exists (
    select 1 from acl a join pg_proc p on p.oid = a.fn::regprocedure
     where (a.acl, a.prosecdef, a.cfg, a.provolatile, a.res) is distinct from (p.proacl::text, p.prosecdef, p.proconfig::text, p.provolatile, pg_get_function_result(p.oid))),
  'old and new functions have the same execute rights, SECURITY DEFINER, search_path, volatility and result type');

select tests.snap('old', 10);
select tests.snap('old', 20);
create temp table login_old_keep as select tests.login_run('old') as v;

-- ---------------------------------------------------------------- 3. identical
select tests.ok((select count(*) from snap where tag = 'new') = (select count(*) from snap where tag = 'old') and (select count(*) from snap where tag = 'new') >= 150,
  'the same questions were asked of both');
select tests.ok(not exists (select 1 from snap n join snap o on o.tag = 'old' and o.who = n.who and o.what = n.what where n.tag = 'new' and n.what = 'has' and n.v is distinct from o.v),
  'has_permission: identical for every person, permission and scope');
select tests.ok(not exists (select 1 from snap n join snap o on o.tag = 'old' and o.who = n.who and o.what = n.what where n.tag = 'new' and n.what = 'has_default_args' and n.v is distinct from o.v),
  'has_permission without a scope: identical');
select tests.ok(not exists (select 1 from snap n join snap o on o.tag = 'old' and o.who = n.who and o.what = n.what where n.tag = 'new' and n.what = 'anywhere' and n.v is distinct from o.v),
  'has_permission_anywhere: identical for every person and permission');
select tests.ok(not exists (select 1 from snap n join snap o on o.tag = 'old' and o.who = n.who and o.what = n.what where n.tag = 'new' and n.what = 'super' and n.v is distinct from o.v),
  'is_super_admin: identical');
select tests.ok(not exists (select 1 from snap n join snap o on o.tag = 'old' and o.who = n.who and o.what = n.what where n.tag = 'new' and n.what = 'employee_mgmt_access' and n.v is distinct from o.v)
            and (select count(*) from snap where tag = 'new' and what = 'employee_mgmt_access' and v not like 'ERR %') >= 20
            and (select v like 'ERR 42501%' from snap where tag = 'new' and who = '(nobody)' and what = 'employee_mgmt_access'),
  'employee_mgmt_access: identical for every person (and still refuses a caller who is not signed in)');
select tests.ok(not exists (select 1 from snap n join snap o on o.tag = 'old' and o.who = n.who and o.what = n.what where n.tag = 'new' and n.what like 'wf_pending_counts%' and n.v is distinct from o.v)
            and (select count(*) from snap where tag = 'new' and what like 'wf_pending_counts%' and v like 'ERR %') = 0,
  'wf_pending_counts: identical for every person, with the book open and closed');
select tests.ok(not exists (select 1 from snap n join snap o on o.tag = 'old' and o.who = n.who and o.what = n.what where n.tag = 'new' and n.what like 'wf_date_open%' and n.v is distinct from o.v)
            and (select bool_and(v ~ '1' and v ~ '0') from snap where tag = 'new' and what like 'wf_date_open%'),
  'wf_date_open: identical for every zone and date (open and closed dates both occur)');
select tests.ok((select v from login_new_keep) = (select v from login_old_keep), 'record_login_attempt: the same answers and the same account state at every step');
-- the counts are not all zero: the comparison above compared something
select tests.ok(exists (select 1 from snap where tag = 'new' and what = 'wf_pending_counts day 10' and (v::jsonb #>> '{mine,missing_days}')::integer > 0)
            and exists (select 1 from snap where tag = 'new' and what like 'wf_pending_counts%' and v::jsonb -> 'manage' <> 'null'::jsonb),
  'the attendance counts had missing days and a manager''s view to compare');

-- ---------------------------------------------------------------- 4. forward again
\ir ../migrations/20261214090000_p0_performance_hot_paths.sql
select tests.ok(to_regprocedure('private.grant_check(text,boolean,uuid,uuid)') is not null
            and not has_function_privilege('authenticated', 'private.grant_check(text,boolean,uuid,uuid)', 'execute')
            and not exists (
    select 1 from acl a join pg_proc p on p.oid = a.fn::regprocedure
     where (a.acl, a.prosecdef, a.cfg, a.provolatile, a.res) is distinct from (p.proacl::text, p.prosecdef, p.proconfig::text, p.provolatile, pg_get_function_result(p.oid))),
  'the migration can be applied again after a rollback, with the same rights');
rollback;
