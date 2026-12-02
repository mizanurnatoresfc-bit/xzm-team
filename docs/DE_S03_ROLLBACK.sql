-- DE-S03 rollback. Restores the two function bodies that existed before 20261130210000_data_entry_s03_performance.sql
-- (private.data_entry_target_snapshot from DE-S02 and public.att_month_sheet from HK-02) and removes everything that
-- migration added. Run as the database owner (SQL editor), in one transaction.
-- Data written by the new feature (performance rows, target weights and their log, fairness flags and decisions,
-- vehicle checks, duty-day counts, zone rules) is discarded. Nothing else is touched: Basic Targets, attendance,
-- reports, duties, pickups and the hub monthly register stay exactly as they are; every worker simply returns to the
-- weight they had before (100 % = the Basic Target, as the engine always used).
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
  ), smart as (
    -- DE-S02: a Smart Pickup hub reads its own forecast and real total (never the pickup register)
    select private.data_entry_smart_on(p_hub, p_day) as is_on
  ), own_fc as (
    select case when (select is_on from smart) then private.data_entry_forecast_calc(p_hub, p_day) end as j
  ), pickup_days as (
    select d.day, coalesce(a.parcels, b.parcels) as parcels,
           case when a.parcels is not null then a.merchants else b.merchants end as merchants,
           case when a.parcels is not null then 'approved_pickup' when b.parcels is not null then 'opening_history' end as source,
           least(coalesce(a.parcels,b.parcels,0),coalesce(cx.complex_parcels,0)) as complexity
    from generate_series(1, 7) as lookback(days)
    cross join lateral (select p_day - lookback.days as day) d
    left join lateral (
      select sum(c.parcel_count) as parcels, count(distinct c.merchant_id) as merchants from public.pickup_consolidations c
      where c.hub_id = p_hub and c.pickup_date = d.day and c.voided_at is null and not (select is_on from smart)
    ) a on true
    left join private.data_entry_seed_pickups b on b.hub_id = p_hub and b.work_date = d.day and not (select is_on from smart)
    left join private.data_entry_target_complexity cx on cx.hub_id = p_hub and cx.work_date = d.day
  ), forecast as (
    select case when (select is_on from smart) then (select (j->>'parcels')::bigint from own_fc) else round(avg(parcels))::bigint end as parcels,
           case when (select is_on from smart) then (select (j->>'samples')::bigint from own_fc) else count(parcels) end as samples,
           case when (select is_on from smart) then (select (j->>'points')::numeric from own_fc)
                when count(merchants) = count(parcels) then avg(parcels + 5 * merchants + 2 * complexity) end as points,
           case when (select is_on from smart) then (select j->'days' from own_fc)
                else jsonb_agg(jsonb_build_object('date', day, 'verified_parcels', parcels, 'merchants', merchants, 'source', source) order by day) end as days,
           (select j->>'source' from own_fc) as source, (select j->>'reason' from own_fc) as reason
    from pickup_days
  ), current_pickup as (
    -- DE-S01: a volume entered in Data Entry (Zonal Manager or Head) is used before the pickup register.
    -- DE-S02: in a Smart Pickup hub only Data Entry's own real total counts.
    select case when (select is_on from smart) then act.parcels else coalesce(own.parcels, reg.parcels) end as parcels,
           case when (select is_on from smart) then act.merchants when own.parcels is not null then own.merchants else reg.merchants end as merchants,
           case when (select is_on from smart) then (case when act.parcels is not null then 1 else 0 end)
                when own.parcels is not null then 1 else reg.observed_rows end as observed_rows
    from (select sum(parcel_count) filter (where voided_at is null) as parcels,
                 count(distinct merchant_id) filter (where voided_at is null) as merchants,
                 count(*) as observed_rows
          from public.pickup_consolidations
          where hub_id = p_hub and pickup_date = p_day and not (select is_on from smart)) reg
    left join private.data_entry_seed_pickups own
      on own.hub_id = p_hub and own.work_date = p_day and own.merchants is not null and not (select is_on from smart)
    left join private.data_entry_pickup_actuals act
      on act.hub_id = p_hub and act.work_date = p_day and (select is_on from smart)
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
    select t.member_id, t.employee_id, t.hub_id as attendance_hub, eff.working_minutes, eff.break_minutes,
           eff.initial_parcels_per_hour, eff.initial_points_per_hour,
           tm.level as member_level, ind.is_on as independent, own.source as attendance_source, own.marked_at as attendance_at,
           past.parcel_days, past.parcel_minutes, past.point_days, past.point_minutes,
           past.parcel_rate, past.point_rate, past.accuracy,
           day.attendance, coalesce(done.completed, 0) as completed, limit_cfg.maximum,
           duties.duty_detail, duties.duty_minutes, duties.assigned_duty_minutes, duties.spent_minutes, active_hubs.count as hub_count,
           case when (select is_on from smart) and (coalesce(r.custom, false) or lt.zone_id is not null) then 1.0   -- DE-S02: the Basic Target already carries the level benefit; count it once
           else coalesce((
             select dr.target_multiplier_pct / 100.0
             from public.data_entry_team_members m
             join public.data_entry_ranks dr on dr.id = m.rank_id
             where m.id = t.member_id and dr.is_active
           ), 1.0) end as rank_multiplier
    from private.data_entry_target_team(p_hub) t
    left join private.data_entry_target_rules r using (member_id)
    left join public.data_entry_team_members tm on tm.id = t.member_id
    left join private.data_entry_level_targets lt on lt.zone_id = t.zone_id and lt.level = tm.level
    -- DE-S01 Basic Target: a pinned person rule wins; otherwise the level default; otherwise the stored rule.
    cross join lateral (select
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.working_minutes else lt.working_minutes end as working_minutes,
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.break_minutes else lt.break_minutes end as break_minutes,
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.initial_parcels_per_hour else lt.initial_parcels_per_hour end as initial_parcels_per_hour,
        case when r.member_id is not null and (r.custom or lt.zone_id is null) then r.initial_points_per_hour else lt.initial_points_per_hour end as initial_points_per_hour) eff
    cross join lateral (select private.data_entry_independent_on(p_hub, p_day) as is_on) ind
    left join lateral (
      select a.state, a.source, a.marked_at from private.data_entry_attendance a
      where ind.is_on and a.hub_id = p_hub and a.work_date = p_day and a.member_id = t.member_id
        and (a.source <> 'self' or a.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, a.marked_at))
    ) own on true
    left join observed_work done on done.member_id = t.member_id and done.hub_id = p_hub
    left join private.data_entry_target_limits limit_cfg
      on limit_cfg.member_id = t.member_id and limit_cfg.hub_id = p_hub and limit_cfg.work_date = p_day
    left join private.data_entry_shift_availability evening
      on evening.hub_id = p_hub and evening.work_date = p_day and evening.member_id = t.member_id
    left join public.attendance_records ar on ar.employee_id = t.employee_id and ar.work_date = p_day
      -- DE-UI-03: a present/late/half-day record entered before the hub's office start does not count
      and (ar.status not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, ar.updated_at))
      and not ind.is_on
    left join lateral (
      select l.state from public.wf_morning_subs s join public.wf_morning_lines l on l.sub_id = s.id
      where s.hub_id = t.hub_id and s.work_date = p_day and s.status = 'submitted' and l.employee_id = t.employee_id
        and (l.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, s.submitted_at))
        and not ind.is_on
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
      where (y.state not in ('present','late','half_day') or private.data_entry_office_started(p_hub, p_day, y.marked_at))
        and not ind.is_on
    ) sm on true
    -- NEW: any submitted shift report ⇒ present (owner directive — report jomar sathe presence nishchit)
    left join lateral (
      select 1 as hit
      from private.data_entry_shift_reports r2
      where r2.member_id = t.member_id and r2.work_date = p_day and r2.submitted_at is not null
      limit 1
    ) rpt on true
    cross join lateral (
      select case when ind.is_on and own.state = 'leave' then 'leave'
                  when not ind.is_on and private.wf_leave_on(t.employee_id, p_day) is not null then 'leave'
                  when evening.state is not null then evening.state
                  when ind.is_on then coalesce(own.state, case when rpt.hit is not null then 'present' else 'pending' end)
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
               and d.work_date = p_day and d.kind <> 'extra_entry'), 0)
             + coalesce((select sum(i.minutes) from private.data_entry_duty_items i where i.member_id = t.member_id
               and i.work_date = p_day and i.status <> 'cancelled'), 0) as assigned_duty_minutes,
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
      'attendance', attendance, 'attendance_source', attendance_source, 'attendance_at', attendance_at,
      'level', member_level, 'independent', independent, 'working_minutes', effective_shift, 'break_minutes', break_minutes,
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
  ) || case when (select is_on from smart) then jsonb_build_object('smart', true, 'forecast_source', s.source, 'forecast_reason', s.reason)
            else '{}'::jsonb end
  from splits s
