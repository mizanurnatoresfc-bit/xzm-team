-- HK-Expense-01: hub expense register — who may submit, read and decide; the switch; vouchers; escalation guard.
begin;
select tests.fixture();
select tests.hr_fixture();

insert into tests.ids values ('staff_a1', tests.make_user('staff.a1@test.local', 'Staff A1'));
select tests.grant_role(tests.id('rider_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('staff_a1'), 'staff', 'hub', null, tests.id('hub_a1'));
-- one voucher file per test entry (as the storage service would store it after the upload policy allowed it)
insert into storage.objects(bucket_id, name, owner) values
  ('hk-expense-vouchers', tests.id('hub_a1') || '/' || tests.id('rider_login') || '/00000000-0000-0000-0000-000000000001.jpg', tests.id('rider_login')),
  ('hk-expense-vouchers', tests.id('hub_a1') || '/' || tests.id('rider_login') || '/00000000-0000-0000-0000-000000000002.jpg', tests.id('rider_login')),
  ('hk-expense-vouchers', tests.id('hub_a1') || '/' || tests.id('hub_mgr')     || '/00000000-0000-0000-0000-000000000003.pdf', tests.id('hub_mgr')),
  ('hk-expense-vouchers', tests.id('hub_a1') || '/' || tests.id('staff_a1')    || '/00000000-0000-0000-0000-000000000004.png', tests.id('staff_a1')),
  ('hk-expense-vouchers', tests.id('hub_a1') || '/' || tests.id('rider_login') || '/00000000-0000-0000-0000-000000000005.jpg', tests.id('rider_login'));
create temp table v as select
  tests.id('hub_a1') || '/' || tests.id('rider_login') || '/00000000-0000-0000-0000-000000000001.jpg' as r1,
  tests.id('hub_a1') || '/' || tests.id('rider_login') || '/00000000-0000-0000-0000-000000000002.jpg' as r2,
  tests.id('hub_a1') || '/' || tests.id('hub_mgr')     || '/00000000-0000-0000-0000-000000000003.pdf' as m1,
  tests.id('hub_a1') || '/' || tests.id('staff_a1')    || '/00000000-0000-0000-0000-000000000004.png' as s1;
grant select on v to authenticated;
create temp table td as select private.wf_today() as t;
grant select on td to authenticated;

-- ---------- escalation guard: the Administrator still hands out every role that carries the new permissions ----------
-- Owner decision: Admin keeps hk.expense.* (20261206120000_hk_expense_admin_grants.sql), so it can still assign these roles.
select tests.login(tests.id('admin'));
select tests.ok(exists (select 1 from public.user_admin_assignable_roles('hub', null, tests.id('hub_a1')) where code = 'hub_manager')
  and exists (select 1 from public.user_admin_assignable_roles('hub', null, tests.id('hub_a1')) where code = 'rider')
  and exists (select 1 from public.user_admin_assignable_roles('hub', null, tests.id('hub_a1')) where code = 'staff')
  and exists (select 1 from public.user_admin_assignable_roles('zone', tests.id('zone_a'), null) where code = 'zonal_manager'),
  'admin may still assign Hub Manager, Rider, Staff and Zonal Manager');
select tests.logout();

select tests.login(tests.id('super'));
select tests.ok((
    select count(distinct code) from public.user_admin_assignable_roles('hub', null, tests.id('hub_a1'))
    where code in ('hub_manager', 'rider', 'staff')
  ) = 3 and exists (
    select 1 from public.user_admin_assignable_roles('zone', tests.id('zone_a'), null)
    where code = 'zonal_manager'
  ), 'super admin can assign all four roles at their proper scope');
select tests.logout();

-- ---------- nobody outside may call it ----------
select tests.login_anon();
select tests.throws(format($$select public.hk_expense_book(%L, (select t from td))$$, tests.id('hub_a1')), 'anonymous cannot read the book');
select tests.login(tests.id('noroles'));
select tests.throws(format($$select public.hk_expense_book(%L, (select t from td))$$, tests.id('hub_a1')), 'a login with no role cannot read the book', '42501');
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select public.hk_expense_book(%L, (select t from td))$$, tests.id('hub_a1')), 'another hub''s manager cannot read this hub''s book', '42501');
select tests.logout();

