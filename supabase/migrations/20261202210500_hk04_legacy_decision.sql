-- Preserve the one-card Web/Android action while the register has two kind rows.
-- On installations with release controls, leave public.hk4_decide's guard in place.
do $$
begin
  if to_regprocedure('private.hk4_decide(uuid,integer,boolean,text)') is not null then
    alter function private.hk4_decide(uuid, integer, boolean, text) rename to hk4_decide_one;
  else
    alter function public.hk4_decide(uuid, integer, boolean, text) set schema private;
    alter function private.hk4_decide(uuid, integer, boolean, text) rename to hk4_decide_one;
  end if;
end $$;

revoke all on function private.hk4_decide_one(uuid, integer, boolean, text) from public, anon, authenticated, service_role;

create function private.hk4_decide(p_entry uuid, p_revision integer, p_approve boolean, p_reason text default null) returns jsonb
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

  select array_agg(r order by r.kind), max(r.revision) into v_rows, v_revision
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
    -- A legacy card carries the combined revision only. Refuse an ambiguous
    -- snapshot if a side to be changed has its own, lower revision.
    perform private.hk4_decide_one(v_row.id, p_revision, p_approve, p_reason);
    v_changed := true;
  end loop;

  -- Preserve the existing error for a repeated decision on a finished entry.
  if not v_changed then
    return private.hk4_decide_one(p_entry, p_revision, p_approve, p_reason);
  end if;
  return private.hk4_entry_combined_json(v_entry.employee_id, v_entry.work_date, v_entry.hub_id);
end $$;

revoke all on function private.hk4_decide(uuid, integer, boolean, text) from public, anon, authenticated, service_role;

do $migration$
begin
  if to_regprocedure('public.hk4_decide(uuid,integer,boolean,text)') is null then
    execute $definition$
      create function public.hk4_decide(p_entry uuid, p_revision integer, p_approve boolean, p_reason text default null) returns jsonb
      language sql security definer set search_path = '' as $body$
        select private.hk4_decide(p_entry, p_revision, p_approve, p_reason)
      $body$
    $definition$;
    revoke all on function public.hk4_decide(uuid, integer, boolean, text) from public, anon;
    grant execute on function public.hk4_decide(uuid, integer, boolean, text) to authenticated, service_role;
  end if;
end $migration$;

create function public.hk4_decide_kind(p_entry uuid, p_revision integer, p_approve boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if to_regprocedure('public.module_release_require(text,uuid)') is not null then
    perform public.module_release_require('hub-registers.pickup-return', null);
  end if;
  return private.hk4_decide_one(p_entry, p_revision, p_approve, p_reason);
end $$;

revoke all on function public.hk4_decide_kind(uuid, integer, boolean, text) from public, anon;
grant execute on function public.hk4_decide_kind(uuid, integer, boolean, text) to authenticated, service_role;
