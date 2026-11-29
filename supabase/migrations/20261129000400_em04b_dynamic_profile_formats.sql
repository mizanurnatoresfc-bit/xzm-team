-- =====================================================================
-- EM-04B — One Employee Profile, many Company Formats (backend). Additive; reuses what exists.
--
-- Audit of the existing systems (docs/project-control/audits/EM-04B_DYNAMIC_PROFILE_UNIVERSAL_FORMAT.md):
--   * employee_custom_fields / employee_custom_field_values already are the dynamic profile fields (12 field types,
--     Bangla + English names, required, options, validation, view / edit permission, zone-owned fields).
--   * company_sheets already are the dynamic company formats (columns, mapping, titles). They were company-wide and
--     writable only with the company-wide "configure" right, so a zonal manager could not own one; there was no version.
--   * Pulse (zonal popup question, push notification, comes back until answered) already is the delivery and
--     reminder channel, but its answer never reached the employee profile.
--   * hr_hub_profile_save, the profile form's save (also used by staff for their own profile), could save only two
--     hard-coded custom fields (alt_mobile, blood_group): any new field was impossible to fill.
--
-- After this migration, adding a format, a profile field or a data collection needs no code, no migration and no
-- app update: it is data, made by the zonal manager through the existing rows and functions.
--
--  A. company_sheets: zone ownership, version history + restore, the action each sheet serves (no name guessing)
--  B. profile fields: Staff / Official applicability, no duplicate of a standard or an existing field
--  C. one save path for every dynamic field (hr_hub_profile_save), for staff themselves and for managers
--  D. data collection through Pulse: ask all / some hubs / some posts / chosen people; the answer is stored once,
--     in the profile, and fills every later company format
--  E. the permissions a zonal manager and a manager need for this
-- Rollback notes are at the bottom.
-- =====================================================================

-- ---------------------------------------------------------------------
-- A. Company sheets: owned by a zone, versioned, tagged by action
-- ---------------------------------------------------------------------
alter table public.company_sheets
  add column if not exists zone_id    uuid references public.zones(id),
  add column if not exists version    integer not null default 1,
  add column if not exists action     text,
  add column if not exists is_default boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'company_sheets_action_chk') then
    alter table public.company_sheets add constraint company_sheets_action_chk
      check (action is null or action in ('add_new', 'active', 'inactive', 'transfer', 'employee_list', 'custom'));
  end if;
end $$;
create index if not exists company_sheets_zone_idx on public.company_sheets (zone_id);

-- a name is unique inside its owner (a zone, or the company)
drop index if exists public.company_sheets_name_uq;
create unique index company_sheets_name_uq
  on public.company_sheets (coalesce(zone_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name)) where archived_at is null;
-- one preferred sheet per owner and action
create unique index if not exists company_sheets_default_uq
  on public.company_sheets (coalesce(zone_id, '00000000-0000-0000-0000-000000000000'::uuid), action)
  where is_default and archived_at is null and action is not null;

-- The sheets that already exist keep working: tag them with the action they serve, from data they already carry.
update public.company_sheets set action = case kind when 'id_create' then 'add_new' when 'id_transfer' then 'transfer'
                                                    when 'id_active' then 'active' when 'id_inactive' then 'inactive' end
 where action is null and kind is not null;
