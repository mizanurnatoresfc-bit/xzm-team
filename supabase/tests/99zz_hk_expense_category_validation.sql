-- Expense settings validate limits and the displayed approval level before writing.
begin;
select tests.fixture();
select tests.login(tests.id('zonal_a'));

select tests.throws($$select public.hk_expense_set_category(tests.id('hub_a1'), 'fuel',
  'Fuel', 'জ্বালানি', '', true, 'manager', 19.999)$$, 'expense limit is not rounded silently', '22023');
select tests.throws($$select public.hk_expense_set_category(tests.id('hub_a1'), 'fuel',
  'Fuel', 'জ্বালানি', '', true, 'manager', 'NaN'::numeric)$$, 'expense limit must be finite', '22023');
select tests.throws($$select public.hk_expense_set_category(tests.id('hub_a1'), 'fuel',
  'Fuel', 'জ্বালানি', '', true, 'manager', 10000000000)$$, 'expense limit must fit stored money', '22023');
select tests.throws($$select public.hk_expense_set_category(tests.id('hub_a1'), 'fuel',
  'Fuel', 'জ্বালানি', '', true, 'manager', 0)$$, 'expense limit must be above zero', '22023');
select tests.throws($$select public.hk_expense_set_category(tests.id('hub_a1'), 'fuel',
  'Fuel', 'জ্বালানি', '', null, 'manager', null)$$, 'expense category active state is required', '22023');
select tests.throws($$select public.hk_expense_set_category(tests.id('hub_a1'), 'fuel',
  'Fuel', 'জ্বালানি', '', true, 'unknown', null)$$, 'expense category requires a known approval level', '22023');
select tests.throws($$select public.hk_expense_set_category(tests.id('hub_a1'), 'office_rent',
  'Office Rent', 'অফিস ভাড়া', '', true, 'manager', null)$$, 'built-in zonal approval cannot be lowered', '22023');
select tests.ok(public.hk_expense_set_category(tests.id('hub_a1'), 'fuel',
  'Fuel', 'জ্বালানি', '', true, 'manager', 19.99) = 'fuel', 'a valid expense limit saves');
select tests.ok(exists (
  select 1 from jsonb_array_elements(public.hk_expense_book(tests.id('hub_a1'),
    (now() at time zone 'Asia/Dhaka')::date)->'categories') c
  where c->>'code' = 'fuel' and (c->>'manager_limit')::numeric = 19.99
), 'the expense book returns the exact saved limit');
select tests.ok(public.hk_expense_set_category(tests.id('hub_a1'), 'office_rent',
  'Office Rent', 'অফিস ভাড়া', '', true, 'zonal', null) = 'office_rent', 'built-in zonal category stays configurable');
rollback;
