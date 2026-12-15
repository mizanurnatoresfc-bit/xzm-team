-- =====================================================================
-- SFC হাজিরা রিপোর্ট / SFC attendance report (#420, owner approved 14 Dec 2026)
--
-- XZM TEAM does not take a second attendance or a leave application. A staff member / rider only REPORTS what they did on
-- SFC (Steadfast Courier) for a day:
--     SFC-তে হাজিরা দিয়েছেন?  yes / no / leave (আজ ছুটিতে আছি)
--     leave -> applied for that leave on SFC?  yes (+ the application date) / no
-- The hub manager then verifies the ACTUAL presence on the existing final register (att_day_lines: present / late + arrival
-- time + told beforehand / absent + unauthorized / leave) and answers the existing SFC question (online_marked). The staff
-- report and the actual presence stay in separate columns; neither is inferred from the other.
--
-- What this migration does (additive; no existing row is changed, no column is dropped):
--  1. attendance_self_marks gets four nullable columns: sfc_report ('yes' | 'no' | 'leave'), sfc_leave_applied,
--     sfc_leave_applied_on, sfc_reported_at. Every row given before this migration keeps them empty = "unknown".
--     One row per person per day is already enforced by the unique (employee_id, work_date) key: no duplicate entry.
--  2. Trigger att_self_sfc_guard: only att_sfc_report may set the SFC columns; any other path that changes the kind
--     (old APK: att_self_mark / wf_att_submit) clears them back to unknown, so a stale SFC answer never survives a change.
--  3. public.att_sfc_report(answer, leave_applied, leave_applied_on, note, date) — the staff member's one write.
--     yes / no -> kind 'present'; leave -> kind 'absent' (applied_on_site / site_applied_on mirror the SFC application, so
--     every existing reader keeps working). Refused once the day is on the register, approved, or its sheet is submitted.
--  4. public.att_sfc_my(days) — the staff member's own reports and what the manager made of them (read only).
--  5. public.att_sfc_hub_day(hub, date) — the SFC report of every person on a hub's day sheet (hr.attendance.view).
--  6. public.att_sfc_summary(zone, hub, from, to) — daily / monthly hub-wise counts, per-person totals and the exception
--     lists (late without telling, unauthorized absence, SFC "no" while present, leave without SFC application, staff
--     and manager disagree). Only lines of SUBMITTED sheets count as verified; drafts are reported separately.
--  7. private.att_line_prefill: the manager's SFC answer is prefilled from the staff member's explicit SFC report only.
--     A present mark alone no longer means "gave SFC attendance" (the #420 blocker); with no report it stays unanswered.
--
-- Rollback: docs/SFC_ATTENDANCE_ROLLBACK.sql
-- =====================================================================

-- 1 -------------------------------------------------------------------
alter table public.attendance_self_marks
  add column if not exists sfc_report text,
  add column if not exists sfc_leave_applied boolean,
  add column if not exists sfc_leave_applied_on date,
  add column if not exists sfc_reported_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'att_self_sfc_report_check') then
    alter table public.attendance_self_marks add constraint att_self_sfc_report_check
      check (sfc_report is null or sfc_report in ('yes', 'no', 'leave'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'att_self_sfc_leave_check') then
    alter table public.attendance_self_marks add constraint att_self_sfc_leave_check check (
      (sfc_report is distinct from 'leave' and sfc_leave_applied is null and sfc_leave_applied_on is null)
      or (sfc_report = 'leave' and sfc_leave_applied is not null and (sfc_leave_applied or sfc_leave_applied_on is null)
          and (not sfc_leave_applied or sfc_leave_applied_on is not null)));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'att_self_sfc_kind_check') then
    alter table public.attendance_self_marks add constraint att_self_sfc_kind_check check (
      sfc_report is null or (sfc_report in ('yes', 'no') and kind = 'present') or (sfc_report = 'leave' and kind = 'absent'));
  end if;
end $$;
comment on column public.attendance_self_marks.sfc_report is 'The staff member''s own report: gave attendance on SFC (yes), did not (no), on leave today (leave). Null = not reported / historical unknown.';
comment on column public.attendance_self_marks.sfc_leave_applied is 'sfc_report = leave: applied for the leave on SFC?';
comment on column public.attendance_self_marks.sfc_leave_applied_on is 'sfc_report = leave and applied: the date of the SFC application';
comment on column public.attendance_self_marks.sfc_reported_at is 'When the SFC report was last given (server time)';

create index if not exists att_self_marks_hub_day_sfc on public.attendance_self_marks (hub_id, work_date) where sfc_report is not null;

-- 2 -------------------------------------------------------------------
create or replace function private.att_self_sfc_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('app.sfc_path', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.sfc_report := null; new.sfc_leave_applied := null; new.sfc_leave_applied_on := null; new.sfc_reported_at := null;
  elsif (new.sfc_report, new.sfc_leave_applied, new.sfc_leave_applied_on, new.sfc_reported_at)
          is distinct from (old.sfc_report, old.sfc_leave_applied, old.sfc_leave_applied_on, old.sfc_reported_at) then
    raise exception 'The SFC report is given only through att_sfc_report' using errcode = '42501';
  elsif new.kind is distinct from old.kind or (new.status = 'waiting' and new.marked_at is distinct from old.marked_at) then
    -- given again another way (an older app): the earlier SFC answer no longer describes this input
    new.sfc_report := null; new.sfc_leave_applied := null; new.sfc_leave_applied_on := null; new.sfc_reported_at := null;
  end if;
  return new;
end $$;
drop trigger if exists att_self_sfc_guard on public.attendance_self_marks;
create trigger att_self_sfc_guard before insert or update on public.attendance_self_marks
  for each row execute function private.att_self_sfc_guard();

-- 3 -------------------------------------------------------------------
create or replace function public.att_sfc_report(p_answer text, p_leave_applied boolean default null, p_leave_applied_on date default null,
                                                 p_note text default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.employees; v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today());
  v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_kind text; v_old public.attendance_self_marks; v_id uuid;
  v_applied boolean; v_on date; v_changed boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  e := private.wf_me();
  if e.id is null then raise exception 'No active staff profile is linked to your login — আপনার লগইনের সাথে সক্রিয় কর্মী প্রোফাইল যুক্ত নেই' using errcode = '42501'; end if;
  if p_answer is null or p_answer not in ('yes', 'no', 'leave') then
    raise exception 'Answer: did you give attendance on SFC? (yes / no / leave) — SFC হাজিরা দিয়েছেন? হ্যাঁ / না / ছুটি' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then raise exception 'Keep the note within 500 characters — মন্তব্য ৫০০ অক্ষরের মধ্যে লিখুন' using errcode = '22023'; end if;
  if v_date > v_today then raise exception 'A future date cannot be reported — আগামী তারিখের রিপোর্ট দেওয়া যায় না' using errcode = '22023'; end if;
  if v_date < v_today then
    perform private.wf_check_date(v_date, e.joining_date);   -- earlier days only while the zone keeps them open
  elsif e.joining_date is not null and v_date < e.joining_date then
    raise exception 'This date is before the joining date — যোগদানের আগের তারিখ' using errcode = '22023';
  end if;

  if p_answer = 'leave' then
    if p_leave_applied is null then
      raise exception 'Did you apply for the leave on SFC? (yes / no) — SFC-তে ছুটির আবেদন করেছেন?' using errcode = '22023';
    end if;
    v_applied := p_leave_applied;
    if v_applied then
      if p_leave_applied_on is null then raise exception 'Give the SFC application date — আবেদনের তারিখ দিন' using errcode = '22023'; end if;
      if p_leave_applied_on > v_today then raise exception 'The application date cannot be after today — আবেদনের তারিখ আজকের পরে হতে পারে না' using errcode = '22023'; end if;
      if p_leave_applied_on < v_date - 62 then raise exception 'The application date is more than 62 days before the leave day — আবেদনের তারিখ ছুটির ৬২ দিনের বেশি আগে' using errcode = '22023'; end if;
      v_on := p_leave_applied_on;
    elsif p_leave_applied_on is not null then
      raise exception 'No SFC application: leave the date empty — আবেদন না করলে তারিখ লাগবে না' using errcode = '22023';
    end if;
    v_kind := 'absent';
    v_note := coalesce(v_note, 'SFC: ছুটিতে আছি');   -- an absent input always carries a note (att_self_absent_reason)
  else
    if p_leave_applied is not null or p_leave_applied_on is not null then
      raise exception 'The leave questions belong to a leave report only — ছুটির প্রশ্ন শুধু ছুটির রিপোর্টে' using errcode = '22023';
    end if;
    v_kind := 'present';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('wf:' || e.id::text, 0));   -- one of this person's attendance calls at a time
  if exists (select 1 from public.attendance_records r where r.employee_id = e.id and r.work_date = v_date) then
    raise exception 'This date is already on the register — এই তারিখের হাজিরা আগেই খাতায় উঠেছে' using errcode = '23505';
  end if;
  if exists (select 1 from public.att_day_sheets s where s.hub_id = e.hub_id and s.work_date = v_date and s.status = 'submitted') then
    raise exception 'The hub''s register for this date is already submitted — এই তারিখের খাতা জমা হয়ে গেছে, ম্যানেজারকে জানান' using errcode = '23505';
  end if;
  select * into v_old from public.attendance_self_marks m where m.employee_id = e.id and m.work_date = v_date for update;
  if v_old.id is not null and v_old.status = 'approved' then
    raise exception 'This date is already approved — only the manager can correct it (আগেই অনুমোদিত)' using errcode = '23505';
  end if;
  if v_old.id is not null and v_old.status = 'waiting' and v_old.application_id is not null then
    raise exception 'This date is already in an application — withdraw the application first (এই তারিখ আবেদনে আছে)' using errcode = '23505';
  end if;

  v_changed := v_old.id is null or v_old.status <> 'waiting'
    or (v_old.kind, v_old.note, v_old.sfc_report, v_old.sfc_leave_applied, v_old.sfc_leave_applied_on, v_old.hub_id)
       is distinct from (v_kind, v_note, p_answer, v_applied, v_on, e.hub_id);
  if not v_changed then
    return jsonb_build_object('id', v_old.id, 'date', v_date, 'answer', p_answer, 'changed', false);
  end if;

  perform set_config('app.sfc_path', '1', true);
  perform set_config('app.wf_path', 'book', true);   -- keep via / applied_on_site as written here (private.wf_mark_before)
  insert into public.attendance_self_marks (employee_id, hub_id, work_date, kind, note, applied_on_site, site_applied_on, via,
                                            sfc_report, sfc_leave_applied, sfc_leave_applied_on, sfc_reported_at)
  values (e.id, e.hub_id, v_date, v_kind, v_note, case when v_kind = 'absent' then v_applied end, v_on,
          case when v_date = v_today then 'today' else 'book' end, p_answer, v_applied, v_on, now())
  on conflict (employee_id, work_date) do update
     set kind = excluded.kind, note = excluded.note, hub_id = excluded.hub_id, applied_on_site = excluded.applied_on_site,
         site_applied_on = excluded.site_applied_on, site_ref = null, application_id = null, via = excluded.via,
         sfc_report = excluded.sfc_report, sfc_leave_applied = excluded.sfc_leave_applied,
         sfc_leave_applied_on = excluded.sfc_leave_applied_on, sfc_reported_at = excluded.sfc_reported_at,
         marked_at = now(), status = 'waiting', decided_as = null, decided_by = null, decided_at = null, decide_note = null
  returning id into v_id;
  perform set_config('app.sfc_path', '', true);
  perform set_config('app.wf_path', '', true);

  if e.hub_id is not null then
    perform private.att_notify_hub(e.hub_id, 'SFC হাজিরা রিপোর্ট',
      e.full_name || coalesce(' (' || e.employee_code || ')', '') || ' · ' || to_char(v_date, 'DD-MM') || ' · ' ||
      case p_answer when 'yes' then 'SFC হাজিরা দিয়েছেন' when 'no' then 'SFC হাজিরা দেননি'
        else 'ছুটিতে · SFC আবেদন ' || case when v_applied then 'করেছেন (' || to_char(v_on, 'DD-MM-YYYY') || ')' else 'করেননি' end end,
      '/app/attendance?view=hub&tab=final&date=' || v_date::text);
  end if;
  return jsonb_build_object('id', v_id, 'date', v_date, 'answer', p_answer, 'changed', true);
end $$;

-- 4 -------------------------------------------------------------------
create or replace function public.att_sfc_my(p_days integer default 31)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e public.employees; v_today date := private.wf_today(); v_days integer := greatest(1, least(coalesce(p_days, 31), 62));
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  e := private.wf_me();
  if e.id is null then return jsonb_build_object('today', v_today, 'employee', null, 'days', '[]'::jsonb); end if;
  return jsonb_build_object(
    'today', v_today,
    'employee', jsonb_build_object('id', e.id, 'name', e.full_name, 'code', e.employee_code::text, 'hub', private.hub_name(e.hub_id)),
    'today_open', not exists (select 1 from public.attendance_records r where r.employee_id = e.id and r.work_date = v_today)
                  and not exists (select 1 from public.att_day_sheets s where s.hub_id = e.hub_id and s.work_date = v_today and s.status = 'submitted')
                  and not exists (select 1 from public.attendance_self_marks m where m.employee_id = e.id and m.work_date = v_today and (m.status = 'approved' or (m.status = 'waiting' and m.application_id is not null))),
    'days', coalesce((select jsonb_agg(jsonb_build_object(
        'date', d.work_date, 'answer', m.sfc_report, 'leave_applied', m.sfc_leave_applied, 'leave_applied_on', m.sfc_leave_applied_on,
        'reported_at', m.sfc_reported_at, 'kind', m.kind, 'status', m.status, 'note', m.note, 'decide_note', m.decide_note,
        'final', case when s.status = 'submitted' then jsonb_build_object('status', l.final_status, 'late_time', to_char(l.late_time, 'HH24:MI'),
                   'late_informed', l.late_informed, 'unauthorized', l.unauthorized, 'sfc_verified', l.online_marked) end,
        'record', r.status) order by d.work_date desc)
      from (select distinct x.work_date from (
              select m0.work_date from public.attendance_self_marks m0 where m0.employee_id = e.id and m0.work_date between v_today - v_days + 1 and v_today
              union select r0.work_date from public.attendance_records r0 where r0.employee_id = e.id and r0.work_date between v_today - v_days + 1 and v_today) x) d
      left join public.attendance_self_marks m on m.employee_id = e.id and m.work_date = d.work_date
      left join public.attendance_records r on r.employee_id = e.id and r.work_date = d.work_date
      left join public.att_day_sheets s on s.hub_id = coalesce(m.hub_id, e.hub_id) and s.work_date = d.work_date
      left join public.att_day_lines l on l.sheet_id = s.id and l.employee_id = e.id), '[]'::jsonb));
end $$;

-- 5 -------------------------------------------------------------------
create or replace function public.att_sfc_hub_day(p_hub uuid, p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_date date := coalesce(p_date, private.wf_today());
begin
  perform 1 from private.wf_hubs('hr.attendance.view', null, p_hub);
  return coalesce((select jsonb_agg(jsonb_build_object('employee_id', m.employee_id, 'answer', m.sfc_report,
           'leave_applied', m.sfc_leave_applied, 'leave_applied_on', m.sfc_leave_applied_on, 'reported_at', m.sfc_reported_at))
    from public.attendance_self_marks m
   where m.work_date = v_date and m.sfc_report is not null
     and (m.hub_id = p_hub or m.employee_id in (select pp from private.att_sheet_people(p_hub, v_date) pp))), '[]'::jsonb);
end $$;

-- 6 -------------------------------------------------------------------
create or replace function public.att_sfc_summary(p_zone uuid default null, p_hub uuid default null, p_from date default null, p_to date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_to date := coalesce(p_to, private.wf_today()); v_from date := coalesce(p_from, coalesce(p_to, private.wf_today()));
  v_ids uuid[]; v_hubs jsonb; v_people jsonb; v_ex jsonb; v_tot jsonb;
begin
  if v_from > v_to then raise exception 'The first date is after the last date' using errcode = '22023'; end if;
  if v_to - v_from > 62 then raise exception 'At most 62 days at a time — একবারে সর্বোচ্চ ৬২ দিন' using errcode = '22023'; end if;
  select coalesce(array_agg(h.hub_id), '{}') into v_ids from private.wf_hubs('hr.attendance.view', p_zone, p_hub) h;

  create temp table if not exists pg_temp.sfc_rows (hub_id uuid, employee_id uuid, work_date date, answer text, leave_applied boolean,
    leave_applied_on date, verified boolean, final_status text, late_time time, late_informed boolean, unauthorized boolean,
    sfc_verified boolean, note text) on commit drop;
  truncate pg_temp.sfc_rows;
  -- one row per person per day that has a staff report or a register line (the line's hub wins: it is the verified one)
  insert into pg_temp.sfc_rows
  select coalesce(l.s_hub, m.hub_id), coalesce(l.employee_id, m.employee_id), coalesce(l.s_date, m.work_date),
         m.sfc_report, m.sfc_leave_applied, m.sfc_leave_applied_on, coalesce(l.s_status = 'submitted', false),
         l.final_status, l.late_time, l.late_informed, coalesce(l.unauthorized, false), l.online_marked, coalesce(l.note, m.note)
    from (select l0.employee_id, l0.final_status, l0.late_time, l0.late_informed, l0.unauthorized, l0.online_marked, l0.note,
                 s0.hub_id s_hub, s0.work_date s_date, s0.status s_status
            from public.att_day_lines l0 join public.att_day_sheets s0 on s0.id = l0.sheet_id
           where s0.hub_id = any (v_ids) and s0.work_date between v_from and v_to) l
    full join (select * from public.attendance_self_marks m0 where m0.hub_id = any (v_ids) and m0.work_date between v_from and v_to) m
      on m.employee_id = l.employee_id and m.work_date = l.s_date;

  select jsonb_build_object(
      'reported', count(*) filter (where answer is not null),
      'sfc_yes', count(*) filter (where answer = 'yes'), 'sfc_no', count(*) filter (where answer = 'no'),
      'sfc_leave', count(*) filter (where answer = 'leave'),
      'leave_applied', count(*) filter (where answer = 'leave' and leave_applied), 'leave_not_applied', count(*) filter (where answer = 'leave' and not leave_applied),
      'verified', count(*) filter (where verified), 'unverified', count(*) filter (where not coalesce(verified, false)),
      'present', count(*) filter (where verified and final_status in ('present', 'late', 'half_day')),
      'on_time', count(*) filter (where verified and final_status = 'present'),
      'late', count(*) filter (where verified and final_status = 'late'),
      'late_informed', count(*) filter (where verified and final_status = 'late' and late_informed),
      'late_uninformed', count(*) filter (where verified and final_status = 'late' and late_informed is false),
      'absent', count(*) filter (where verified and final_status = 'absent'),
      'unauthorized', count(*) filter (where verified and unauthorized),
      'leave', count(*) filter (where verified and final_status = 'leave'),
      'sfc_confirmed_yes', count(*) filter (where verified and final_status in ('present', 'late', 'half_day') and sfc_verified),
      'sfc_confirmed_no', count(*) filter (where verified and final_status in ('present', 'late', 'half_day') and sfc_verified is false),
      'mismatch', count(*) filter (where verified and ((answer = 'yes' and sfc_verified is false) or (answer = 'no' and sfc_verified)
                                                         or (answer = 'leave' and final_status in ('present', 'late', 'half_day'))
                                                         or (answer in ('yes', 'no') and final_status = 'absent'))))
    into v_tot from pg_temp.sfc_rows;

  -- per hub (staff = the people on the hub's day sheet on the last day; days = hub-days with a submitted register)
  select coalesce(jsonb_agg(t order by t ->> 'name'), '[]'::jsonb) into v_hubs from (
    select jsonb_build_object('hub_id', h.id, 'name', private.hub_name(h.id), 'zone_id', h.zone_id,
      'staff', (select count(*) from private.att_sheet_people(h.id, v_to)),
      'days_submitted', (select count(*) from public.att_day_sheets s where s.hub_id = h.id and s.work_date between v_from and v_to and s.status = 'submitted'),
      'days_draft', (select count(*) from public.att_day_sheets s where s.hub_id = h.id and s.work_date between v_from and v_to and s.status = 'draft'),
      'reported', count(r.*) filter (where r.answer is not null),
      'sfc_yes', count(r.*) filter (where r.answer = 'yes'), 'sfc_no', count(r.*) filter (where r.answer = 'no'),
      'sfc_leave', count(r.*) filter (where r.answer = 'leave'),
      'leave_not_applied', count(r.*) filter (where r.answer = 'leave' and not r.leave_applied),
      'present', count(r.*) filter (where r.verified and r.final_status in ('present', 'late', 'half_day')),
      'late', count(r.*) filter (where r.verified and r.final_status = 'late'),
      'late_uninformed', count(r.*) filter (where r.verified and r.final_status = 'late' and r.late_informed is false),
      'absent', count(r.*) filter (where r.verified and r.final_status = 'absent'),
      'unauthorized', count(r.*) filter (where r.verified and r.unauthorized),
      'leave', count(r.*) filter (where r.verified and r.final_status = 'leave'),
      'unverified', count(r.*) filter (where r.employee_id is not null and not coalesce(r.verified, false))) t
    from public.hubs h left join pg_temp.sfc_rows r on r.hub_id = h.id
   where h.id = any (v_ids)
   group by h.id, h.zone_id) x(t);

  -- per person (one hub only: the hub manager's monthly report)
  if p_hub is not null then
    select coalesce(jsonb_agg(t order by t ->> 'name'), '[]'::jsonb) into v_people from (
      select jsonb_build_object('employee_id', e.id, 'name', e.full_name, 'code', e.employee_code::text,
        'position', coalesce(nullif(po.name_bn, ''), po.name),
        'reported', count(*) filter (where r.answer is not null),
        'sfc_yes', count(*) filter (where r.answer = 'yes'), 'sfc_no', count(*) filter (where r.answer = 'no'),
        'sfc_leave', count(*) filter (where r.answer = 'leave'),
        'present', count(*) filter (where r.verified and r.final_status in ('present', 'late', 'half_day')),
        'late', count(*) filter (where r.verified and r.final_status = 'late'),
        'late_uninformed', count(*) filter (where r.verified and r.final_status = 'late' and r.late_informed is false),
        'absent', count(*) filter (where r.verified and r.final_status = 'absent'),
        'unauthorized', count(*) filter (where r.verified and r.unauthorized),
        'leave', count(*) filter (where r.verified and r.final_status = 'leave')) t
      from pg_temp.sfc_rows r join public.employees e on e.id = r.employee_id left join public.positions po on po.id = e.position_id
     group by e.id, e.full_name, e.employee_code, po.name_bn, po.name) x(t);
  end if;

  -- the exception lists
  select coalesce(jsonb_agg(t order by t ->> 'date' desc, t ->> 'hub', t ->> 'name'), '[]'::jsonb) into v_ex from (
    select jsonb_build_object('date', r.work_date, 'hub_id', r.hub_id, 'hub', private.hub_name(r.hub_id), 'employee_id', e.id,
      'name', e.full_name, 'code', e.employee_code::text, 'kind', k.kind, 'answer', r.answer, 'final_status', r.final_status,
      'late_time', to_char(r.late_time, 'HH24:MI'), 'leave_applied_on', r.leave_applied_on, 'note', r.note) t
    from pg_temp.sfc_rows r join public.employees e on e.id = r.employee_id
    cross join lateral (values
      (case when r.verified and r.final_status = 'late' and r.late_informed is false then 'late_uninformed' end),
      (case when r.verified and r.final_status = 'late' and r.late_informed then 'late_informed' end),
      (case when r.verified and r.unauthorized then 'unauthorized' end),
      (case when r.answer = 'no' then 'sfc_no' end),
      (case when r.answer = 'leave' and not r.leave_applied then 'leave_no_application' end),
      (case when r.verified and ((r.answer = 'yes' and r.sfc_verified is false) or (r.answer = 'no' and r.sfc_verified)
                                 or (r.answer = 'leave' and r.final_status in ('present', 'late', 'half_day'))
                                 or (r.answer in ('yes', 'no') and r.final_status = 'absent')) then 'mismatch' end)) k(kind)
   where k.kind is not null
   limit 2000) x(t);

  return jsonb_build_object('from', v_from, 'to', v_to, 'today', private.wf_today(), 'totals', v_tot, 'hubs', v_hubs,
    'people', coalesce(v_people, '[]'::jsonb), 'exceptions', v_ex);
end $$;

-- 7 -------------------------------------------------------------------
-- Same as 20261130100000_hk02_hub_times_month.sql except online_marked / absence_app_date / absence_app_ref:
-- the manager's SFC answer is prefilled only from the staff member's explicit SFC report.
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
    'online_marked', case when m.sfc_report = 'yes' then true when m.sfc_report = 'no' then false
                          when m.sfc_report = 'leave' then m.sfc_leave_applied end,
    'online_reason', null, 'online_at', case when m.kind = 'present' then m.marked_at end,
    'absence_app_date', case when lv.j ->> 'state' = 'approved' then (lv.j ->> 'applied_on')::date
                             when m.kind = 'absent' then coalesce(m.sfc_leave_applied_on, m.site_applied_on,
                                                                  case when m.sfc_report is null then (a.created_at at time zone 'Asia/Dhaka')::date end) end,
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

-- grants ---------------------------------------------------------------
revoke all on function public.att_sfc_report(text, boolean, date, text, date) from public, anon;
revoke all on function public.att_sfc_my(integer) from public, anon;
revoke all on function public.att_sfc_hub_day(uuid, date) from public, anon;
revoke all on function public.att_sfc_summary(uuid, uuid, date, date) from public, anon;
grant execute on function public.att_sfc_report(text, boolean, date, text, date) to authenticated;
grant execute on function public.att_sfc_my(integer) to authenticated;
grant execute on function public.att_sfc_hub_day(uuid, date) to authenticated;
grant execute on function public.att_sfc_summary(uuid, uuid, date, date) to authenticated;
revoke all on function private.att_self_sfc_guard() from public, anon, authenticated;