update public.company_sheets set action = 'add_new' where action is null and source = 'staff' and name ~* 'creat';
update public.company_sheets s set is_default = true
 where s.action is not null and s.archived_at is null and not s.is_default
   and not exists (select 1 from public.company_sheets d where d.is_default and d.archived_at is null and d.action = s.action
                      and coalesce(d.zone_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(s.zone_id, '00000000-0000-0000-0000-000000000000'::uuid))
   and s.id = (select x.id from public.company_sheets x where x.action = s.action and x.archived_at is null
                  and coalesce(x.zone_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(s.zone_id, '00000000-0000-0000-0000-000000000000'::uuid)
                order by x.sort_order, x.name limit 1);

-- Who reads and writes: company-wide sheets as before; a zone's own sheets by the zone's Company Format / profile-field managers.
drop policy if exists company_sheets_read on public.company_sheets;
drop policy if exists company_sheets_insert on public.company_sheets;
drop policy if exists company_sheets_update on public.company_sheets;
create policy company_sheets_read on public.company_sheets for select to authenticated
  using ((zone_id is null and private.can_company_format()) or (zone_id is not null and private.can_company_format(zone_id)));
create policy company_sheets_insert on public.company_sheets for insert to authenticated
  with check ((zone_id is null and private.has_permission('hr.request.configure'))
           or (zone_id is not null and (private.has_permission('hr.request.configure', zone_id) or private.has_permission('hr.profile_field.configure', zone_id))));
create policy company_sheets_update on public.company_sheets for update to authenticated
  using ((zone_id is null and private.has_permission('hr.request.configure'))
      or (zone_id is not null and (private.has_permission('hr.request.configure', zone_id) or private.has_permission('hr.profile_field.configure', zone_id))))
  with check ((zone_id is null and private.has_permission('hr.request.configure'))
      or (zone_id is not null and (private.has_permission('hr.request.configure', zone_id) or private.has_permission('hr.profile_field.configure', zone_id))));

-- A column may be fed by something typed when the file is made (a transfer reason, a due check, a salary payment): input:<key>.
-- It is allowed in every sheet, staff list or request sheet alike, and lives only in the file being made: it never touches the profile.
-- (Optional on the column: "type" text | number | date, "options" for a list: the app asks for it in that form.)
create or replace function private.sheet_src_ok(p_src text) returns boolean
language sql immutable set search_path = '' as $$
  select p_src in ('sl', 'blank', 'ref', 'req.no', 'req.date', 'req.status', 'req.result', 'req.note', 'req.decision', 'req.hub')
      or p_src ~ '^emp:(cf:)?[a-z][a-z0-9_]{0,60}$'
      or p_src ~ '^doc:[a-z][a-z0-9_]{0,40}$'
      or p_src ~ '^req:[a-z][a-z0-9_]{0,60}$'
      or p_src ~ '^input:[a-z][a-z0-9_]{0,60}$'
      or (p_src like 'fixed:%' and length(p_src) <= 206)
$$;

-- Version history: every change of a layout is a new version; an old one can be made current again.
create table if not exists public.company_sheet_versions (
  sheet_id   uuid not null references public.company_sheets(id),
  version    integer not null,
  snapshot   jsonb not null,
  note       text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  primary key (sheet_id, version)
);
alter table public.company_sheet_versions enable row level security;
revoke all on public.company_sheet_versions from anon, authenticated;
grant select on public.company_sheet_versions to authenticated;
drop policy if exists company_sheet_versions_read on public.company_sheet_versions;
create policy company_sheet_versions_read on public.company_sheet_versions for select to authenticated
  using (exists (select 1 from public.company_sheets s where s.id = sheet_id));   -- the sheet's own read rule applies
drop trigger if exists company_sheet_versions_no_delete on public.company_sheet_versions;
create trigger company_sheet_versions_no_delete before delete on public.company_sheet_versions
  for each row execute function private.prevent_delete();

create or replace function private.company_sheet_content(s public.company_sheets) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('name', s.name, 'name_bn', s.name_bn, 'source', s.source, 'kind', s.kind, 'format_id', s.format_id,
    'title', s.title, 'title_at', s.title_at, 'columns', s.columns, 'file_name', s.file_name, 'action', s.action)
$$;

create or replace function private.company_sheet_versioning_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.zone_id is distinct from old.zone_id then
      raise exception 'A sheet cannot move to another owner; copy it instead.' using errcode = '22023';
    end if;
    if private.company_sheet_content(new) is distinct from private.company_sheet_content(old) or new.archived_at is distinct from old.archived_at then
      new.version := old.version + 1;
    else
      new.version := old.version;
    end if;
  end if;
  return new;
end $$;
create or replace function private.company_sheet_versioning_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.version is distinct from old.version then
    insert into public.company_sheet_versions (sheet_id, version, snapshot, note)
    values (new.id, new.version, private.company_sheet_content(new), nullif(current_setting('app.sheet_note', true), ''))
    on conflict do nothing;
    perform set_config('app.sheet_note', '', true);
  end if;
  return new;
end $$;
revoke all on function private.company_sheet_versioning_before(), private.company_sheet_versioning_after() from public, anon, authenticated;
drop trigger if exists company_sheets_version_before on public.company_sheets;
create trigger company_sheets_version_before before insert or update on public.company_sheets
  for each row execute function private.company_sheet_versioning_before();
drop trigger if exists company_sheets_version_after on public.company_sheets;
create trigger company_sheets_version_after after insert or update on public.company_sheets
  for each row execute function private.company_sheet_versioning_after();

insert into public.company_sheet_versions (sheet_id, version, snapshot)
select s.id, s.version, private.company_sheet_content(s) from public.company_sheets s on conflict do nothing;

-- Make an old version current again (as a new version, so nothing is lost). Runs as the caller: the sheet's own write rule decides.
create or replace function public.company_sheet_restore(p_sheet uuid, p_version integer, p_note text default null) returns integer
language plpgsql set search_path = '' as $$
declare v jsonb; n integer;
begin
  select snapshot into v from public.company_sheet_versions where sheet_id = p_sheet and version = p_version;
  if v is null then raise exception 'Version not found.' using errcode = 'P0002'; end if;
  perform set_config('app.sheet_note', coalesce(nullif(trim(coalesce(p_note, '')), ''), 'restored version ' || p_version), true);
  update public.company_sheets set
      name = v ->> 'name', name_bn = v ->> 'name_bn', source = v ->> 'source', kind = v ->> 'kind',
      format_id = nullif(v ->> 'format_id', '')::uuid, title = v ->> 'title', title_at = case when v -> 'title_at' = 'null'::jsonb then null else v -> 'title_at' end,
      columns = v -> 'columns', file_name = v ->> 'file_name', action = v ->> 'action', archived_at = null
   where id = p_sheet returning version into n;
  if n is null then raise exception 'Not allowed to change this sheet.' using errcode = '42501'; end if;
  return n;
end $$;
revoke all on function public.company_sheet_restore(uuid, integer, text) from public, anon;
grant execute on function public.company_sheet_restore(uuid, integer, text) to authenticated;

-- ---------------------------------------------------------------------
-- B. Profile fields: who they apply to, and no duplicates
-- ---------------------------------------------------------------------
alter table public.employee_custom_fields add column if not exists applies_to text[] not null default array['staff', 'official'];
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'employee_custom_fields_applies_chk') then
    alter table public.employee_custom_fields add constraint employee_custom_fields_applies_chk
      check (cardinality(applies_to) > 0 and applies_to <@ array['staff', 'official']);
  end if;
end $$;
comment on column public.employee_custom_fields.applies_to is
  'EM-04B: which employees the box applies to (staff, official or both). An employee takes the category of the position held now.';

-- The names the standard profile already answers to. A new field with one of these names is a duplicate.
create or replace function private.standard_profile_names() returns table (norm text, code text, label text)
language sql immutable set search_path = '' as $$
  select * from (values
    ('name','full_name','Name'), ('fullname','full_name','Name'), ('employeename','full_name','Name'), ('নাম','full_name','Name'), ('পুরোনাম','full_name','Name'),
    ('mobile','mobile','Mobile'), ('mobilenumber','mobile','Mobile'), ('phone','mobile','Mobile'), ('phonenumber','mobile','Mobile'), ('মোবাইল','mobile','Mobile'), ('মোবাইলনম্বর','mobile','Mobile'), ('ফোন','mobile','Mobile'),
    ('email','email','Email'), ('gmail','email','Email'), ('ইমেইল','email','Email'),
    ('nid','nid_number','NID'), ('nidnumber','nid_number','NID'), ('এনআইডি','nid_number','NID'), ('জাতীয়পরিচয়পত্র','nid_number','NID'),
    ('dateofbirth','date_of_birth','Date of birth'), ('dob','date_of_birth','Date of birth'), ('birthdate','date_of_birth','Date of birth'), ('জন্মতারিখ','date_of_birth','Date of birth'),
    ('fathername','father_name','Father''s name'), ('father','father_name','Father''s name'), ('বাবারনাম','father_name','Father''s name'), ('পিতারনাম','father_name','Father''s name'),
    ('mothername','mother_name','Mother''s name'), ('mother','mother_name','Mother''s name'), ('মায়েরনাম','mother_name','Mother''s name'), ('মাতারনাম','mother_name','Mother''s name'),
    ('presentaddress','present_address','Present address'), ('বর্তমানঠিকানা','present_address','Present address'),
    ('permanentaddress','permanent_address','Permanent address'), ('স্থায়ীঠিকানা','permanent_address','Permanent address'),
    ('designation','position_name','Position'), ('position','position_name','Position'), ('পদবি','position_name','Position'),
    ('hub','hub_name','Hub'), ('hubname','hub_name','Hub'), ('হাব','hub_name','Hub'),
    ('joiningdate','joining_date','Joining date'), ('dateofjoining','joining_date','Joining date'), ('যোগদানেরতারিখ','joining_date','Joining date'),
    ('emergencycontact','emergency_contact_name','Emergency contact'), ('emergencycontactname','emergency_contact_name','Emergency contact'),
    ('emergencycontactphone','emergency_contact_phone','Emergency contact phone'), ('জরুরিযোগাযোগ','emergency_contact_name','Emergency contact'),
    ('employeeid','employee_code','Employee ID'), ('employeecode','employee_code','Employee ID'), ('আইডি','employee_code','Employee ID')
  ) v(norm, code, label)
$$;
revoke all on function private.standard_profile_names() from public, anon, authenticated;

-- Does this heading already exist in the profile? {kind: standard|custom, code, label} or null. For a new format's columns and new fields.
create or replace function public.profile_field_match(p_text text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare n text := private.norm_name(p_text); r jsonb;
begin
  if auth.uid() is null or not exists (select 1 from private.my_grants()) then raise exception 'Not authorised.' using errcode = '42501'; end if;
  if n = '' then return null; end if;
  select jsonb_build_object('kind', 'standard', 'code', s.code, 'label', s.label) into r from private.standard_profile_names() s where s.norm = n limit 1;
  if r is not null then return r; end if;
  select jsonb_build_object('kind', 'custom', 'code', f.code::text, 'label', coalesce(f.label_bn, f.label)) into r
    from public.employee_custom_fields f
   where f.archived_at is null and (private.norm_name(f.code::text) = n or private.norm_name(f.label) = n or private.norm_name(f.label_bn) = n)
   order by f.sort_order limit 1;
  return r;
end $$;
revoke all on function public.profile_field_match(text) from public, anon;
grant execute on function public.profile_field_match(text) to authenticated;

create or replace function private.custom_field_duplicate_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text; hit record;
begin
  if new.archived_at is not null then return new; end if;
  if tg_op = 'UPDATE' and new.code = old.code and new.label = old.label and new.label_bn is not distinct from old.label_bn and old.archived_at is null then
    return new;
  end if;
  foreach t in array array[new.code::text, new.label, new.label_bn] loop
    continue when t is null or private.norm_name(t) = '';
    select s.code, s.label into hit from private.standard_profile_names() s where s.norm = private.norm_name(t) limit 1;
    if found then
      raise exception 'The standard profile already has this: % (%). Use it; do not make a second box.', hit.label, hit.code using errcode = '23505';
    end if;
    select f.code, coalesce(f.label_bn, f.label) as label into hit from public.employee_custom_fields f
     where f.id <> new.id and f.archived_at is null
       and (private.norm_name(f.code::text) = private.norm_name(t) or private.norm_name(f.label) = private.norm_name(t) or private.norm_name(f.label_bn) = private.norm_name(t)) limit 1;
    if found then
      raise exception 'A box for this already exists: % (%). Use it; do not make a second box.', hit.label, hit.code using errcode = '23505';
    end if;
  end loop;
  return new;
end $$;
revoke all on function private.custom_field_duplicate_guard() from public, anon, authenticated;
drop trigger if exists custom_field_duplicate_guard on public.employee_custom_fields;
create trigger custom_field_duplicate_guard before insert or update on public.employee_custom_fields
  for each row execute function private.custom_field_duplicate_guard();

-- A box is read inside its zone: by people who work or hold a role there (a company-wide box by everyone who holds a role).
create or replace function private.in_zone(p_zone uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.my_grants() g
                  where g.is_super or g.scope_type = 'global' or g.zone_id = p_zone
                     or g.hub_id in (select h.id from public.hubs h where h.zone_id = p_zone))
      or exists (select 1 from public.employees e where e.profile_id = auth.uid() and e.zone_id = p_zone)
$$;
revoke all on function private.in_zone(uuid) from public, anon;
grant execute on function private.in_zone(uuid) to authenticated;
drop policy if exists fields_read on public.employee_custom_fields;
create policy fields_read on public.employee_custom_fields for select to authenticated
  using (exists (select 1 from private.my_grants()) and (zone_id is null or private.in_zone(zone_id)));

-- A value is for an employee the box applies to; and whoever may fill the profile may fill an unrestricted box.
create or replace function private.custom_value_zone_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f public.employee_custom_fields; v_cat text;
begin
  select * into f from public.employee_custom_fields where id = new.field_id;
  if f.zone_id is not null and f.zone_id is distinct from (select e.zone_id from public.employees e where e.id = new.employee_id) then
    raise exception 'This field belongs to another zone.' using errcode = 'P0001';
  end if;
  select coalesce(p.employee_category, 'staff') into v_cat
    from public.employees e left join public.positions p on p.id = e.position_id where e.id = new.employee_id;
  if not (coalesce(v_cat, 'staff') = any (f.applies_to)) then
    raise exception 'The box "%" does not apply to this kind of employee.', f.label using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$
declare r record; v_def text; v_new text;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'custom_value_guard' loop
    v_def := pg_get_functiondef(r.oid);
    v_new := replace(v_def, 'private.employee_has_permission(coalesce(f.edit_permission, ''hr.employee.edit''), new.employee_id)',
      '(private.employee_has_permission(coalesce(f.edit_permission, ''hr.employee.edit''), new.employee_id) or (f.edit_permission is null and private.can_fill_profile(new.employee_id)))');
    if v_new is distinct from v_def then execute v_new;
    elsif v_def not like '%private.can_fill_profile(new.employee_id)%' then raise warning 'custom_value_guard: expected permission check not found; profile fill NOT widened'; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- C. One save path for every dynamic field
-- ---------------------------------------------------------------------
-- Turns what a person typed into the value the box stores (a list takes the label people write as well as its own value).
create or replace function private.profile_field_put(p_employee uuid, p_code text, p_raw text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare f public.employee_custom_fields; v text := nullif(trim(coalesce(p_raw, '')), ''); j jsonb; item text; one text;
begin
  select * into f from public.employee_custom_fields where code = p_code and archived_at is null;
  if f.id is null or v is null then return false; end if;   -- an unknown box, or an empty value, leaves what is on file
  j := case f.field_type
    when 'number' then (case when v ~ '^-?[0-9]+(\.[0-9]+)?$' then to_jsonb(v::numeric) else null end)
    when 'checkbox' then (case when lower(v) in ('true', 'yes', '1', 'হ্যাঁ') then 'true'::jsonb when lower(v) in ('false', 'no', '0', 'না') then 'false'::jsonb else null end)
    when 'dropdown' then to_jsonb(coalesce((select o ->> 'value' from jsonb_array_elements(case when jsonb_typeof(f.options) = 'array' then f.options else '[]'::jsonb end) o
                                              where o ->> 'label' = v or o ->> 'label_bn' = v or o ->> 'value' = v limit 1), v))
    when 'multi_select' then (select coalesce(jsonb_agg(to_jsonb(coalesce((select o ->> 'value' from jsonb_array_elements(case when jsonb_typeof(f.options) = 'array' then f.options else '[]'::jsonb end) o
                                                                            where o ->> 'label' = trim(x) or o ->> 'label_bn' = trim(x) or o ->> 'value' = trim(x) limit 1), trim(x)))), '[]'::jsonb)
                                from unnest(string_to_array(v, ',')) x where trim(x) <> '')
    else to_jsonb(v) end;
  if j is null then raise exception 'The value for "%" does not fit the box (%).', f.label, f.field_type using errcode = '22023'; end if;
  insert into public.employee_custom_field_values (employee_id, field_id, value) values (p_employee, f.id, j)
  on conflict (employee_id, field_id) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  return true;
end $$;
revoke all on function private.profile_field_put(uuid, text, text) from public, anon, authenticated;

-- The profile form's save (staff for themselves, a manager for their own hub, a zonal manager for the zone) now takes ANY active box by its code.
do $$
declare r record; v_def text; v_new text; a int; b int;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'hr_hub_profile_save' loop
    v_def := pg_get_functiondef(r.oid);
    a := position('foreach k in array array[''alt_mobile'', ''blood_group''] loop' in v_def);
    if a > 0 then
      b := position('end loop;' in substr(v_def, a));
      v_new := substr(v_def, 1, a - 1)
        || E'for k in select jk from jsonb_object_keys(p) jk where exists (select 1 from public.employee_custom_fields cf where cf.code = jk and cf.archived_at is null) loop\n'
        || E'    perform private.profile_field_put(p_employee, k, p ->> k);\n  end loop;'
        || substr(v_def, a + b - 1 + length('end loop;'));
      execute v_new;
    elsif v_def not like '%private.profile_field_put%' then
      raise warning 'hr_hub_profile_save: expected hard-coded field loop not found; dynamic fields NOT enabled';
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- D. Data collection through Pulse
-- ---------------------------------------------------------------------
alter table public.pulse_questions
  add column if not exists field_id     uuid references public.employee_custom_fields(id),
  add column if not exists employee_ids uuid[] not null default '{}',
  add column if not exists required     boolean not null default false;
create index if not exists pulse_questions_field_idx on public.pulse_questions (field_id) where field_id is not null;
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.pulse_questions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%yes_no_text%' loop
    execute format('alter table public.pulse_questions drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'pulse_questions_kind_chk') then
    alter table public.pulse_questions add constraint pulse_questions_kind_chk check (kind in ('yes_no', 'text', 'yes_no_text', 'field'));
  end if;
end $$;

-- Who a question is for. A data collection skips whoever already has the value (unless they gave it through this very question) and whoever the box does not apply to.
create or replace function private.pulse_targets(p_question uuid)
returns table (employee_id uuid, profile_id uuid, hub_id uuid)
language sql stable security definer set search_path = '' as $$
  select e.id, e.profile_id, e.hub_id
    from public.pulse_questions q
    join public.employees e on e.zone_id = q.zone_id and e.archived_at is null and e.status = 'active'
   where q.id = p_question
     and (cardinality(q.hub_ids) = 0 or e.hub_id = any(q.hub_ids))
     and (cardinality(q.position_ids) = 0 or e.position_id = any(q.position_ids))
     and (cardinality(q.employee_ids) = 0 or e.id = any(q.employee_ids))
     and (q.field_id is null or (
           coalesce((select p.employee_category from public.positions p where p.id = e.position_id), 'staff')
             = any (coalesce((select f.applies_to from public.employee_custom_fields f where f.id = q.field_id), array['staff', 'official']))
           and (exists (select 1 from public.pulse_answers a where a.question_id = q.id and a.employee_id = e.id)
                or not exists (select 1 from public.employee_custom_field_values v where v.employee_id = e.id and v.field_id = q.field_id))))
$$;
revoke all on function private.pulse_targets(uuid) from public, anon, authenticated;

drop function if exists public.pulse_create(uuid, text, text, text, uuid[], uuid[], date);
create or replace function public.pulse_create(p_zone uuid, p_title text default null, p_body text default null, p_kind text default 'yes_no',
  p_hubs uuid[] default '{}', p_positions uuid[] default '{}', p_closes date default null,
  p_field uuid default null, p_employees uuid[] default '{}', p_required boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; u record; f public.employee_custom_fields; v_title text := nullif(trim(coalesce(p_title, '')), ''); v_kind text := p_kind;
begin
  if p_zone is null or not private.has_permission('zonal.pulse.manage', p_zone, null) then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_field is not null then
    select * into f from public.employee_custom_fields where id = p_field and archived_at is null;
    if f.id is null then raise exception 'Choose an existing profile box' using errcode = 'P0002'; end if;
    if f.zone_id is not null and f.zone_id <> p_zone then raise exception 'This box belongs to another zone' using errcode = '42501'; end if;
    if f.field_type in ('photo', 'document', 'signature') then raise exception 'Documents and pictures are uploaded on the profile, not asked in a popup' using errcode = '22023'; end if;
    v_kind := 'field';
    v_title := coalesce(v_title, coalesce(f.label_bn, f.label));
  end if;
  if length(coalesce(v_title, '')) < 2 then raise exception 'Write the question' using errcode = '22023'; end if;
  if coalesce(v_kind, '') not in ('yes_no', 'text', 'yes_no_text', 'field') then raise exception 'Unknown answer kind' using errcode = '22023'; end if;
  if exists (select 1 from unnest(coalesce(p_hubs, '{}')) h where not exists (select 1 from public.hubs x where x.id = h and x.zone_id = p_zone)) then
    raise exception 'A hub is not in this zone' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_employees, '{}')) e2 where not exists (select 1 from public.employees x where x.id = e2 and x.zone_id = p_zone)) then
    raise exception 'A chosen person is not in this zone' using errcode = '22023';
  end if;
  if p_closes is not null and p_closes < (now() at time zone 'Asia/Dhaka')::date then raise exception 'The last day is in the past' using errcode = '22023'; end if;
  insert into public.pulse_questions (zone_id, title, body, kind, hub_ids, position_ids, employee_ids, field_id, required, closes_at, created_by, created_by_name)
  values (p_zone, v_title, nullif(trim(coalesce(p_body, '')), ''), v_kind, coalesce(p_hubs, '{}'), coalesce(p_positions, '{}'), coalesce(p_employees, '{}'),
          p_field, coalesce(p_required, false),
          case when p_closes is null then null else ((p_closes + 1)::timestamp at time zone 'Asia/Dhaka') end,
          auth.uid(), private.my_display_name())
  returning id into v_id;
  for u in select distinct t.profile_id from private.pulse_targets(v_id) t where t.profile_id is not null and t.profile_id <> auth.uid() loop
    perform private.notify(u.profile_id, case when v_kind = 'field' then 'নতুন তথ্য দিন' else 'জোনাল ম্যানেজারের প্রশ্ন' end, v_title, '/app', 'pulse');
  end loop;
  return v_id;
end $$;

create or replace function public.pulse_list(p_zone uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_zone is null or not private.has_permission('zonal.pulse.manage', p_zone, null) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', q.id, 'title', q.title, 'body', q.body, 'kind', q.kind, 'hub_ids', q.hub_ids, 'position_ids', q.position_ids, 'employee_ids', q.employee_ids,
      'field_id', q.field_id, 'required', q.required,
      'closes_at', q.closes_at, 'status', case when q.status = 'open' and q.closes_at is not null and q.closes_at < now() then 'closed' else q.status end,
      'created_at', q.created_at, 'created_by_name', q.created_by_name,
      'targets', (select count(*) from private.pulse_targets(q.id)),
      'answered', (select count(*) from public.pulse_answers a where a.question_id = q.id),
      'yes', (select count(*) from public.pulse_answers a where a.question_id = q.id and a.answer = 'yes'),
      'no', (select count(*) from public.pulse_answers a where a.question_id = q.id and a.answer = 'no')) order by q.created_at desc)
    from public.pulse_questions q where q.zone_id = p_zone), '[]'::jsonb);