$function$;

create or replace function public.att_month_sheet(p_hub uuid, p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_m date := date_trunc('month', coalesce(p_month, private.wf_today()))::date; v_last date; v_dates jsonb; v_people jsonb; v_days jsonb; v_by jsonb; v_sum jsonb;
begin
  perform 1 from private.wf_hubs('hr.attendance.view', null, p_hub);
  v_last := least((v_m + interval '1 month' - interval '1 day')::date, private.wf_today());
  select coalesce(jsonb_agg(g::date order by g), '[]'::jsonb) into v_dates from generate_series(v_m, v_last, interval '1 day') g;
  select coalesce(jsonb_agg(jsonb_build_object('date', s.work_date, 'status', s.status) order by s.work_date), '[]'::jsonb) into v_days
    from public.att_day_sheets s where s.hub_id = p_hub and s.work_date between v_m and v_last;

  with ln as (
    select l.employee_id, s.work_date d, case when l.final_status = 'absent' and l.unauthorized then 'unauthorized' else l.final_status end k
      from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
     where s.hub_id = p_hub and s.status = 'submitted' and s.work_date between v_m and v_last
  ), ppl as (
    select distinct e.id, e.employee_code::text code, e.full_name, coalesce(nullif(po.name_bn, ''), po.name) pname, coalesce(po.sort_order, 999) psort
      from public.employees e left join public.positions po on po.id = e.position_id
     where (e.hub_id = p_hub and e.archived_at is null and e.status = 'active' and (e.joining_date is null or e.joining_date <= v_last))
        or e.id in (select employee_id from ln)
  )
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', p.id, 'code', p.code, 'name', p.full_name, 'position', p.pname,
           'cells', (select jsonb_agg(coalesce(case when c.k in ('present', 'late', 'half_day') then 'P' when c.k in ('absent', 'unauthorized') then 'A'
                                                    when c.k in ('unchecked', 'pending_leave') then 'U' when c.k is not null then 'O' end, '') order by dd.d)
                       from (select (x)::text::date d from jsonb_array_elements_text(v_dates) x) dd left join ln c on c.employee_id = p.id and c.d = dd.d),
           'marks', (select jsonb_agg(coalesce(c.k, '') order by dd.d)
                       from (select (x)::text::date d from jsonb_array_elements_text(v_dates) x) dd left join ln c on c.employee_id = p.id and c.d = dd.d),
           'present', (select count(*) from ln where employee_id = p.id and k in ('present', 'late', 'half_day')),
           'absent', (select count(*) from ln where employee_id = p.id and k in ('absent', 'unauthorized')),
           'off', (select count(*) from ln where employee_id = p.id and k in ('leave', 'holiday', 'weekly_off')),
           'totals', jsonb_build_object(
             'days', (select count(*) from ln where employee_id = p.id),
             'attended', (select count(*) from ln where employee_id = p.id and k in ('present', 'late', 'half_day')),
             'present', (select count(*) from ln where employee_id = p.id and k = 'present'),
             'late', (select count(*) from ln where employee_id = p.id and k = 'late'),
             'half_day', (select count(*) from ln where employee_id = p.id and k = 'half_day'),
             'absent', (select count(*) from ln where employee_id = p.id and k = 'absent'),
             'unauthorized', (select count(*) from ln where employee_id = p.id and k = 'unauthorized'),
             'leave', (select count(*) from ln where employee_id = p.id and k = 'leave'),
             'holiday', (select count(*) from ln where employee_id = p.id and k = 'holiday'),
             'weekly_off', (select count(*) from ln where employee_id = p.id and k = 'weekly_off'),
             'unchecked', (select count(*) from ln where employee_id = p.id and k in ('unchecked', 'pending_leave'))))
         order by p.psort, p.full_name), '[]'::jsonb) into v_people from ppl p;

  with ln as (
    select s.work_date d, case when l.final_status = 'absent' and l.unauthorized then 'unauthorized' else l.final_status end k
      from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
     where s.hub_id = p_hub and s.status = 'submitted' and s.work_date between v_m and v_last
  )
  select coalesce(jsonb_agg(c.j order by c.d), '[]'::jsonb) into v_by from (
    select dd.d, jsonb_build_object('date', dd.d, 'status', (select s.status from public.att_day_sheets s where s.hub_id = p_hub and s.work_date = dd.d),
           'present', count(ln.k) filter (where ln.k = 'present'), 'late', count(ln.k) filter (where ln.k = 'late'), 'half_day', count(ln.k) filter (where ln.k = 'half_day'),
           'absent', count(ln.k) filter (where ln.k = 'absent'), 'unauthorized', count(ln.k) filter (where ln.k = 'unauthorized'),
           'off', count(ln.k) filter (where ln.k in ('leave', 'holiday', 'weekly_off'))) as j
      from (select (x)::text::date d from jsonb_array_elements_text(v_dates) x) dd left join ln on ln.d = dd.d group by dd.d) c;

  with ln as (
    select case when l.final_status = 'absent' and l.unauthorized then 'unauthorized' else l.final_status end k
      from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
     where s.hub_id = p_hub and s.status = 'submitted' and s.work_date between v_m and v_last
  )
  select jsonb_build_object('lines', count(*), 'present', count(*) filter (where k = 'present'), 'late', count(*) filter (where k = 'late'),
           'half_day', count(*) filter (where k = 'half_day'), 'absent', count(*) filter (where k = 'absent'), 'unauthorized', count(*) filter (where k = 'unauthorized'),
           'leave', count(*) filter (where k = 'leave'), 'holiday', count(*) filter (where k = 'holiday'), 'weekly_off', count(*) filter (where k = 'weekly_off'),
           'unchecked', count(*) filter (where k in ('unchecked', 'pending_leave'))) into v_sum from ln;

  return jsonb_build_object('hub', jsonb_build_object('id', p_hub, 'name', private.hub_name(p_hub)), 'month', v_m, 'today', private.wf_today(),
    'dates', v_dates, 'days', v_days, 'people', v_people, 'by_date', v_by, 'summary', v_sum);
