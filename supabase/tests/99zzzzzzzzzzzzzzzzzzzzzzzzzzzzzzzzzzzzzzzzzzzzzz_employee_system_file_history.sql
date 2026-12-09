begin;
select tests.fixture();
select tests.hr_fixture();

insert into tests.ids values
  ('system_file_a', tests.active_employee('System File A', '841', tests.id('hub_a2'), '01711000841', '8410101010', 12000)),
  ('system_file_b', tests.active_employee('System File B', '842', tests.id('hub_b1'), '01711000842', '8420202020', 12000));
insert into public.employee_status_history (employee_id, from_status, to_status, effective_date)
values (tests.id('system_file_a'), 'applicant', 'active', current_date - 1),
       (tests.id('system_file_b'), 'applicant', 'active', current_date - 1);

select tests.login(tests.id('zonal_a'));
select public.hr_transfer_employee(tests.id('system_file_a'), tests.id('hub_a1'),
  tests.id('dept_ops'), tests.id('pos_rider'), null, current_date, 'Rebalance');
select public.hr_change_status(tests.id('system_file_a'), 'inactive', current_date, 'Break');
select public.hr_change_status(tests.id('system_file_a'), 'active', current_date, 'Returned');

select tests.ok((select count(*) = 4 from public.hr_system_file_history((now() at time zone 'Asia/Dhaka')::date, (now() at time zone 'Asia/Dhaka')::date) where employee_code = '841'),
  'joining, transfer, inactive and active are distinct system records');
select tests.ok((select count(*) = 1 from public.hr_system_file_history((now() at time zone 'Asia/Dhaka')::date, (now() at time zone 'Asia/Dhaka')::date)
  where employee_code = '841' and action = 'transfer' and from_hub = 'Hub A2' and to_hub = 'Hub A1' and reason = 'Rebalance'),
  'system transfer workbook has the original and destination hubs');
select tests.ok((select count(*) = 1 from public.hr_system_file_history((now() at time zone 'Asia/Dhaka')::date, (now() at time zone 'Asia/Dhaka')::date)
  where employee_code = '841' and action = 'add_new' and from_status = 'applicant' and effective_date = current_date - 1),
  'joining is recorded on its own effective date even when completed later');
select tests.ok((select count(*) = 0 from public.hr_system_file_history((now() at time zone 'Asia/Dhaka')::date, (now() at time zone 'Asia/Dhaka')::date) where employee_code = '842'),
  'the system workbook feed excludes employees outside the approver scope');
select tests.logout();

select tests.login(tests.id('hub_b_mgr'));
select tests.throws($$select * from public.hr_system_file_history(current_date, current_date)$$,
  'hub manager cannot get system files without employee approval access', '42501');
select tests.logout();
rollback;
