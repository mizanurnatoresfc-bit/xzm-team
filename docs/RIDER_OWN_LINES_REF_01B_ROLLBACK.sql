-- Rollback for two migrations applied to LIVE on 3 Dec 2026 (owner approved, with PR #328 and #335):
--   20261202110000_rider_own_lines_edit_withdraw.sql  (#328)  live version 20261203172159
--   20261203000300_ref_01b_zone_manpower_pool.sql     (#335)  live version 20261203181040
-- No backup was taken before they ran (the "Supabase backup verification" workflow failed: SUPABASE_DB_URL is
-- not set), so this file is the way back. Run only with the owner's approval, and roll back the web code of the
-- same PR first (revert its merge on main): the Rider panel calls da_rider_edit / da_rider_withdraw, the
-- Manpower page calls mp_pool_*.
--
-- The two parts are independent; run one, the other, or both. Each part is one transaction.
--
-- #328: nothing in a table was changed. Drop the three new functions and put back da_rider_open_managers as it
--       was on live just before (copied from live with pg_get_functiondef on 3 Dec 2026; same logic as
--       20261117000800_rider_quick_submit.sql, i.e. without the `can_change` field).
-- #335: everything was new. Dropping the two tables LOSES every pool entry and its history — export them first
--       if the pool was used. manpower_requests.filled values raised by mp_pool_assign stay as they are.

-- ---------------------------------------------------------------- #328
begin;

drop function if exists public.da_rider_edit(uuid, numeric, integer, integer, boolean);
drop function if exists public.da_rider_withdraw(uuid, text);
drop function if exists private.da_rider_own_line(uuid);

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
                        'status', case when l.source = 'manager' then 'taken' when l.accepted_at is not null then 'accepted' else 'pending' end)
                        order by l.created_at)
                      from public.da_rider_lines l
                      left join public.da_sheet_collectors c on c.session_id = l.session_id and c.user_id = coalesce(l.collector_user, l.created_by)
                      where l.session_id = s.id and l.employee_id = v_emp and l.removed_at is null), '[]'::jsonb),
    'my_times', (select count(*) from public.da_rider_lines l where l.session_id = s.id and l.employee_id = v_emp and l.removed_at is null and l.source = 'rider'),
    'max_times', coalesce(private.setting_text('da.rider_times')::int, 3));
end $$;

commit;

-- ---------------------------------------------------------------- #335
begin;

drop function if exists public.mp_pool_list(uuid, text), public.mp_pool_add(uuid, uuid, uuid, uuid, text),
  public.mp_pool_withdraw(uuid, text), public.mp_pool_assign(uuid, uuid, text), public.mp_pool_release(uuid, text),
  private.mp_pool_log(uuid, text, uuid, uuid, text);
drop table if exists public.manpower_pool_events;
drop table if exists public.manpower_pool;

commit;
