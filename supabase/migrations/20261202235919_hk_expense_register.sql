-- HK-Expense-01: the hub register owns its workflow. Existing Accounts rows remain readable in the legacy archive.
insert into public.permissions(code, module, resource, action, description) values
  ('hk.expense.view', 'hk', 'expense', 'view', 'Open the hub expense register'),
  ('hk.expense.approve', 'hk', 'expense', 'approve', 'Review routine hub expenses'),
  ('hk.expense.configure', 'hk', 'expense', 'configure', 'Manage hub expense categories and zonal reviews')
on conflict (code) do nothing;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on
  (p.code = 'hk.expense.view' and r.code in ('hub_manager','zonal_manager','staff','rider','driver'))
  or (p.code = 'hk.expense.approve' and r.code = 'hub_manager')
  or (p.code = 'hk.expense.configure' and r.code = 'zonal_manager')
on conflict do nothing;

create table private.hk_expense_categories (
  code text primary key, en text not null, bn text not null, note text not null,
  review_level text not null check (review_level in ('manager','zonal'))
);

insert into private.hk_expense_categories(code, en, bn, note, review_level) values
  ('bank_charge', 'Bank Charge', 'ব্যাংক চার্জ', 'ব্যাংক ডিপোজিট চার্জ বাবদ খরচ।', 'manager'),
  ('meal', 'Canteen Expense', 'ক্যান্টিন খরচ', 'ড্রাইভার-হেল্পারের লাঞ্চ বিল বাবদ।', 'manager'),
  ('cleaning', 'Cleaning & Sanitation', 'পরিচ্ছন্নতা', 'ঝাড়ু, মপ, ফ্লোর ক্লিনার, টয়লেট ক্লিনার, হারপিক, হ্যান্ডওয়াশ, টিস্যু, ময়লার ব্যাগ ও পরিচ্ছন্নতার সামগ্রী।', 'manager'),
  ('entertainment', 'Entertainment', 'আপ্যায়ন', 'অতিথি/ক্লায়েন্ট আপ্যায়ন, অফিসিয়াল মিটিংয়ের চা-নাশতা এবং অনুমোদিত অফিসিয়াল অনুষ্ঠান।', 'manager'),
  ('festival_bonus', 'Festival Bonus', 'উৎসব বোনাস', 'ঈদ বোনাস বাবদ খরচ।', 'zonal'),
  ('fuel', 'Fuel Cost', 'জ্বালানি', 'অফিসের গাড়ি ফুয়েল বাবদ খরচ।', 'manager'),
  ('hr_treatment', 'H.R Treatment', 'চিকিৎসা', 'কর্মীদের চিকিৎসা খরচ, ডাক্তার ফি, ওষুধ ও অনুমোদিত মেডিকেল বিল; প্রতিষ্ঠানের HR নীতিমালা অনুযায়ী।', 'zonal'),
  ('internet', 'Internet Bill', 'ইন্টারনেট বিল', 'অফিসের ব্রডব্যান্ড বিল, ইন্টারনেট প্যাকেজ ও অফিসিয়াল ডেটা কানেকশন।', 'manager'),
  ('labour_wages', 'Labour Wages', 'শ্রমিক মজুরি', 'দৈনিক মজুরিভিত্তিক/অস্থায়ী শ্রমিকের মজুরি, লোডিং-আনলোডিং শ্রমিকের পারিশ্রমিক।', 'manager'),
  ('vehicle_parts', 'Motor Vehicle Parts', 'গাড়ির পার্টস', 'শুধু মাত্র গাড়ি সার্ভিসিং এর জন্য যে সকল পার্টস ক্রয় বা ফিটিং করা বাবদ খরচ।', 'zonal'),
  ('office_rent', 'Office Rent', 'অফিস ভাড়া', 'অফিস/হাব ভাড়া, রাইডার-ম্যানেজারদের বাসা ভাড়া এবং অফিসের অগ্রিম বা জামানত বাবদ খরচ।', 'zonal'),
  ('others_rental', 'Others Rental Expense', 'অন্যান্য ভাড়া', 'গ্যারেজ ভাড়া, অটো চার্জ বা গাড়ি পার্কিং বাবদ খরচ।', 'zonal'),
  ('conveyance', 'Others Transport Cost', 'অন্যান্য ট্রান্সপোর্ট', 'জোনাল/ডিভিশনাল বা অডিট এর যাবতীয় লাঞ্চ এবং ট্রান্সপোর্ট খরচ।', 'manager'),
  ('penalties', 'Penalties Motor Vehicle', 'গাড়ির জরিমানা', 'গাড়ি/অটো ট্রাফিক মামলা বা অনুমোদিত জরিমানা বা পুলিশ রেকার বিল ইত্যাদি।', 'zonal'),
  ('stationery', 'Printing & Stationery', 'ছাপা ও স্টেশনারি', 'কাগজ, কলম, খাতা, ফাইল, খাম, প্রিন্ট/ফটোকপি, টোনার ও প্রিন্টার কালি।', 'manager'),
  ('repair', 'Repairs And Maintenance', 'মেরামত ও রক্ষণাবেক্ষণ', 'অফিসের অটো সার্ভিসিং, অফিসের বাইক সার্ভিসিং এবং গাড়ির ছোটখাটো মেরামত/রক্ষণাবেক্ষণ খরচ।', 'manager'),
  ('salary_wages', 'Salary & Wages', 'বেতন ও মজুরি', 'নিয়মিত কর্মীদের মাসিক বেতন, নিয়মিত মজুরি, অনুমোদিত ওভারটাইম ও বেতন-সংশ্লিষ্ট পরিশোধ।', 'zonal'),
  ('telephone', 'Telephone Bill', 'টেলিফোন বিল', 'অফিসের মোবাইল/ল্যান্ডফোন বিল, সিম রিচার্জ ও অফিসিয়াল কল চার্জ।', 'manager'),
  ('toll', 'Toll Cost', 'টোল', 'টোল প্লাজা, সেতু ও এক্সপ্রেসওয়ের অনুমোদিত টোল ফি।', 'manager'),
  ('transport', 'Transport', 'যাতায়াত', 'পার্সেল ডেলিভারি, ব্যাকআপ রাইডার এবং ম্যানেজার যাতায়াত বাবদ খরচ।', 'manager'),
  ('utilities', 'Utility Bill', 'ইউটিলিটি বিল', 'বিদ্যুৎ, পানি, গ্যাস এবং অফিসের অন্যান্য ইউটিলিটি বিল।', 'manager');

