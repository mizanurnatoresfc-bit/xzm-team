-- HK-02: the attendance register end to end. One manager submit = final (and on the main register), assigned staff appear by themselves,
-- the manager approves / writes / corrects / returns, the outside-company application date, the monthly and old views, and who may do what.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into public.positions (department_id, code, name, name_bn) values (tests.id('dept_ops'), 'MANAGER', 'Manager', 'ম্যানেজার');

create function tests.hk2_sqlstate(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;

insert into tests.ids values
  ('hk2_u1', tests.make_user('hk2.s1@test.local', 'HK2 Staff One Login')),
  ('hk2_u4', tests.make_user('hk2.s4@test.local', 'HK2 Staff Four Login'));
select tests.grant_role(tests.id('hk2_u1'), 'staff', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('hk2_u4'), 'staff', 'hub', null, tests.id('hub_a1'));
insert into tests.ids values
  ('hk2_s1', tests.active_employee('HK2 Staff One', '7101', tests.id('hub_a1'), '01711007101', '7100000001', 15000, tests.id('hk2_u1'))),
  ('hk2_s2', tests.active_employee('HK2 Staff Two', '7102', tests.id('hub_a1'), '01711007102', '7100000002')),
  ('hk2_s3', tests.active_employee('HK2 Staff Three', '7103', tests.id('hub_a1'), '01711007103', '7100000003')),
  ('hk2_s4', tests.active_employee('HK2 Staff Four', '7104', tests.id('hub_a1'), '01711007104', '7100000004', 15000, tests.id('hk2_u4'))),
  ('hk2_mg', tests.active_employee('HK2 Hub Boss', '7105', tests.id('hub_a1'), '01711007105', '7100000005', 20000, tests.id('hub_mgr'))),
  ('hk2_o1', tests.active_employee('HK2 Other Hub', '7106', tests.id('hub_a2'), '01711007106', '7100000006'));
update public.employees set position_id = (select id from public.positions where code = 'MANAGER') where id = tests.id('hk2_mg');
-- an attendance duty row for one of them (the hub's own staff; the sheet lists every active staff member anyway)
insert into public.wf_register_duty (hub_id, register_kind, employee_id, is_backup, assigned_by)
values (tests.id('hub_a1'), 'attendance', tests.id('hk2_s3'), false, tests.id('hub_mgr'));

create temp table hk2 as select private.wf_today() as today;
grant select on hk2 to authenticated;

-- ---------- 1. the register lists the assigned staff by itself ----------
select tests.login(tests.id('hk2_u1'));
select public.att_self_mark('present');
select tests.login(tests.id('hk2_u4'));
select public.att_self_mark('present');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select jsonb_array_length(g -> 'people') = 5 and g -> 'sheet' = 'null'::jsonb
                    and (select count(*) = 5 from jsonb_array_elements(g -> 'people') p where p ->> 'name' like 'HK2 %' and p ->> 'name' <> 'HK2 Other Hub')
                    and (select count(*) = 2 from jsonb_array_elements(g -> 'people') p where p -> 'mark' <> 'null'::jsonb)
                   from public.att_sheet_get(tests.id('hub_a1')) g),
  'the hub''s five staff, the duty person included, are on the register with nobody added by hand; two gave their own mark');

-- the dashboard counts the same people as assigned
select tests.ok((select (b -> 'counts' ->> 'total_assigned')::int = 5 and (b -> 'counts' ->> 'submitted')::int = 0 and (b -> 'counts' ->> 'pending')::int = 5
                   from jsonb_array_elements(public.hk_register_dashboard(tests.id('hub_a1'), (select today from hk2), 'attendance') -> 'books') b),
  'HK-01 dashboard: everyone on the register is assigned, nobody has a line yet');

-- ---------- 2. who may write ----------
select tests.login(tests.id('hk2_u1'));
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_save(%L, %L, '[]')$$, tests.id('hub_a1'), (select today from hk2))) = '42501', 'a staff member cannot write the register');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_get(%L)$$, tests.id('hub_a1'))) = '42501', 'another hub''s manager cannot even open it');

-- ---------- 3. return a staff member's own attendance ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk2_sqlstate(format($$select public.wf_review_return_mark(%L, now(), '')$$, (select m.id from public.attendance_self_marks m where m.employee_id = tests.id('hk2_s4')))) = '22023',
  'returning needs a reason');
select public.wf_review_return_mark((select m.id from public.attendance_self_marks m where m.employee_id = tests.id('hk2_s4')),
  (select m.marked_at from public.attendance_self_marks m where m.employee_id = tests.id('hk2_s4')), 'I did not see you at the hub');
