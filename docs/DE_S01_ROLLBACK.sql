-- DE-S01 rollback. Restores the bodies that existed before 20261130120000_data_entry_s01_independent_operations.sql
-- and removes everything that migration added. Run as the database owner (SQL editor), in one transaction.
-- Data written by the new feature (own attendance, shift records, level targets, second Heads) is discarded;
-- nothing else is touched. Hubs keep working on the general attendance register exactly as before.
begin;

create or replace function private.data_entry_target_snapshot(p_hub uuid, p_day date)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  with mode as (
    select coalesce(
      (select distribution_mode from private.data_entry_target_hubs where hub_id = p_hub),
      'smart'
    ) as distribution_mode
  ), pickup_days as (
    select d.day, coalesce(a.parcels, b.parcels) as parcels,
           case when a.parcels is not null then a.merchants else b.merchants end as merchants,
           case when a.parcels is not null then 'approved_pickup' when b.parcels is not null then 'opening_history' end as source,
           least(coalesce(a.parcels,b.parcels,0),coalesce(cx.complex_parcels,0)) as complexity
    from generate_series(1, 7) as lookback(days)
    cross join lateral (select p_day - lookback.days as day) d
    left join lateral (
      select sum(c.parcel_count) as parcels, count(distinct c.merchant_id) as merchants from public.pickup_consolidations c
      where c.hub_id = p_hub and c.pickup_date = d.day and c.voided_at is null
    ) a on true
    left join private.data_entry_seed_pickups b on b.hub_id = p_hub and b.work_date = d.day
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = d.day
  ), forecast as (
    select round(avg(parcels))::bigint as parcels, count(parcels) as samples,
           case when count(merchants) = count(parcels) then avg(parcels + 5 * merchants + 2 * complexity) end as points,
           jsonb_agg(jsonb_build_object('date', day, 'verified_parcels', parcels, 'merchants', merchants, 'source', source) order by day) as days
    from pickup_days
  ), current_pickup as (
    select sum(parcel_count) filter (where voided_at is null) as parcels,
           count(distinct merchant_id) filter (where voided_at is null) as merchants,
           count(*) as observed_rows
    from public.pickup_consolidations
    where hub_id = p_hub and pickup_date = p_day
  ), observed_work as (
    select member_id, hub_id,
           greatest(coalesce(max(correct) filter (where source = 0), 0), coalesce((array_agg(correct order by source desc) filter (where source > 0))[1], 0)) as completed,
           greatest(coalesce(max(entry_minutes) filter (where source = 0), 0), coalesce((array_agg(entry_minutes order by source desc) filter (where source > 0 and entry_minutes is not null))[1], 0)) as elapsed
    from (
      select o.member_id, o.hub_id, o.correct, o.entry_minutes, 0 as source
      from private.data_entry_target_observations o where o.work_date = p_day
      union all
      select r.member_id, r.hub_id, r.correct, r.entry_minutes, r.slot
      from private.data_entry_shift_reports r where r.work_date = p_day and r.reviewed_at is not null
    ) work
    group by member_id, hub_id
  ), rates as (
    select t.member_id, t.employee_id, t.hub_id as attendance_hub, r.working_minutes, r.break_minutes,
           r.initial_parcels_per_hour, r.initial_points_per_hour,
           past.parcel_days, past.parcel_minutes, past.point_days, past.point_minutes,
           past.parcel_rate, past.point_rate, past.accuracy,
           day.attendance, coalesce(done.completed, 0) as completed, limit_cfg.maximum,
           duties.duty_detail, duties.duty_minutes, duties.assigned_duty_minutes, duties.spent_minutes, active_hubs.count as hub_count,
           coalesce((
             select dr.target_multiplier_pct / 100.0
             from public.data_entry_team_members m
             join public.data_entry_ranks dr on dr.id = m.rank_id
             where m.id = t.member_id and dr.is_active
           ), 1.0) as rank_multiplier
    from private.data_entry_target_team(p_hub) t
    left join private.data_entry_target_rules r using (member_id)
    left join observed_work done on done.member_id = t.member_id and done.hub_id = p_hub
    left join private.data_entry_target_limits limit_cfg
      on limit_cfg.member_id = t.member_id and limit_cfg.hub_id = p_hub and limit_cfg.work_date = p_day
    left join private.data_entry_shift_availability evening
      on evening.hub_id = p_hub and evening.work_date = p_day and evening.member_id = t.member_id
    left join public.attendance_records ar on ar.employee_id = t.employee_id and ar.work_date = p_day
      -- DE-UI-03: a present/late/half-day record entered before the hub's office start does not count
      and (ar.status not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, ar.updated_at))
    left join lateral (
      select l.state from public.wf_morning_subs s join public.wf_morning_lines l on l.sub_id = s.id
      where s.hub_id = t.hub_id and s.work_date = p_day and s.status = 'submitted' and l.employee_id = t.employee_id
        and (l.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, s.submitted_at))
    ) am on true
    -- Online self-mark counts without manager approval while it is waiting. A mark the manager
    -- turned down never counts, and an approved mark counts as the manager decided it
    -- (decided_as), not as the staff member first tapped (kind).
    left join lateral (
      select y.state from (
        select case when x.status = 'approved' then coalesce(x.decided_as, x.kind) else x.kind end as state, x.marked_at
        from public.attendance_self_marks x
        where x.employee_id = t.employee_id and x.work_date = p_day and x.status <> 'rejected'
        order by x.marked_at desc limit 1) y
      where y.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, y.marked_at)
    ) sm on true
    -- NEW: any submitted shift report ⇒ present (owner directive — report jomar sathe presence nishchit)
    left join lateral (
      select 1 as hit
      from private.data_entry_shift_reports r2
      where r2.member_id = t.member_id and r2.work_date = p_day and r2.submitted_at is not null
      limit 1
    ) rpt on true
    cross join lateral (
      select case when private.wf_leave_on(t.employee_id, p_day) is not null then 'leave'
                  when evening.state is not null then evening.state
                  when am.state is not null and am.state <> 'unknown' then am.state
                  when ar.status is not null then ar.status   -- the register is a manager decision: it beats unapproved evidence
                  when sm.state is not null then sm.state
                  when rpt.hit is not null then 'present'
                  else 'pending' end as attendance
    ) day
    cross join lateral (
      select count(*) as count
      from private.data_entry_target_hubs cfg
      join public.hubs h on h.id = cfg.hub_id and h.zone_id = t.zone_id and h.status = 'active' and h.archived_at is null
      join public.data_entry_team_members m on m.id = t.member_id
      where cfg.enabled and (m.primary_hub_id = cfg.hub_id or exists (
        select 1 from public.data_entry_hub_assignments a where a.team_member_id = m.id and a.hub_id = cfg.hub_id and a.is_active))
    ) active_hubs
    cross join lateral (
      select coalesce(sum(senior_minutes::bigint + loading_minutes + big_parcel_minutes + training_minutes + other_minutes), 0) as duty_minutes,
             coalesce((select sum(ow.elapsed) from observed_work ow where ow.member_id = t.member_id), 0) as spent_minutes,
             coalesce((select sum(d.minutes) from private.data_entry_extra_duties d where d.member_id = t.member_id
               and d.work_date = p_day and d.kind <> 'extra_entry'), 0) as assigned_duty_minutes,
             jsonb_build_object('senior', coalesce(sum(senior_minutes), 0), 'loading', coalesce(sum(loading_minutes), 0),
               'big_parcel', coalesce(sum(big_parcel_minutes), 0), 'training', coalesce(sum(training_minutes), 0),
               'other', coalesce(sum(other_minutes), 0)) as duty_detail
      from private.data_entry_target_observations o where o.member_id = t.member_id and o.work_date = p_day
    ) duties
    cross join lateral (
      select count(distinct work_date) as parcel_days, coalesce(sum(entry_minutes), 0) as parcel_minutes,
             count(distinct work_date) filter (where merchants is not null) as point_days,
             coalesce(sum(entry_minutes) filter (where merchants is not null), 0) as point_minutes,
             round(60 * sum(correct)::numeric / nullif(sum(entry_minutes), 0), 4) as parcel_rate,
             round(60 * sum((attempted + 5 * merchants + 2 * coalesce(complex,0)) * correct::numeric / nullif(attempted, 0))
                / nullif(sum(entry_minutes) filter (where merchants is not null), 0), 4) as point_rate,
             round(100 * sum(correct)::numeric / nullif(sum(attempted), 0), 2) as accuracy
      from private.data_entry_target_observations o
      where o.member_id = t.member_id and o.work_date between p_day - 28 and p_day - 1 and o.entry_minutes > 0
    ) past
  ), timings as (
    select *,
      case when attendance = 'half_day' then floor(working_minutes / 2.0) else working_minutes end as effective_shift,
      case when parcel_days >= 3 and parcel_minutes >= 180 then parcel_rate else initial_parcels_per_hour end as applied_parcel_rate,
      case when point_days >= 3 and point_minutes >= 180 then point_rate else initial_points_per_hour end as applied_point_rate
    from rates
  ), capacity as (
    select *,
      -- Confirmed minutes: only attendance that is present, late or half day. They drive the ACTUAL split.
      case when attendance in ('present','late','half_day') and effective_shift is not null then
        greatest(0, effective_shift - break_minutes - duty_minutes - assigned_duty_minutes) else 0 end as entry_minutes,
      -- DE-02: planned minutes also count a worker whose attendance is not recorded yet ('pending'). The FORECAST
      -- plan expects them to work; only absent, leave and off days (holiday, weekly off) are left out. Without this
      -- every worker is 0 until the first attendance evidence arrives and the whole hub shows a zero target.
      case when attendance in ('present','late','half_day','pending') and effective_shift is not null then
        greatest(0, effective_shift - break_minutes - duty_minutes - assigned_duty_minutes) else 0 end as planned_minutes
    from timings
  ), weights as (
    select c.*,
      least(coalesce((planned_minutes / nullif(hub_count, 0))
        * case when f.points is not null then applied_point_rate else applied_parcel_rate end / 60, 0),
        maximum * coalesce(f.points / nullif(f.parcels,0), 1)) as forecast_capacity,
      least(coalesce((greatest(0, entry_minutes - spent_minutes) / nullif(hub_count, 0)) * applied_point_rate / 60, 0),
        greatest(0, maximum - completed) * (cp.parcels + 5 * cp.merchants + 2 * least(cp.parcels,coalesce(cx.complex_parcels,0))) / nullif(cp.parcels,0))
            as capped_actual_capacity,
      coalesce((greatest(0, entry_minutes - spent_minutes) / nullif(hub_count, 0)) * applied_point_rate / 60, 0) as raw_actual_capacity
    from capacity c cross join forecast f cross join current_pickup cp
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = p_day
  ), sums as (
    select coalesce((select sum(completed) from weights), 0) as active_completed,
      coalesce((select sum(o.completed) from observed_work o where o.hub_id = p_hub), 0) as completed,
      coalesce((select count(*) from weights where forecast_capacity > 0), 0) as eligible_count
  ), actual as (
    select case when cp.observed_rows > 0 then coalesce(cp.parcels, 0) end as parcels, cp.merchants,
      least(coalesce(cp.parcels, 0), coalesce(cx.complex_parcels, 0)) as complex,
      cx.complex_parcels is not null as complexity_known,
      sums.completed, sums.active_completed
    from current_pickup cp cross join sums
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = p_day
  ), supply as (
    select a.*, greatest(0, a.parcels - a.completed) as outstanding,
      a.parcels + 5 * a.merchants + 2 * a.complex as points from actual a
  ), fair as (
    select case when s.eligible_count > 0 then coalesce(f.parcels, 0)::numeric / s.eligible_count end as fair_share_parcels
    from sums s cross join forecast f
  ), splits as (
    select f.*, s.parcels as actual_parcels, s.merchants, s.complex, s.complexity_known,
      s.completed, s.active_completed, s.points as actual_points, s.outstanding,
      m.distribution_mode,
      -- Equal mode: every eligible worker weighs 1, so the work-unit total must be the number of eligible
      -- workers (not hub Work Points). Otherwise assignable = parcels * N / points, which is almost nothing.
      private.data_entry_target_split(coalesce(f.parcels, 0),
        case m.distribution_mode when 'equal' then (select count(*) from weights where forecast_capacity > 0)
          else coalesce(f.points, f.parcels, 0) end, coalesce((
        select jsonb_agg(jsonb_build_object('member', member_id, 'capacity',
          case m.distribution_mode when 'equal' then case when forecast_capacity > 0 then 1 else 0 end
          else forecast_capacity * rank_multiplier end
        )) from weights), '[]'::jsonb)) as plan,
      private.data_entry_target_split(s.outstanding,
        case m.distribution_mode when 'equal'
          then (select count(*) from weights where (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) > 0)
          else s.points * s.outstanding / nullif(s.parcels, 0) end, coalesce((
        select jsonb_agg(jsonb_build_object('member', member_id, 'capacity',
          case m.distribution_mode when 'equal'
            then case when (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) > 0 then 1 else 0 end
          else (case when maximum is null then raw_actual_capacity else capped_actual_capacity end) * rank_multiplier end
        )) from weights), '[]'::jsonb)) as actual
    from forecast f cross join supply s cross join mode m
  )
  select jsonb_build_object(
    'rule', 'smart_or_equal_v2', 'forecast_days', s.days, 'forecast_sample_days', s.samples, 'forecast_pickups', s.parcels,
    'forecast_work_points', s.points,
    'actual_pickups', s.actual_parcels, 'actual_merchants', s.merchants,
    'complex_parcels', case when s.complexity_known then s.complex end,
    'actual_work_points', case when s.actual_parcels is not null then s.actual_points end, 'verified_completed', s.completed,
    'completed_outside_roster', s.completed - s.active_completed,
    'distribution_mode', s.distribution_mode,
    'fair_equal_share_parcels', round((select fair_share_parcels from fair), 4),
    'forecast_summary', s.plan - 'workers',
    'actual_summary', case when s.actual_parcels is not null then s.actual - 'workers' end,
    'workers', coalesce((select jsonb_object_agg(w.member_id::text, jsonb_build_object(
      'attendance', attendance, 'working_minutes', effective_shift, 'break_minutes', break_minutes,
      'duty_minutes', duty_minutes + assigned_duty_minutes, 'assigned_duty_minutes', assigned_duty_minutes, 'daily_limit', maximum, 'duty_detail', duty_detail, 'entry_minutes', entry_minutes,
      'planned_minutes', planned_minutes, 'attendance_confirmed', attendance in ('present','late','half_day'),
      'forecast_hub_minutes', planned_minutes / nullif(hub_count, 0),
      'remaining_hub_minutes', greatest(0, entry_minutes - spent_minutes) / nullif(hub_count, 0),
      'worked_minutes', spent_minutes, 'hub_count', hub_count, 'prior_accuracy_pct', accuracy,
      'parcel_sample_days', parcel_days, 'parcel_sample_minutes', parcel_minutes,
      'point_sample_days', point_days, 'point_sample_minutes', point_minutes,
      'parcel_rate', applied_parcel_rate, 'point_rate', applied_point_rate,
      'parcel_rate_source', case when parcel_days >= 3 and parcel_minutes >= 180 then 'verified' when initial_parcels_per_hour is not null then 'approved_initial' else 'missing' end,
      'point_rate_source', case when point_days >= 3 and point_minutes >= 180 then 'verified' when initial_points_per_hour is not null then 'approved_initial' else 'missing' end,
      'rank_multiplier_pct', round(rank_multiplier * 100, 2),
      'effective_forecast_capacity', round(forecast_capacity * rank_multiplier, 4),
      'distribution_mode', s.distribution_mode,
      'under_assigned',
        case when (select fair_share_parcels from fair) is not null
                  and ((s.plan->'workers')->w.member_id::text->'parcels')::numeric
                      < (select fair_share_parcels from fair) - 1
             then true else false end,
      'protected_from_negative_eval',
        case when ((select fair_share_parcels from fair) is not null
                   and ((s.plan->'workers')->w.member_id::text->'parcels')::numeric
                       < (select fair_share_parcels from fair) - 1)
                 or (s.actual_parcels is not null
                     and ((s.actual->'workers')->w.member_id::text->'parcels')::numeric > 0
                     and w.completed >= ((s.actual->'workers')->w.member_id::text->'parcels')::numeric)
             then true else false end,
      'forecast', case when s.parcels is not null then (s.plan->'workers')->w.member_id::text end,
      'actual_remaining', case when s.actual_parcels is not null then (s.actual->'workers')->w.member_id::text end,
      'completed', w.completed
    )) from weights w), '{}'::jsonb)
  ) from splits s
