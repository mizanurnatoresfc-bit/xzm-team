-- XZM TEAM — DEMO Pilot cleanup: removes ONLY what scripts/demo-pilot/seed.sql built and what the pilot logins did.
--
-- How it finds the pilot's rows: it starts from the pilot zone (PILOT-DEMO) and the 8 pilot logins (fixed ids), then
-- follows every foreign key, in every schema, to the rows that point at them (hub → routes → khata → lines → events …,
-- login → roles, notifications, auth sessions …), until nothing new is found. A row outside that set that points at a
-- pilot row through an ON DELETE SET NULL / SET DEFAULT key would have to be changed, so cleanup refuses instead.
--
-- Before deleting it STOPS (nothing is changed) if that set would reach anything that is not the pilot's:
--   a zone, hub, login, profile or staff record other than the pilot's (e.g. a real person moved into the pilot hub),
--   or a shared table (organizations, roles, permissions, role_permissions, positions, departments, system_settings).
-- Then it deletes inside this one transaction. The hub registers keep "never delete" / append-only guard triggers, so only
-- those guard triggers, only on the tables of the pilot set, are disabled for the delete and enabled again before the end
-- (ALTER TABLE … DISABLE TRIGGER: the tables' owner, postgres, may do this; on Supabase postgres may NOT set
-- session_replication_role). Foreign keys stay on: children are deleted first, a table blocked by a key is retried.
-- Last it scans every uuid column of every table for a pilot id that is still there and reports it (audit_logs keeps its
-- history rows by design: append-only).
--
-- Same guard as the seed: set xzm.pilot_env = 'local' | 'staging' first. Staging needs OWNER APPROVAL.
-- set xzm.pilot_dry = 'on' to only report what would be removed.
do $clean$
declare
  env text := current_setting('xzm.pilot_env', true);
  dry boolean := coalesce(current_setting('xzm.pilot_dry', true), '') = 'on';
  z uuid := md5('xzm-demo-pilot/zone')::uuid;
  p_users uuid[] := array(select md5('xzm-demo-pilot/user/' || k)::uuid
                          from unnest(array['manager','rider1','rider2','driver','helper','sorter','loader','loader-perm']) k);
  p_emps  uuid[] := array(select md5('xzm-demo-pilot/employee/' || k)::uuid
                          from unnest(array['manager','rider1','rider2','driver','helper','sorter','loader','loader-perm']) k);
  fk record; v_rel regclass; trg record; v_trg text[] := '{}'; v_pass int := 0; v_done boolean; n bigint; added bigint; round int := 0; cond text; v_bad text; v_report jsonb := '{}'::jsonb;
  col record; ids uuid[]; v_left jsonb := '{}'::jsonb;
