-- SFC attendance report (#420, 20261214120000_sfc_attendance_report.sql): staff report SFC yes / no / leave (+ SFC application),
-- the manager verifies actual presence on the final register, the zonal manager sees hub-wise counts and exceptions.
begin;
select tests.fixture(); select tests.hr_fixture();
insert into tests.ids values
  ('s_yes_l', tests.make_user('sfc.yes@test.local', 'SFC Yes')),
  ('s_no_l',  tests.make_user('sfc.no@test.local', 'SFC No')),
  ('s_lv_l',  tests.make_user('sfc.leave@test.local', 'SFC Leave')),
  ('s_b_l',   tests.make_user('sfc.b@test.local', 'SFC B'));
insert into tests.ids values
  ('s_yes', tests.active_employee('SFC Yes', '8801', tests.id('hub_a1'), '01711008801', '8801101010', 15000, tests.id('s_yes_l'))),
  ('s_no',  tests.active_employee('SFC No', '8802', tests.id('hub_a1'), '01711008802', '8802101010', 15000, tests.id('s_no_l'))),
  ('s_lv',  tests.active_employee('SFC Leave', '8803', tests.id('hub_a1'), '01711008803', '8803101010', 15000, tests.id('s_lv_l'))),
  ('s_old', tests.active_employee('SFC Old App', '8804', tests.id('hub_a1'), '01711008804', '8804101010', 15000, tests.id('rider_login'))),
  ('s_b',   tests.active_employee('SFC Other Hub', '8805', tests.id('hub_b1'), '01711008805', '8805101010', 15000, tests.id('s_b_l')));
create temp table t_day as select (now() at time zone 'Asia/Dhaka')::date d;
grant select on t_day to authenticated;

-- ---------------------------------------------------------------- staff: validation
select tests.login(tests.id('s_yes_l'));
select tests.throws($$select public.att_sfc_report(null)$$, 'an answer is required', '22023');
select tests.throws($$select public.att_sfc_report('maybe')$$, 'only yes / no / leave', '22023');
select tests.throws($$select public.att_sfc_report('leave')$$, 'leave needs the SFC application answer', '22023');
select tests.throws($$select public.att_sfc_report('leave', true)$$, 'an SFC application needs its date', '22023');
select tests.throws($$select public.att_sfc_report('leave', false, (select d from t_day))$$, 'no application: no date', '22023');
select tests.throws($$select public.att_sfc_report('leave', true, (select d + 1 from t_day))$$, 'the application date is not in the future', '22023');
select tests.throws($$select public.att_sfc_report('yes', true)$$, 'yes carries no leave answer', '22023');
select tests.throws($$select public.att_sfc_report('yes', null, null, null, (select d + 1 from t_day))$$, 'no future day', '22023');

-- ---------------------------------------------------------------- staff: the three answers
select tests.ok((public.att_sfc_report('yes') ->> 'changed')::boolean, 'yes is saved');
select tests.ok(not (public.att_sfc_report('yes') ->> 'changed')::boolean, 'the same answer again changes nothing');
select tests.ok((select count(*) = 1 from public.attendance_self_marks where employee_id = tests.id('s_yes')), 'one row per person per day: no duplicate');
select tests.ok(public.att_sfc_my() #>> '{days,0,answer}' = 'yes' and (public.att_sfc_my() ->> 'today_open')::boolean, 'the staff member sees the report and may still change it');
select tests.login(tests.id('s_no_l'));
select public.att_sfc_report('no', null, null, 'phone off');
select tests.login(tests.id('s_lv_l'));
select public.att_sfc_report('leave', false);
select tests.ok((select kind = 'absent' and sfc_report = 'leave' and sfc_leave_applied = false and applied_on_site = false and status = 'waiting'
                 from public.attendance_self_marks where employee_id = tests.id('s_lv')), 'leave without SFC application is kept as reported');
select public.att_sfc_report('leave', true, (select d - 1 from t_day));
select tests.ok((select kind = 'absent' and sfc_leave_applied and sfc_leave_applied_on = (select d - 1 from t_day) and site_applied_on = (select d - 1 from t_day)
                 from public.attendance_self_marks where employee_id = tests.id('s_lv')), 'changed to leave with SFC application and date');
select public.att_sfc_report('leave', false);   -- back to "not applied" for the exception list below
select tests.logout();
select tests.ok((select kind = 'present' and sfc_report = 'yes' from public.attendance_self_marks where employee_id = tests.id('s_yes')), 'yes = present kind, SFC yes');
select tests.ok((select kind = 'present' and sfc_report = 'no' from public.attendance_self_marks where employee_id = tests.id('s_no')), 'no = present kind, SFC no (separate from presence)');
select tests.ok(exists (select 1 from public.notifications n where n.profile_id = tests.id('hub_mgr') and n.title = 'SFC হাজিরা রিপোর্ট'), 'the hub manager is told');

-- ---------------------------------------------------------------- the SFC columns are written only by att_sfc_report
select tests.throws(format($$update public.attendance_self_marks set sfc_report = 'no' where employee_id = %L$$, tests.id('s_yes')),
  'the SFC answer cannot be changed another way', '42501');
-- an older app gives "present" with the old one-tap path: the SFC answer stays unknown, not inferred
select tests.login(tests.id('rider_login'));
select public.att_self_mark('present');
select tests.logout();
select tests.ok((select sfc_report is null from public.attendance_self_marks where employee_id = tests.id('s_old')), 'old one-tap present: SFC unknown');
-- the same person changes through the old path after an SFC report: the stale SFC answer is cleared
select tests.login(tests.id('s_no_l'));
select public.att_self_mark('absent', 'sick');
select tests.logout();
select tests.ok((select sfc_report is null and kind = 'absent' from public.attendance_self_marks where employee_id = tests.id('s_no')), 'a change through the old path clears the SFC answer');
select tests.login(tests.id('s_no_l'));
select public.att_sfc_report('no', null, null, 'phone off');
select tests.logout();

-- ---------------------------------------------------------------- manager: prefill, scope, verification
select tests.login(tests.id('hub_mgr'));
create temp table t_sheet as select public.att_sheet_get(tests.id('hub_a1')) j;
select tests.ok((select (p #>> '{value,online_marked}')::boolean from t_sheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('s_yes')::text),
  'SFC yes prefills the manager''s SFC answer as yes');
select tests.ok((select (p #>> '{value,online_marked}')::boolean = false from t_sheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('s_no')::text),
  'SFC no prefills no');
select tests.ok((select p #> '{value,online_marked}' = 'null'::jsonb from t_sheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('s_old')::text),
  'a present mark without SFC report is not inferred as SFC yes');
select tests.ok((select p #>> '{value,final_status}' = 'absent' and (p #>> '{value,online_marked}')::boolean = false
                 from t_sheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('s_lv')::text), 'leave without application prefills absent / not applied');
select tests.ok(jsonb_array_length(public.att_sfc_hub_day(tests.id('hub_a1'))) = 3, 'the hub day lists the three SFC reports');
select tests.throws(format('select public.att_sfc_hub_day(%L)', tests.id('hub_b1')), 'no other hub''s reports', '42501');
select tests.throws(format('select public.att_sfc_summary(null, %L)', tests.id('hub_b1')), 'no other hub''s summary', '42501');
select tests.throws($$select public.att_sfc_report('yes')$$, 'a manager without a staff profile cannot report', '42501');

-- the manager submits the verified day: yes -> late without telling; no -> present with SFC no; leave -> unauthorized absent; old -> present SFC yes
select public.att_sheet_submit(tests.id('hub_a1'), (select d from t_day), (
  select jsonb_agg(case p ->> 'employee_id'
     when tests.id('s_yes')::text then jsonb_build_object('employee_id', p ->> 'employee_id', 'manager_ok', false, 'final_status', 'late', 'late_time', '10:40',
                                                    'late_informed', false, 'online_marked', true)
     when tests.id('s_no')::text  then jsonb_build_object('employee_id', p ->> 'employee_id', 'manager_ok', true, 'final_status', 'present', 'online_marked', false, 'online_reason', 'phone off')
     when tests.id('s_lv')::text  then jsonb_build_object('employee_id', p ->> 'employee_id', 'manager_ok', false, 'final_status', 'absent', 'unauthorized', true, 'online_marked', false)
     when tests.id('s_old')::text then jsonb_build_object('employee_id', p ->> 'employee_id', 'manager_ok', true, 'final_status', 'present', 'online_marked', true)
     else jsonb_build_object('employee_id', p ->> 'employee_id', 'final_status', 'present', 'online_marked', true) end)
  from t_sheet, jsonb_array_elements(j -> 'people') p));

create temp table t_sum as select public.att_sfc_summary(null, tests.id('hub_a1')) j;
select tests.ok((select (j #>> '{totals,sfc_yes}')::int = 1 and (j #>> '{totals,sfc_no}')::int = 1 and (j #>> '{totals,sfc_leave}')::int = 1 from t_sum), 'totals: SFC yes / no / leave');
select tests.ok((select (j #>> '{totals,late_uninformed}')::int = 1 and (j #>> '{totals,unauthorized}')::int = 1 and (j #>> '{totals,leave_not_applied}')::int = 1 from t_sum),
  'totals: late without telling, unauthorized absence, leave without SFC application');
select tests.ok((select count(*) = 1 from t_sum, jsonb_array_elements(j -> 'exceptions') x where x ->> 'kind' = 'late_uninformed' and x ->> 'late_time' = '10:40'), 'exception list: late without telling, with the time');
select tests.ok((select count(*) = 1 from t_sum, jsonb_array_elements(j -> 'exceptions') x where x ->> 'kind' = 'unauthorized'), 'exception list: unauthorized absence');
select tests.ok((select count(*) = 1 from t_sum, jsonb_array_elements(j -> 'exceptions') x where x ->> 'kind' = 'sfc_no'), 'exception list: SFC no');
select tests.ok((select count(*) = 1 from t_sum, jsonb_array_elements(j -> 'exceptions') x where x ->> 'kind' = 'leave_no_application'), 'exception list: leave without application');
select tests.ok((select (j #>> '{totals,unverified}')::int = 0 from t_sum), 'everything is verified once the register is submitted');
select tests.ok((select count(*) >= 4 from t_sum, jsonb_array_elements(j -> 'people') x), 'per-person totals for the hub');
select tests.throws($$select public.att_sfc_summary(null, null, (select d - 70 from t_day), (select d from t_day))$$, 'at most 62 days', '22023');

-- ---------------------------------------------------------------- locked after submit
select tests.login(tests.id('s_yes_l'));
select tests.throws($$select public.att_sfc_report('no')$$, 'after the register is submitted the staff report is locked', '23505');
select tests.ok(not (public.att_sfc_my() ->> 'today_open')::boolean, 'and the staff member is told it is closed');
select tests.ok(public.att_sfc_my() #>> '{days,0,final,status}' = 'late', 'the staff member sees the verified result');
select tests.throws(format('select public.att_sfc_hub_day(%L)', tests.id('hub_a1')), 'a staff member cannot read the hub''s reports', '42501');

-- ---------------------------------------------------------------- zonal: hub-wise, own zone only
select tests.login(tests.id('zonal_a'));
create temp table t_zone as select public.att_sfc_summary(tests.id('zone_a')) j;
select tests.ok((select count(*) = 2 from t_zone, jsonb_array_elements(j -> 'hubs') h), 'the zonal manager sees the zone''s hubs');
select tests.ok((select (h ->> 'late_uninformed')::int = 1 and (h ->> 'sfc_no')::int = 1 from t_zone, jsonb_array_elements(j -> 'hubs') h where h ->> 'hub_id' = tests.id('hub_a1')::text), 'hub-wise counts');
select tests.ok(not exists (select 1 from t_zone, jsonb_array_elements(j -> 'hubs') h where h ->> 'hub_id' = tests.id('hub_b1')::text), 'not another zone''s hub');
select tests.ok((select (public.att_sfc_summary(null, null, (select d - 30 from t_day), (select d from t_day)) #>> '{totals,sfc_yes}')::int = 1), 'a monthly range');
select tests.logout();

-- ---------------------------------------------------------------- anon
select tests.login_anon();
select tests.throws($$select public.att_sfc_report('yes')$$, 'anon cannot report', '42501');
select tests.throws($$select public.att_sfc_summary()$$, 'anon cannot read the summary', '42501');
select tests.logout();
rollback;