create table private.hk_expense_zone_categories (
  zone_id uuid not null references public.zones(id),
  code text not null check (code ~ '^[a-z0-9_]{1,64}$'),
  en text not null check (char_length(en) between 2 and 120),
  bn text not null check (char_length(bn) between 2 and 120),
  note text not null check (char_length(note) <= 1000),
  active boolean not null,
  review_level text not null check (review_level in ('manager','zonal')),
  manager_limit numeric(12,2) check (manager_limit > 0),
  primary key (zone_id, code)
);

create table private.hk_expense_rules (
  hub_id uuid not null references public.hubs(id),
  code text not null,
  subject_type text not null check (subject_type in ('role','person')),
  subject text not null,
  effect text not null check (effect in ('grant','deny')),
  primary key (hub_id, code, subject_type, subject)
);

create table private.hk_expenses (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  author uuid not null references public.profiles(id),
  work_date date not null,
  code text not null,
  category_en text not null,
  category_bn text not null,
  amount numeric(12,2) not null check (amount > 0),
  purpose text not null check (char_length(purpose) between 2 and 500),
  major boolean not null default false,
  review_level text not null check (review_level in ('manager','zonal')),
  status text not null default 'pending' check (status in ('pending','approved','returned')),
  vouchers text[] not null check (cardinality(vouchers) between 1 and 5),
  review_note text,
  updated_at timestamptz not null default now()
);
create index hk_expenses_hub_day on private.hk_expenses(hub_id, work_date);
create table private.hk_expense_objects (
  path text primary key,
  expense_id uuid not null references private.hk_expenses(id)
);
create table private.hk_expense_events (
  id bigint generated always as identity primary key,
  hub_id uuid not null references public.hubs(id),
  expense_id uuid references private.hk_expenses(id),
  actor uuid not null references public.profiles(id),
  action text not null,
  detail jsonb not null,
  created_at timestamptz not null default now()
);
create index hk_expense_events_entry on private.hk_expense_events(expense_id, id);

create function private.hk_expense_catalog(p_zone uuid)
returns table(code text, en text, bn text, note text, active boolean, review_level text, manager_limit numeric)
language sql stable set search_path = '' as $$
  select z.code, z.en, z.bn, z.note, z.active, z.review_level, z.manager_limit
  from private.hk_expense_zone_categories z where z.zone_id = p_zone
  union all
  select c.code, c.en, c.bn, c.note, true, c.review_level, null::numeric
  from private.hk_expense_categories c where not exists (
    select 1 from private.hk_expense_zone_categories z where z.zone_id = p_zone and z.code = c.code)
