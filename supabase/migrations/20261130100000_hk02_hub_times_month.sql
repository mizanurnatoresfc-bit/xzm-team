-- =====================================================================
--  HK-02 Final Live Release — hub attendance times, automatic present / late from the online mark, the monthly register.
--
--  Owner (30 Nov), "HK-02 Final Live Release":
--    * The zonal manager sets, per hub, the attendance time (the start) and the extra minutes that are still allowed.
--      A person's own online mark (staff panel, server time, Asia/Dhaka) after start + extra minutes is LATE, otherwise PRESENT;
--      the register line is pre-filled that way and the manager corrects / approves it. Nothing is set = nothing changes
--      (a mark stays "present", exactly as before), so no hub is touched until a zonal manager sets its time.
--    * A change of the time starts the day it is saved: att_hub_times keeps every setting with its first day, and a day always
--      reads the setting that was in force on THAT day — so older days (and submitted registers, which keep their own lines)
--      are never recalculated. The line also keeps what the system decided (att_day_lines.auto_status) next to what the
--      manager finally wrote.
--    * The morning cut-off (wf_att_policy: when the morning input / route window closes) and the late limit (start + extra
--      minutes) are two different things; both are shown with the gap between them, and a late limit before the morning
--      cut-off is shown as a warning (not refused — the two clocks do different jobs).
--    * The monthly register (att_month_sheet) gives, per person, a total for every kind of attendance and leave, and the
--      status of each day for a colour calendar; plus the hub's day-by-day counts.
--
--  Additive: one new table (att_hub_times), one new column (att_day_lines.auto_status), new functions; att_line_prefill,
--  att_sheet_get and att_month_sheet are replaced with the same signatures and every old key kept. No permission is added:
--  hr.attendance.configure (zone scope) sets the times, hr.attendance.view reads them.
--  Undo: drop function public.att_hub_times_get, public.att_hub_time_save, private.att_hub_time_json, private.att_hub_time,
--  private.att_auto_status; drop trigger att_day_lines_auto_status; drop table public.att_hub_times;
--  alter table public.att_day_lines drop column auto_status; then run the older att_line_prefill / att_sheet_get / att_month_sheet.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The times, kept per hub with the day they start
-- ---------------------------------------------------------------------
create table if not exists public.att_hub_times (
  id             uuid primary key default gen_random_uuid(),
  hub_id         uuid not null references public.hubs(id),
  zone_id        uuid references public.zones(id),
  effective_from date not null,
  start_time     time not null check (start_time between time '05:00' and time '16:00'),
  grace_min      integer not null default 0 check (grace_min between 0 and 180),
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (hub_id, effective_from)
);
create index if not exists att_hub_times_hub on public.att_hub_times (hub_id, effective_from desc);
create index if not exists att_hub_times_zone on public.att_hub_times (zone_id);
create trigger att_hub_times_audit after insert or update or delete on public.att_hub_times
  for each row execute function private.audit_row('hr');
create trigger att_hub_times_no_delete before delete on public.att_hub_times
  for each row execute function private.prevent_delete();
alter table public.att_hub_times enable row level security;
revoke all on public.att_hub_times from anon, authenticated;
grant select on public.att_hub_times to authenticated;
create policy aht_read on public.att_hub_times for select to authenticated
  using (private.has_permission('hr.attendance.view', zone_id, hub_id));

alter table public.att_day_lines add column if not exists auto_status text check (auto_status is null or auto_status in ('present', 'late'));
comment on column public.att_day_lines.auto_status is 'what the hub time made of the person''s own online mark (present / late) when the line was written; final_status is what the manager finally wrote';

-- the setting in force on a day: the latest one that started on or before it (no row = no time set)
create or replace function private.att_hub_time(p_hub uuid, p_date date)
returns table (start_time time, grace_min integer, effective_from date)
language sql stable security definer set search_path = '' as $$
  select t.start_time, t.grace_min, t.effective_from from public.att_hub_times t
   where t.hub_id = p_hub and t.effective_from <= p_date order by t.effective_from desc limit 1
