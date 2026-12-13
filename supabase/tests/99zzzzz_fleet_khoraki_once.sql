-- খোরাকি: one person, one day, once — whatever the vehicle and whichever way it is asked for or given.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v text);
grant all on t to authenticated;

insert into tests.ids values
  ('hlp_login', tests.make_user('k.helper@test.local', 'Helper Login')),
  ('third_login', tests.make_user('k.third@test.local', 'Third Login')),
  ('acct_login', tests.make_user('k.acct@test.local', 'Accounts Only'));
insert into tests.ids values
  ('drv', tests.active_employee('Truck Driver', '801', tests.id('hub_a1'), '01711000801', '8010101010', 15000, tests.id('rider_login'))),
  ('hlp', tests.active_employee('Truck Helper', '802', tests.id('hub_a1'), '01711000802', '8020101010', 15000, tests.id('hlp_login'))),
  ('third', tests.active_employee('Pickup Helper', '803', tests.id('hub_a1'), '01711000803', '8030101010', 15000, tests.id('third_login')));
select tests.grant_role(tests.id('rider_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('hlp_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('third_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('hub_mgr'), 'accounts_manager', 'hub', null, tests.id('hub_a1'));     -- writes the hub's sheet
select tests.grant_role(tests.id('acct_login'), 'accounts_manager', 'hub', null, tests.id('hub_a1'));  -- approves vehicle costs, may not give the allowance

-- Two vehicles of the same hub. The driver (801) is on the crew of both: before this rule he was paid twice.
select tests.login(tests.id('zonal_a'));
insert into t values ('truck', public.fleet_vehicle_save('Natore Truck', 'DM-TA 11-2233', 'truck', tests.id('hub_a1'))::text);
insert into t values ('pickup', public.fleet_vehicle_save('Natore Pickup', 'DM-NA 22-3344', 'pickup', tests.id('hub_a1'))::text);
select public.fleet_set_crew((select v::uuid from t where k = 'truck'), 'driver', '801', 150);
select public.fleet_set_crew((select v::uuid from t where k = 'truck'), 'helper', '802', 100);
select public.fleet_set_crew((select v::uuid from t where k = 'pickup'), 'driver', '801', 150);
select public.fleet_set_crew((select v::uuid from t where k = 'pickup'), 'helper', '803', 120);
-- the crew has been on these vehicles for a week (an allowance is only given for a day the person was on the crew)
select tests.logout();
update public.vehicle_assignments set effective_from = private.da_today() - 7;

-- ---------- the crew's own request: one per person per day, no amount ----------
select tests.login(tests.id('hlp_login'));
insert into t values ('q_hlp', public.fleet_khoraki_request((select v::uuid from t where k = 'truck'), 'আজ দুই ট্রিপ')::text);
select tests.ok((select kind = 'khoraki' and status = 'open' and for_date = private.da_today() and by_employee = tests.id('hlp') and cost is null
                 from public.vehicle_requests where id = (select v::uuid from t where k = 'q_hlp')), 'a helper asks for today''s allowance; no amount is written');
select tests.throws(format($$select public.fleet_khoraki_request(%L)$$, (select v from t where k = 'truck')), 'the same person cannot ask twice for the same day', '23505');
select tests.throws(format($$select public.fleet_khoraki_request(%L)$$, (select v from t where k = 'pickup')), 'only a vehicle''s own crew may ask', '42501');
select tests.throws(format($$select public.fleet_request(%L, 'other', 'Advance', '{"meal_date":"2026-12-14","meal_amount":"500"}'::jsonb)$$, (select v from t where k = 'truck')),
  'an allowance cannot be asked for as an "other" request (by its fields)', '22023');
select tests.throws(format($$select public.fleet_request(%L, 'other', 'খোরাকি · হেল্পার · 500', '{}'::jsonb)$$, (select v from t where k = 'truck')),
  'an allowance cannot be asked for as an "other" request (by its title)', '22023');
select tests.throws(format($$select public.fleet_request(%L, 'khoraki', 'Allowance', '{}'::jsonb)$$, (select v from t where k = 'truck')),
  'the general request form cannot make an allowance request', '22023');
insert into t values ('q_other', public.fleet_request((select v::uuid from t where k = 'truck'), 'other', 'Tarpaulin is torn', '{}'::jsonb)::text);
select tests.ok((select kind = 'other' and status = 'open' from public.vehicle_requests where id = (select v::uuid from t where k = 'q_other')), 'an ordinary "other" request still works');

select tests.login(tests.id('rider_login'));
insert into t values ('q_drv', public.fleet_khoraki_request((select v::uuid from t where k = 'truck'))::text);
select tests.throws(format($$select public.fleet_khoraki_request(%L)$$, (select v from t where k = 'pickup')),
  'one request per person per day, even from the person''s other vehicle', '23505');
select tests.throws(format($$select public.vehicle_request_update(%L, 'done', null, 150)$$, (select v from t where k = 'q_drv')), 'a driver cannot finish their own allowance request', '42501');

-- a rejected request does not stand in the way of a new one
select tests.login(tests.id('third_login'));
insert into t values ('q_third_1', public.fleet_khoraki_request((select v::uuid from t where k = 'pickup'))::text);
select tests.login(tests.id('hub_mgr'));
select public.vehicle_request_update((select v::uuid from t where k = 'q_third_1'), 'rejected', 'আজ ট্রিপ হয়নি');
select tests.login(tests.id('third_login'));
insert into t values ('q_third_2', public.fleet_khoraki_request((select v::uuid from t where k = 'pickup'))::text);
select tests.ok((select v from t where k = 'q_third_1') <> (select v from t where k = 'q_third_2'), 'after a rejection the person may ask again');

-- ---------- finishing a request gives the allowance through the one place ----------
select tests.login(tests.id('acct_login'));
select tests.throws(format($$select public.fleet_request_done(%L, null, null)$$, (select v from t where k = 'q_hlp')),
  'someone who approves vehicle costs but may not give the allowance cannot finish an allowance request', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.fleet_request_done(%L, 500, null)$$, (select v from t where k = 'q_hlp')),
  'the amount of an allowance request is the crew setting, not a typed cost', '22023');
select tests.ok((select count(*) from public.vehicle_logs where kind = 'khoraki') = 0, 'a refused finish leaves no line behind');
insert into t values ('d_hlp', public.fleet_request_done((select v::uuid from t where k = 'q_hlp'), null, 'দেওয়া হলো')::text);
select tests.ok(((select v::jsonb from t where k = 'd_hlp') ->> 'posted')::boolean and (select v::jsonb from t where k = 'd_hlp') ->> 'voucher' like 'V-%',
  'finishing the request puts the allowance on the sheet with a voucher');
select tests.ok((select q.status = 'done' and q.cost = 100 and l.kind = 'khoraki' and l.amount = 100 and l.driver_id = tests.id('hlp') and l.da_expense_id is not null
                 from public.vehicle_requests q join public.vehicle_logs l on l.id = q.log_id where q.id = (select v::uuid from t where k = 'q_hlp')),
  'the request is closed with the crew setting''s amount and points to the allowance line');
select tests.throws(format($$select public.fleet_request_done(%L, null, null)$$, (select v from t where k = 'q_hlp')), 'a finished request cannot be finished again', '22023');

-- ---------- the manager's button: skips who already has the day, closes open requests ----------
insert into t values ('k_truck', public.fleet_khoraki_post((select v::uuid from t where k = 'truck'))::text);
select tests.ok((select count(*) from jsonb_array_elements((select v::jsonb from t where k = 'k_truck')) x where x ->> 'role' = 'helper' and (x ->> 'skipped')::boolean) = 1
            and (select count(*) from jsonb_array_elements((select v::jsonb from t where k = 'k_truck')) x where x ->> 'role' = 'driver' and (x ->> 'posted')::boolean) = 1,
  'the board skips the helper (already given through the request) and gives the driver');
select tests.ok((select q.status = 'done' and q.cost = 150 and l.driver_id = tests.id('drv') and l.kind = 'khoraki'
                 from public.vehicle_requests q join public.vehicle_logs l on l.id = q.log_id where q.id = (select v::uuid from t where k = 'q_drv')),
  'giving the allowance from the board closes the driver''s open request');
select tests.throws(format($$select public.fleet_request_done(%L, null, null)$$, (select v from t where k = 'q_drv')), 'the closed request cannot pay a second time', '22023');

-- the same driver is on the pickup too: the second vehicle must not pay him again
insert into t values ('k_pickup', public.fleet_khoraki_post((select v::uuid from t where k = 'pickup'))::text);
select tests.ok((select count(*) from jsonb_array_elements((select v::jsonb from t where k = 'k_pickup')) x where x ->> 'role' = 'driver' and (x ->> 'skipped')::boolean) = 1
            and (select count(*) from jsonb_array_elements((select v::jsonb from t where k = 'k_pickup')) x where x ->> 'role' = 'helper' and (x ->> 'posted')::boolean) = 1,
  'a person on two vehicles is given the day''s allowance once');
select tests.ok((select count(*) from public.vehicle_logs where kind = 'khoraki' and log_date = private.da_today() and removed_at is null) = 3
            and (select count(*) from (select driver_id from public.vehicle_logs where kind = 'khoraki' and log_date = private.da_today() and removed_at is null
                                        group by driver_id having count(*) > 1) d) = 0,
  'three people, three allowance lines, nobody twice');
select tests.ok((select count(*) from public.da_expenses where expense_name like 'খোরাকি%' and removed_at is null) = 3, 'three allowance lines are on the sheet');
select tests.ok((select status = 'done' and log_id is not null from public.vehicle_requests where id = (select v::uuid from t where k = 'q_third_2')),
  'the pickup helper''s open request is closed by the board as well');
select tests.ok((select count(*) from jsonb_array_elements(public.fleet_khoraki_post((select v::uuid from t where k = 'truck'))) x where (x ->> 'skipped')::boolean) = 2,
  'pressing again the same day skips everybody');
select tests.ok((select count(*) from public.vehicle_logs where kind = 'khoraki') = 3, 'and adds no line');

select tests.login(tests.id('hlp_login'));
select tests.throws(format($$select public.fleet_khoraki_request(%L)$$, (select v from t where k = 'truck')), 'once the day is given, it cannot be asked for again', '23505');

-- another day is another allowance
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) from jsonb_array_elements(public.fleet_khoraki_post((select v::uuid from t where k = 'truck'), private.da_today() - 1)) x where x ? 'amount') = 2,
  'yesterday''s allowance is its own day');
