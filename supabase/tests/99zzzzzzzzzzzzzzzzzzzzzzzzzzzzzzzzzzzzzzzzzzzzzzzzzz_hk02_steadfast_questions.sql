-- HK-02: the manager's questions on the attendance register (Steadfast Courier).
--   present: gave attendance online? no -> the application date.   absent: applied online? yes -> the date; no -> the application has
--   to be made, the staff is asked and replies.   late: told beforehand? no -> the staff is asked and replies.
begin;
select tests.fixture();
select tests.hr_fixture();
create function tests.hk2q_sqlstate(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;

insert into tests.ids values
  ('q_u1', tests.make_user('q.s1@test.local', 'Q One')), ('q_u2', tests.make_user('q.s2@test.local', 'Q Two')),
  ('q_u3', tests.make_user('q.s3@test.local', 'Q Three')), ('q_u4', tests.make_user('q.s4@test.local', 'Q Four'));
select tests.grant_role(tests.id('q_u1'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('q_u2'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('q_u3'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('q_u4'), 'staff', 'hub', null, tests.id('hub_a1'));
insert into tests.ids values
  ('q1', tests.active_employee('Q One', '7201', tests.id('hub_a1'), '01711007201', '7200000001', 15000, tests.id('q_u1'))),
  ('q2', tests.active_employee('Q Two', '7202', tests.id('hub_a1'), '01711007202', '7200000002', 15000, tests.id('q_u2'))),
  ('q3', tests.active_employee('Q Three', '7203', tests.id('hub_a1'), '01711007203', '7200000003', 15000, tests.id('q_u3'))),
  ('q4', tests.active_employee('Q Four', '7204', tests.id('hub_a1'), '01711007204', '7200000004', 15000, tests.id('q_u4'))),
  ('q5', tests.active_employee('Q Five', '7205', tests.id('hub_a1'), '01711007205', '7200000005'));
create temp table hq as select private.wf_today() as today;
grant select on hq to authenticated;

select tests.login(tests.id('hub_mgr'));
-- 1. a present person with no mark of their own: "did not give attendance online" needs the application date
select tests.ok(tests.hk2q_sqlstate(format($$select public.att_sheet_submit(%L, %L, %L::jsonb)$$, tests.id('hub_a1'), (select today from hq), jsonb_build_array(
    jsonb_build_object('employee_id', tests.id('q5'), 'final_status', 'present', 'online_marked', false)))) = '22023',
  'present, not given online and no application date: refused');
select public.att_sheet_save(tests.id('hub_a1'), (select today from hq), jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('q5'), 'final_status', 'present', 'online_marked', false, 'absence_app_date', (select today - 1 from hq), 'absence_app_ref', 'APP-9')));
select tests.ok((select not online_marked and absence_app_date = (select today - 1 from hq) and absence_app_ref = 'APP-9' and online_reason is null
                   from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.work_date = (select today from hq) and l.employee_id = tests.id('q5')),
  'present, not given online, with the application date: the date is on the line, no reason needed');
select tests.ok(tests.hk2q_sqlstate(format($$select public.att_sheet_save(%L, %L, %L::jsonb)$$, tests.id('hub_a1'), (select today from hq), jsonb_build_array(
    jsonb_build_object('employee_id', tests.id('q5'), 'final_status', 'present', 'online_marked', false, 'absence_app_date', (select today + 1 from hq))))) = '22023',
  'an application date after today is refused');

-- 2. the rest of the register: four people with the combinations
select public.att_sheet_submit(tests.id('hub_a1'), (select today from hq), jsonb_build_array(
  -- q1: present, gave attendance online (the manager says yes, no mark of their own)
  jsonb_build_object('employee_id', tests.id('q1'), 'final_status', 'present', 'online_marked', true),
  -- q2: absent, applied online on <date>
  jsonb_build_object('employee_id', tests.id('q2'), 'final_status', 'absent', 'online_marked', true, 'absence_app_date', (select today - 2 from hq), 'absence_app_ref', 'ABS-1'),
  -- q3: absent, did not apply online: the application has to be made, the day's date is given
  jsonb_build_object('employee_id', tests.id('q3'), 'final_status', 'absent', 'online_marked', false, 'absence_app_date', (select today from hq)),
  -- q4: late, told beforehand: yes
  jsonb_build_object('employee_id', tests.id('q4'), 'final_status', 'late', 'late_time', '10:20', 'late_informed', true, 'online_marked', true)));
select tests.ok((select online_marked and absence_app_date is null from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.work_date = (select today from hq) and l.employee_id = tests.id('q1')),
  'present, given online: yes, no date');
select tests.ok((select online_marked and absence_app_date = (select today - 2 from hq) and absence_app_ref = 'ABS-1' from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.work_date = (select today from hq) and l.employee_id = tests.id('q2')),
  'absent, applied online: the application date and reference are kept');
select tests.ok(not exists (select 1 from public.att_explanations where employee_id = tests.id('q2')), 'applied online: the person is not asked anything');
select tests.ok((select not online_marked and absence_app_date = (select today from hq) from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.work_date = (select today from hq) and l.employee_id = tests.id('q3')),
  'absent, did not apply online: the answer and the day''s date are kept');
select tests.ok((select reason = 'no_application' from public.att_explanations where employee_id = tests.id('q3')) and (select count(*) = 1 from public.att_explanations where employee_id = tests.id('q3')),
  'did not apply online: the person is asked (apply and tell why)');
select tests.ok(not exists (select 1 from public.att_explanations where employee_id = tests.id('q4')), 'late but told beforehand: the person is not asked');
select tests.ok((select status = 'absent' from public.attendance_records where employee_id = tests.id('q3') and work_date = (select today from hq))
            and (select status = 'late' from public.attendance_records where employee_id = tests.id('q4') and work_date = (select today from hq)), 'the register has the statuses');

-- 3. the person replies in the staff panel
select tests.login(tests.id('q_u3'));
select tests.ok((select count(*) = 1 and bool_and(reason = 'no_application') from jsonb_to_recordset(public.att_my_explanations()) as t(reason text)), 'the person sees the question in the staff panel');
select public.att_explain_reply((select id from public.att_explanations where employee_id = tests.id('q3')), 'I will apply today; I was ill');
select tests.ok((select reply = 'I will apply today; I was ill' from public.att_explanations where employee_id = tests.id('q3')), 'the person replied');

-- 4. reopen, correct "told beforehand" to no: the person is asked about the late arrival
select tests.login(tests.id('zonal_a'));
select public.att_sheet_unlock((select id from public.att_day_sheets where hub_id = tests.id('hub_a1') and work_date = (select today from hq)), 'told beforehand was wrong');
select tests.login(tests.id('hub_mgr'));
select public.att_sheet_submit(tests.id('hub_a1'), (select today from hq), jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('q4'), 'final_status', 'late', 'late_time', '10:20', 'late_informed', false, 'online_marked', true)));
select tests.ok((select reason = 'late' from public.att_explanations where employee_id = tests.id('q4')), 'late and NOT told beforehand: the person is asked');
select tests.login(tests.id('q_u4'));
select public.att_explain_reply((select id from public.att_explanations where employee_id = tests.id('q4')), 'bus broke down');
select tests.ok((select replied_at is not null from public.att_explanations where employee_id = tests.id('q4')), 'the person replied about the late arrival');
rollback;