$$;

create function private.hk_expense_roles(p_user uuid, p_hub uuid) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(distinct role_code), array[]::text[]) from (
    select r.code role_code from public.user_roles ur join public.roles r on r.id = ur.role_id
    join public.hubs h on h.id = p_hub
    where ur.user_id = p_user and ur.revoked_at is null and r.archived_at is null and r.status = 'active'
      and ur.valid_from <= private.wf_today() and (ur.valid_to is null or ur.valid_to >= private.wf_today())
      and (ur.scope_type = 'global' or (ur.scope_type = 'hub' and ur.hub_id = h.id)
        or (ur.scope_type = 'zone' and ur.zone_id = h.zone_id))
    union all
    select 'driver' from public.employees e join public.positions p on p.id = e.position_id
    where e.profile_id = p_user and e.hub_id = p_hub and e.status = 'active' and e.archived_at is null
      and (lower(p.code) ~ '(^|[^a-z])driver([^a-z]|$)' or lower(p.name) ~ '(^|[^a-z])driver([^a-z]|$)')
  ) scoped
$$;

create function private.hk_expense_can_submit(p_hub uuid, p_code text) returns boolean
language plpgsql stable set search_path = '' as $$
declare v_roles text[] := private.hk_expense_roles(auth.uid(), p_hub); v_effect text;
begin
  if not private.has_permission('hk.expense.view', null, p_hub) then return false; end if;
  select effect into v_effect from private.hk_expense_rules
    where hub_id = p_hub and code = p_code and subject_type = 'person' and subject = auth.uid()::text;
  if found then return v_effect = 'grant'; end if;
  if exists (select 1 from private.hk_expense_rules where hub_id = p_hub and code = p_code
    and subject_type = 'role' and subject = any(v_roles) and effect = 'deny') then return false; end if;
  if exists (select 1 from private.hk_expense_rules where hub_id = p_hub and code = p_code
    and subject_type = 'role' and subject = any(v_roles) and effect = 'grant') then return true; end if;
  return case p_code
    when 'fuel' then 'driver' = any(v_roles)
    when 'meal' then v_roles && array['driver','hub_manager']
    when 'transport' then v_roles && array['rider','hub_manager']
    when 'cleaning' then v_roles && array['staff','hub_manager']
    when 'stationery' then v_roles && array['staff','hub_manager']
    else 'hub_manager' = any(v_roles) and exists (select 1 from private.hk_expense_categories where code = p_code)
  end;
end $$;

create function private.hk_expense_guard(p_hub uuid, p_permission text default 'hk.expense.view', p_write boolean default false)
returns uuid language plpgsql stable set search_path = '' as $$
declare v_zone uuid;
begin
  select zone_id into v_zone from public.hubs where id = p_hub and archived_at is null and status = 'active';
  if v_zone is null or not private.has_permission(p_permission, v_zone, p_hub) then
    raise exception 'এই হাবের খরচের খাতায় আপনার অনুমতি নেই।' using errcode = '42501';
  end if;
  if p_write and not private.hub_register_on('hub_expense') then
    raise exception 'হাবের খরচের খাতায় জমা ও অনুমোদন এখন বন্ধ।' using errcode = '55000';
  end if;
  return v_zone;
end $$;

create function private.hk_expense_can_read(p_hub uuid, p_author uuid) returns boolean
language sql stable set search_path = '' as $$
  select private.has_permission('hk.expense.view', null, p_hub) and
    (p_author = auth.uid() or private.has_permission('hk.expense.approve', null, p_hub)
      or private.has_permission('hk.expense.configure', null, p_hub))
$$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('hk-expense-vouchers','hk-expense-vouchers',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf']);

create function private.hk_expense_storage_access(p_path text, p_upload boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_hub uuid; v_author uuid;
begin
  if p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp|pdf)$' then return false; end if;
  v_hub := split_part(p_path,'/',1)::uuid;
  v_author := split_part(p_path,'/',2)::uuid;
  if p_upload then
    return v_author = auth.uid() and private.hub_register_on('hub_expense')
      and private.has_permission('hk.expense.view', null, v_hub)
      and exists (select 1 from public.hubs where id = v_hub and status = 'active' and archived_at is null);
  end if;
  return (v_author = auth.uid() and private.has_permission('hk.expense.view', null, v_hub))
    or exists (select 1 from private.hk_expense_objects o join private.hk_expenses e on e.id = o.expense_id
      where o.path = p_path and private.hk_expense_can_read(e.hub_id, e.author));
exception when invalid_text_representation then return false;
end $$;

create policy hk_expense_voucher_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'hk-expense-vouchers' and private.hk_expense_storage_access(name, true));
create policy hk_expense_voucher_select on storage.objects for select to authenticated
  using (bucket_id = 'hk-expense-vouchers' and private.hk_expense_storage_access(name, false));