select tests.throws(format($$select public.fleet_khoraki_post(%L, %L)$$, (select v from t where k = 'truck'), private.da_today() + 1), 'a day in the future is refused', '22023');
select tests.ok(public.fleet_khoraki_post((select v::uuid from t where k = 'truck'), private.da_today() - 30) = '[]'::jsonb, 'a day before the person joined the crew gives nothing');

-- ---------- the database itself refuses a second line, whoever writes it ----------
select tests.logout();
select tests.throws(format($$insert into public.vehicle_logs (vehicle_id, hub_id, zone_id, kind, log_date, amount, driver_id, status)
                             values (%L, %L, %L, 'khoraki', private.da_today(), 150, %L, 'approved')$$,
                           (select v from t where k = 'pickup'), tests.id('hub_a1'), tests.id('zone_a'), tests.id('drv')),
  'a second live allowance line for the same person and day is refused by the table', '23505');
select tests.throws(format($$insert into public.vehicle_logs (vehicle_id, hub_id, zone_id, kind, log_date, amount, status)
                             values (%L, %L, %L, 'khoraki', private.da_today() - 5, 150, 'approved')$$,
                           (select v from t where k = 'pickup'), tests.id('hub_a1'), tests.id('zone_a')),
  'an allowance line must name its person', '23514');
