-- SEC-01: the first-attempt menu objects (on production only) lose the access nothing uses.
-- This database never had them, so the test first builds them the way production holds them
-- (bodies and rights read from production on 13 Dec 2026), then runs the migration file again.
begin;
select tests.fixture();

create table public.menu_items (key text primary key, label_bn text, label_en text, icon text, route text, parent_key text,
  section text, sort_order int, requires_permission text, is_active boolean not null default true);
create table public.position_menu_access (position_id uuid not null, menu_key text not null references public.menu_items(key),
  sort_order int, default_expanded boolean, badge_source text, is_visible boolean not null default true,
  updated_at timestamptz not null default now(), primary key (position_id, menu_key));
create table public.menu_access_history (id bigint generated always as identity primary key, changed_by uuid, action text,
  position_id uuid, menu_key text, old_value jsonb, new_value jsonb, at timestamptz not null default now());
create function public.is_menu_admin() returns boolean language sql stable security definer as $f$
  select exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = auth.uid() and r.is_super = true and ur.revoked_at is null);
$f$;
create function public.log_position_menu_change() returns trigger language plpgsql security definer as $f$
begin
  if tg_op = 'INSERT' then
    insert into public.menu_access_history(changed_by, action, position_id, menu_key, new_value)
    values (auth.uid(), 'insert', new.position_id, new.menu_key, to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.menu_access_history(changed_by, action, position_id, menu_key, old_value, new_value)
    values (auth.uid(), 'update', new.position_id, new.menu_key, to_jsonb(old), to_jsonb(new));
    new.updated_at := now();
    return new;
  end if;
  return null;
end;
$f$;
create trigger trg_pma_log before insert or update on public.position_menu_access
  for each row execute function public.log_position_menu_change();
create view public.v_user_sidebar as
  select pr.id as user_id, pma.position_id, mi.key, mi.route
    from public.profiles pr cross join public.position_menu_access pma join public.menu_items mi on mi.key = pma.menu_key;
alter table public.menu_items enable row level security;
alter table public.position_menu_access enable row level security;
alter table public.menu_access_history enable row level security;
create policy menu_items_read_all on public.menu_items for select using (true);
create policy menu_items_admin_write on public.menu_items for all using (public.is_menu_admin()) with check (public.is_menu_admin());
create policy pma_read_all on public.position_menu_access for select using (true);
create policy pma_admin_write on public.position_menu_access for all using (public.is_menu_admin()) with check (public.is_menu_admin());
grant all on public.menu_items, public.position_menu_access, public.menu_access_history, public.v_user_sidebar to authenticated;
grant execute on function public.is_menu_admin(), public.log_position_menu_change() to public, authenticated;
insert into public.menu_items (key, route) values ('home', '/app');

-- ---------- before: the three findings are really there ----------
select tests.ok(has_table_privilege('authenticated', 'public.v_user_sidebar', 'select'), 'before: any signed-in user can read the view');
select tests.ok(has_function_privilege('anon', 'public.is_menu_admin()', 'execute'), 'before: the admin check is callable without signing in');
select tests.ok(has_function_privilege('anon', 'public.log_position_menu_change()', 'execute'), 'before: the trigger function is callable without signing in');

\ir ../migrations/20261213220000_sec01_first_menu_attempt_lockdown.sql

-- ---------- after: the access nothing uses is gone ----------
select tests.ok(not has_table_privilege('authenticated', 'public.v_user_sidebar', 'select')
            and not has_table_privilege('anon', 'public.v_user_sidebar', 'select'), 'the view is closed to signed-in and anonymous users');
select tests.ok(not has_any_column_privilege('authenticated', 'public.v_user_sidebar', 'select, insert, update'), 'no column of the view is left open');
select tests.ok((select reloptions::text from pg_class where oid = 'public.v_user_sidebar'::regclass) like '%security_invoker=true%',
  'the view answers with the reader''s own rights');
select tests.ok(not has_function_privilege('anon', 'public.is_menu_admin()', 'execute'), 'the admin check is closed to anonymous callers');
select tests.ok(has_function_privilege('authenticated', 'public.is_menu_admin()', 'execute'), 'the admin check stays for signed-in users (the row policies call it)');
select tests.ok(not has_function_privilege('anon', 'public.log_position_menu_change()', 'execute')
            and not has_function_privilege('authenticated', 'public.log_position_menu_change()', 'execute'), 'nobody can call the trigger function');
select tests.ok((select bool_and(proconfig::text like '%search_path=%') from pg_proc
                  where oid in ('public.is_menu_admin()'::regprocedure, 'public.log_position_menu_change()'::regprocedure)),
  'both functions have a fixed search_path');
select tests.ok(has_function_privilege('service_role', 'public.is_menu_admin()', 'execute'), 'the service role keeps its own right');

-- ---------- what worked before still works ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) from public.menu_items) = 1, 'a signed-in user still reads the menu rows');
select tests.ok(public.is_menu_admin() is false, 'a hub manager is still not a menu admin');
select tests.throws($$insert into public.menu_items (key) values ('x')$$, 'a hub manager still cannot write the menu rows', '42501');
select tests.throws($$select * from public.v_user_sidebar$$, 'a signed-in user can no longer read everyone''s menu view', '42501');
select tests.login(tests.id('super'));
select tests.ok(public.is_menu_admin(), 'the super admin is still a menu admin');
insert into public.position_menu_access (position_id, menu_key) values (gen_random_uuid(), 'home');
select tests.logout();
select tests.ok((select count(*) from public.menu_access_history where action = 'insert' and changed_by = tests.id('super')) = 1,
  'the change log trigger still writes, although nobody may call its function');

-- ---------- a second run changes nothing and does not fail ----------
\ir ../migrations/20261213220000_sec01_first_menu_attempt_lockdown.sql
select tests.ok(not has_table_privilege('authenticated', 'public.v_user_sidebar', 'select'), 'applying it twice is harmless');

-- ---------- the rollback file puts the old access back ----------
\ir ../../docs/SEC_01_ROLLBACK.sql
select tests.ok(has_table_privilege('authenticated', 'public.v_user_sidebar', 'select')
            and has_function_privilege('anon', 'public.is_menu_admin()', 'execute')
            and has_function_privilege('anon', 'public.log_position_menu_change()', 'execute')
            and (select reloptions is null from pg_class where oid = 'public.v_user_sidebar'::regclass)
            and (select bool_and(proconfig is null) from pg_proc
                  where oid in ('public.is_menu_admin()'::regprocedure, 'public.log_position_menu_change()'::regprocedure)),
  'the rollback file puts back exactly the access production had before');

rollback;