$$;

create or replace function private.att_hub_time_json(p_hub uuid, p_date date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when t.start_time is null then jsonb_build_object('set', false)
    else jsonb_build_object('set', true, 'start', to_char(t.start_time, 'HH24:MI'), 'grace', t.grace_min,
           'limit', to_char(t.start_time + make_interval(mins => t.grace_min), 'HH24:MI'), 'since', t.effective_from) end
  from (select 1) one left join lateral private.att_hub_time(p_hub, p_date) t on true
$$;

-- present or late for an online mark made at p_marked, on a day of a hub (minute precision: 09:10:59 is still 09:10)
create or replace function private.att_auto_status(p_hub uuid, p_date date, p_marked timestamptz) returns text
language sql stable security definer set search_path = '' as $$
  select case when t.start_time is null then 'present'
              when date_trunc('minute', p_marked) > ((p_date + t.start_time + make_interval(mins => t.grace_min)) at time zone 'Asia/Dhaka') then 'late'
              else 'present' end
  from (select 1) one left join lateral private.att_hub_time(p_hub, p_date) t on true
$$;

create or replace function private.att_line_auto_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m public.attendance_self_marks; s public.att_day_sheets;
begin
  select * into m from public.attendance_self_marks where id = new.self_mark_id;
  if m.id is null or m.kind <> 'present' then new.auto_status := null; return new; end if;
  select * into s from public.att_day_sheets where id = new.sheet_id;
  new.auto_status := private.att_auto_status(s.hub_id, s.work_date, m.marked_at);
  return new;
end $$;
create or replace trigger att_day_lines_auto_status
  before insert or update of self_mark_id on public.att_day_lines
  for each row execute function private.att_line_auto_status();

-- ---------------------------------------------------------------------
-- 2. Read and save the times (zone scope)
-- ---------------------------------------------------------------------
create or replace function public.att_hub_times_get(p_zone uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_hubs jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(x.j order by x.j ->> 'name'), '[]'::jsonb) into v_hubs from (
    select jsonb_build_object(
      'hub_id', h.id, 'name', private.hub_name(h.id), 'zone_id', h.zone_id,
      'set', t.start_time is not null, 'start', to_char(t.start_time, 'HH24:MI'), 'grace', t.grace_min,
      'limit', to_char(t.start_time + make_interval(mins => t.grace_min), 'HH24:MI'), 'since', t.effective_from,
      'morning_cutoff', to_char(mc.cut, 'HH24:MI'), 'morning_extra', mc.extra, 'morning_end', to_char(mc.cut + make_interval(mins => mc.extra), 'HH24:MI'),
      'gap_min', case when t.start_time is not null then (extract(epoch from ((t.start_time + make_interval(mins => t.grace_min)) - (mc.cut + make_interval(mins => mc.extra)))) / 60)::int end,
      'can_edit', private.has_permission('hr.attendance.configure', h.zone_id, null),
      'history', (select coalesce(jsonb_agg(jsonb_build_object('from', q.effective_from, 'start', to_char(q.start_time, 'HH24:MI'), 'grace', q.grace_min) order by q.effective_from desc), '[]'::jsonb)
                    from (select * from public.att_hub_times q0 where q0.hub_id = h.id order by q0.effective_from desc limit 5) q)) as j
      from private.wf_hubs('hr.attendance.view', p_zone, null) w join public.hubs h on h.id = w.hub_id
      left join lateral private.att_hub_time(h.id, private.wf_today()) t on true
      left join lateral (select coalesce(p.morning_cutoff, nullif(private.wf_setting_text('workforce.morning_cutoff', '08:00'), '')::time, time '08:00') as cut,
                                coalesce(p.morning_extra, private.wf_int('workforce.morning_extra_min', 15, 0, 360)) as extra
                           from (select 1) o left join public.wf_att_policy p on p.zone_id = h.zone_id) mc on true
  ) x;
  return jsonb_build_object('today', private.wf_today(), 'hubs', v_hubs);
end $$;

create or replace function public.att_hub_time_save(p_hub uuid, p_start text, p_grace integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_zone uuid; v_start time; v_today date := private.wf_today();
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select h.zone_id into v_zone from public.hubs h where h.id = p_hub and h.archived_at is null;
  if not found then raise exception 'Hub not found — হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.attendance.configure', v_zone, null) then
    raise exception 'Only the zonal manager sets the attendance time — হাজিরার সময় জোনাল ম্যানেজার ঠিক করেন' using errcode = '42501';
  end if;
  begin v_start := nullif(trim(p_start), '')::time; exception when others then
    raise exception 'The time is written wrongly — সময় ঠিকভাবে লিখুন' using errcode = '22023'; end;
  if v_start is null then raise exception 'Give the attendance time — হাজিরার সময় দিন' using errcode = '22023'; end if;
  if v_start < time '05:00' or v_start > time '16:00' then raise exception 'The attendance time is between 05:00 and 16:00 — হাজিরার সময় ০৫:০০ থেকে ১৬:০০-এর মধ্যে' using errcode = '22023'; end if;
  if p_grace is null or p_grace < 0 or p_grace > 180 then raise exception 'The extra minutes are 0 to 180 — অতিরিক্ত মিনিট ০ থেকে ১৮০' using errcode = '22023'; end if;
  -- takes effect today; every earlier day keeps the setting it had
  insert into public.att_hub_times (hub_id, zone_id, effective_from, start_time, grace_min, created_by, updated_by)
  values (p_hub, v_zone, v_today, v_start, p_grace, auth.uid(), auth.uid())
  on conflict (hub_id, effective_from) do update set start_time = excluded.start_time, grace_min = excluded.grace_min, updated_at = now(), updated_by = auth.uid();
  return (select e from jsonb_array_elements(public.att_hub_times_get(v_zone) -> 'hubs') e where e ->> 'hub_id' = p_hub::text);
end $$;

-- ---------------------------------------------------------------------
-- 3. A line before the manager touches it: the person's own mark is present or late by the hub's time
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 4. The day: also the hub's time and what the system decided for each saved line
-- ---------------------------------------------------------------------
create or replace function public.att_sheet_get(p_hub uuid, p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_date date := coalesce(p_date, private.wf_today()); s public.att_day_sheets; v_people jsonb; v_checks jsonb; v_pos jsonb;
  v_zone uuid := private.hub_zone(p_hub);
begin
  perform 1 from private.wf_hubs('hr.attendance.view', null, p_hub);
  select * into s from public.att_day_sheets where hub_id = p_hub and work_date = v_date;

  with ppl as (
    select e.id, e.employee_code::text code, e.full_name, e.profile_id, po.code::text pcode,
           coalesce(nullif(po.name_bn, ''), po.name) pname, coalesce(po.sort_order, 999) psort
      from private.att_sheet_people(p_hub, v_date) pp join public.employees e on e.id = pp
      left join public.positions po on po.id = coalesce((select l.position_id from public.att_day_lines l where l.sheet_id = s.id and l.employee_id = e.id), e.position_id)
  ), rows as (
    select p.*, m.id mark_id, m.kind, m.note mnote, m.status mstatus, m.marked_at, m.applied_on_site, m.site_applied_on, m.site_ref, a.application_no,
           l.id line_id, coalesce(l.self_pending, false) self_pending, l.confirmed_at, r.status rec,
           case when l.id is not null then jsonb_build_object('manager_ok', l.manager_ok, 'final_status', l.final_status,
                  'late_time', to_char(l.late_time, 'HH24:MI'), 'online_marked', l.online_marked, 'online_reason', l.online_reason,
                  'absence_app_date', l.absence_app_date, 'absence_app_ref', l.absence_app_ref, 'unauthorized', l.unauthorized, 'note', l.note,
                  'online_at', l.online_at, 'late_informed', l.late_informed, 'auto_status', l.auto_status, 'absence_reason', l.absence_reason, 'leave_ref', l.leave_ref, 'leave_applied_on', l.leave_applied_on,
                  'leave_pending', (select private.att_leave_state(p.id, v_date) where private.att_leave_state(p.id, v_date) ->> 'state' = 'pending'))
                else private.att_line_prefill(p.id, v_date) end val
      from ppl p
      left join public.attendance_self_marks m on m.employee_id = p.id and m.work_date = v_date
      left join public.wf_absence_applications a on a.id = m.application_id
      left join public.att_day_lines l on l.sheet_id = s.id and l.employee_id = p.id
      left join public.attendance_records r on r.employee_id = p.id and r.work_date = v_date
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', x.id, 'code', x.code, 'name', x.full_name, 'position', x.pname, 'position_code', x.pcode, 'has_login', x.profile_id is not null,
           'mark', case when x.mark_id is null then null else jsonb_build_object('id', x.mark_id, 'kind', x.kind, 'note', x.mnote, 'status', x.mstatus,
                    'marked_at', x.marked_at, 'applied_on_site', x.applied_on_site, 'site_applied_on', x.site_applied_on, 'site_ref', x.site_ref,
                    'application_no', x.application_no) end,
           'saved', x.line_id is not null, 'line_id', x.line_id, 'self_pending', x.self_pending, 'confirmed_at', x.confirmed_at, 'value', x.val, 'record_status', x.rec,
           'explanations', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'reason', q.reason, 'asked_at', q.asked_at, 'reply', q.reply, 'replied_at', q.replied_at) order by q.asked_at)
                                     from public.att_explanations q where q.line_id = x.line_id), '[]'::jsonb))
         order by x.psort, x.full_name), '[]'::jsonb) into v_people
    from rows x;

  -- by position: how many, who gave nothing themself, and what the register says
  select coalesce(jsonb_agg(g order by (g ->> 'sort')::int, g ->> 'position'), '[]'::jsonb) into v_pos from (
    select jsonb_build_object('position', coalesce(p ->> 'position', '—'), 'sort', min(coalesce(po.sort_order, 999)),
      'total', count(*), 'not_given', count(*) filter (where p -> 'mark' = 'null'::jsonb),
      'present', count(*) filter (where p -> 'value' ->> 'final_status' in ('present', 'late', 'half_day')),
      'late', count(*) filter (where p -> 'value' ->> 'final_status' = 'late'),
      'absent', count(*) filter (where p -> 'value' ->> 'final_status' = 'absent'),
      'unauthorized', count(*) filter (where (p -> 'value' ->> 'unauthorized')::boolean),
      'off', count(*) filter (where p -> 'value' ->> 'final_status' in ('leave', 'holiday', 'weekly_off')),
      'blank', count(*) filter (where p -> 'value' ->> 'final_status' is null or p -> 'value' ->> 'final_status' in ('unchecked', 'pending_leave'))) g
    from jsonb_array_elements(v_people) p left join public.positions po on po.code::text = p ->> 'position_code'
    group by coalesce(p ->> 'position', '—')) t;

  select coalesce(jsonb_agg(jsonb_build_object('profile_id', c.profile_id, 'name', coalesce(e.full_name, pr.full_name), 'sent_at', c.sent_at, 'ok_at', c.ok_at,
           'returned_at', c.returned_at, 'return_reason', c.return_reason, 'version_no', c.version_no) order by e.full_name), '[]'::jsonb)
    into v_checks from public.att_sheet_checks c left join public.employees e on e.id = c.employee_id left join public.profiles pr on pr.id = c.profile_id
   where c.sheet_id = s.id and c.version_no = s.version;

  return jsonb_build_object(
    'hub', jsonb_build_object('id', p_hub, 'name', private.hub_name(p_hub)), 'date', v_date, 'today', private.wf_today(),
    'sheet', case when s.id is null then null else jsonb_build_object('id', s.id, 'status', s.status, 'submitted_at', s.submitted_at,
               'submitted_by_name', (select full_name from public.profiles where id = s.submitted_by),
               'unlocked_at', s.unlocked_at, 'unlock_note', s.unlock_note, 'sent_at', s.sent_at,
               'version', s.version, 'mode', s.submit_mode) end,
    'due', private.wf_day_due(v_zone, v_date),
    'times', private.att_hub_time_json(p_hub, v_date),
    'hold', (select jsonb_build_object('held_at', k.held_at, 'reason', k.reason, 'gap_count', k.gap_count, 'total', k.total, 'gaps', k.gaps)
               from public.wf_auto_holds k where k.kind = 'daily' and k.hub_id = p_hub and k.work_date = v_date and k.resolved_at is null),
    'window', (select jsonb_build_object('id', w.id, 'from', w.from_date, 'to', w.to_date, 'expires_at', w.expires_at, 'reason', w.reason, 'by', w.approved_by_name)
                 from public.att_reopen_windows w where w.id = private.att_open_window(p_hub, v_date)),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('no', v.version_no, 'mode', v.mode, 'at', v.submitted_at, 'by', v.submitted_by_name) order by v.version_no desc)
                            from public.att_sheet_versions v where v.sheet_id = s.id), '[]'::jsonb),
    'can', jsonb_build_object(
      'edit', private.has_permission('hr.attendance.create', v_zone, p_hub) and coalesce(s.status, 'draft') = 'draft' and v_date <= private.wf_today() and private.att_edit_open(p_hub, v_date),
      'unlock', private.has_permission('hr.attendance.configure', v_zone, p_hub) and s.status = 'submitted',
      'send', private.has_permission('hr.attendance.configure', v_zone, p_hub) and s.status = 'submitted',
      'confirm_self', private.has_permission('hr.attendance.configure', v_zone, p_hub) and s.status = 'submitted'),
    'my_check', (select jsonb_build_object('sent_at', c.sent_at, 'ok_at', c.ok_at, 'returned_at', c.returned_at, 'return_reason', c.return_reason, 'version_no', c.version_no)
                   from public.att_sheet_checks c where c.sheet_id = s.id and c.profile_id = auth.uid() and c.version_no = s.version),
    'people', v_people, 'by_position', v_pos, 'checks', v_checks);
end $$;

-- ---------------------------------------------------------------------
-- 5. The month: per person a total for every kind, the status of each day, and the hub's day-by-day counts
-- ---------------------------------------------------------------------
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

revoke all on function private.att_hub_time(uuid, date) from public, anon, authenticated;
revoke all on function private.att_hub_time_json(uuid, date) from public, anon, authenticated;
revoke all on function private.att_auto_status(uuid, date, timestamptz) from public, anon, authenticated;
revoke all on function private.att_line_auto_status() from public, anon, authenticated;
revoke all on function private.att_line_prefill(uuid, date) from public, anon, authenticated;
revoke all on function public.att_hub_times_get(uuid) from public, anon;
revoke all on function public.att_hub_time_save(uuid, text, integer) from public, anon;
revoke all on function public.att_sheet_get(uuid, date) from public, anon;
revoke all on function public.att_month_sheet(uuid, date) from public, anon;
grant execute on function public.att_hub_times_get(uuid) to authenticated;
grant execute on function public.att_hub_time_save(uuid, text, integer) to authenticated;
grant execute on function public.att_sheet_get(uuid, date) to authenticated;
grant execute on function public.att_month_sheet(uuid, date) to authenticated;
