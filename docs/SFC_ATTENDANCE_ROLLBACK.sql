-- Rollback for supabase/migrations/20261214120000_sfc_attendance_report.sql (#420 SFC attendance report).
-- Run only with the owner's approval, after a verified backup. Staff SFC answers given after the release are lost
-- (the four columns are dropped); every other attendance row, register line and record stays as it is.
begin;
drop function if exists public.att_sfc_report(text, boolean, date, text, date);
drop function if exists public.att_sfc_my(integer);
drop function if exists public.att_sfc_hub_day(uuid, date);
drop function if exists public.att_sfc_summary(uuid, uuid, date, date);
drop trigger if exists att_self_sfc_guard on public.attendance_self_marks;
drop function if exists private.att_self_sfc_guard();
drop index if exists public.att_self_marks_hub_day_sfc;
alter table public.attendance_self_marks
  drop constraint if exists att_self_sfc_kind_check,
  drop constraint if exists att_self_sfc_leave_check,
  drop constraint if exists att_self_sfc_report_check,
  drop column if exists sfc_reported_at,
  drop column if exists sfc_leave_applied_on,
  drop column if exists sfc_leave_applied,
  drop column if exists sfc_report;
-- private.att_line_prefill: the earlier body, unchanged from 20261130100000_hk02_hub_times_month.sql
create or replace function private.att_line_prefill(p_emp uuid, p_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'manager_ok', null,
    'final_status', case when lv.j ->> 'state' = 'approved' then 'leave'
                         else coalesce(r.status, case m.kind when 'present' then au.s when 'absent' then 'absent' end,
                                       case when lv.j ->> 'state' = 'pending' then 'pending_leave' end) end,
    'late_time', case when r.status = 'late' and r.check_in is not null then to_char(r.check_in at time zone 'Asia/Dhaka', 'HH24:MI')
                      when r.status is null and m.kind = 'present' and au.s = 'late' then to_char(m.marked_at at time zone 'Asia/Dhaka', 'HH24:MI') end,
    'auto_status', case when m.kind = 'present' then au.s end,
    'online_marked', case when m.kind = 'present' then true end, 'online_reason', null, 'online_at', case when m.kind = 'present' then m.marked_at end,
    'absence_app_date', case when lv.j ->> 'state' = 'approved' then (lv.j ->> 'applied_on')::date
                             when m.kind = 'absent' then coalesce(m.site_applied_on, (a.created_at at time zone 'Asia/Dhaka')::date) end,
    'absence_app_ref', case when lv.j ->> 'state' = 'approved' then lv.j ->> 'ref' when m.kind = 'absent' then coalesce(m.site_ref, a.application_no) end,
    'absence_reason', null,
    'leave_ref', case when lv.j ->> 'state' = 'approved' then lv.j ->> 'ref' end,
    'leave_applied_on', case when lv.j ->> 'state' = 'approved' then (lv.j ->> 'applied_on')::date end,
    'leave_pending', case when lv.j ->> 'state' = 'pending' then lv.j end,
    'unauthorized', false, 'note', null)
  from (select 1) one
  left join public.employees e on e.id = p_emp
  left join public.attendance_self_marks m on m.employee_id = p_emp and m.work_date = p_date
  left join public.wf_absence_applications a on a.id = m.application_id
  left join public.attendance_records r on r.employee_id = p_emp and r.work_date = p_date
  left join lateral (select private.att_leave_state(p_emp, p_date) as j) lv on true
  left join lateral (select case when m.kind = 'present' then private.att_auto_status(coalesce(m.hub_id, e.hub_id), p_date, m.marked_at) end as s) au on true
$$;
commit;