$function$;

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


create or replace function public.data_entry_shift_mine()
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (
    select m.id as member_id,e.id as employee_id from public.employees e
    left join public.data_entry_team_members m on m.employee_id=e.id and m.is_active and m.zone_id=e.zone_id
    join public.profiles p on p.id=e.profile_id and p.status='active'
    where e.profile_id=auth.uid() and e.status='active' and e.archived_at is null
  ), my_hubs as (
    select m.primary_hub_id as hub_id, me.member_id from me join public.data_entry_team_members m on m.id=me.member_id
    union
    select a.hub_id,me.member_id from me join public.data_entry_hub_assignments a on a.team_member_id=me.member_id and a.is_active
  ), own as (
    select h.id,coalesce(h.name_bn,h.name) as name, w.day,
      private.data_entry_shift_ready(h.id,private.data_entry_shift_now()) as running,
      private.data_entry_target_snapshot(h.id,w.day)->'workers'->mine.member_id::text->>'attendance' as attendance,
      (select max(s.attempted) from private.data_entry_shift_reports s where s.hub_id=h.id and s.work_date=w.day and s.member_id=mine.member_id) as last_attempted,
      (select max(s.entry_minutes) from private.data_entry_shift_reports s where s.hub_id=h.id and s.work_date=w.day and s.member_id=mine.member_id) as last_minutes,
      prompts.due_slots[1] as next_slot, coalesce(prompts.due_slots,'{}'::integer[]) as due_slots,
      (select coalesce(jsonb_agg(jsonb_build_object('id',t.member_id,'name',coalesce(e.full_name_bn,e.full_name)) order by e.full_name,t.member_id), '[]'::jsonb)
        from private.data_entry_target_team(h.id) t join public.employees e on e.id=t.employee_id where t.member_id<>mine.member_id) as colleagues,
      private.data_entry_head_payload(h.id,w.day,mine.member_id)->'duties' as duties
    from my_hubs mine join public.hubs h on h.id=mine.hub_id cross join lateral private.data_entry_shift_window(h.id,private.data_entry_shift_now()) w
    cross join lateral (
      select array_agg(s order by s) as due_slots from generate_series(1,3) s
      where private.data_entry_report_due(h.id,w.day,s,private.data_entry_shift_now())
        and not exists (select 1 from private.data_entry_shift_reports r
          where r.hub_id=h.id and r.work_date=w.day and r.member_id=mine.member_id and r.slot=s)
    ) prompts
    where private.data_entry_my_member(h.id)=mine.member_id
  )
  select jsonb_build_object('hubs',coalesce((select jsonb_agg(to_jsonb(own) order by name,id) from own),'[]'::jsonb),
    'heads',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'name',coalesce(h.name_bn,h.name)) order by h.name,h.id)
      from me join private.data_entry_heads d on d.employee_id=me.employee_id and d.active
      join public.hubs h on h.id=d.hub_id where private.data_entry_owner_or_head(h.id,'read')), '[]'::jsonb))
