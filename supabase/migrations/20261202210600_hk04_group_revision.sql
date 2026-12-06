-- Previously approved sides can have different revision numbers. The legacy
-- view needs a token that changes when either side changes. Preserve the usual
-- positive revision for identical versions. A single row uses a negative odd
-- number and a mixed pair uses a negative even number. Within a shape, the
-- revision of each side only increases.
create or replace function private.hk4_group_revision(p_pickup integer, p_return integer) returns integer
language sql immutable set search_path = '' as $$
  select case
    when p_pickup = p_return then p_pickup
    when p_pickup is null or p_return is null then (-(2 * coalesce(p_pickup, p_return)::bigint + 1))::integer
    else (-(2 * (p_pickup::bigint + p_return::bigint)))::integer
  end
$$;

revoke all on function private.hk4_group_revision(integer, integer) from public, anon, authenticated, service_role;

create or replace function private.hk4_rows(p_hub uuid, p_date date) returns table (
  employee_id uuid, name text, code text, position_name text, is_backup boolean, assigned boolean, on_leave boolean, is_self boolean,
  entry_id uuid, pickup_parcels integer, pickup_merchants integer, return_parcels integer, return_merchants integer,
  status text, revision integer, written_by text, corrected_by_manager boolean, note text, return_reason text,
  submitted_at timestamptz, updated_at timestamptz, decided_by_name text, decided_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with a as (select * from private.hk4_assigned(p_hub, p_date)),
  ids as (
    select a.employee_id from a
    union
    select x.employee_id from public.hk4_entries x where x.hub_id = p_hub and x.work_date = p_date)
  select e.id, e.full_name, e.employee_code::text,
         (select coalesce(nullif(po.name_bn, ''), po.name) from public.positions po where po.id = e.position_id),
         coalesce(a.is_backup, false), a.employee_id is not null, private.wf_leave_on(e.id, p_date) is not null,
         e.profile_id is not null and e.profile_id = auth.uid(),
         coalesce(xp.id, xr.id),
         coalesce(xp.pickup_parcels, 0), coalesce(xp.pickup_merchants, 0),
         coalesce(xr.return_parcels, 0), coalesce(xr.return_merchants, 0),
         -- combined status: 'approved' only if both twins are approved; 'submitted' if any still waits; 'returned' if any was sent back; else the lone twin's status
         case
           when xp.status = 'approved' and xr.status = 'approved' then 'approved'
           when xp.status = 'returned' or xr.status = 'returned' then 'returned'
           when xp.status = 'submitted' or xr.status = 'submitted' then 'submitted'
           else coalesce(xp.status, xr.status) end,
         private.hk4_group_revision(xp.revision, xr.revision),
         coalesce(xp.written_by, xr.written_by),
         coalesce(xp.corrected_by_manager, false) or coalesce(xr.corrected_by_manager, false),
         coalesce(xp.note, xr.note),
         coalesce(xp.return_reason, xr.return_reason),
         least(xp.created_at, xr.created_at),
         greatest(xp.updated_at, xr.updated_at),
         coalesce((select pr.full_name from public.profiles pr where pr.id = xp.decided_by),
                  (select pr.full_name from public.profiles pr where pr.id = xr.decided_by)),
         greatest(xp.decided_at, xr.decided_at)
    from ids
    join public.employees e on e.id = ids.employee_id
    left join a on a.employee_id = ids.employee_id
    left join public.hk4_entries xp on xp.employee_id = ids.employee_id and xp.work_date = p_date and xp.hub_id = p_hub and xp.kind = 'pickup'
    left join public.hk4_entries xr on xr.employee_id = ids.employee_id and xr.work_date = p_date and xr.hub_id = p_hub and xr.kind = 'return'
   order by e.full_name, e.id
$$;

create or replace function private.hk4_entry_combined_json(p_employee uuid, p_date date, p_hub uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with xp as (select * from public.hk4_entries where employee_id = p_employee and work_date = p_date and hub_id = p_hub and kind = 'pickup'),
       xr as (select * from public.hk4_entries where employee_id = p_employee and work_date = p_date and hub_id = p_hub and kind = 'return')
  select case when (select id from xp) is null and (select id from xr) is null then null else
    jsonb_build_object(
      'id', coalesce((select id from xp), (select id from xr)),
      'work_date', p_date,
      'pickup_parcels',   coalesce((select pickup_parcels from xp), 0),
      'pickup_merchants', coalesce((select pickup_merchants from xp), 0),
      'return_parcels',   coalesce((select return_parcels from xr), 0),
      'return_merchants', coalesce((select return_merchants from xr), 0),
      'status', case
        when coalesce((select status from xp), 'approved') = 'approved' and coalesce((select status from xr), 'approved') = 'approved' then 'approved'
        when (select status from xp) = 'returned' or (select status from xr) = 'returned' then 'returned'
        when (select status from xp) = 'submitted' or (select status from xr) = 'submitted' then 'submitted'
        else coalesce((select status from xp), (select status from xr)) end,
      'revision', private.hk4_group_revision((select revision from xp), (select revision from xr)),
      'note', coalesce((select note from xp), (select note from xr)),
      'return_reason', coalesce((select return_reason from xp), (select return_reason from xr)),
      'written_by', coalesce((select written_by from xp), (select written_by from xr)),
      'corrected_by_manager', coalesce((select corrected_by_manager from xp), false) or coalesce((select corrected_by_manager from xr), false),
      'submitted_at', least((select created_at from xp), (select created_at from xr)),
      'updated_at', greatest((select updated_at from xp), (select updated_at from xr)))
  end
$$;

create or replace function private.hk4_decide(p_entry uuid, p_revision integer, p_approve boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.hk4_entries;
  v_row public.hk4_entries;
  v_rows public.hk4_entries[];
  v_revision integer;
  v_changed boolean := false;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into v_entry from public.hk4_entries where id = p_entry;
  if v_entry.id is null or not private.hk4_may_review(v_entry.hub_id) or private.is_self_employee(v_entry.employee_id) then
    raise exception 'You may not decide this entry' using errcode = '42501';
  end if;
  if p_approve is null then raise exception 'Approve or send back' using errcode = '22023'; end if;

  select array_agg(r order by r.kind),
    private.hk4_group_revision(max(r.revision) filter (where r.kind = 'pickup'), max(r.revision) filter (where r.kind = 'return'))
    into v_rows, v_revision
  from (
    select * from public.hk4_entries
    where employee_id = v_entry.employee_id and hub_id = v_entry.hub_id and work_date = v_entry.work_date
    order by kind for update
  ) r;

  if v_revision is distinct from p_revision then
    raise exception 'This entry changed; open it again' using errcode = '40001';
  end if;

  foreach v_row in array v_rows loop
    if p_approve and v_row.status = 'returned' then
      raise exception 'A returned entry must be resubmitted' using errcode = '22023';
    end if;
    if (p_approve and v_row.status <> 'submitted') or (not p_approve and v_row.status = 'returned') then
      continue;
    end if;
    perform private.hk4_decide_one(v_row.id, v_row.revision, p_approve, p_reason);
    v_changed := true;
  end loop;

  -- Preserve the existing error for a repeated decision on a finished entry.
  if not v_changed then
    return private.hk4_decide_one(p_entry, v_entry.revision, p_approve, p_reason);
  end if;
  return private.hk4_entry_combined_json(v_entry.employee_id, v_entry.work_date, v_entry.hub_id);
end $$;

-- Preserve the platform gate where the public wrapper already delegates to
-- private.hk4_save. Fresh databases still expose the existing public signature.
do $migration$
declare
  v_schema text := case when to_regprocedure('private.hk4_save(uuid,date,integer,integer,integer,integer,text,uuid,integer)') is null
    then 'public' else 'private' end;
begin
  execute replace($ddl$
    create or replace function target_schema.hk4_save(
      p_hub uuid, p_date date, p_pickup_parcels integer, p_pickup_merchants integer,
      p_return_parcels integer, p_return_merchants integer, p_note text default null,
      p_employee uuid default null, p_revision integer default null
    ) returns jsonb
    language plpgsql security definer set search_path = '' as $body$
    declare
      v_me uuid := (private.wf_me()).id;
      v_target uuid := coalesce(p_employee, v_me);
      v_date date := coalesce(p_date, private.wf_today());
      v_pickup_revision integer;
      v_return_revision integer;
    begin
      if auth.uid() is null or v_target is null then
        raise exception 'Sign in first' using errcode = '42501';
      end if;
      if v_target is not distinct from v_me then
        if not exists (
          select 1 from public.wf_register_duty d join public.employees e on e.id = d.employee_id
          where d.hub_id = p_hub and e.hub_id = p_hub and d.employee_id = v_target
            and d.register_kind = 'pickup_return' and d.retired_at is null
        ) then
          raise exception 'You are not assigned to this register' using errcode = '42501';
        end if;
      elsif not private.hk4_may_review(p_hub) then
        raise exception 'You may not write for another person' using errcode = '42501';
      end if;

      -- A kind-specific writer takes its advisory lock before its row lock.
      -- Take both advisory locks first so the two paths cannot deadlock.
      perform pg_advisory_xact_lock(hashtextextended('hk4:' || v_target::text || ':' || v_date::text || ':pickup', 0));
      perform pg_advisory_xact_lock(hashtextextended('hk4:' || v_target::text || ':' || v_date::text || ':return', 0));

      select max(x.revision) filter (where x.kind = 'pickup'), max(x.revision) filter (where x.kind = 'return')
      into v_pickup_revision, v_return_revision
      from (
        select kind, revision from public.hk4_entries
        where employee_id = v_target and hub_id = p_hub and work_date = v_date order by kind for update
      ) x;
      if private.hk4_group_revision(v_pickup_revision, v_return_revision) is distinct from p_revision then
        raise exception 'This entry changed; open it again' using errcode = '40001';
      end if;
      perform public.hk4_save_kind(p_hub, p_date, 'pickup', p_pickup_parcels, p_pickup_merchants, p_note, p_employee, v_pickup_revision);
      perform public.hk4_save_kind(p_hub, p_date, 'return', p_return_parcels, p_return_merchants, p_note, p_employee, v_return_revision);
      return private.hk4_entry_combined_json(v_target, v_date, p_hub);
    end $body$
  $ddl$, 'target_schema.', v_schema || '.');
end $migration$;
