-- =====================================================================
-- HK-FINAL-02 — monthly pending register counts by duty roster (GitHub Issue #316, follow-up of HK-FINAL-01 / PR #317)
--
--  wf_pending_month used to count only the snapshots that happened to be written. A day where nobody on duty wrote
--  anything looked like an empty, harmless day, and a day with three of ten duty people reporting looked the same as a
--  finished one. The month report now uses the SAME roster as the day lock and the archive (private.wf_pending_roster,
--  MAIN duty only, active staff, approved leave excuses):
--
--    roster        main duty people of that day
--    on_leave      of them, on approved leave
--    due           roster - on_leave (people who owe a count)
--    reported      due people whose latest entry is not sent back (waiting or approved)
--    approved_duty due people whose latest entry is approved
--    waiting_duty  due people whose latest entry waits for review
--    returned_duty due people whose latest entry was sent back for correction
--    missing       due - reported (no entry, or the entry was sent back)
--    off_roster    latest entries that day by people who are NOT on the main roster (backup, no duty)
--    locked        the day is locked (pending_return day lock, not unlocked)
--    state         'no_roster' | 'open' | 'complete' | 'locked'
--                  an empty roster is never 'complete'; 'complete' = every due person approved and nothing waiting
--
--  The five keys the report already had (submissions, submitted_count, approvals, approved_count, returned) keep their
--  exact meaning, so old screens keep working. The result now has a row for EVERY day of the month up to today
--  (Asia/Dhaka) that has a roster, an entry or a lock — a day with a roster and no entry shows up as missing.
--  Signature, permission check and archive window are unchanged. Nothing is written. Rollback: docs/HK_FINAL_02_ROLLBACK.sql
--  Staging note: on staging public.wf_pending_month is the #226 wrapper; apply this body as private.wf_pending_month there.
-- =====================================================================

create or replace function public.wf_pending_month(p_hub uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  zone uuid;
  today date := private.wf_today();
  current_month date := date_trunc('month', today::timestamp)::date;
  first_day date := date_trunc('month', p_month::timestamp)::date;
  last_day date;
begin
  select h.zone_id into zone from public.hubs h where h.id = p_hub;
  if not found or auth.uid() is null
     or not coalesce(private.has_permission('ops.staff_daily.view', zone, p_hub), false) then
    raise exception 'You may not view this hub' using errcode = '42501';
  end if;

  if first_day is null or first_day > current_month
    or (first_day < current_month - interval '1 month'
      and not coalesce(private.has_permission('zonal.dashboard.view', zone, null), false)) then
    raise exception 'This month is outside your archive access' using errcode = '22023';
  end if;

  last_day := least(today, (first_day + interval '1 month' - interval '1 day')::date);

  return (
    with days as (
      select g::date as d from pg_catalog.generate_series(first_day::timestamp, last_day::timestamp, interval '1 day') g
    ),
    -- latest entry of each person per day AT THIS HUB (same rule as before: a newer entry at another hub does not hide it)
    latest as (
      select s.work_date as d, s.employee_id, s.pending_count,
             a.snapshot_id is not null as decided, a.return_reason
        from public.wf_pending_snapshots s
        left join public.wf_pending_approvals a on a.snapshot_id = s.id
       where s.hub_id = p_hub and s.work_date between first_day and last_day
         and not exists (
           select 1 from public.wf_pending_snapshots newer
            where newer.employee_id = s.employee_id and newer.work_date = s.work_date
              and newer.hub_id = s.hub_id and newer.id > s.id)
    ),
    sub as (
      select l.d,
             count(*) as submissions,
             sum(l.pending_count) filter (where l.return_reason is null) as submitted_count,
             count(*) filter (where l.decided and l.return_reason is null) as approvals,
             sum(l.pending_count) filter (where l.decided and l.return_reason is null) as approved_count,
             count(*) filter (where l.return_reason is not null) as returned
        from latest l group by l.d
    ),
    ros as (
      select days.d, r.employee_id, r.on_leave
        from days cross join lateral private.wf_pending_roster(p_hub, days.d) r
       where not r.is_backup
    ),
    duty as (
      select ros.d,
             count(*) as roster,
             count(*) filter (where ros.on_leave) as on_leave,
             count(*) filter (where not ros.on_leave) as due,
             count(*) filter (where not ros.on_leave and l.employee_id is not null and l.return_reason is null) as reported,
             count(*) filter (where not ros.on_leave and l.decided and l.return_reason is null) as approved_duty,
             count(*) filter (where not ros.on_leave and l.employee_id is not null and not l.decided) as waiting_duty,
             count(*) filter (where not ros.on_leave and l.return_reason is not null) as returned_duty
        from ros
        left join latest l on l.d = ros.d and l.employee_id = ros.employee_id
       group by ros.d
    ),
    off as (
      select l.d, count(*) as off_roster
        from latest l
       where not exists (select 1 from ros where ros.d = l.d and ros.employee_id = l.employee_id)
       group by l.d
    ),
    waiting_any as (
      select l.d, count(*) as waiting from latest l where not l.decided group by l.d
    ),
    lk as (
      select k.work_date as d
        from public.wf_register_day_lock k
       where k.hub_id = p_hub and k.register_kind = 'pending_return' and k.unlocked_at is null
         and k.work_date between first_day and last_day
    ),
    report as (
      select days.d as date,
             coalesce(sub.submissions, 0) as submissions,
             sub.submitted_count,
             coalesce(sub.approvals, 0) as approvals,
             sub.approved_count,
             coalesce(sub.returned, 0) as returned,
             coalesce(duty.roster, 0) as roster,
             coalesce(duty.on_leave, 0) as on_leave,
             coalesce(duty.due, 0) as due,
             coalesce(duty.reported, 0) as reported,
             coalesce(duty.approved_duty, 0) as approved_duty,
             coalesce(duty.waiting_duty, 0) as waiting_duty,
             coalesce(duty.returned_duty, 0) as returned_duty,
             coalesce(duty.due, 0) - coalesce(duty.reported, 0) as missing,
             coalesce(off.off_roster, 0) as off_roster,
             lk.d is not null as locked,
             case when coalesce(duty.roster, 0) = 0 then 'no_roster'
                  when lk.d is not null then 'locked'
                  when duty.approved_duty = duty.due and coalesce(waiting_any.waiting, 0) = 0 then 'complete'
                  else 'open' end as state
        from days
        left join sub on sub.d = days.d
        left join duty on duty.d = days.d
        left join off on off.d = days.d
        left join waiting_any on waiting_any.d = days.d
        left join lk on lk.d = days.d
       where sub.d is not null or duty.d is not null or lk.d is not null
    )
    select coalesce(jsonb_agg(to_jsonb(report) order by report.date), '[]'::jsonb) from report
  );
end $$;

revoke all on function public.wf_pending_month(uuid, date) from public, anon;
grant execute on function public.wf_pending_month(uuid, date) to authenticated;