select tests.throws(format($$insert into public.vehicle_logs (vehicle_id, hub_id, zone_id, kind, log_date, amount, driver_id, status)
                             values (%L, %L, %L, 'khoraki', private.da_today() - 5, 0, %L, 'approved')$$,
                           (select v from t where k = 'pickup'), tests.id('hub_a1'), tests.id('zone_a'), tests.id('drv')),
  'an allowance of zero is refused', '22023');
select tests.ok((select (k).log_id = (select id from public.vehicle_logs where kind = 'khoraki' and driver_id = tests.id('drv') and log_date = private.da_today()) and not (k).made
                 from private.fleet_khoraki_line((select v::uuid from t where k = 'pickup'), tests.id('drv'), private.da_today(), 999) k),
  'the one place gives back the line that is already there instead of making another');
insert into t select 'line_drv', id::text from public.vehicle_logs where kind = 'khoraki' and driver_id = tests.id('drv') and log_date = private.da_today();
select tests.throws(format($$update public.vehicle_logs set kind = 'other' where id = %L$$, (select v from t where k = 'line_drv')), 'an allowance line cannot become another kind of cost', '22023');
select tests.throws(format($$update public.vehicle_logs set driver_id = %L where id = %L$$, tests.id('third'), (select v from t where k = 'line_drv')), 'its person cannot be changed', '22023');
select tests.throws(format($$update public.vehicle_logs set log_date = log_date - 3 where id = %L$$, (select v from t where k = 'line_drv')), 'its day cannot be changed', '22023');
select tests.throws(format($$update public.vehicle_logs set amount = 500 where id = %L$$, (select v from t where k = 'line_drv')), 'its amount cannot be changed once it is on the sheet', '42501');
select tests.throws(format($$update public.vehicle_logs set da_expense_id = null where id = %L$$, (select v from t where k = 'line_drv')), 'it cannot be taken off its sheet line', '42501');
select tests.throws(format($$update public.vehicle_logs set removed_at = now() where id = %L$$, (select v from t where k = 'line_drv')),
  'it cannot be removed while its sheet line is live (a new one could then be paid)', '42501');
