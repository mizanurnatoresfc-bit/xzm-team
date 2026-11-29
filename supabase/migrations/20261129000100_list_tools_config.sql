-- =====================================================================
--  তালিকার টুল কন্ট্রোল: টেবিল / কার্ড / তালিকা / সব সিলেক্ট / প্রিন্ট / Excel / PDF
--  — মাস্টার সুইচ, রোল অনুযায়ী ও পেজ অনুযায়ী চালু / বন্ধ, আর Export-এ ডাটাবেসের যাচাই।
--
--  Additive only — no table, column, role or existing permission is changed or removed:
--  * One row in the existing system_settings table: 'list_tools.config'. It only lists what is switched OFF
--    (so an empty list = everything on = exactly what everyone has today):
--      {"master": {"excel": false},
--       "roles":  {"staff": {"print": false}},
--       "pages":  {"employees": {"staff": {"pdf": false}}}}
--    Features: table, card, list, select, print, excel, pdf.
--  * The effective rule, used by the screen AND by the database:
--      master on  AND  one of the person's roles allows it  AND  that role is not switched off for that page.
--    A Super Admin always has everything. This is a layer on top of the existing permissions
--    (system.list_tools.view, report.print / report.export …), which still apply as before.
--  * list_tools_effective(page)  — what the signed-in person gets on a page (the website reads this to draw the buttons).
--  * list_output_check(page, action, rows, log) — called before every print / Excel / PDF; refuses with 42501 when it
--    is switched off for the person, and writes one PRINT / EXPORT line to audit_logs (module system).
--  * list_tools_config() / list_tools_save(config) — the settings page; only system.settings.configure (Super Admin).
--
--  Apply this BEFORE the website that reads these functions goes live. Until then the website treats the
--  missing functions as "everything on", so nothing breaks either way.
--
--  Rollback: drop function public.list_tools_effective(text), public.list_output_check(text, text, integer, boolean),
--            public.list_tools_config(), public.list_tools_save(jsonb), private.list_tool_allowed(text, text);
--            delete from public.system_settings where key = 'list_tools.config';
-- =====================================================================

insert into public.system_settings (key, value, description) values
  ('list_tools.config', '{}'::jsonb, 'তালিকার টুল (ভিউ, সিলেক্ট, প্রিন্ট, Excel, PDF) — যা বন্ধ করা আছে')
on conflict (key) do nothing;

-- One person, one page, one feature: is it allowed?
create or replace function private.list_tool_allowed(p_feature text, p_page text)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cfg jsonb;
  v_roles text[];
  v_role text;
begin
  if auth.uid() is null then return false; end if;
  if private.is_super_admin() then return true; end if;
  v_cfg := coalesce((select s.value from public.system_settings s where s.key = 'list_tools.config'), '{}'::jsonb);
  if v_cfg -> 'master' ->> p_feature = 'false' then return false; end if;
  select array_agg(distinct r.code) into v_roles
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
   where ur.user_id = auth.uid() and ur.revoked_at is null
     and ur.valid_from <= current_date and (ur.valid_to is null or ur.valid_to >= current_date)
     and r.status = 'active' and r.archived_at is null;
  -- no role at all (only personal permissions): the permissions themselves decide, as before
  if v_roles is null then return true; end if;
  foreach v_role in array v_roles loop
    if coalesce(v_cfg -> 'roles' -> v_role ->> p_feature, 'true') <> 'false'
       and (p_page is null or coalesce(v_cfg -> 'pages' -> p_page -> v_role ->> p_feature, 'true') <> 'false') then
      return true;
    end if;
  end loop;
  return false;
end $$;
revoke all on function private.list_tool_allowed(text, text) from public, anon, authenticated;

