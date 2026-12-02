-- ============================================================
-- রাইডার নিজের প্যানেল থেকে সারা দিন হিসাব পাঠাবে — ম্যানেজার গ্রহণ (accept) না করা পর্যন্ত
-- নিজের পাঠানো লাইন নিজেই বদলাতে বা তুলে নিতে পারবে; ম্যানেজার গ্রহণ করলে আর কোনো কারেকশন নয়।
--
-- What changes:
--  * da_rider_edit (new): the rider changes pickup / delivery / amount / "paid at office" of a line
--    they sent. Only their OWN line, only while the manager has not accepted it, the manager's khata
--    is still open and the day's sheet is open (or in correction).
--  * da_rider_withdraw (new): the rider takes back such a line (it stops counting; the turn is given back).
--  * da_rider_open_managers: every line of "mine" now says `can_change`, so the card can show a lock
--    once the manager has accepted.
--
-- No da.sheet.* permission is given to the rider role: a rider still cannot open the hub's sheet,
-- see other riders' cash, approve or correct anything. These functions only ever touch the caller's own lines.
--
-- Additive only: no table change. Rollback: drop da_rider_edit / da_rider_withdraw and re-run
-- da_rider_open_managers from 20261117000800_rider_quick_submit.sql.
-- ============================================================

-- the one place that decides whether a rider may still change a line (edit and withdraw share it)
create or replace function private.da_rider_own_line(p_line uuid) returns public.da_rider_lines
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare v_emp uuid := private.my_employee_id(); l public.da_rider_lines; s public.da_sessions; c public.da_sheet_collectors;
begin
  if v_emp is null then raise exception 'আপনার লগইনের সাথে কোনো কর্মী যুক্ত নেই।' using errcode = '42501'; end if;
  select * into l from public.da_rider_lines where id = p_line and removed_at is null for update;
  if l.id is null then raise exception 'লাইন পাওয়া যায়নি।' using errcode = 'P0002'; end if;
  if l.employee_id is distinct from v_emp or l.source <> 'rider' then
    raise exception 'এটা আপনার পাঠানো লাইন নয়।' using errcode = '42501'; end if;
  if l.accepted_at is not null then
    raise exception 'ম্যানেজার গ্রহণ করে নিয়েছেন — আর বদলানো যাবে না।' using errcode = '22023'; end if;
  select * into s from public.da_sessions where id = l.session_id;
  if s.id is null or s.status not in ('open','correction') then
    raise exception 'আজকের হিসাব বন্ধ হয়ে গেছে — আর বদলানো যাবে না।' using errcode = '22023'; end if;
  select * into c from public.da_sheet_collectors where session_id = l.session_id and user_id = coalesce(l.collector_user, l.created_by);
  if c.id is not null and c.closed_at is not null then
    raise exception '% এর খাতা বন্ধ — আর বদলানো যাবে না।', c.name using errcode = '22023'; end if;
  return l;
end $$;

create or replace function public.da_rider_edit(
  p_line uuid, p_amount numeric, p_delivery integer default 0, p_pickup integer default 0, p_office boolean default false)
returns void language plpgsql security definer set search_path = public, private, pg_temp as $$
declare l public.da_rider_lines; v_mgr uuid; v_tag constant text := ' · অফিসে টাকা জমা দিয়ে ডেলিভারিতে'; v_rem text;
begin
  l := private.da_rider_own_line(p_line);
  if coalesce(p_amount,0) < 0 or coalesce(p_delivery,0) < 0 or coalesce(p_pickup,0) < 0 then
    raise exception 'সংখ্যা বা টাকা ঋণাত্মক হতে পারে না।' using errcode = '22023'; end if;
  if not coalesce(p_office,false) and coalesce(p_delivery,0) = 0 and coalesce(p_pickup,0) = 0 and coalesce(p_amount,0) = 0 then
    raise exception 'পিকআপ, ডেলিভারি বা টাকা — অন্তত একটা দিন।' using errcode = '22023'; end if;
  -- the "paid at the office" note follows the tick box
  -- the stored note is trimmed when it stands alone, so take it off with and without the leading space
  v_rem := replace(replace(coalesce(l.remarks, ''), v_tag, ''), trim(v_tag), '');
  v_rem := nullif(trim(v_rem || case when p_office then v_tag else '' end), '');
  update public.da_rider_lines set
    delivery_qty = coalesce(p_delivery,0), pickup_qty = coalesce(p_pickup,0), amount = coalesce(p_amount,0), paid_amount = coalesce(p_amount,0),
    due = private.da_due(p_amount, p_amount, 0, l.mobile_banking), office_deposit = coalesce(p_office,false), remarks = v_rem
   where id = l.id;
  v_mgr := coalesce(l.collector_user, l.created_by);
  perform private.da_event(l.session_id, 'note', l.rider_name || ' (#' || l.employee_code || ') নিজের পাঠানো হিসাব বদলেছে · বার ' || l.seq, false);
  perform private.notify(v_mgr, 'রাইডার হিসাব বদলেছে',
    l.rider_name || ' · ' || coalesce(p_pickup,0) || ' পিকআপ · ' || coalesce(p_delivery,0) || ' ডেলিভারি · ৳' || coalesce(p_amount,0)::text
      || case when p_office then ' (অফিসে জমা)' else '' end,
    '/app/accounts/khata', 'da_rider_line');
