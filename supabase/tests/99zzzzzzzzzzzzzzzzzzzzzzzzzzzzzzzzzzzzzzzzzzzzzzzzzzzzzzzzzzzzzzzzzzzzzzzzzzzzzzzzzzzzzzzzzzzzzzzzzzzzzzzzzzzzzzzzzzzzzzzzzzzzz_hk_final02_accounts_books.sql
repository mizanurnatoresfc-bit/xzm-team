-- HK-FINAL-02 — 20261202100000_hk_final02_accounts_books.sql
--   ডেলিভারি ও টাকা খাতা + হাবের খরচের খাতা read the Accounts daily sheet. Checks: "correction" is counted as sent back (was always 0),
--   a hub expense waiting for the zonal approver keeps the day out of "final", a rejected expense counts as sent back,
--   the expense total stays the Accounts sheet total, and nothing here writes.
begin;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values ('k_u1', tests.make_user('k.r1@test.local', 'K Rider'));
select tests.grant_role(tests.id('k_u1'), 'rider', 'hub', null, tests.id('hub_a1'));
insert into tests.ids values
  ('k_e1', tests.active_employee('K Rider', '7301', tests.id('hub_a1'), '01711007301', '7300000001', 15000, tests.id('k_u1')));
create temp table kd as select private.wf_today() - 1 as d1, private.wf_today() - 2 as d2, private.wf_today() - 3 as d3;
grant select on kd to authenticated;
-- d1: sheet sent back for correction · d2: approved, one expense waits for the zonal approver · d3: approved, one expense rejected
insert into public.da_sessions (hub_id, zone_id, account_date, status, started_by, submitted_at, verified_at)
select tests.id('hub_a1'), tests.id('zone_a'), x.d, x.st, tests.id('hub_mgr'), now(), case when x.st = 'approved' then now() end
  from (select d1 as d, 'correction' as st from kd union all select d2, 'approved' from kd union all select d3, 'approved' from kd) x;
insert into public.da_rider_lines (session_id, hub_id, zone_id, employee_id, rider_name, delivery_qty, pickup_qty, amount, paid_amount, due)
select s.id, s.hub_id, s.zone_id, tests.id('k_e1'), 'K Rider', 10, 2, 500, 500, 0 from public.da_sessions s where s.hub_id = tests.id('hub_a1');
insert into public.da_expenses (session_id, hub_id, zone_id, kind, expense_name, category, amount, bill_date, created_by)
select s.id, s.hub_id, s.zone_id, 'transport', 'Van fare', 'transport', 300, s.account_date, tests.id('k_u1')
  from public.da_sessions s where s.hub_id = tests.id('hub_a1');
update public.da_expenses x set approval_status = 'pending' from public.da_sessions s
 where s.id = x.session_id and s.account_date = (select d2 from kd);
update public.da_expenses x set approval_status = 'rejected' from public.da_sessions s
 where s.id = x.session_id and s.account_date = (select d3 from kd);

create function tests.k_day(p_kind text, p_date date) returns jsonb language sql as
  $$ select public.hk_register_day(tests.id('hub_a1'), p_kind, p_date) $$;
create function tests.k_dash(p_kind text, p_date date) returns jsonb language sql as
  $$ select b -> 'counts' from jsonb_array_elements(public.hk_register_dashboard(tests.id('hub_a1'), p_date, p_kind) -> 'books') b
      where b ->> 'kind' = p_kind $$;

select tests.login(tests.id('admin'));
-- delivery & cash
select tests.ok(tests.k_day('delivery_cash', (select d1 from kd)) ->> 'state' = 'review'
            and (tests.k_day('delivery_cash', (select d1 from kd)) -> 'figures' ->> 'correction')::boolean,
  'delivery: a sheet sent back for correction is "review" (being fixed), not an empty draft');
select tests.ok((tests.k_dash('delivery_cash', (select d1 from kd)) ->> 'returned')::int = 1,
  'delivery dashboard: the correction is counted as sent back (was always 0: Accounts says correction, not returned)');
select tests.ok(tests.k_day('delivery_cash', (select d2 from kd)) ->> 'state' = 'final'
            and (tests.k_dash('delivery_cash', (select d2 from kd)) ->> 'approved')::int = 1,
  'delivery: an approved sheet is final and approved');
-- hub expense
select tests.ok((select d ->> 'state' = 'review' and (d -> 'figures' ->> 'approvals_waiting')::int = 1
                        and (d -> 'figures' ->> 'approvals_waiting_amount')::numeric = 300 and (d -> 'figures' ->> 'total')::numeric = 300
                   from (select tests.k_day('hub_expense', (select d2 from kd)) d) x),
  'expense: approved sheet with an expense waiting for the zonal approver is NOT final; total = Accounts sheet total');
select tests.ok((select (c ->> 'approved')::int = 0 from (select tests.k_dash('hub_expense', (select d2 from kd)) c) x),
  'expense dashboard: the waiting expense is not counted approved');
select tests.ok((select d ->> 'state' = 'final' and (d -> 'figures' ->> 'rejected')::int = 1 and (d -> 'figures' ->> 'rejected_amount')::numeric = 300
                   from (select tests.k_day('hub_expense', (select d3 from kd)) d) x),
  'expense: a rejected expense is decided (day can be final) and shown apart');
select tests.ok((tests.k_dash('hub_expense', (select d3 from kd)) ->> 'returned')::int = 1,
  'expense dashboard: the rejected expense counts as sent back');
select tests.ok(tests.k_day('hub_expense', (select d1 from kd)) ->> 'state' = 'review'
            and (tests.k_dash('hub_expense', (select d1 from kd)) ->> 'returned')::int = 1,
  'expense: sheet in correction is review and counted as sent back');
-- permission: a rider cannot read these Accounts books
select tests.login(tests.id('k_u1'));
select tests.ok(coalesce((select (b ->> 'can_view')::boolean from jsonb_array_elements(public.hk_register_dashboard(tests.id('hub_a1'), (select d1 from kd), 'hub_expense') -> 'books') b), false) = false,
  'a rider does not see the hub expense dashboard');
select tests.logout();
rollback;
