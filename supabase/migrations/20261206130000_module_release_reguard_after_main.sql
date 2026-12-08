-- SCC-FINAL-01 follow-up: put the release guard back on HK-04 RPCs that later migrations replaced.
--
-- The module-release migrations are dated 2026-11-28 / 2026-12-02, but main has later migrations
-- (20261202210000..20261202210600, HK-04 PR-UI-01) that `create or replace` public.hk4_day, hk4_months,
-- hk4_my, hk4_range and hk4_save. Run in file order on a fresh database (or on production with
-- `db push`), those later files overwrite the guard wrappers, and private.release_guard_gaps() lists them.
-- Staging was patched by hand (restore_scc_hk04_staging_guards, hk04_kind_range_guarded_staging);
-- this file makes the repository do the same, after every HK-04 migration.
--
-- private.release_guard_wrap is idempotent: an RPC that already calls module_release_require is left alone.
-- supabase/tests/99_release_control_scc_final.sql asserts that no guard gap is left after all migrations,
-- so a later migration that drops a guard again fails the database CI.
--
-- Rollback: docs/SCC_FINAL_01_ROLLBACK.sql unwraps every 'Release guard (...)' function, these included.

-- hk4_save needs one step first. 20261202210600_hk04_group_revision.sql is guard-aware: when private.hk4_save
-- exists it writes the newest (group-revision) implementation THERE and leaves public.hk4_save alone. In file
-- order, public.hk4_save is by then the older 20261202210300 shim (it overwrote the wrapper), so wrapping it
-- as-is would drop private.hk4_save and keep the older shim as the implementation. Promote the newest body to
-- public first; the wrap below then moves exactly that body back to private. No-op where public.hk4_save is
-- already guarded (staging) or already the newest body (production, where main's migrations ran first).
do $$
declare
  v_sig constant text := 'uuid, date, integer, integer, integer, integer, text, uuid, integer';
  v_pub regprocedure := to_regprocedure('public.hk4_save(' || v_sig || ')');
  v_priv regprocedure := to_regprocedure('private.hk4_save(' || v_sig || ')');
  v_pub_src text; v_priv_src text; v_auth boolean; v_service boolean;
begin
  if v_pub is null or v_priv is null then return; end if;
  select prosrc into v_pub_src from pg_proc where oid = v_pub;
  select prosrc into v_priv_src from pg_proc where oid = v_priv;
  if position('module_release_require' in v_pub_src) > 0 then return; end if;
  if position('hk4_group_revision' in v_pub_src) > 0 or position('hk4_group_revision' in v_priv_src) = 0 then return; end if;
  v_auth := has_function_privilege('authenticated', v_pub, 'execute');
  v_service := exists (select 1 from pg_roles where rolname = 'service_role') and has_function_privilege('service_role', v_pub, 'execute');
  execute format('drop function public.hk4_save(%s)', v_sig);
  execute format('alter function private.hk4_save(%s) set schema public', v_sig);
  execute format('revoke all on function public.hk4_save(%s) from public, anon, authenticated', v_sig);
  if v_auth then execute format('grant execute on function public.hk4_save(%s) to authenticated', v_sig); end if;
  if v_service then execute format('grant execute on function public.hk4_save(%s) to service_role', v_sig); end if;
end $$;

-- att_sheet_get needs its newest body re-issued. 20261128103600_module_release_hub_workflows.sql (#226) does not wrap it:
-- it re-creates public.att_sheet_get with its 2026-11-28 body and an inline guard. In file order (CI, staging) main's
-- later HK-02 migrations (20261129190000, 20261130100000) then replace that body and 20261202120000 wraps the newest one.
-- On a database where main's HK-02 migrations ran FIRST (production), the #226 file runs after them and would roll
-- att_sheet_get back to the old body (no late_informed / hub times), and 20261202120000 would keep it as "already guarded".
-- Re-issuing main's latest body (20261130100000_hk02_hub_times_month.sql) and wrapping it gives the same result in
-- every order; where it is already right (CI, staging) this only re-creates the same wrapper over the same body.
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

select private.release_guard_wrap(f::regprocedure, m) from (values
  ('public.att_sheet_get(uuid, date)', array['attendance']),
  ('public.hk4_day(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_months(uuid)', array['hub-registers.pickup-return']),
  ('public.hk4_my(uuid, date)', array['hub-registers.pickup-return']),
  ('public.hk4_range(uuid, date, date)', array['hub-registers.pickup-return']),
  ('public.hk4_save(uuid, date, integer, integer, integer, integer, text, uuid, integer)', array['hub-registers.pickup-return'])
) as g(f, m);

notify pgrst, 'reload schema';
