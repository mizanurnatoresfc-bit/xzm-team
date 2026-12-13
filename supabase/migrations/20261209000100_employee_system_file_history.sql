-- The system workbook is derived from append-only action history. Company-format
-- downloads never insert into this history, and the format's current version is irrelevant here.
create or replace function public.hr_system_file_history(p_from date, p_to date, p_zone uuid default null, p_hub uuid default null)
returns table (
  id uuid, action text, employee_name text, employee_code text,
  from_hub text, to_hub text, from_status text, to_status text,
  effective_date date, reason text, completed_by text, completed_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.has_permission_anywhere('hr.request.approve') then
    raise exception 'Employee system files require employee approval access.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Invalid employee history date range.' using errcode = '22023';
  end if;

  return query
  with bounds as (
    select p_from::timestamp at time zone 'Asia/Dhaka' as start_at,
           (p_to + 1)::timestamp at time zone 'Asia/Dhaka' as end_at
  ), events as (
    select s.id,
           case when s.to_status <> 'active' then 'inactive'
                when s.from_status is null or s.from_status = 'applicant' then 'add_new'
                else 'active' end as action,
           s.employee_id, coalesce(a.zone_id, e.zone_id) as origin_zone,
           coalesce(a.hub_id, e.hub_id) as origin_hub, null::uuid as destination_zone, null::uuid as destination_hub,
           s.from_status, s.to_status, s.effective_date, s.reason, s.created_by, s.created_at
      from public.employee_status_history s
      join public.employees e on e.id = s.employee_id
      cross join bounds b
      left join lateral (
        select a.zone_id, a.hub_id
          from public.employee_assignments a
         where a.employee_id = s.employee_id and a.created_at <= s.created_at
           and a.effective_from <= s.effective_date
         order by a.created_at desc, a.effective_from desc, (a.change_type = 'exit') desc, a.id desc limit 1
      ) a on true
     where s.to_status in ('active', 'inactive', 'resigned', 'terminated')
       and s.from_status is distinct from s.to_status
       and s.created_at >= b.start_at and s.created_at < b.end_at
    union all
    select a.id, 'transfer', a.employee_id, previous.zone_id, previous.hub_id, a.zone_id, a.hub_id,
           null, null, a.effective_from, a.reason, a.created_by, a.created_at
      from public.employee_assignments a
      cross join bounds b
      left join lateral (
        select prior.zone_id, prior.hub_id
          from public.employee_assignments prior
         where prior.employee_id = a.employee_id and prior.id <> a.id and prior.created_at <= a.created_at
           and prior.effective_to is not null and prior.effective_from <= a.effective_from
         order by prior.effective_from desc, prior.created_at desc, prior.id desc limit 1
      ) previous on true
     where a.change_type = 'transfer' and previous.hub_id is distinct from a.hub_id
       and a.created_at >= b.start_at and a.created_at < b.end_at
  )
  select v.id, v.action, e.full_name, e.employee_code::text, h1.name, h2.name,
         v.from_status, v.to_status, v.effective_date, v.reason, actor.full_name, v.created_at
    from events v
    join public.employees e on e.id = v.employee_id
    left join public.hubs h1 on h1.id = v.origin_hub
    left join public.hubs h2 on h2.id = v.destination_hub
    left join public.profiles actor on actor.id = v.created_by
   where private.can_see_employee_profile(e.id)
     and (
       (
         (p_zone is null or v.origin_zone = p_zone) and (p_hub is null or v.origin_hub = p_hub)
         and private.has_permission('hr.request.approve', v.origin_zone, v.origin_hub)
       ) or (
         v.destination_hub is not null
         and (p_zone is null or v.destination_zone = p_zone) and (p_hub is null or v.destination_hub = p_hub)
         and private.has_permission('hr.request.approve', v.destination_zone, v.destination_hub)
       )
     )
   order by v.created_at desc, v.id desc;
end $$;

revoke all on function public.hr_system_file_history(date, date, uuid, uuid) from public, anon;
grant execute on function public.hr_system_file_history(date, date, uuid, uuid) to authenticated;
