-- DE-R02 Data Entry report: the distinct-merchant count is cumulative, like entries and minutes.
--
-- Until now a worker could report 10 merchants at the first check-in and 3 at the second (only 0 <= merchants <=
-- entries was checked). The report branch of public.data_entry_shift_action now refuses a merchant count that is
-- lower than an earlier check-in's or higher than a later one's (errcode 22023). An empty merchant count is still
-- accepted and is not compared (unknown is not zero). Nothing else in the function changes: the body below is the
-- one from 20261130090000 with that single check added. One `create or replace function`; no table, column,
-- grant or data change. Rollback: docs/DE_R02_ROLLBACK.sql restores the previous body.

create or replace function public.data_entry_shift_action(p_hub uuid,p_day date,p_action text,p_values jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  self uuid := private.data_entry_my_member(p_hub);
  target uuid := (p_values->>'member_id')::uuid;
  owner boolean := private.data_entry_is_zone_owner(p_hub);
  slot_no integer := (p_values->>'slot')::integer;
  amount integer := (p_values->>'attempted')::integer;
  duration integer := (p_values->>'entry_minutes')::integer;
  verified_count integer := (p_values->>'correct')::integer;
  duty_kind text := p_values->>'kind';
  item uuid := (p_values->>'id')::uuid;
  note_value text := coalesce(btrim(p_values->>'note'),'');
  actor uuid := auth.uid();
  day_window record;
  work_report private.data_entry_shift_reports%rowtype;
  duty private.data_entry_extra_duties%rowtype;
begin
  select * into day_window from private.data_entry_shift_window(p_hub,private.data_entry_shift_now());
  if actor is null or p_day is null or p_day not between private.wf_today()-90 and private.wf_today() then
    raise exception 'Sign in and choose a valid shift date' using errcode = '42501';
  end if;

  if p_action = 'report' then
    if self is null or not private.data_entry_report_due(p_hub,p_day,slot_no,private.data_entry_shift_now())
      or exists (select 1 from private.data_entry_target_team(p_hub) t where t.member_id=self and private.wf_leave_on(t.employee_id,p_day) is not null)
    then raise exception 'Report is not open for this worker and shift' using errcode = '42501'; end if;

    perform 1 from public.data_entry_team_members where id=self for update;
    if exists (select 1 from private.data_entry_shift_reports r where r.hub_id=p_hub and r.work_date=p_day and r.member_id=self
      and ((r.slot < slot_no and (r.attempted > amount or r.entry_minutes > duration))
        or (r.slot > slot_no and (r.attempted < amount or r.entry_minutes < duration))))
    then raise exception 'Cumulative entries or minutes conflict with an adjacent report' using errcode = '22023'; end if;
    -- DE-R02: distinct merchants so far also only grows from check-in to check-in. An empty (unknown) count is not
    -- compared: unknown is not zero.
    if (p_values->>'merchants') is not null and exists (select 1 from private.data_entry_shift_reports r
      where r.hub_id=p_hub and r.work_date=p_day and r.member_id=self and r.merchants is not null
        and ((r.slot < slot_no and r.merchants > (p_values->>'merchants')::integer)
          or (r.slot > slot_no and r.merchants < (p_values->>'merchants')::integer)))
    then raise exception 'Cumulative merchants conflict with an adjacent report' using errcode = '22023'; end if;
    if slot_no = 3 and ((amount > 0 and coalesce(duration,0) <= 0) or (amount = 0 and coalesce(duration,0) <> 0)) then
      raise exception 'The final report needs actual entry minutes' using errcode = '22023';
    end if;
    insert into private.data_entry_shift_reports(hub_id,work_date,member_id,slot,attempted,merchants,entry_minutes,note)
    values (p_hub,p_day,self,slot_no,amount,(p_values->>'merchants')::integer,duration,note_value);
    return;
  end if;

  if p_action = 'peer' then
    if self is null or target is null or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target)
      or p_day <> day_window.day
    then raise exception 'Select a colleague in your own hub and shift' using errcode = '42501'; end if;
    insert into private.data_entry_peer_updates(hub_id,work_date,reporter_id,subject_id,kind,note)
    values (p_hub,p_day,self,target,duty_kind,note_value);
    return;
  end if;

  if p_action = 'complete_duty' then
    if self is null then raise exception 'Team membership is required' using errcode = '42501'; end if;
    update private.data_entry_extra_duties set completed_at=now() where id=item and hub_id=p_hub and work_date=p_day
      and member_id=self and completed_at is null;
    if not found then raise exception 'Open duty not found' using errcode = '42501'; end if;
    return;
  end if;

  if p_action = 'review' then
    if not private.data_entry_owner_or_head(p_hub,'reports') or (self is not null and self=target) then
      raise exception 'Permission to verify this report is required' using errcode = '42501';
    end if;
    perform 1 from public.data_entry_team_members where id=target for update;
    select * into work_report from private.data_entry_shift_reports where hub_id=p_hub and work_date=p_day and member_id=target and slot=slot_no for update;
    if not found or verified_count is null or verified_count not between 0 and work_report.attempted or work_report.reviewed_at is not null then
      raise exception 'Choose a pending report and enter a valid verified count' using errcode = '22023';
    end if;
    if exists (select 1 from private.data_entry_shift_reports r
      where r.hub_id=p_hub and r.work_date=p_day and r.member_id=target
        and (r.slot < slot_no and r.correct > verified_count or r.slot > slot_no and r.correct < verified_count))
    then raise exception 'Verified entry totals must remain cumulative' using errcode = '22023'; end if;

    if slot_no=3 then
      if coalesce((select sum(o.entry_minutes) from private.data_entry_target_observations o
        where o.member_id=target and o.work_date=p_day and o.hub_id<>p_hub),0)+coalesce(work_report.entry_minutes,0)>1440 then
        raise exception 'Combined verified minutes exceed one day' using errcode = '22023';
      end if;
      insert into private.data_entry_target_observations(
        member_id,hub_id,work_date,entry_minutes,attempted,correct,merchants,verified_by
      ) values (target,p_hub,p_day,coalesce(work_report.entry_minutes,0),work_report.attempted,verified_count,work_report.merchants,actor)
      on conflict (member_id,hub_id,work_date) do update set entry_minutes=excluded.entry_minutes,
        attempted=excluded.attempted,correct=excluded.correct,merchants=excluded.merchants,
        complex=case when data_entry_target_observations.complex<=excluded.attempted
                     then data_entry_target_observations.complex end,verified_by=excluded.verified_by;
    end if;
    update private.data_entry_shift_reports set correct=verified_count, reviewed_at=now(),reviewed_by=actor
    where hub_id=p_hub and work_date=p_day and member_id=target and slot=slot_no;
    perform private.data_entry_target_refresh(p_hub,day_window.day,'shift_report_verified');
    return;
  end if;

  if p_action in ('assign_duty','approve_duty') then
    if not private.data_entry_owner_or_head(p_hub,'duties') then
      raise exception 'Permission to assign duties is required' using errcode = '42501';
    end if;
    if p_action='approve_duty' then
      update private.data_entry_extra_duties set approved_at=now(), approved_by=actor where id=item and hub_id=p_hub and work_date=p_day
        and completed_at is not null and approved_at is null and (self is null or member_id<>self);
      if not found then raise exception 'Completed duty is not available for verification' using errcode = '42501'; end if;
      return;
    end if;
    perform 1 from public.data_entry_team_members where id=target for update;
    if p_day<>day_window.day or not private.data_entry_shift_ready(p_hub,private.data_entry_shift_now())
      or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target)
      or not exists (select 1 from (
          select snapshot->'workers'->target::text worker from private.data_entry_target_runs
          where hub_id=p_hub and work_date=p_day order by id desc limit 1
        ) latest where latest.worker->>'attendance' in ('present','late','half_day') and (
         (owner and coalesce((p_values->>'override')::boolean,false)) or (latest.worker->'actual_remaining'->>'parcels')::integer=0))
    then raise exception 'Choose an available worker with zero remaining quota, or use an explicit Zonal Manager exception' using errcode = '22023'; end if;
    if duration is null or duration>day_window.open_minutes-day_window.elapsed then
      raise exception 'Duty must fit within the time remaining in this shift' using errcode = '22023';
    end if;
    if coalesce((select sum(minutes) from private.data_entry_extra_duties where member_id=target and work_date=p_day and completed_at is null),0)
          + duration > day_window.open_minutes-day_window.elapsed then
      raise exception 'Open duties already use this worker''s remaining time' using errcode = '22023';
    end if;
    insert into private.data_entry_extra_duties(hub_id,member_id,work_date,kind,minutes,note,assigned_by)
    values (p_hub,target,p_day,duty_kind,duration,note_value,actor);
    perform private.data_entry_target_refresh(p_hub,p_day,'extra_duty_assigned');
    return;
  end if;

  if not owner then raise exception 'Zone manager access is required' using errcode = '42501'; end if;
  case p_action
    when 'seed_pickups' then
      if p_day not between day_window.day-7 and day_window.day-1 then
        raise exception 'Opening history accepts the seven days before the operating date' using errcode = '22023';
      end if;
      insert into private.data_entry_seed_pickups values (p_hub,p_day,(p_values->>'parcels')::integer,(p_values->>'merchants')::integer,actor)
      on conflict (hub_id,work_date) do update set parcels=excluded.parcels,merchants=excluded.merchants,approved_by=excluded.approved_by;
    when 'schedule' then
      insert into private.data_entry_shift_settings
      values (p_hub,(p_values->>'start_time')::time,(p_values->>'open_minutes')::integer,(p_values->>'first_minute')::integer,
        (p_values->>'second_minute')::integer,(p_values->>'third_minute')::integer,(p_values->>'pickup_only')::boolean)
      on conflict (hub_id) do update set start_time=excluded.start_time,open_minutes=excluded.open_minutes,
        first_minute=excluded.first_minute,second_minute=excluded.second_minute,third_minute=excluded.third_minute,pickup_only=excluded.pickup_only;
    when 'appoint_head' then
      if not private.data_entry_head_eligible(p_hub,(p_values->>'employee_id')::uuid) then
        raise exception 'Select an eligible Hub Manager or Data Entry employee' using errcode = '22023';
      end if;
      insert into private.data_entry_heads values (p_hub,(p_values->>'employee_id')::uuid,
        (p_values->>'verify_reports')::boolean,(p_values->>'assign_duties')::boolean,true,actor)
      on conflict (hub_id) do update set employee_id=excluded.employee_id, verify_reports=excluded.verify_reports,
        assign_duties=excluded.assign_duties, active=true,approved_by=excluded.approved_by;
    when 'revoke_head' then
      update private.data_entry_heads set active=false,approved_by=actor where hub_id=p_hub and active;
    when 'availability' then
      if p_day<>day_window.day or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target) then
        raise exception 'Choose a worker and the current operating date' using errcode = '22023';
      end if;
      insert into private.data_entry_shift_availability values(p_hub,p_day,target,p_values->>'state',note_value,actor)
      on conflict (hub_id,work_date,member_id) do update set state=excluded.state,note=excluded.note,approved_by=excluded.approved_by;
    when 'limit' then
      if p_day<>day_window.day or not exists (select 1 from private.data_entry_target_team(p_hub) where member_id=target) then
        raise exception 'Choose a team member and the current operating date' using errcode = '22023';
      end if;
      insert into private.data_entry_target_limits values (p_hub,p_day,target,(p_values->>'maximum')::integer,actor)
      on conflict (hub_id,work_date,member_id) do update set maximum=excluded.maximum,approved_by=excluded.approved_by;
    when 'peer_read' then
      update private.data_entry_peer_updates set read_at=now(),read_by=actor where id=item and hub_id=p_hub and read_at is null;
    else raise exception 'Unknown Data Entry action' using errcode = '22023';
  end case;
  if p_action in ('seed_pickups','limit','availability') then
    perform private.data_entry_target_refresh(p_hub,day_window.day,p_action);
  end if;
end $$;