select tests.ok((select status = 'rejected' from public.attendance_self_marks where employee_id = tests.id('hk2_s4')), 'the staff member''s own attendance is turned down with the reason');
select tests.ok((select (b -> 'counts' ->> 'returned')::int = 1
                    and (select count(*) = 1 from jsonb_array_elements(b -> 'names' -> 'returned') x where x ->> 'name' = 'HK2 Staff Four')
                   from jsonb_array_elements(public.hk_register_dashboard(tests.id('hub_a1'), (select today from hk2), 'attendance') -> 'books') b),
  'HK-01 dashboard: the returned one shows under সংশোধনে ফেরত with the name');
select tests.login(tests.id('hk2_u4'));
select tests.ok(tests.hk2_sqlstate(format($$select public.wf_review_return_mark(%L, now(), 'self')$$, (select m.id from public.attendance_self_marks m where m.employee_id = tests.id('hk2_s4')))) = '42501',
  'a staff member cannot return anybody''s attendance');

-- ---------- 4. write, approve, correct ----------
select tests.login(tests.id('hub_mgr'));
-- the application date in the outside company's system cannot be in the future
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_save(%L, %L, %L::jsonb)$$, tests.id('hub_a1'), (select today from hk2),
  jsonb_build_array(jsonb_build_object('employee_id', tests.id('hk2_s2'), 'final_status', 'absent', 'absence_app_date', (select today + 1 from hk2))))) = '22023',
  'an outside-company application date after today is refused');
-- draft: the manager approves two, writes the others
select public.att_sheet_save(tests.id('hub_a1'), (select today from hk2), jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('hk2_s1'), 'manager_ok', true, 'final_status', 'present'),
  jsonb_build_object('employee_id', tests.id('hk2_s2'), 'final_status', 'absent', 'absence_app_date', (select today - 1 from hk2), 'absence_app_ref', 'OUT-77'),
  jsonb_build_object('employee_id', tests.id('hk2_s3'), 'final_status', 'absent', 'unauthorized', true)));
select tests.ok((select (b -> 'counts' ->> 'submitted')::int = 4 and (b -> 'counts' ->> 'returned')::int = 1 and (b -> 'counts' ->> 'pending')::int = 1
                    and (select count(*) = 1 from jsonb_array_elements(b -> 'names' -> 'pending') x where x ->> 'name' = 'HK2 Hub Boss')
                   from jsonb_array_elements(public.hk_register_dashboard(tests.id('hub_a1'), (select today from hk2), 'attendance') -> 'books') b),
  'draft saved: three written lines plus the returned one count as given, the returned one is still returned, only the manager''s own line is pending');
-- an incomplete register is not submitted (no half-final day)
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_submit(%L, %L)$$, tests.id('hub_a1'), (select today from hk2))) = '22023', 'an unfinished register cannot be submitted');
-- correct a line, then finish the rest (the returned person is written by the manager; the manager''s own line too)
select public.att_sheet_save(tests.id('hub_a1'), (select today from hk2), jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('hk2_s3'), 'final_status', 'present', 'online_reason', 'no phone signal')));
select tests.ok((select (p -> 'value' ->> 'final_status') = 'present' from jsonb_array_elements(public.att_sheet_get(tests.id('hub_a1')) -> 'people') p where p ->> 'employee_id' = tests.id('hk2_s3')::text),
  'a draft line can be corrected before submitting');

-- ---------- 5. one submit = final and on the main register ----------
select tests.ok((public.att_sheet_submit(tests.id('hub_a1'), (select today from hk2), jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('hk2_s4'), 'manager_ok', false, 'final_status', 'absent', 'absence_reason', 'staff marked present, was not at the hub'),
  jsonb_build_object('employee_id', tests.id('hk2_mg'), 'final_status', 'present', 'online_reason', 'on duty at the hub'))) ->> 'lines')::int = 4,
  'the manager submits once: four staff go on the main register, the manager''s own line waits for the zonal manager');
select tests.ok((select s.status = 'submitted' from public.att_day_sheets s where s.hub_id = tests.id('hub_a1') and s.work_date = (select today from hk2)), 'the day is submitted');
select tests.ok((select count(*) = 4 from public.attendance_records r where r.work_date = (select today from hk2) and r.employee_id in (tests.id('hk2_s1'), tests.id('hk2_s2'), tests.id('hk2_s3'), tests.id('hk2_s4'))
                   and r.status in ('present', 'absent')),
  'submitting put every written line on the main attendance register at once');