$$;

create or replace function public.data_entry_shift_control(p_hub uuid, p_day date default null::date)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  owner boolean := private.data_entry_is_zone_owner(p_hub);
  shift_info record;
  day date;
  snapshot jsonb;
  result jsonb;
begin
  if not private.data_entry_owner_or_head(p_hub,'read') then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into shift_info from private.data_entry_shift_window(p_hub,private.data_entry_shift_now());
  day := coalesce(p_day,shift_info.day);
  if day not between private.wf_today()-90 and private.wf_today() then
    raise exception 'Date is outside the report window' using errcode = '22023';
  end if;
  -- Always live: cached runs are only for audit; attendance evidence can land
  -- any second (self-mark, report submit, evening change) and must show up now.
  snapshot := private.data_entry_target_snapshot(p_hub, day);
  result := private.data_entry_head_payload(p_hub,day);
  if not private.data_entry_owner_or_head(p_hub,'reports') then result := result-'reports'; end if;
  if not private.data_entry_owner_or_head(p_hub,'duties') then result := result-'duties'; end if;
  result := result || jsonb_build_object(
    'day',day,'operating_day',shift_info.day,'elapsed',shift_info.elapsed,
    'running',private.data_entry_shift_ready(p_hub,private.data_entry_shift_now()),'is_owner',owner,
    'can_review',private.data_entry_owner_or_head(p_hub,'reports'), 'can_assign',private.data_entry_owner_or_head(p_hub,'duties'),
    'team',coalesce((select jsonb_agg(jsonb_build_object('id',t.member_id,'name',coalesce(e.full_name_bn,e.full_name),
      'attendance', snapshot->'workers'->t.member_id::text->>'attendance',
      'expected', snapshot->'workers'->t.member_id::text->'forecast'->'parcels',
      'remaining', snapshot->'workers'->t.member_id::text->'actual_remaining'->'parcels',
      'completed',snapshot->'workers'->t.member_id::text->'completed',
      'limit',snapshot->'workers'->t.member_id::text->'daily_limit') order by e.full_name,t.member_id)
      from private.data_entry_target_team(p_hub) t join public.employees e on e.id=t.employee_id), '[]'::jsonb),
    'forecast',snapshot->'forecast_pickups','actual',snapshot->'actual_pickups',
    'unassigned',snapshot->'actual_summary'->'unassigned'
  );
  if not owner then return result; end if;
  return result || jsonb_build_object(
    'schedule',jsonb_build_object('start_time',coalesce((select start_time from private.data_entry_shift_settings where hub_id=p_hub),'18:00'::time),
      'open_minutes',shift_info.open_minutes,'first_minute',shift_info.checkpoints[1],'second_minute',shift_info.checkpoints[2],
      'third_minute',shift_info.checkpoints[3],'pickup_only',shift_info.pickup_only),
    'head',(select to_jsonb(h)-'approved_by'-'hub_id' from private.data_entry_heads h where h.hub_id=p_hub and h.active),
    'head_choices',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',coalesce(e.full_name_bn,e.full_name)) order by e.full_name,e.id)
       from public.employees e join public.hubs h on h.id=p_hub and h.zone_id=e.zone_id
       where private.data_entry_head_eligible(p_hub,e.id)), '[]'::jsonb),
    'opening',coalesce((select jsonb_agg(jsonb_build_object('date',shift_info.day-g.d,'parcels',s.parcels,'merchants',s.merchants)
       order by g.d desc) from generate_series(1,7) g(d) left join private.data_entry_seed_pickups s
       on s.hub_id=p_hub and s.work_date=shift_info.day-g.d), '[]'::jsonb),
    'updates',coalesce((select jsonb_agg(to_jsonb(item) order by item.submitted_at desc) from (
      select u.id,u.kind,u.note,u.submitted_at,u.read_at,coalesce(author.full_name_bn,author.full_name) as reporter,
        coalesce(subject.full_name_bn,subject.full_name) as subject
      from private.data_entry_peer_updates u
      join public.data_entry_team_members am on am.id=u.reporter_id join public.employees author on author.id=am.employee_id
      join public.data_entry_team_members sm on sm.id=u.subject_id join public.employees subject on subject.id=sm.employee_id
      where u.hub_id=p_hub and u.work_date=day order by u.submitted_at desc,u.id limit 200) item), '[]'::jsonb),
    'performance',coalesce((select jsonb_agg(to_jsonb(item) order by item.accuracy desc nulls last,item.name,item.member_id) from (
      select t.member_id,coalesce(e.full_name_bn,e.full_name) as name, work.correct, work.attempted, work.merchants,
        case when work.attempted>=20 then round(100*work.correct::numeric/work.attempted,2) end as accuracy,
        work.senior_minutes+tasks.senior as senior_minutes,work.training_minutes+tasks.training as training_minutes,
        tasks.approved as verified_duties,tasks.loading,tasks.big_parcel,tasks.assist,tasks.extra_entry,
        n.verified_reports,p.reference_count,p.reporting_note,p.collaboration_note,p.contribution_note
      from private.data_entry_target_team(p_hub) t join public.employees e on e.id=t.employee_id
      left join private.data_entry_performance_profile p on p.member_id=t.member_id
      cross join lateral (select coalesce(sum(o.correct),0) as correct,coalesce(sum(o.attempted),0) as attempted,
        sum(o.merchants) as merchants,coalesce(sum(o.senior_minutes),0) as senior_minutes,
        coalesce(sum(o.training_minutes),0) as training_minutes
        from private.data_entry_target_observations o where o.member_id=t.member_id and o.hub_id=p_hub and o.work_date between day-6 and day) work
      cross join lateral (select count(*) as approved,
        coalesce(sum(d.minutes) filter (where d.kind='senior'),0) as senior,
        coalesce(sum(d.minutes) filter (where d.kind='training'),0) as training,
        count(*) filter (where d.kind='loading') as loading,count(*) filter (where d.kind='big_parcel') as big_parcel,
        count(*) filter (where d.kind='assist') as assist,count(*) filter (where d.kind='extra_entry') as extra_entry
        from private.data_entry_extra_duties d where d.member_id=t.member_id and d.hub_id=p_hub
            and d.approved_at is not null and d.work_date between day-6 and day) tasks
      cross join lateral (select count(*) as verified_reports from private.data_entry_shift_reports r
        where r.member_id=t.member_id and r.hub_id=p_hub and r.reviewed_at is not null and r.work_date between day-6 and day) n
    ) item), '[]'::jsonb)
  );