-- ---------- the switch: off by default, so writing is refused ----------
select tests.login(tests.id('rider_login'));
select tests.ok((public.hk_expense_book(tests.id('hub_a1'), (select t from td)) ->> 'open')::boolean = false, 'the register starts switched off');
select tests.throws(format($$select public.hk_expense_submit(%L, (select t from td), 'transport', 120, 'ব্যাকআপ রাইডার ভাড়া', array[%L])$$,
  tests.id('hub_a1'), (select r1 from v)), 'while it is off nothing can be submitted', '55000');
select tests.logout();
insert into public.system_settings(key, value) values ('hub_registers.switches', '{"hub_expense": true}')
  on conflict (key) do update set value = public.system_settings.value || '{"hub_expense": true}';

-- ---------- submitting ----------
select tests.login(tests.id('rider_login'));
select tests.throws(format($$select public.hk_expense_submit(%L, (select t from td), 'fuel', 500, 'গাড়ির তেল', array[%L])$$,
  tests.id('hub_a1'), (select r1 from v)), 'a rider cannot submit Fuel (drivers only)', '42501');
select tests.throws(format($$select public.hk_expense_submit(%L, (select t from td) - 1, 'transport', 120, 'ব্যাকআপ রাইডার ভাড়া', array[%L])$$,
  tests.id('hub_a1'), (select r1 from v)), 'a new entry must be for today');
select tests.throws(format($$select public.hk_expense_submit(%L, (select t from td), 'transport', 0, 'ব্যাকআপ রাইডার ভাড়া', array[%L])$$,
  tests.id('hub_a1'), (select r1 from v)), 'a zero amount is refused');
select tests.throws(format($$select public.hk_expense_submit(%L, (select t from td), 'transport', 120, 'ব্যাকআপ রাইডার ভাড়া', array[%L])$$,
  tests.id('hub_a1'), (select m1 from v)), 'someone else''s voucher file is refused');
select tests.throws(format($$select public.hk_expense_submit(%L, (select t from td), 'transport', 120, 'ব্যাকআপ রাইডার ভাড়া', array[]::text[])$$,
  tests.id('hub_a1')), 'at least one voucher is needed');
create temp table e as select public.hk_expense_submit(tests.id('hub_a1'), (select t from td), 'transport', 120, 'ব্যাকআপ রাইডার ভাড়া', array[(select r1 from v)]) as rider_entry;
select tests.logout();
select tests.ok((select review_level = 'manager' and status = 'pending' from private.hk_expenses where id = (select rider_entry from e)),
  'a rider''s Transport entry waits for the hub manager');
select tests.login(tests.id('rider_login'));
select tests.throws(format($$select public.hk_expense_submit(%L, (select t from td), 'transport', 80, 'আবার একই ভাউচার', array[%L])$$,
  tests.id('hub_a1'), (select r1 from v)), 'one voucher cannot be used for two expenses');
select tests.throws(format($$select public.hk_expense_decide(%L, %L, 'approved')$$, tests.id('hub_a1'), (select rider_entry from e)),
  'the author cannot approve their own expense', '42501');
select tests.ok(jsonb_array_length(public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'entries') = 1
  and public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'settings' = 'null'::jsonb, 'the rider sees their own entry and no settings');
select tests.logout();

select tests.login(tests.id('staff_a1'));
select tests.ok(jsonb_array_length(public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'entries') = 0, 'staff do not see a rider''s entry');
select tests.ok(public.hk_expense_submit(tests.id('hub_a1'), (select t from td), 'cleaning', 60, 'হারপিক ও ঝাড়ু', array[(select s1 from v)]) is not null,
  'staff may submit Cleaning');