end $$;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'data-entry-performance';
  end if;
end $cron$;

drop table if exists private.data_entry_duty_days, private.data_entry_duty_checks, private.data_entry_fairness_flags,
  private.data_entry_target_weight_log, private.data_entry_target_weights, private.data_entry_daily_performance,
  private.data_entry_perf_factor_rules, private.data_entry_perf_settings;

drop function if exists public.data_entry_perf_settings_get(uuid), public.data_entry_perf_settings_save(uuid, jsonb),
  public.data_entry_perf_refresh(uuid, date), public.data_entry_perf_overview(uuid, integer),
  public.data_entry_fairness_decide(uuid, text, text, integer), public.data_entry_duty_check(uuid, date, uuid, text, boolean, text),
  public.data_entry_perf_mine(integer);
drop function if exists private.data_entry_perf_tick(), private.data_entry_perf_needs(uuid, date), private.data_entry_perf_compute(uuid, date),
  private.data_entry_weight_chain(uuid, date), private.data_entry_duty_count(uuid, date, date), private.data_entry_duty_day_sync(uuid, date),
  private.data_entry_perf_member(uuid, date, uuid, jsonb, jsonb, bigint, boolean), private.data_entry_fairness_scan(uuid, date, jsonb),
  private.data_entry_scan_rows(uuid, date, jsonb), private.data_entry_assigned_basis(uuid, date, jsonb), private.data_entry_shift_closed(uuid, date),
  private.data_entry_perf_put(jsonb, jsonb, text, text, numeric, text, text), private.data_entry_perf_judge(numeric, numeric, numeric),
  private.data_entry_target_weight(uuid, date), private.data_entry_perf_rules_for(uuid), private.data_entry_perf_on(uuid, date), private.data_entry_perf_cfg(uuid),
  private.data_entry_perf_factors(), private.data_entry_log_append_only();
commit;
