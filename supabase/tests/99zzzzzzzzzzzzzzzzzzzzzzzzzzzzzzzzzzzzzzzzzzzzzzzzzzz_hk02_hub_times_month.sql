-- HK-02 Final: the hub's attendance time (start + extra minutes), present / late from the person's own online mark,
-- a change of the time never touches an older day, and the monthly register totals.
begin;
select tests.fixture();
select tests.hr_fixture();
create function tests.hk2t_sqlstate(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;

insert into tests.ids values
  ('t_u1', tests.make_user('t.s1@test.local', 'T One')), ('t_u2', tests.make_user('t.s2@test.local', 'T Two')),
  ('t_u3', tests.make_user('t.s3@test.local', 'T Three')), ('t_u4', tests.make_user('t.s4@test.local', 'T Four'));
select tests.grant_role(tests.id('t_u1'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('t_u2'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('t_u3'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('t_u4'), 'staff', 'hub', null, tests.id('hub_a1'));
insert into tests.ids values
  ('t1', tests.active_employee('T One', '7301', tests.id('hub_a1'), '01711007301', '7300000001', 15000, tests.id('t_u1'))),
  ('t2', tests.active_employee('T Two', '7302', tests.id('hub_a1'), '01711007302', '7300000002', 15000, tests.id('t_u2'))),
  ('t3', tests.active_employee('T Three', '7303', tests.id('hub_a1'), '01711007303', '7300000003', 15000, tests.id('t_u3'))),
  ('t4', tests.active_employee('T Four', '7304', tests.id('hub_a1'), '01711007304', '7300000004', 15000, tests.id('t_u4'))),
  ('t5', tests.active_employee('T Five', '7305', tests.id('hub_a1'), '01711007305', '7300000005'));
create temp table ht as select private.wf_today() as today;
grant select on ht to authenticated;

-- 1. nothing set: a mark stays "present" whatever the time (the old behaviour; no hub changes until a time is set)
select tests.login(tests.id('t_u1')); select public.att_self_mark('present');
reset role; reset request.jwt.claims;
update public.attendance_self_marks set marked_at = ((select today from ht) + time '11:30') at time zone 'Asia/Dhaka' where employee_id = tests.id('t1');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select p -> 'value' ->> 'final_status' = 'present' and (p -> 'value' ->> 'late_time') is null
                   from jsonb_array_elements(public.att_sheet_get(tests.id('hub_a1'), (select today from ht)) -> 'people') p where p ->> 'employee_id' = tests.id('t1')::text),
  'no time set: a late-hour mark is still present');
select tests.ok(public.att_sheet_get(tests.id('hub_a1'), (select today from ht)) -> 'times' ->> 'set' = 'false', 'the day says no time is set');

-- 2. who may set it
select tests.ok(tests.hk2t_sqlstate(format($$select public.att_hub_time_save(%L, '09:00', 10)$$, tests.id('hub_a1'))) = '42501', 'a hub manager cannot set the time');
select tests.login(tests.id('t_u1'));
select tests.ok(tests.hk2t_sqlstate(format($$select public.att_hub_time_save(%L, '09:00', 10)$$, tests.id('hub_a1'))) = '42501', 'staff cannot set the time');
select tests.login(tests.id('zonal_a'));
select tests.ok(tests.hk2t_sqlstate(format($$select public.att_hub_time_save(%L, '04:00', 10)$$, tests.id('hub_a1'))) = '22023', 'a start before 05:00 is refused');
select tests.ok(tests.hk2t_sqlstate(format($$select public.att_hub_time_save(%L, '09:00', 200)$$, tests.id('hub_a1'))) = '22023', 'more than 180 extra minutes is refused');
select tests.ok(tests.hk2t_sqlstate(format($$select public.att_hub_time_save(%L, 'nine', 5)$$, tests.id('hub_a1'))) = '22023', 'a wrong time is refused');
select tests.ok(tests.hk2t_sqlstate(format($$select public.att_hub_time_save(%L, '09:00', 10)$$, tests.id('hub_b1'))) = '42501', 'the zonal manager of another zone cannot set it');
select tests.ok((public.att_hub_time_save(tests.id('hub_a1'), '09:00', 10) ->> 'limit') = '09:10', 'the zonal manager sets 09:00 + 10 minutes: late after 09:10');

-- 3. the list shows both times and the gap to the morning cut-off
select tests.ok((select (h ->> 'start') = '09:00' and (h ->> 'grace')::int = 10 and (h ->> 'limit') = '09:10' and (h ->> 'can_edit')::boolean
                        and h ->> 'morning_end' is not null and h ->> 'gap_min' is not null
                   from jsonb_array_elements(public.att_hub_times_get(null) -> 'hubs') h where h ->> 'hub_id' = tests.id('hub_a1')::text),
  'the list has the start, the extra minutes, the late limit, the morning cut-off and the gap');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select not (h ->> 'can_edit')::boolean from jsonb_array_elements(public.att_hub_times_get(null) -> 'hubs') h where h ->> 'hub_id' = tests.id('hub_a1')::text),
  'the hub manager sees the time but cannot edit it');