select tests.logout();

-- the hub manager's own entry always goes to the zonal manager
select tests.login(tests.id('hub_mgr'));
select public.hk_expense_submit(tests.id('hub_a1'), (select t from td), 'internet', 1500, 'ব্রডব্যান্ড বিল', array[(select m1 from v)]);
select tests.logout();
select tests.ok((select review_level = 'zonal' from private.hk_expenses where author = tests.id('hub_mgr')), 'a hub manager''s own entry needs the zonal manager');
create temp table e2 as select id as x from private.hk_expenses where author = tests.id('hub_mgr');
grant select on e2 to authenticated;
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.hk_expense_decide(%L, %L, 'approved')$$, tests.id('hub_a1'), (select x from e2)),
  'a hub manager cannot approve their own expense', '42501');
select tests.throws(format($$select public.hk_expense_decide(%L, %L, 'returned', 'নিজের এন্ট্রি')$$, tests.id('hub_a1'), (select x from e2)),
  'a hub manager cannot return their own expense either', '42501');

-- ---------- deciding ----------
select tests.throws(format($$select public.hk_expense_decide(%L, %L, 'returned', '')$$, tests.id('hub_a1'), (select rider_entry from e)),
  'returning needs a reason');
select public.hk_expense_decide(tests.id('hub_a1'), (select rider_entry from e), 'returned', 'ভাউচার অস্পষ্ট');
select tests.logout();
select tests.ok((select status = 'returned' from private.hk_expenses where id = (select rider_entry from e)), 'the hub manager returns the entry');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.hk_expense_decide(%L, %L, 'approved')$$, tests.id('hub_a1'), (select rider_entry from e)),
  'a decided entry cannot be decided again');
select tests.throws(format($$select public.hk_expense_set_category(%L, null, 'Snacks', 'নাশতা', '', true, 'manager', null)$$, tests.id('hub_a1')),
  'a hub manager cannot change categories', '42501');
select tests.logout();

-- the rider corrects the returned entry; the hub manager approves it
select tests.login(tests.id('rider_login'));
select public.hk_expense_submit(tests.id('hub_a1'), (select t from td), 'transport', 110, 'ব্যাকআপ রাইডার ভাড়া (সংশোধিত)', array[(select r2 from v)], false, (select rider_entry from e));
select tests.logout();
select tests.ok((select status = 'pending' and amount = 110 from private.hk_expenses where id = (select rider_entry from e)), 'the corrected entry is pending again');
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select public.hk_expense_decide(%L, %L, 'approved')$$, tests.id('hub_a1'), (select rider_entry from e)),
  'another hub''s manager cannot decide', '42501');
select tests.login(tests.id('hub_mgr'));
select public.hk_expense_decide(tests.id('hub_a1'), (select rider_entry from e), 'approved');
select tests.logout();
select tests.ok((select status = 'approved' from private.hk_expenses where id = (select rider_entry from e)), 'the hub manager approves the corrected entry');

-- the zonal manager decides the hub manager's own entry and may manage categories
select tests.login(tests.id('zonal_a'));
select public.hk_expense_decide(tests.id('hub_a1'), (select x from e2), 'approved', 'ঠিক আছে');
select tests.logout();
select tests.ok((select status = 'approved' from private.hk_expenses where author = tests.id('hub_mgr')), 'the zonal manager approves the hub manager''s entry');
select tests.login(tests.id('zonal_a'));
select tests.ok(public.hk_expense_set_category(tests.id('hub_a1'), 'transport', 'Transport', 'যাতায়াত', 'সীমা সহ', true, 'manager', 100) = 'transport',
  'the zonal manager sets a manager limit for Transport');
select tests.logout();