end $$;

create or replace function public.da_rider_withdraw(p_line uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public, private, pg_temp as $$
declare l public.da_rider_lines;
begin
  l := private.da_rider_own_line(p_line);
  update public.da_rider_lines set removed_at = now(), removed_by = auth.uid(),
         remove_reason = coalesce(nullif(trim(p_reason), ''), 'রাইডার নিজে তুলে নিয়েছে') where id = l.id;
  perform private.da_event(l.session_id, 'note', l.rider_name || ' (#' || l.employee_code || ') নিজের পাঠানো হিসাব তুলে নিয়েছে · বার ' || l.seq, false);
  perform private.notify(coalesce(l.collector_user, l.created_by), 'রাইডার হিসাব তুলে নিয়েছে',
    l.rider_name || ' তাঁর পাঠানো একটি হিসাব (বার ' || l.seq || ') ফেরত নিয়েছেন।', '/app/accounts/khata', 'da_rider_line');
end $$;

-- the card: every line says whether the rider may still change it
create or replace function public.da_rider_open_managers(p_date date default null)
returns jsonb language plpgsql security definer set search_path = public, private, pg_temp as $$
declare v_emp uuid := private.my_employee_id(); v_hub uuid; v_hub_name text; v_date date := coalesce(p_date, private.da_today()); s public.da_sessions;
        v_rider boolean;
begin
  if v_emp is null then raise exception 'আপনার লগইনের সাথে কোনো কর্মী যুক্ত নেই।' using errcode = '42501'; end if;
  select e.hub_id, coalesce(h.name_bn, h.name) into v_hub, v_hub_name
    from public.employees e left join public.hubs h on h.id = e.hub_id where e.id = v_emp;
  -- a rider: assigned as rider, on a route, a rider post, or holding the rider role
  v_rider := private.is_current_rider(v_emp, v_hub)
    or exists (select 1 from public.rider_routes rr where rr.employee_id = v_emp and rr.effective_from <= v_date and (rr.effective_to is null or rr.effective_to >= v_date))
    or exists (select 1 from public.employees e join public.positions p on p.id = e.position_id where e.id = v_emp
                 and (p.code::text ilike '%rider%' or p.name ilike '%rider%' or coalesce(p.name_bn, '') like '%রাইডার%'))
    or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = auth.uid()
                 and ur.revoked_at is null and (ur.valid_to is null or ur.valid_to >= v_date) and r.code::text ilike '%rider%');
  select * into s from public.da_sessions where hub_id = v_hub and account_date = v_date;
  if s.id is null then
    return jsonb_build_object('session_id', null, 'hub', v_hub_name, 'is_rider', v_rider, 'date', v_date, 'managers', '[]'::jsonb, 'mine', '[]'::jsonb,
      'my_times', 0, 'max_times', coalesce(private.setting_text('da.rider_times')::int, 3),
      'message', 'আজকের খাতা এখনো কোনো ম্যানেজার খোলেননি।');
  end if;
  return jsonb_build_object('session_id', s.id, 'status', s.status, 'date', s.account_date, 'hub', v_hub_name, 'is_rider', v_rider,
    'managers', coalesce((select jsonb_agg(jsonb_build_object('user_id', c.user_id, 'name', c.name, 'code', c.code, 'closed', c.closed_at is not null) order by c.closed_at nulls first, c.name)
                          from public.da_sheet_collectors c where c.session_id = s.id), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'seq', l.seq, 'source', l.source,
                        'delivery', l.delivery_qty, 'pickup', l.pickup_qty, 'amount', l.amount, 'office_deposit', l.office_deposit,
                        'manager', c.name, 'at', l.created_at,
                        'status', case when l.source = 'manager' then 'taken' when l.accepted_at is not null then 'accepted' else 'pending' end,
                        'can_change', l.source = 'rider' and l.accepted_at is null and c.closed_at is null and s.status in ('open','correction'))
                        order by l.created_at)
                      from public.da_rider_lines l
                      left join public.da_sheet_collectors c on c.session_id = l.session_id and c.user_id = coalesce(l.collector_user, l.created_by)
                      where l.session_id = s.id and l.employee_id = v_emp and l.removed_at is null), '[]'::jsonb),
    'my_times', (select count(*) from public.da_rider_lines l where l.session_id = s.id and l.employee_id = v_emp and l.removed_at is null and l.source = 'rider'),
    'max_times', coalesce(private.setting_text('da.rider_times')::int, 3));
end $$;

revoke all on function private.da_rider_own_line(uuid) from public, anon, authenticated;
revoke all on function public.da_rider_edit(uuid,numeric,integer,integer,boolean), public.da_rider_withdraw(uuid,text) from public, anon;
grant execute on function public.da_rider_edit(uuid,numeric,integer,integer,boolean), public.da_rider_withdraw(uuid,text) to authenticated;