end $function$;

create or replace function private.data_entry_head_payload(p_hub uuid,p_day date,p_self uuid default null)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'reports', coalesce((select jsonb_agg(jsonb_build_object('member_id',r.member_id,'name',coalesce(e.full_name_bn,e.full_name),
      'slot',r.slot,'attempted',r.attempted,'merchants',r.merchants,'entry_minutes',r.entry_minutes,'note',r.note,
      'submitted_at',r.submitted_at,'correct',r.correct,'reviewed_at',r.reviewed_at)
      order by r.slot,e.full_name,r.member_id)
      from private.data_entry_shift_reports r join public.data_entry_team_members m on m.id=r.member_id
      join public.employees e on e.id=m.employee_id
      where r.hub_id=p_hub and r.work_date=p_day and (p_self is null or r.member_id=p_self)), '[]'::jsonb),
    'duties', coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'member_id',d.member_id,'name',coalesce(e.full_name_bn,e.full_name),
      'kind',d.kind,'minutes',d.minutes,'note',d.note,'completed_at',d.completed_at,'approved_at',d.approved_at)
      order by d.completed_at nulls first,d.id)
      from private.data_entry_extra_duties d join public.data_entry_team_members m on m.id=d.member_id
      join public.employees e on e.id=m.employee_id
      where d.hub_id=p_hub and d.work_date=p_day and (p_self is null or d.member_id=p_self)), '[]'::jsonb)
  )
