-- তালিকার টুল কন্ট্রোল: মাস্টার সুইচ, রোল অনুযায়ী, পেজ অনুযায়ী, আর Export-এ ডাটাবেসের যাচাই।
begin;
select tests.fixture();

-- everything starts on
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.list_tools_effective('employees') = '{"table":true,"card":true,"list":true,"select":true,"print":true,"excel":true,"pdf":true}'::jsonb, 'starts with every tool on');
select public.list_output_check('employees', 'excel', 3);
select tests.ok(true, 'an export is allowed while on');

-- only the settings owner can read or save the config
select tests.throws($$select public.list_tools_config()$$, 'a hub manager cannot read the config', '42501');
select tests.throws($$select public.list_tools_save('{"master":{"excel":false}}')$$, 'a hub manager cannot save the config', '42501');
select tests.login_anon();
select tests.throws($$select public.list_tools_effective('employees')$$, 'not signed in: nothing', '42501');
select tests.throws($$select public.list_output_check('employees', 'print')$$, 'not signed in: no print', '42501');

-- validation
select tests.login(tests.id('super'));
select tests.throws($$select public.list_tools_save('{"master":{"fax":false}}')$$, 'an unknown tool is refused', '22023');
select tests.throws($$select public.list_tools_save('{"master":{"excel":"no"}}')$$, 'a switch is true or false', '22023');
select tests.throws($$select public.list_tools_save('{"roles":{"nobody":{"excel":false}}}')$$, 'an unknown role is refused', '22023');
select tests.throws($$select public.list_tools_save('{"pages":{"Bad Page":{"hub_manager":{"excel":false}}}}')$$, 'a bad page name is refused', '22023');
select tests.throws($$select public.list_tools_save('{"other":{}}')$$, 'an unknown part is refused', '22023');

-- master off, role off, page off
select public.list_tools_save('{"master":{"pdf":false,"card":true},
  "roles":{"hub_manager":{"print":false}},
  "pages":{"employees":{"zonal_manager":{"excel":false}}}}');
select tests.ok(public.list_tools_config() = '{"master":{"pdf":false},"roles":{"hub_manager":{"print":false}},"pages":{"employees":{"zonal_manager":{"excel":false}}}}'::jsonb, 'only what is off is kept');

select tests.login(tests.id('hub_mgr'));
select tests.ok(public.list_tools_effective('employees') = '{"table":true,"card":true,"list":true,"select":true,"print":false,"excel":true,"pdf":false}'::jsonb, 'hub manager: print off (role), pdf off (master)');
select tests.throws($$select public.list_output_check('employees', 'print')$$, 'the database refuses a print that is off', '42501');
select tests.throws($$select public.list_output_check('hubs', 'pdf')$$, 'the master switch applies on every page', '42501');
select public.list_output_check('hubs', 'excel');
select tests.ok(true, 'excel is still allowed for the hub manager');

select tests.login(tests.id('zonal_a'));
select tests.ok(public.list_tools_effective('employees') ->> 'excel' = 'false', 'zonal manager: excel off on the employees page');
select tests.ok(public.list_tools_effective('hubs') ->> 'excel' = 'true', 'zonal manager: excel on for another page');
select tests.ok(public.list_tools_effective('hubs') ->> 'print' = 'true', 'the hub manager role switch does not touch the zonal manager');
select tests.throws($$select public.list_output_check('employees', 'excel')$$, 'page switch: the database refuses excel there', '42501');
select public.list_output_check('hubs', 'excel');
select tests.ok(true, 'excel works on the other page');

-- a Super Admin, and a person with no role, are not locked out
select tests.login(tests.id('super'));
select tests.ok(public.list_tools_effective('employees') = '{"table":true,"card":true,"list":true,"select":true,"print":true,"excel":true,"pdf":true}'::jsonb, 'a Super Admin always has everything');
select tests.login(tests.id('noroles'));
select tests.ok(public.list_tools_effective('employees') ->> 'print' = 'true', 'no role: the permissions themselves decide');

-- not logging (a page that logs the export itself) still checks
select tests.login(tests.id('hub_mgr'));
select public.list_output_check('hubs', 'excel', 2, false);
select tests.ok(true, 'p_log = false: allowed and checked');
select tests.login(tests.id('super'));
select tests.ok((select count(*) = 1 from public.audit_logs where action = 'EXPORT' and module = 'system' and record_id = 'employees'), 'the allowed export is in the audit log');
select tests.ok((select count(*) = 0 from public.audit_logs where action = 'EXPORT' and record_id = 'hubs' and new_data ->> 'rows' = '2'), 'p_log = false writes no audit line');
select tests.login(tests.id('hub_mgr'));
select tests.throws($$select public.list_output_check('employees', 'print', 2, false)$$, 'p_log = false still refuses', '42501');
select tests.throws($$select public.list_output_check('employees', 'fax')$$, 'an unknown action is refused', '22023');
select tests.throws($$select private.list_tool_allowed('print', null)$$, 'the private check is not callable from the browser', '42501');
select 'done';
rollback;