create function public.hk_expense_submit(p_hub uuid, p_day date, p_code text, p_amount numeric, p_purpose text,
  p_vouchers text[], p_major boolean default false, p_entry uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_zone uuid := private.hk_expense_guard(p_hub, 'hk.expense.view', true);
  v_cat record; v_old private.hk_expenses; v_id uuid; v_path text; v_level text; v_major boolean;
begin
  if p_entry is not null then
    select * into v_old from private.hk_expenses
      where id = p_entry and hub_id = p_hub and author = auth.uid() for update;
    if not found or v_old.status <> 'returned' then
      raise exception 'শুধু ফেরত দেওয়া নিজের এন্ট্রি সংশোধন করা যাবে।' using errcode = '42501';
    end if;
    if p_day is distinct from v_old.work_date then raise exception 'সংশোধনে তারিখ বদলানো যাবে না।'; end if;
  end if;
  if p_day is null or p_day > private.wf_today() or (p_entry is null and p_day <> private.wf_today()) then
    raise exception 'নতুন খরচ আজকের তারিখে জমা দিন।';
  end if;
  select * into v_cat from private.hk_expense_catalog(v_zone) where code = p_code;
  if not found or not v_cat.active or not private.hk_expense_can_submit(p_hub, p_code) then
    raise exception 'এই ক্যাটাগরিতে খরচ জমার অনুমতি নেই।' using errcode = '42501';
  end if;
  if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount <= 0
    or p_amount >= 10000000000 or trunc(p_amount,2) <> p_amount or coalesce(char_length(trim(p_purpose)),0) not between 2 and 500 then
    raise exception 'খরচের পরিমাণ ও উদ্দেশ্য সঠিকভাবে লিখুন।';
  end if;
  if coalesce(cardinality(p_vouchers),0) not between 1 and 5
      or (select count(distinct v) from unnest(p_vouchers) v) <> cardinality(p_vouchers) then
    raise exception '১ থেকে ৫টি আলাদা ভাউচার আপলোড করুন।';
  end if;
  foreach v_path in array p_vouchers loop
    if split_part(v_path,'/',1) <> p_hub::text or split_part(v_path,'/',2) <> auth.uid()::text
      or not exists (select 1 from storage.objects where bucket_id = 'hk-expense-vouchers' and name = v_path) then
      raise exception 'ভাউচার ফাইল পাওয়া যায়নি।';
    end if;
  end loop;
  v_major := p_code = 'repair' and coalesce(p_major, false);
  v_level := case when v_cat.review_level = 'zonal' or v_major
     or exists (select 1 from private.hk_expense_categories c where c.code = p_code and c.review_level = 'zonal') or (v_cat.manager_limit is not null and p_amount > v_cat.manager_limit)
     or 'hub_manager' = any(private.hk_expense_roles(auth.uid(), p_hub))
     or private.has_permission('hk.expense.approve', null, p_hub)
     or private.has_permission('hk.expense.configure', null, p_hub) then 'zonal' else 'manager' end;
  if p_entry is null then
    insert into private.hk_expenses(hub_id, author, work_date, code, category_en, category_bn, amount, purpose, major, review_level, vouchers)
      values(p_hub, auth.uid(), p_day, p_code, v_cat.en, v_cat.bn, p_amount, trim(p_purpose), v_major, v_level, p_vouchers) returning id into v_id;
  else
    update private.hk_expenses set code = p_code, category_en = v_cat.en, category_bn = v_cat.bn, amount = p_amount,
      purpose = trim(p_purpose), major = v_major, review_level = v_level, vouchers = p_vouchers,
      status = 'pending', review_note = null, updated_at = now() where id = p_entry returning id into v_id;
  end if;
  insert into private.hk_expense_objects(path, expense_id)
    select v, v_id from unnest(p_vouchers) v on conflict (path) do nothing;
  if exists (select 1 from private.hk_expense_objects where path = any(p_vouchers) and expense_id <> v_id) then
    raise exception 'একটি ভাউচার ফাইল একই সঙ্গে একাধিক খরচে ব্যবহার করা যাবে না।';
  end if;
  insert into private.hk_expense_events(hub_id, expense_id, actor, action, detail)
    select p_hub, id, auth.uid(), case when p_entry is null then 'submitted' else 'resubmitted' end, to_jsonb(e)
    from private.hk_expenses e where id = v_id;
  return v_id;
end $$;

create function public.hk_expense_decide(p_hub uuid, p_entry uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_entry private.hk_expenses;
begin
  perform private.hk_expense_guard(p_hub, 'hk.expense.view', true);
  select * into v_entry from private.hk_expenses where id = p_entry and hub_id = p_hub for update;
  if not found or v_entry.author = auth.uid() or not (
    private.has_permission('hk.expense.configure', null, p_hub)
    or (v_entry.review_level = 'manager' and private.has_permission('hk.expense.approve', null, p_hub))) then
    raise exception 'এই খরচ অনুমোদনের অনুমতি নেই।' using errcode = '42501';
  end if;
  if v_entry.status <> 'pending' then raise exception 'এই এন্ট্রির সিদ্ধান্ত ইতিমধ্যে দেওয়া হয়েছে।'; end if;
  if p_decision is null or p_decision not in ('approved','returned') or char_length(coalesce(p_note,'')) > 500
    or (p_decision = 'returned' and char_length(trim(coalesce(p_note,''))) < 2) then
    raise exception 'ফেরত দেওয়ার কারণ লিখুন।';
  end if;
  update private.hk_expenses set status = p_decision, review_note = nullif(trim(p_note),''), updated_at = now() where id = p_entry;
  insert into private.hk_expense_events(hub_id, expense_id, actor, action, detail)
    values(p_hub, p_entry, auth.uid(), p_decision, jsonb_build_object('note', nullif(trim(p_note),'')));
end $$;

create function public.hk_expense_set_category(p_hub uuid, p_code text, p_en text, p_bn text, p_note text,
  p_active boolean, p_review text, p_limit numeric) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_zone uuid := private.hk_expense_guard(p_hub, 'hk.expense.configure');
  v_base text; v_code text;
begin
  if p_code is null then
    v_base := trim(both '_' from regexp_replace(lower(trim(p_en)), '[^a-z0-9]+', '_','g'));
    v_code := left(coalesce(nullif(v_base,''),'category'),40) || '_' || left(gen_random_uuid()::text,8);
  elsif not exists (select 1 from private.hk_expense_catalog(v_zone) where code = p_code) then
    raise exception 'ক্যাটাগরিটি পাওয়া যায়নি।';
  else
    v_code := p_code;
  end if;
  insert into private.hk_expense_zone_categories values (v_zone, v_code, trim(p_en), trim(p_bn), trim(coalesce(p_note,'')), p_active, p_review, p_limit)
  on conflict (zone_id, code) do update set en = excluded.en, bn = excluded.bn, note = excluded.note,
    active = excluded.active, review_level = excluded.review_level, manager_limit = excluded.manager_limit;
  insert into private.hk_expense_events(hub_id, actor, action, detail)
    select p_hub, auth.uid(), 'category', to_jsonb(c) from private.hk_expense_zone_categories c where zone_id = v_zone and code = v_code;
  return v_code;
end $$;

create function public.hk_expense_set_rule(p_hub uuid, p_code text, p_type text, p_subject text, p_effect text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_zone uuid := private.hk_expense_guard(p_hub, 'hk.expense.configure');
begin
  if not exists (select 1 from private.hk_expense_catalog(v_zone) where code = p_code)
    or p_type is null or p_type not in ('role','person') or p_subject is null
    or (p_type = 'role' and p_subject <> 'driver' and not exists (select 1 from public.roles where code = p_subject and status = 'active'))
    or (p_type = 'person' and p_effect is not null and not exists (
      select 1 from public.employees e where e.hub_id = p_hub and e.status = 'active' and e.archived_at is null
        and e.profile_id::text = p_subject)) then
    raise exception 'ক্যাটাগরি, রোল বা কর্মী যাচাই করুন।';
  end if;
  if p_effect is null then
    delete from private.hk_expense_rules where hub_id = p_hub and code = p_code and subject_type = p_type and subject = p_subject;
  else
    insert into private.hk_expense_rules values(p_hub, p_code, p_type, p_subject, p_effect)
      on conflict (hub_id, code, subject_type, subject) do update set effect = excluded.effect;
  end if;
  insert into private.hk_expense_events(hub_id, actor, action, detail)
    values(p_hub, auth.uid(), 'permission', jsonb_build_object('code',p_code,'type',p_type,'subject',p_subject,'effect',p_effect));
end $$;

create function public.hk_expense_book(p_hub uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_zone uuid := private.hk_expense_guard(p_hub);
  v_control boolean := private.has_permission('hk.expense.configure', null, p_hub);
  v_review boolean := private.has_permission('hk.expense.approve', null, p_hub);
  v_start date := date_trunc('month',p_day)::date;
  v_end date := (v_start + interval '1 month')::date;
begin
  if p_day is null or p_day > private.wf_today() then raise exception 'সঠিক তারিখ বাছাই করুন।'; end if;
  return jsonb_build_object(
    'open', private.hub_register_on('hub_expense'), 'control', v_control, 'review', v_review or v_control,
    'categories', (select coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('allowed',
      c.active and private.hk_expense_can_submit(p_hub,c.code)) order by c.en),'[]') from private.hk_expense_catalog(v_zone) c
      where v_control or (c.active and private.hk_expense_can_submit(p_hub,c.code))),
    'entries', (select coalesce(jsonb_agg(to_jsonb(e) - 'author' || jsonb_build_object(
      'author_name', p.full_name, 'own', e.author = auth.uid(), 'decidable', e.author <> auth.uid()
        and e.status = 'pending' and (v_control or (v_review and e.review_level = 'manager'))) order by e.updated_at desc),'[]')
      from private.hk_expenses e join public.profiles p on p.id = e.author
      where e.hub_id = p_hub and e.work_date = p_day and (e.author = auth.uid() or v_review or v_control)),
    'days', (select coalesce(jsonb_agg(to_jsonb(d) order by d.work_date desc),'[]') from (
      select e.work_date, count(*) as entries, count(*) filter (where status = 'pending') as pending,
        count(*) filter (where status = 'returned') as returned, coalesce(sum(amount) filter (where status = 'approved'),0) approved_amount
      from private.hk_expenses e where e.hub_id = p_hub and e.work_date >= v_start and e.work_date < v_end
        and (e.author = auth.uid() or v_review or v_control) group by e.work_date) d),
    'queue', (select coalesce(jsonb_agg(to_jsonb(q) order by q.work_date desc),'[]') from (
      select e.work_date, count(*) pending from private.hk_expenses e where e.hub_id = p_hub and e.status = 'pending'
        and e.author <> auth.uid() and (v_control or (v_review and e.review_level = 'manager')) group by e.work_date) q),
    'settings', case when v_control then jsonb_build_object(
      'roles', (select jsonb_agg(to_jsonb(r) order by r.code) from (
        select code from public.roles where status = 'active' and archived_at is null union select 'driver') r),
      'people', (select coalesce(jsonb_agg(jsonb_build_object('id', e.profile_id, 'name', e.full_name) order by e.full_name),'[]')
        from public.employees e where e.hub_id = p_hub and e.status = 'active' and e.archived_at is null and e.profile_id is not null),
      'rules', (select coalesce(jsonb_agg(to_jsonb(r) - 'hub_id' order by r.code,r.subject),'[]')
        from private.hk_expense_rules r where r.hub_id = p_hub))
    else null end
  );
end $$;

revoke all on function private.hk_expense_catalog(uuid), private.hk_expense_roles(uuid,uuid),
  private.hk_expense_can_submit(uuid,text), private.hk_expense_guard(uuid,text,boolean),
  private.hk_expense_can_read(uuid,uuid), private.hk_expense_storage_access(text,boolean) from public, anon, authenticated;
grant execute on function private.hk_expense_storage_access(text,boolean) to authenticated;

revoke all on function public.hk_expense_submit(uuid,date,text,numeric,text,text[],boolean,uuid),
  public.hk_expense_decide(uuid,uuid,text,text), public.hk_expense_set_category(uuid,text,text,text,text,boolean,text,numeric),
  public.hk_expense_set_rule(uuid,text,text,text,text), public.hk_expense_book(uuid,date) from public, anon;
grant execute on function public.hk_expense_submit(uuid,date,text,numeric,text,text[],boolean,uuid),
  public.hk_expense_decide(uuid,uuid,text,text), public.hk_expense_set_category(uuid,text,text,text,text,boolean,text,numeric),
  public.hk_expense_set_rule(uuid,text,text,text,text), public.hk_expense_book(uuid,date) to authenticated;