$$;

create or replace function public.data_entry_shift_timing(p_hub uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  w record;
  starts timestamp;
  standing time;
begin
  if auth.uid() is null or not (private.data_entry_owner_or_head(p_hub, 'read') or private.data_entry_my_member(p_hub) is not null) then
    raise exception 'This hub is outside your Data Entry scope' using errcode = '42501';
  end if;
  select * into w from private.data_entry_shift_window(p_hub, private.data_entry_shift_now());
  starts := private.data_entry_shift_start(p_hub, w.day);
  standing := coalesce((select c.start_time from private.data_entry_shift_settings c where c.hub_id = p_hub), '18:00'::time);
  return jsonb_build_object(
    'day', w.day, 'elapsed', w.elapsed, 'open_minutes', w.open_minutes,
    'running', private.data_entry_shift_ready(p_hub, private.data_entry_shift_now()),
    'starts_at', starts at time zone 'Asia/Dhaka', 'ends_at', (starts + w.open_minutes * interval '1 minute') at time zone 'Asia/Dhaka',
    'standing_start', to_char(standing, 'HH24:MI'),
    'office_start', (select to_char(c.office_start, 'HH24:MI') from private.data_entry_shift_settings c where c.hub_id = p_hub),
    'departure', (select to_char(d.departure_time, 'HH24:MI') from private.data_entry_shift_departures d where d.hub_id = p_hub and d.work_date = w.day),
    'next_day', w.day + 1,
    'next_departure', (select to_char(d.departure_time, 'HH24:MI') from private.data_entry_shift_departures d where d.hub_id = p_hub and d.work_date = w.day + 1),
    'checkpoints', (select jsonb_agg(jsonb_build_object('slot', s, 'minute', w.checkpoints[s],
        'at', (starts + w.checkpoints[s] * interval '1 minute') at time zone 'Asia/Dhaka') order by s) from generate_series(1,3) s));
end $$;

create or replace function public.data_entry_team_snapshot(p_zone uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_zone is null or not private.has_permission('data_entry.team.edit', p_zone, null) then
    raise exception 'Data entry team permission required' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'hubs', coalesce((select jsonb_agg(jsonb_build_object(
      'id', h.id, 'name', coalesce(h.name_bn, h.name), 'available', h.status = 'active' and h.archived_at is null
    ) order by h.name, h.id) from public.hubs h where h.zone_id = p_zone), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
      'id', m.id, 'employee_id', m.employee_id, 'name', coalesce(e.full_name_bn, e.full_name),
      'code', e.employee_code::text, 'is_active', m.is_active,
      'primary_hub_id', m.primary_hub_id, 'revision', m.revision,
      'rank_id', m.rank_id,
      'rank_number', (select r.rank_number from public.data_entry_ranks r where r.id = m.rank_id),
      'eligible', e.status = 'active' and e.archived_at is null,
      'additional_hubs', coalesce((select jsonb_agg(a.hub_id order by a.hub_id)
        from public.data_entry_hub_assignments a where a.team_member_id = m.id and a.is_active), '[]'::jsonb)
    ) order by e.full_name, m.id)
      from public.data_entry_team_members m
      join public.employees e on e.id = m.employee_id and e.zone_id = p_zone
      where m.zone_id = p_zone), '[]'::jsonb)
  );
