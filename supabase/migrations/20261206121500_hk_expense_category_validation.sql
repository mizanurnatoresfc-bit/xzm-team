-- Forward-only: staging already records the original expense migration.
-- Replace the category RPC without changing its grants, scope, or existing rows.
create or replace function public.hk_expense_set_category(p_hub uuid, p_code text, p_en text, p_bn text, p_note text,
  p_active boolean, p_review text, p_limit numeric) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_zone uuid := private.hk_expense_guard(p_hub, 'hk.expense.configure');
  v_base text; v_code text;
begin
  if p_active is null or p_review is null or p_review not in ('manager', 'zonal') then
    raise exception 'ক্যাটাগরির অবস্থা ও অনুমোদনের ধাপ সঠিকভাবে দিন।' using errcode = '22023';
  end if;
  if p_limit is not null and (
    p_limit::text in ('NaN', 'Infinity', '-Infinity')
    or p_limit <= 0 or p_limit >= 10000000000 or trunc(p_limit, 2) <> p_limit
  ) then
    raise exception 'ম্যানেজারের সীমা ধনাত্মক টাকার অঙ্ক হতে হবে (সর্বোচ্চ দুই দশমিক ঘর)।' using errcode = '22023';
  end if;
  if p_code is null then
    v_base := trim(both '_' from regexp_replace(lower(trim(p_en)), '[^a-z0-9]+', '_','g'));
    v_code := left(coalesce(nullif(v_base,''),'category'),40) || '_' || left(gen_random_uuid()::text,8);
  elsif not exists (select 1 from private.hk_expense_catalog(v_zone) where code = p_code) then
    raise exception 'ক্যাটাগরিটি পাওয়া যায়নি।';
  else
    v_code := p_code;
  end if;
  -- Keep the published approval level consistent with the submit RPC's built-in zonal floor.
  if p_review = 'manager' and exists (
    select 1 from private.hk_expense_categories c where c.code = v_code and c.review_level = 'zonal'
  ) then
    raise exception 'এই ক্যাটাগরিতে জোনাল অনুমোদন বাধ্যতামূলক।' using errcode = '22023';
  end if;
  insert into private.hk_expense_zone_categories values (v_zone, v_code, trim(p_en), trim(p_bn), trim(coalesce(p_note,'')), p_active, p_review, p_limit)
  on conflict (zone_id, code) do update set en = excluded.en, bn = excluded.bn, note = excluded.note,
    active = excluded.active, review_level = excluded.review_level, manager_limit = excluded.manager_limit;
  insert into private.hk_expense_events(hub_id, actor, action, detail)
    select p_hub, auth.uid(), 'category', to_jsonb(c) from private.hk_expense_zone_categories c where zone_id = v_zone and code = v_code;
  return v_code;
end $$;