-- a cost line of another kind cannot be turned into an allowance
select tests.login(tests.id('rider_login'));
insert into t values ('fuel', public.vehicle_log_save((select v::uuid from t where k = 'truck'), 'fuel', 1050, null, null, 10, 'Padma Pump')::text);
select tests.throws(format($$select public.vehicle_log_save(%L, 'khoraki', 150)$$, (select v from t where k = 'truck')), 'the cost form cannot write an allowance', '22023');
select tests.logout();
select tests.throws(format($$update public.vehicle_logs set kind = 'khoraki' where id = %L$$, (select v from t where k = 'fuel')), 'another cost cannot be turned into an allowance', '22023');

-- an open request whose day was meanwhile given by another way: finishing it makes no second line
select tests.login(tests.id('third_login'));
select tests.throws(format($$select public.fleet_khoraki_request(%L)$$, (select v from t where k = 'pickup')), 'the pickup helper has today''s allowance already', '23505');
select tests.logout();
insert into public.vehicle_requests (no, vehicle_id, hub_id, zone_id, kind, title, by_employee, for_date)
values ('VQ-T0001', (select v::uuid from t where k = 'truck'), tests.id('hub_a1'), tests.id('zone_a'), 'khoraki', 'খোরাকি · ড্রাইভার', tests.id('drv'), private.da_today() - 1);
select tests.login(tests.id('hub_mgr'));
insert into t values ('d_late', public.fleet_request_done((select id from public.vehicle_requests where no = 'VQ-T0001'), null, null)::text);
select tests.ok(((select v::jsonb from t where k = 'd_late') ->> 'posted')::boolean
            and (select count(*) from public.vehicle_logs where kind = 'khoraki' and driver_id = tests.id('drv') and log_date = private.da_today() - 1) = 1
            and (select q.log_id = l.id from public.vehicle_requests q, public.vehicle_logs l
                  where q.no = 'VQ-T0001' and l.kind = 'khoraki' and l.driver_id = tests.id('drv') and l.log_date = private.da_today() - 1),
  'a request for a day that was already given is closed against that day''s line; nothing is paid twice');
select tests.logout();
select tests.throws(format($$insert into public.vehicle_requests (no, vehicle_id, hub_id, zone_id, kind, title, by_employee, for_date)
                             values ('VQ-T0002', %L, %L, %L, 'khoraki', 'খোরাকি', %L, private.da_today() - 9), ('VQ-T0003', %L, %L, %L, 'khoraki', 'খোরাকি', %L, private.da_today() - 9)$$,
                           (select v from t where k = 'truck'), tests.id('hub_a1'), tests.id('zone_a'), tests.id('drv'),
                           (select v from t where k = 'pickup'), tests.id('hub_a1'), tests.id('zone_a'), tests.id('drv')),
  'two live allowance requests for one person and day are refused by the table', '23505');
select tests.throws(format($$update public.vehicle_requests set kind = 'other', title = 'x' where id = %L$$, (select v from t where k = 'q_hlp')), 'an allowance request cannot become another kind', '22023');
select tests.throws(format($$update public.vehicle_requests set for_date = for_date - 2 where id = %L$$, (select v from t where k = 'q_hlp')), 'its day cannot be changed', '22023');

-- ---------- who may call what ----------
select tests.ok(not has_function_privilege('anon', 'public.fleet_khoraki_request(uuid, text)', 'execute')
            and has_function_privilege('authenticated', 'public.fleet_khoraki_request(uuid, text)', 'execute'), 'only signed-in people can ask for the allowance');
select tests.ok(not has_function_privilege('authenticated', 'private.fleet_khoraki_line(uuid, uuid, date, numeric)', 'execute')
            and not has_function_privilege('anon', 'private.fleet_khoraki_line(uuid, uuid, date, numeric)', 'execute'), 'nobody calls the line maker directly');

-- ---------- a correction stays possible: sheet line first, then the allowance line, then it can be given again ----------
update public.da_expenses set removed_at = now(), removed_by = tests.id('hub_mgr'), remove_reason = 'ভুল দিন'
 where id = (select da_expense_id from public.vehicle_logs where id = (select v::uuid from t where k = 'line_drv'));
update public.vehicle_logs set removed_at = now(), remove_reason = 'ভুল দিন' where id = (select v::uuid from t where k = 'line_drv');
select tests.login(tests.id('hub_mgr'));
insert into t values ('k_again', public.fleet_khoraki_post((select v::uuid from t where k = 'truck'))::text);
select tests.ok((select count(*) from jsonb_array_elements((select v::jsonb from t where k = 'k_again')) x where x ->> 'role' = 'driver' and (x ->> 'posted')::boolean) = 1
            and (select count(*) from public.vehicle_logs where kind = 'khoraki' and driver_id = tests.id('drv') and log_date = private.da_today() and removed_at is null) = 1,
  'after the sheet line and the allowance line are removed, the day can be given again — still exactly one live line');
rollback;