end $$;

create or replace function public.pulse_mine() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_emp uuid := private.my_employee_id();
begin
  if v_emp is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'title', q.title, 'body', q.body, 'kind', q.kind,
      'closes_at', q.closes_at, 'from', q.created_by_name, 'created_at', q.created_at, 'required', q.required,
      'field', case when q.field_id is null then null else (select jsonb_build_object('code', f.code, 'label', f.label, 'label_bn', f.label_bn,
                 'type', f.field_type, 'options', f.options, 'validation', f.validation) from public.employee_custom_fields f where f.id = q.field_id) end)
      order by q.created_at)
    from public.pulse_questions q
   where q.status = 'open' and (q.closes_at is null or q.closes_at > now())
     and exists (select 1 from private.pulse_targets(q.id) t where t.employee_id = v_emp)
     and not exists (select 1 from public.pulse_answers a where a.question_id = q.id and a.employee_id = v_emp)), '[]'::jsonb);
end $$;

-- A data question's answer goes into the employee profile (once), and the question is marked answered. The value is not copied into the answers.
create or replace function public.pulse_answer(p_id uuid, p_answer text default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.pulse_questions; e public.employees; f public.employee_custom_fields;
begin
  select * into e from public.employees where id = private.my_employee_id();
  if e.id is null then raise exception 'No active staff profile is linked to your login' using errcode = '42501'; end if;
  select * into q from public.pulse_questions where id = p_id;
  if q.id is null or not exists (select 1 from private.pulse_targets(q.id) t where t.employee_id = e.id) then
    raise exception 'Question not found' using errcode = 'P0002';
  end if;
  if q.status <> 'open' or (q.closes_at is not null and q.closes_at <= now()) then raise exception 'This question is closed' using errcode = '22023'; end if;
  if q.kind = 'field' then
    select * into f from public.employee_custom_fields where id = q.field_id and archived_at is null;
    if f.id is null then raise exception 'This box is no longer in use' using errcode = 'P0001'; end if;
    if f.edit_permission is not null or f.view_permission is not null then
      raise exception 'This box is filled by the people who manage it, not by the employee' using errcode = '42501';
    end if;
    if not private.profile_field_put(e.id, f.code::text, p_answer) then raise exception 'Write your answer' using errcode = '22023'; end if;
    insert into public.pulse_answers (question_id, employee_id, hub_id, answer, note) values (p_id, e.id, e.hub_id, null, 'profile')
    on conflict (question_id, employee_id) do update set answered_at = now();
    return;
  end if;
  if p_answer is not null and p_answer not in ('yes', 'no') then raise exception 'Answer yes or no' using errcode = '22023'; end if;
  if q.kind in ('yes_no', 'yes_no_text') and p_answer is null then raise exception 'Answer yes or no' using errcode = '22023'; end if;
  if q.kind = 'text' and length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Write your answer' using errcode = '22023'; end if;
  insert into public.pulse_answers (question_id, employee_id, hub_id, answer, note)
  values (p_id, e.id, e.hub_id, case when q.kind = 'text' then null else p_answer end, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (question_id, employee_id) do update set answer = excluded.answer, note = excluded.note, answered_at = now();
end $$;

revoke all on function public.pulse_create(uuid, text, text, text, uuid[], uuid[], date, uuid, uuid[], boolean), public.pulse_list(uuid), public.pulse_mine(),
  public.pulse_answer(uuid, text, text) from public, anon;
grant execute on function public.pulse_create(uuid, text, text, text, uuid[], uuid[], date, uuid, uuid[], boolean), public.pulse_list(uuid), public.pulse_mine(),
  public.pulse_answer(uuid, text, text) to authenticated;

-- The access contract (EM-02) also tells the app who may manage formats, boxes and collections, so it never guesses from permission names.
--   manage_formats : own-zone company formats (and company-wide ones for those who hold the company-wide right)
--   manage_fields  : profile boxes of the own zone
--   collect_data   : ask people for profile data
do $$
declare r record; v_def text; v_new text;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'employee_mgmt_access' loop
    v_def := pg_get_functiondef(r.oid);
    v_new := replace(v_def, '''company_format'',',
      '''manage_formats'', (v_super or private.has_permission_anywhere(''hr.profile_field.configure'') or private.has_permission_anywhere(''hr.request.configure'')),'
      || ' ''manage_fields'', (v_super or private.has_permission_anywhere(''hr.profile_field.configure'')),'
      || ' ''collect_data'', (v_super or private.has_permission_anywhere(''zonal.pulse.manage'')),'
      || ' ''company_format'',');
    if v_new is distinct from v_def and v_def not like '%manage_formats%' then execute v_new;
    elsif v_def not like '%manage_formats%' then raise warning 'employee_mgmt_access: expected key not found; manage flags NOT added'; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- E. What a zonal manager and a manager need for this (add-only)
-- ---------------------------------------------------------------------
--   zonal_manager: hr.profile_field.configure (own zone's boxes and sheets), zonal.pulse.manage (collections)
--   managers     : hr.employee_profile.edit (fill and correct the profile of the own hub's people)
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
  from (values ('zonal_manager', 'hr.profile_field.configure'), ('zonal_manager', 'zonal.pulse.manage'),
               ('hub_manager', 'hr.employee_profile.edit'), ('manager', 'hr.employee_profile.edit')) v(role_code, perm_code)
  join public.roles r on r.code = v.role_code
  join public.permissions p on p.code = v.perm_code
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Rollback (no employee or profile data is touched):
--   * pulse: recreate the old pulse_create(uuid,text,text,text,uuid[],uuid[],date) and the old pulse_targets / pulse_list / pulse_mine / pulse_answer
--     from 20261117003000_self_profile_and_pulse.sql; columns field_id, employee_ids, required may stay.
--   * hr_hub_profile_save: restore its body from 20261117003000 (the two-field loop); drop private.profile_field_put.
--   * triggers custom_field_duplicate_guard, company_sheets_version_*; policies fields_read, company_sheets_*; function company_sheet_restore, profile_field_match.
--   * columns company_sheets.zone_id/version/action/is_default, employee_custom_fields.applies_to and table company_sheet_versions may stay (unused).
-- ---------------------------------------------------------------------