-- 4. present at the limit, late one minute after it; the arrival time is the server time of the mark
reset role; reset request.jwt.claims;
select tests.login(tests.id('t_u2')); select public.att_self_mark('present');
select tests.login(tests.id('t_u3')); select public.att_self_mark('present');
select tests.login(tests.id('t_u4')); select public.att_self_mark('present');
reset role; reset request.jwt.claims;
update public.attendance_self_marks set marked_at = ((select today from ht) + time '09:02') at time zone 'Asia/Dhaka' where employee_id = tests.id('t2');
update public.attendance_self_marks set marked_at = ((select today from ht) + time '09:10:59') at time zone 'Asia/Dhaka' where employee_id = tests.id('t3');
update public.attendance_self_marks set marked_at = ((select today from ht) + time '09:11') at time zone 'Asia/Dhaka' where employee_id = tests.id('t4');
update public.attendance_self_marks set marked_at = ((select today from ht) + time '08:40') at time zone 'Asia/Dhaka' where employee_id = tests.id('t1');
select tests.login(tests.id('hub_mgr'));
create temp table hsheet as select public.att_sheet_get(tests.id('hub_a1'), (select today from ht)) as j;
grant select on hsheet to authenticated;
select tests.ok((select p -> 'value' ->> 'final_status' = 'present' from hsheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('t1')::text), 'marked 08:40: present');
select tests.ok((select p -> 'value' ->> 'final_status' = 'present' from hsheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('t2')::text), 'marked 09:02: present');
select tests.ok((select p -> 'value' ->> 'final_status' = 'present' from hsheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('t3')::text), 'marked 09:10:59: still present (the minute counts)');
select tests.ok((select p -> 'value' ->> 'final_status' = 'late' and p -> 'value' ->> 'late_time' = '09:11' and p -> 'value' ->> 'auto_status' = 'late'
                   from hsheet, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('t4')::text), 'marked 09:11: late, with the time 09:11');
select tests.ok((select (j -> 'times' ->> 'set')::boolean and j -> 'times' ->> 'limit' = '09:10' and j -> 'times' ->> 'start' = '09:00' from hsheet), 'the day carries the hub time');

-- 5. the manager's lines: what the system decided is kept next to what the manager wrote
select public.att_sheet_submit(tests.id('hub_a1'), (select today from ht), jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('t1'), 'manager_ok', true, 'final_status', 'present'),
  jsonb_build_object('employee_id', tests.id('t2'), 'manager_ok', true, 'final_status', 'present'),
  jsonb_build_object('employee_id', tests.id('t3'), 'manager_ok', true, 'final_status', 'late', 'late_time', '09:12', 'late_informed', true),
  jsonb_build_object('employee_id', tests.id('t4'), 'manager_ok', true, 'final_status', 'late', 'late_time', '09:11', 'late_informed', true),
  -- a paid leave written by hand: the date it was applied for in the outside company is kept; no comment needed
  jsonb_build_object('employee_id', tests.id('t5'), 'final_status', 'leave', 'absence_app_date', (select today - 3 from ht), 'absence_app_ref', 'PL-7')));
select tests.ok((select l.final_status = 'leave' and l.absence_app_date = (select today - 3 from ht) and l.absence_app_ref = 'PL-7' and l.note is null
                   from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.work_date = (select today from ht) and l.employee_id = tests.id('t5')),
  'a paid leave keeps its application date; the comment stays optional');
select tests.ok((select l.auto_status = 'present' and l.final_status = 'present' from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
                  where s.work_date = (select today from ht) and l.employee_id = tests.id('t1')), 'a line keeps the system''s present');
select tests.ok((select l.auto_status = 'present' and l.final_status = 'late' from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
                  where s.work_date = (select today from ht) and l.employee_id = tests.id('t3')), 'the manager made it late: the system''s present and the final late are both kept');