end $$;

create or replace function private.data_entry_target_tick()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare hub record; changes integer := 0;
begin
  -- Single-instance guard: if the previous tick is still running, skip.
  -- Key 7324598471 is an arbitrary module-wide constant.
  if not pg_try_advisory_xact_lock(7324598471) then
    return 0;
  end if;

  for hub in select cfg.hub_id, w.day from private.data_entry_target_hubs cfg
    join public.hubs h on h.id = cfg.hub_id and h.status = 'active' and h.archived_at is null
    join public.zones z on z.id = h.zone_id and z.status = 'active' and z.archived_at is null
    cross join lateral private.data_entry_shift_window(cfg.hub_id, private.data_entry_shift_now()) w
    where cfg.enabled and w.elapsed between 0 and w.open_minutes-1 order by cfg.hub_id
  loop
    begin
      if private.data_entry_target_refresh(hub.hub_id, hub.day, 'schedule') then changes := changes + 1; end if;
    exception when others then
      insert into private.data_entry_refresh_failures (source, hub_id, work_date, sqlstate, message)
      values ('tick', hub.hub_id, hub.day, sqlstate, sqlerrm);
      raise warning 'Data Entry target refresh for hub % failed [%]', hub.hub_id, sqlstate;
    end;
  end loop;
  return changes;