select tests.ok((select status = 'absent' from public.attendance_records where employee_id = tests.id('hk2_s2') and work_date = (select today from hk2)) and
                (select absence_app_date = (select today - 1 from hk2) and absence_app_ref = 'OUT-77' from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id
                  where l.employee_id = tests.id('hk2_s2') and s.work_date = (select today from hk2)),
  'the outside-company application date and reference are kept on the line');
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_submit(%L, %L)$$, tests.id('hub_a1'), (select today from hk2))) = 'P0001', 'there is no second submit: the day is already final');
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_save(%L, %L, '[]')$$, tests.id('hub_a1'), (select today from hk2))) = 'P0001', 'a submitted day is locked for the manager');
-- HK-01 shows it as চূড়ান্ত
select tests.ok((select d ->> 'state' = 'final' and (d -> 'figures' ->> 'absent')::int = 2 from (select public.hk_register_day(tests.id('hub_a1'), 'attendance', (select today from hk2)) d) x),
  'HK-01 archive: the day is final with the two absences');
select tests.ok((select (b -> 'counts' ->> 'submitted')::int = 5 and (b -> 'counts' ->> 'returned')::int = 0 and (b -> 'counts' ->> 'pending')::int = 0
                   from jsonb_array_elements(public.hk_register_dashboard(tests.id('hub_a1'), (select today from hk2), 'attendance') -> 'books') b),
  'HK-01 dashboard after the submit: all five done, none returned any more');

-- ---------- 6. the manager's own line waits for the zonal manager ----------
select tests.ok((select (p ->> 'self_pending')::boolean from jsonb_array_elements(public.att_sheet_get(tests.id('hub_a1')) -> 'people') p where p ->> 'employee_id' = tests.id('hk2_mg')::text),
  'the manager''s own line is marked as waiting for the zonal manager');
select tests.login(tests.id('zonal_a'));
select tests.ok((select (public.att_sheet_get(tests.id('hub_a1')) -> 'can' ->> 'confirm_self')::boolean), 'the zonal manager may confirm it');
select public.att_sheet_confirm_self((select (p ->> 'line_id')::uuid from jsonb_array_elements(public.att_sheet_get(tests.id('hub_a1')) -> 'people') p where p ->> 'employee_id' = tests.id('hk2_mg')::text));
select tests.ok(exists (select 1 from public.attendance_records where employee_id = tests.id('hk2_mg') and work_date = (select today from hk2) and status = 'present'), 'confirmed: the manager''s own day is on the register');

-- ---------- 7. only the zonal manager reopens; then the manager corrects and submits again ----------
select tests.login(tests.id('hub_mgr'));
insert into tests.ids select 'hk2_sheet', id from public.att_day_sheets where hub_id = tests.id('hub_a1') and work_date = (select today from hk2);
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_unlock(%L, 'fix')$$, tests.id('hk2_sheet'))) = '42501', 'the hub manager cannot unlock');
select tests.login(tests.id('zonal_a'));
select public.att_sheet_unlock(tests.id('hk2_sheet'), 'staff three arrived late');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select (g -> 'can' ->> 'edit')::boolean and g -> 'sheet' ->> 'status' = 'draft' from public.att_sheet_get(tests.id('hub_a1')) g), 'unlocked: the manager can correct');
select public.att_sheet_submit(tests.id('hub_a1'), (select today from hk2), jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('hk2_s3'), 'final_status', 'late', 'late_time', '10:30', 'online_reason', 'no phone signal')));
select tests.ok((select status = 'late' from public.attendance_records where employee_id = tests.id('hk2_s3') and work_date = (select today from hk2))
            and (select d ->> 'state' = 'final' from (select public.hk_register_day(tests.id('hub_a1'), 'attendance', (select today from hk2)) d) x),
  'corrected and submitted again: the register has the new status and the day is final again');

-- ---------- 8. daily, monthly, old ----------
select tests.ok((select (p ->> 'present')::int >= 1 and p -> 'cells' ->> -1 in ('P') from jsonb_array_elements(public.att_month_sheet(tests.id('hub_a1')) -> 'people') p where p ->> 'employee_id' = tests.id('hk2_s1')::text),
  'monthly view: the day counts for the staff member');
select tests.ok((select jsonb_array_length(public.hk_register_months(tests.id('hub_a1'), 'attendance')) >= 1), 'old days: the archive lists the month');

select tests.login_anon();
select tests.ok(tests.hk2_sqlstate(format($$select public.att_sheet_get(%L)$$, tests.id('hub_a1'))) = '42501', 'not signed in: nothing');
rollback;