select tests.ok((select l.auto_status = 'late' and l.final_status = 'late' from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
                  where s.work_date = (select today from ht) and l.employee_id = tests.id('t4')), 'the system''s late is kept');
select tests.ok((select status = 'late' from public.attendance_records where employee_id = tests.id('t4') and work_date = (select today from ht))
            and (select status = 'present' from public.attendance_records where employee_id = tests.id('t1') and work_date = (select today from ht)),
  'one submit: the main attendance register has present and late');

-- 6. a change of the time starts today; an older day keeps the time it had
reset role; reset request.jwt.claims;
insert into public.att_hub_times (hub_id, zone_id, effective_from, start_time, grace_min)
  values (tests.id('hub_a1'), private.hub_zone(tests.id('hub_a1')), (select today - 20 from ht), time '08:00', 0);
select tests.ok((select (private.att_hub_time_json(tests.id('hub_a1'), (select today - 5 from ht))) ->> 'limit') = '08:00', 'an older day reads the older time (08:00)');
select tests.ok((select (private.att_hub_time_json(tests.id('hub_a1'), (select today from ht))) ->> 'limit') = '09:10', 'today reads the new time');
select tests.ok(private.att_auto_status(tests.id('hub_a1'), (select today - 5 from ht), ((select today - 5 from ht) + time '08:30') at time zone 'Asia/Dhaka') = 'late'
            and private.att_auto_status(tests.id('hub_a1'), (select today from ht), ((select today from ht) + time '08:30') at time zone 'Asia/Dhaka') = 'present',
  '08:30 was late on the older day and is on time today');
select tests.ok(private.att_auto_status(tests.id('hub_a1'), (select today - 30 from ht), ((select today - 30 from ht) + time '13:00') at time zone 'Asia/Dhaka') = 'present',
  'before any time was set: present as before');
select tests.login(tests.id('zonal_a'));
select public.att_hub_time_save(tests.id('hub_a1'), '09:30', 0);
select tests.ok((select count(*) = 2 from public.att_hub_times where hub_id = tests.id('hub_a1')) and (select grace_min = 0 and start_time = time '09:30' from public.att_hub_times where hub_id = tests.id('hub_a1') and effective_from = (select today from ht)),
  'saving again the same day replaces that day''s setting; the older setting rows stay');
select tests.ok((select l.final_status = 'late' and l.auto_status = 'late' from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
                  where s.work_date = (select today from ht) and l.employee_id = tests.id('t4')), 'the submitted day was not recalculated by the new time');
select tests.ok(tests.hk2t_sqlstate(format($$delete from public.att_hub_times where hub_id = %L$$, tests.id('hub_a1'))) is not null, 'a time setting cannot be deleted');

-- 7. the month: totals for every kind, the colour of every day, the hub's day counts
select tests.login(tests.id('hub_mgr'));
create temp table hmonth as select public.att_month_sheet(tests.id('hub_a1'), (select today from ht)) as j;
grant select on hmonth to authenticated;
select tests.ok((select (p -> 'totals' ->> 'present')::int = 1 and (p -> 'totals' ->> 'late')::int = 0 and (p -> 'totals' ->> 'attended')::int = 1 and p ->> 'present' = '1'
                   from hmonth, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('t1')::text), 'a person''s totals: present 1, attended 1 (old keys kept)');
select tests.ok((select (p -> 'totals' ->> 'late')::int = 1 and (p -> 'totals' ->> 'absent')::int = 0
                   from hmonth, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('t4')::text), 'a late person: late 1');
select tests.ok((select (j -> 'summary' ->> 'present')::int = 2 and (j -> 'summary' ->> 'late')::int = 2 and (j -> 'summary' ->> 'leave')::int = 1 from hmonth), 'the hub''s month summary counts present and late apart');
select tests.ok((select (d ->> 'present')::int = 2 and (d ->> 'late')::int = 2 and d ->> 'status' = 'submitted'
                   from hmonth, jsonb_array_elements(j -> 'by_date') d where d ->> 'date' = (select today::text from ht)), 'today''s calendar day: 2 present, 2 late, final');
select tests.ok((select (p -> 'marks' ->> (jsonb_array_length(j -> 'dates') - 1)) = 'late' from hmonth, jsonb_array_elements(j -> 'people') p where p ->> 'employee_id' = tests.id('t4')::text),
  'the day cells carry the exact kind (late), not only P');
rollback;