end $function$;

drop function if exists public.data_entry_member_level_set(uuid, uuid, text, integer);
drop function if exists public.data_entry_basic_target_list(uuid);
drop function if exists public.data_entry_basic_target_save(uuid, text, text, uuid, jsonb);
drop trigger if exists data_entry_rule_custom on private.data_entry_target_rules;
drop trigger if exists data_entry_attendance_refresh on private.data_entry_attendance;
drop function if exists private.data_entry_rule_custom();
drop function if exists private.data_entry_refresh_on_attendance();
drop function if exists private.data_entry_open_shifts();
drop function if exists private.data_entry_ensure_shift(uuid, text);
drop function if exists private.data_entry_attendance_adopt(uuid, date);
drop function if exists private.data_entry_refresh_zone(uuid, text);
drop function if exists private.data_entry_can_attend(uuid, uuid, timestamptz);
drop function if exists private.data_entry_member_on_leave(uuid, uuid, date);
drop function if exists private.data_entry_member_is_leader(uuid);
drop function if exists private.data_entry_independent_on(uuid, date);
drop function if exists private.data_entry_independent(uuid);
drop table if exists private.data_entry_attendance;
drop table if exists private.data_entry_shifts;
drop table if exists private.data_entry_level_targets;
drop function if exists private.data_entry_audit_any();

-- Back to one Head per hub: keep the latest active appointment (or the latest row), drop the others.
alter table private.data_entry_heads disable trigger data_entry_no_delete;
delete from private.data_entry_heads h
where exists (select 1 from private.data_entry_heads o where o.hub_id = h.hub_id and o.employee_id <> h.employee_id
  and (o.active, o.employee_id) > (h.active, h.employee_id));
alter table private.data_entry_heads enable trigger data_entry_no_delete;
alter table private.data_entry_heads drop constraint data_entry_heads_pkey;
alter table private.data_entry_heads add primary key (hub_id);

alter table private.data_entry_target_rules drop column custom;
alter table private.data_entry_shift_settings drop column late_grace_minutes, drop column independent_attendance, drop column independent_since;
alter table public.data_entry_team_members drop column level;
commit;
