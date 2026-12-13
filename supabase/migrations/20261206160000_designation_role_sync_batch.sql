-- Employee = User, part 2: a SAFE way to fix many logins at once (the 18 Commission Rider + 20 Sorting/Loader
-- logins found on production 2026-12-06), on top of rbac_designation_role_gaps / rbac_designation_role_sync.
--
--   1. rbac_designation_role_sync_batch(p_hub, p_apply default false)
--        p_apply = false (default) is a DRY RUN: each grant is really attempted inside a sub-transaction and then
--        rolled back, so the answer ('would_grant' / 'refused' + the reason) is exactly what an apply would do
--        for THIS caller — every escalation rule of user_admin_assign_role is exercised, nothing is kept.
--        p_apply = true grants, one login at a time; one refusal does not stop the others. Every row is logged
--        under one run id.
--   2. rbac_designation_role_sync_undo(p_run, p_reason)
--        Takes back exactly the grants of one run, through public.user_admin_revoke_role (its own permission and
--        escalation checks, a reason, the audit trail). Grants already removed by hand are skipped.
--   3. rbac_designation_role_sync_runs()  the log, for the people who may manage users.
--
-- Add-only like part 1: no role is ever removed by the batch. Nothing runs automatically.
-- Rollback: drop function public.rbac_designation_role_sync_runs(); drop function public.rbac_designation_role_sync_undo(uuid, text);
--           drop function public.rbac_designation_role_sync_batch(uuid, boolean); drop table private.designation_role_sync_log;

create table private.designation_role_sync_log (
  id           bigint generated always as identity primary key,
  run_id       uuid not null,
  run_by       uuid not null,
  run_at       timestamptz not null default now(),
  employee_id  uuid not null references public.employees(id),
  user_id      uuid,
  role_id      uuid references public.roles(id),
  outcome      text not null check (outcome in ('granted', 'already', 'refused')),
  detail       text,
  user_role_id uuid references public.user_roles(id),
  undone_at    timestamptz,
  undone_by    uuid
);
create index designation_role_sync_log_run_idx on private.designation_role_sync_log (run_id);
alter table private.designation_role_sync_log enable row level security;
revoke all on private.designation_role_sync_log from public, anon, authenticated;

create or replace function public.rbac_designation_role_sync_batch(p_hub uuid default null, p_apply boolean default false)
returns table (run_id uuid, employee_id uuid, employee_code text, full_name text, hub_id uuid, position_name text,
               expected_role_code text, held_roles text[], outcome text, detail text, user_role_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  g record;
  v_run uuid := gen_random_uuid();
  v_ur uuid;
begin
  if auth.uid() is null then raise exception 'লগইন করুন' using errcode = '42501'; end if;
  -- The gap list is already limited to the employees this caller may manage users for.
  for g in select * from public.rbac_designation_role_gaps(p_hub) loop
    v_ur := null;
    begin
      v_ur := public.rbac_designation_role_sync(g.employee_id);
      if not p_apply then
        raise exception using errcode = 'XZ001', message = 'dry run';   -- undo this one grant, keep the answer
      end if;
      outcome := case when v_ur is null then 'already' else 'granted' end;
      detail := null;
    exception
      when sqlstate 'XZ001' then outcome := 'would_grant'; detail := null; v_ur := null;
      when others then outcome := 'refused'; detail := sqlerrm; v_ur := null;
    end;
    if p_apply then
      insert into private.designation_role_sync_log (run_id, run_by, employee_id, user_id, role_id, outcome, detail, user_role_id)
      values (v_run, auth.uid(), g.employee_id, g.user_id, g.expected_role_id, outcome, detail, v_ur);
    end if;
    run_id := case when p_apply then v_run end;
    employee_id := g.employee_id; employee_code := g.employee_code; full_name := g.full_name; hub_id := g.hub_id;
    position_name := g.position_name; expected_role_code := g.expected_role_code; held_roles := g.held_roles;
    user_role_id := v_ur;
    return next;
  end loop;
end $$;
revoke all on function public.rbac_designation_role_sync_batch(uuid, boolean) from public, anon;
grant execute on function public.rbac_designation_role_sync_batch(uuid, boolean) to authenticated;

create or replace function public.rbac_designation_role_sync_undo(p_run uuid, p_reason text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  l record;
  n integer := 0;
begin
  if auth.uid() is null then raise exception 'লগইন করুন' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'কারণ লিখুন' using errcode = '22023'; end if;
  if not exists (select 1 from private.designation_role_sync_log where run_id = p_run) then
    raise exception 'এই Run পাওয়া যায়নি' using errcode = 'P0002';
  end if;
  for l in select x.id, x.user_role_id from private.designation_role_sync_log x
            join public.user_roles ur on ur.id = x.user_role_id and ur.revoked_at is null
           where x.run_id = p_run and x.outcome = 'granted' and x.undone_at is null
           order by x.id for update of x loop
    -- All-or-nothing: user_admin_revoke_role raises if this caller may not take one of them back.
    perform public.user_admin_revoke_role(l.user_role_id, p_reason);
    update private.designation_role_sync_log set undone_at = now(), undone_by = auth.uid() where id = l.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.rbac_designation_role_sync_undo(uuid, text) from public, anon;
grant execute on function public.rbac_designation_role_sync_undo(uuid, text) to authenticated;

create or replace function public.rbac_designation_role_sync_runs()
returns table (run_id uuid, run_by uuid, run_at timestamptz, employee_id uuid, full_name text, role_code text,
               outcome text, detail text, user_role_id uuid, undone_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'লগইন করুন' using errcode = '42501'; end if;
  return query
  select x.run_id, x.run_by, x.run_at, x.employee_id, e.full_name, r.code::text, x.outcome, x.detail, x.user_role_id, x.undone_at
    from private.designation_role_sync_log x
    join public.employees e on e.id = x.employee_id
    left join public.roles r on r.id = x.role_id
   where private.has_permission('system.user.view', e.zone_id, e.hub_id)
      or private.has_permission('system.user_hub.create', e.zone_id, e.hub_id)
   order by x.run_at desc, x.id;
end $$;
revoke all on function public.rbac_designation_role_sync_runs() from public, anon;
grant execute on function public.rbac_designation_role_sync_runs() to authenticated;