select tests.login(tests.id('rider_login'));
select public.hk_expense_submit(tests.id('hub_a1'), (select t from td), 'transport', 150, 'দূরের ডেলিভারি',
  array[tests.id('hub_a1') || '/' || tests.id('rider_login') || '/00000000-0000-0000-0000-000000000005.jpg']);
select tests.ok(not private.hk_expense_storage_access((select m1 from v), false), 'a rider cannot open the hub manager''s voucher');
select tests.ok(not private.hk_expense_storage_access(tests.id('hub_b1') || '/' || tests.id('rider_login') || '/00000000-0000-0000-0000-000000000009.jpg', true),
  'a rider cannot upload into another hub''s folder');
select tests.ok(private.hk_expense_storage_access((select r2 from v), false), 'a rider can open their own voucher');
select tests.logout();

select tests.ok((select review_level from private.hk_expenses where amount = 150) = 'zonal', 'an amount above the zone''s manager limit goes to the zonal manager');
select tests.ok((select count(*) from private.hk_expense_events) >= 7, 'every action is written to the event log');

-- ---------- another hub cannot open this hub's vouchers ----------
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(not private.hk_expense_storage_access((select r2 from v), false)
  and not private.hk_expense_storage_access((select m1 from v), false)
  and not private.hk_expense_storage_access((select s1 from v), false),
  'another hub''s manager cannot open any voucher attached in this hub');
select tests.ok(not private.hk_expense_storage_access(tests.id('hub_a1') || '/' || tests.id('hub_b_mgr') || '/00000000-0000-0000-0000-000000000008.jpg', true),
  'another hub''s manager cannot upload into this hub''s folder');
select tests.logout();
select tests.login(tests.id('staff_a1'));
select tests.ok(not private.hk_expense_storage_access((select r2 from v), false) and private.hk_expense_storage_access((select s1 from v), false),
  'staff open their own voucher but not a colleague''s');
select tests.logout();
select tests.login(tests.id('hub_mgr'));
select tests.ok(private.hk_expense_storage_access((select r2 from v), false) and private.hk_expense_storage_access((select s1 from v), false),
  'the hub''s own manager opens the vouchers they review');
select tests.logout();

-- ---------- the day total and the month total agree with the approved entries ----------
-- Approved so far today: rider 110 + hub manager 1500. Pending: staff 60, rider 150.
insert into private.hk_expenses(hub_id, author, work_date, code, category_en, category_bn, amount, purpose, review_level, status, vouchers) values
  (tests.id('hub_a1'), tests.id('rider_login'), date_trunc('month', (select t from td))::date, 'transport', 'Transport', 'যাতায়াত', 40.50,
    'মাসের প্রথম দিনের খরচ', 'manager', 'approved', array['month-start']),
  (tests.id('hub_a1'), tests.id('rider_login'), date_trunc('month', (select t from td))::date - 1, 'transport', 'Transport', 'যাতায়াত', 999,
    'আগের মাসের খরচ', 'manager', 'approved', array['last-month']);
select tests.login(tests.id('zonal_a'));
select tests.ok((
  with b as (select public.hk_expense_book(tests.id('hub_a1'), (select t from td)) as j)
  select (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(j -> 'entries') x where x ->> 'status' = 'approved')
    = (select (d ->> 'approved_amount')::numeric from jsonb_array_elements(j -> 'days') d where (d ->> 'work_date')::date = (select t from td))
  from b), 'the day total equals the approved entries of that day');
select tests.ok((select sum((d ->> 'approved_amount')::numeric) from jsonb_array_elements(
  public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'days') d) = 1650.50,
  'the month total is every approved entry of this month and nothing from last month');
select tests.ok((select sum((d ->> 'entries')::int) = 5 and sum((d ->> 'pending')::int) = 2 from jsonb_array_elements(
  public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'days') d), 'pending entries are counted but not added to the total');