begin
  if env = 'local' then
    if current_database() = 'postgres' then raise exception 'pilot cleanup: "local" is only for a throwaway database'; end if;
  elsif env = 'staging' then
    if current_database() <> 'postgres' or not exists (select 1 from public.hubs where code = 'DEMO-HUB') then
      raise exception 'pilot cleanup: this is not the staging project (no DEMO-HUB)';
    end if;
  else
    raise exception 'pilot cleanup: set xzm.pilot_env to local or staging first';
  end if;

  create temp table pilot_del (rel regclass not null, row_tid tid not null, primary key (rel, row_tid)) on commit drop;
  create temp table pilot_null (rel regclass not null, row_tid tid not null, cols text not null, primary key (rel, row_tid, cols)) on commit drop;
  insert into pilot_del select 'public.zones'::regclass, ctid from public.zones where id = z;
  insert into pilot_del select 'auth.users'::regclass, ctid from auth.users where id = any(p_users);
  -- the pilot logins' own inbox: notifications.profile_id has no foreign key, so the closure below cannot reach it
  insert into pilot_del select 'public.notifications'::regclass, ctid from public.notifications where profile_id = any(p_users);
  if not exists (select 1 from pilot_del) then raise notice 'DEMO_PILOT_CLEANUP nothing to remove'; return; end if;

  -- ---------- closure over foreign keys ----------
  loop
    round := round + 1; added := 0;
    for fk in
      select c.oid, c.conrelid::regclass child, c.confrelid::regclass parent, c.confdeltype,
             array(select format('ch.%I = pa.%I', a.attname, b.attname)
                     from unnest(c.conkey, c.confkey) k(ck, pk)
                     join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.ck
                     join pg_attribute b on b.attrelid = c.confrelid and b.attnum = k.pk) pairs,
             array(select format('%I', a.attname) from unnest(c.conkey) ck join pg_attribute a on a.attrelid = c.conrelid and a.attnum = ck) child_cols
      from pg_constraint c
      where c.contype = 'f' and c.confrelid in (select distinct d.rel from pilot_del d)
    loop
      cond := array_to_string(fk.pairs, ' and ');
      if fk.confdeltype in ('n', 'd') then
        execute format('insert into pilot_null select %L::regclass, ch.ctid, %L from %s ch join %s pa on %s
                          where pa.ctid in (select row_tid from pilot_del where rel = %L::regclass) on conflict do nothing',
                       fk.child, array_to_string(fk.child_cols, ','), fk.child, fk.parent, cond, fk.parent);
      else
        execute format('insert into pilot_del select %L::regclass, ch.ctid from %s ch join %s pa on %s
                          where pa.ctid in (select row_tid from pilot_del where rel = %L::regclass) on conflict do nothing',
                       fk.child, fk.child, fk.parent, cond, fk.parent);
        get diagnostics n = row_count; added := added + n;
      end if;
    end loop;
    exit when added = 0 or round > 50;
  end loop;
  delete from pilot_null x using pilot_del d where d.rel = x.rel and d.row_tid = x.row_tid;   -- deleted anyway

  -- ---------- safety: stop if anything that is not the pilot's is in the set ----------
  select string_agg(msg, '; ') into v_bad from (
    select 'zone ' || z2.code from public.zones z2 join pilot_del d on d.rel = 'public.zones'::regclass and d.row_tid = z2.ctid where z2.id <> z
    union all select 'hub ' || h.code from public.hubs h join pilot_del d on d.rel = 'public.hubs'::regclass and d.row_tid = h.ctid where h.code <> 'PILOT-HUB'
    union all select 'employee ' || e.employee_code from public.employees e join pilot_del d on d.rel = 'public.employees'::regclass and d.row_tid = e.ctid where not e.id = any(p_emps)
    union all select 'profile ' || p.id from public.profiles p join pilot_del d on d.rel = 'public.profiles'::regclass and d.row_tid = p.ctid where not p.id = any(p_users)
    union all select 'login ' || u.email from auth.users u join pilot_del d on d.rel = 'auth.users'::regclass and d.row_tid = u.ctid where not u.id = any(p_users)
    union all select 'shared table ' || d.rel::text from pilot_del d
      where d.rel = any(array[to_regclass('public.organizations'), to_regclass('public.roles'), to_regclass('public.permissions'),
                              to_regclass('public.role_permissions'), to_regclass('public.positions'), to_regclass('public.departments'),
                              to_regclass('public.system_settings')])
    union all select 'a non-pilot row in ' || x.rel::text || ' points at pilot data (' || x.cols || ')' from pilot_null x
  ) s(msg);
  if v_bad is not null then raise exception 'DEMO_PILOT_CLEANUP refused, not pilot data in the set: %', v_bad; end if;

  select coalesce(jsonb_object_agg(rel::text, cnt), '{}'::jsonb) into v_report from (select rel, count(*) cnt from pilot_del group by rel) s;
  if dry then
    raise notice 'DEMO_PILOT_CLEANUP dry run, would remove %', v_report;
    return;
  end if;

  -- ---------- delete (guards are bypassed only here, only for these rows) ----------
  for trg in select t.tgrelid::regclass rel, t.tgname from pg_trigger t join pg_proc f on f.oid = t.tgfoid
             where not t.tgisinternal and t.tgenabled <> 'D'
               and f.proname in ('prevent_delete', 'append_only', 'da_append_only', 'wf_append_only', 'audit_immutable', 'hub_register_write_guard')
               and t.tgrelid in (select distinct d.rel from pilot_del d) loop
    execute format('alter table %s disable trigger %I', trg.rel, trg.tgname);
    v_trg := v_trg || format('%s|%I', trg.rel, trg.tgname);
  end loop;
  create temp table pilot_todo on commit drop as select distinct d.rel from pilot_del d;
  loop   -- children first: a table still referenced by a pilot row that is not gone yet waits for the next pass
    v_pass := v_pass + 1; v_done := false;
    for v_rel in select t.rel from pilot_todo t loop
      begin
        execute format('delete from %s where ctid in (select row_tid from pilot_del where rel = %L::regclass)', v_rel, v_rel);
        delete from pilot_todo where rel = v_rel; v_done := true;
      exception when foreign_key_violation or restrict_violation then null;
      end;
    end loop;
    exit when not exists (select 1 from pilot_todo);
    if not v_done or v_pass > 50 then
      raise exception 'DEMO_PILOT_CLEANUP stopped: foreign keys block %', (select string_agg(rel::text, ', ') from pilot_todo);
    end if;
  end loop;
  for i in 1 .. coalesce(array_length(v_trg, 1), 0) loop
    execute format('alter table %s enable trigger %s', split_part(v_trg[i], '|', 1), split_part(v_trg[i], '|', 2));
  end loop;

  -- ---------- what is left that still names a pilot id ----------
  ids := array[z, md5('xzm-demo-pilot/hub')::uuid] || p_users || p_emps;
  for col in
    select c.table_schema s, c.table_name t, c.column_name cn from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.data_type = 'uuid' and c.table_schema in ('public', 'private', 'auth', 'storage')
  loop
    execute format('select count(*) from %I.%I where %I = any($1)', col.s, col.t, col.cn) into n using ids;
    if n > 0 then v_left := v_left || jsonb_build_object(col.s || '.' || col.t || '.' || col.cn, n); end if;
  end loop;

  raise notice 'DEMO_PILOT_CLEANUP removed %, still naming a pilot id (no FK): %', v_report, v_left;
end $clean$;