create or replace function public.list_tools_effective(p_page text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare f text; v jsonb := '{}'::jsonb;
begin
  if auth.uid() is null then raise exception 'লগইন করুন' using errcode = '42501'; end if;
  foreach f in array array['table', 'card', 'list', 'select', 'print', 'excel', 'pdf'] loop
    v := v || jsonb_build_object(f, private.list_tool_allowed(f, nullif(trim(p_page), '')));
  end loop;
  return v;
end $$;
revoke all on function public.list_tools_effective(text) from public, anon;
grant execute on function public.list_tools_effective(text) to authenticated;

create or replace function public.list_output_check(p_page text, p_action text, p_rows integer default null, p_log boolean default true)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'লগইন করুন' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('print', 'excel', 'pdf') then
    raise exception 'কাজটি print, excel বা pdf হতে হবে' using errcode = '22023';
  end if;
  if coalesce(trim(p_page), '') = '' then raise exception 'পেজের নাম দরকার' using errcode = '22023'; end if;
  if not private.list_tool_allowed(p_action, trim(p_page)) then
    raise exception 'এই পেজে % করার অনুমতি আপনার নেই', case p_action when 'print' then 'প্রিন্ট' when 'excel' then 'Excel' else 'PDF' end using errcode = '42501';
  end if;
  if p_log then
    perform private.write_audit(case when p_action = 'print' then 'PRINT' else 'EXPORT' end, 'system', 'list', left(trim(p_page), 200),
                                null, jsonb_build_object('format', p_action, 'rows', p_rows), null);
  end if;
end $$;
revoke all on function public.list_output_check(text, text, integer, boolean) from public, anon;
grant execute on function public.list_output_check(text, text, integer, boolean) to authenticated;

-- The settings page.
create or replace function public.list_tools_config()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission('system.settings.configure') then raise exception 'অনুমতি নেই' using errcode = '42501'; end if;
  return coalesce((select s.value from public.system_settings s where s.key = 'list_tools.config'), '{}'::jsonb);
end $$;
revoke all on function public.list_tools_config() from public, anon;
grant execute on function public.list_tools_config() to authenticated;

-- Saves the whole list of what is switched off. Only "false" entries are kept.
create or replace function public.list_tools_save(p_config jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  k text; r text; pg text; f text; v jsonb;
  feats text[] := array['table', 'card', 'list', 'select', 'print', 'excel', 'pdf'];
  clean jsonb := '{}'::jsonb;
  m jsonb := '{}'::jsonb; ro jsonb := '{}'::jsonb; pa jsonb := '{}'::jsonb; one jsonb; two jsonb;
begin
  if not private.has_permission('system.settings.configure') then raise exception 'অনুমতি নেই' using errcode = '42501'; end if;
  if p_config is null or jsonb_typeof(p_config) <> 'object' then raise exception 'সেটিং ঠিকভাবে পাঠানো হয়নি' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_config) loop
    if k not in ('master', 'roles', 'pages') then raise exception 'অজানা অংশ: %', k using errcode = '22023'; end if;
  end loop;
  -- master: {feature: false}
  for f, v in select * from jsonb_each(coalesce(p_config -> 'master', '{}'::jsonb)) loop
    if f <> all (feats) then raise exception 'অজানা টুল: %', f using errcode = '22023'; end if;
    if jsonb_typeof(v) <> 'boolean' then raise exception '% — চালু বা বন্ধ দিন', f using errcode = '22023'; end if;
    if v = 'false'::jsonb then m := m || jsonb_build_object(f, false); end if;
  end loop;
  -- roles: {role code: {feature: false}}
  for r, one in select * from jsonb_each(coalesce(p_config -> 'roles', '{}'::jsonb)) loop
    if not exists (select 1 from public.roles x where x.code = r) then raise exception 'অজানা রোল: %', r using errcode = '22023'; end if;
    two := '{}'::jsonb;
    for f, v in select * from jsonb_each(one) loop
      if f <> all (feats) then raise exception 'অজানা টুল: %', f using errcode = '22023'; end if;
      if jsonb_typeof(v) <> 'boolean' then raise exception '% — চালু বা বন্ধ দিন', f using errcode = '22023'; end if;
      if v = 'false'::jsonb then two := two || jsonb_build_object(f, false); end if;
    end loop;
    if two <> '{}'::jsonb then ro := ro || jsonb_build_object(r, two); end if;
  end loop;
  -- pages: {page: {role code: {feature: false}}}
  for pg, one in select * from jsonb_each(coalesce(p_config -> 'pages', '{}'::jsonb)) loop
    if pg !~ '^[a-z0-9][a-z0-9_-]{0,59}$' then raise exception 'পেজের নাম ঠিক নয়: %', pg using errcode = '22023'; end if;
    declare per jsonb := '{}'::jsonb; roleobj jsonb;
    begin
      for r, roleobj in select * from jsonb_each(one) loop
        if not exists (select 1 from public.roles x where x.code = r) then raise exception 'অজানা রোল: %', r using errcode = '22023'; end if;
        two := '{}'::jsonb;
        for f, v in select * from jsonb_each(roleobj) loop
          if f <> all (feats) then raise exception 'অজানা টুল: %', f using errcode = '22023'; end if;
          if jsonb_typeof(v) <> 'boolean' then raise exception '% — চালু বা বন্ধ দিন', f using errcode = '22023'; end if;
          if v = 'false'::jsonb then two := two || jsonb_build_object(f, false); end if;
        end loop;
        if two <> '{}'::jsonb then per := per || jsonb_build_object(r, two); end if;
      end loop;
      if per <> '{}'::jsonb then pa := pa || jsonb_build_object(pg, per); end if;
    end;
  end loop;
  clean := jsonb_build_object('master', m, 'roles', ro, 'pages', pa);
  perform set_config('app.change_reason', 'তালিকার টুল চালু/বন্ধ', true);
  insert into public.system_settings (key, value, description)
  values ('list_tools.config', clean, 'তালিকার টুল (ভিউ, সিলেক্ট, প্রিন্ট, Excel, PDF) — যা বন্ধ করা আছে')
  on conflict (key) do update set value = excluded.value;
end $$;
revoke all on function public.list_tools_save(jsonb) from public, anon;
grant execute on function public.list_tools_save(jsonb) to authenticated;