select tests.ok(public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'days'
  = public.hk_expense_book(tests.id('hub_a1'), date_trunc('month', (select t from td))::date) -> 'days',
  'the month register is the same from any day of the month');
select tests.logout();
select tests.login(tests.id('rider_login'));
select tests.ok((select sum((d ->> 'approved_amount')::numeric) from jsonb_array_elements(
  public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'days') d) = 150.50, 'a rider''s month total covers only their own approved entries');
select tests.logout();

-- ---------- who may hand out Staff, Rider, Hub Manager and Zonal Manager ----------
-- Super Admin and (owner decision, 20261206120000) Administrator only: no zone, hub, staff or rider login may.
create temp table who as select k, tests.id(k) as id from unnest(array['zonal_a', 'hub_mgr', 'staff_a1', 'rider_login', 'hub_b_mgr']) k;
do $$
declare r record; n int;
begin
  for r in select * from who loop
    perform tests.login(r.id);
    select count(*) into n from (
      select code from public.user_admin_assignable_roles('hub', null, tests.id('hub_a1'))
      union all select code from public.user_admin_assignable_roles('zone', tests.id('zone_a'), null)
      union all select code from public.user_admin_assignable_roles('global', null, null)) x
      where code in ('staff', 'rider', 'hub_manager', 'zonal_manager');
    perform tests.logout();
    perform tests.ok(n = 0, r.k || ' cannot hand out Staff, Rider, Hub Manager or Zonal Manager');
  end loop;
end $$;
-- The one standing exception (20261116000400): a hub may give Rider / Staff to the hub login it made in the last 10 minutes.
-- An account that has ever signed in is out of a hub manager's reach.
update public.profiles set last_login_at = now() where id = tests.id('noroles');
select tests.login(tests.id('zonal_a'));
select tests.throws(format($$select public.user_admin_assign_role(%L, (select id from public.roles where code = 'hub_manager'), 'hub', null, %L)$$,
  tests.id('noroles'), tests.id('hub_a1')), 'a zonal manager cannot make someone a hub manager');
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.user_admin_assign_role(%L, (select id from public.roles where code = 'staff'), 'hub', null, %L)$$,
  tests.id('noroles'), tests.id('hub_a1')), 'a hub manager cannot give the staff role to an existing account');
select tests.throws(format($$select public.user_admin_assign_role(%L, (select id from public.roles where code = 'hub_manager'), 'hub', null, %L)$$,
  tests.id('noroles'), tests.id('hub_a1')), 'a hub manager cannot make someone a hub manager');
select tests.logout();

-- Use a separate fixture for the production role code without changing the system role.
insert into public.roles(code, name) values ('manager', 'Production Manager') on conflict (code) do nothing;
delete from public.role_permissions rp using public.roles r, public.permissions p
where rp.role_id = r.id and rp.permission_id = p.id and r.code = 'manager' and p.code like 'hk.expense.%';
\ir ../migrations/20261208160500_hk_expense_manager_role.sql
insert into tests.ids values ('prod_manager', tests.make_user('prod.manager@test.local', 'Production Manager'));
select tests.grant_role(tests.id('prod_manager'), 'manager', 'hub', null, tests.id('hub_a1'));
select tests.login(tests.id('prod_manager'));
select tests.ok((public.hk_expense_book(tests.id('hub_a1'), (select t from td)) ->> 'review')::boolean,
  'the production manager can review their own hub expense register');
select tests.ok(exists (
  select 1 from jsonb_array_elements(public.hk_expense_book(tests.id('hub_a1'), (select t from td)) -> 'categories') c
  where c ->> 'code' = 'internet' and (c ->> 'allowed')::boolean
), 'the production manager can submit standard manager categories');
select tests.throws(format($$select public.hk_expense_book(%L, (select t from td))$$, tests.id('hub_b1')),
  'the production manager cannot open another hub expense register', '42501');
select tests.logout();

rollback;
