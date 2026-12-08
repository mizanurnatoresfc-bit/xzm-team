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
select tests.login(tests.id('hub_mgr'));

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
create temp table e2 as select id as x from private.hk_expenses where author = tests.id('hub_mgr');
grant select on e2 to authenticated;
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
