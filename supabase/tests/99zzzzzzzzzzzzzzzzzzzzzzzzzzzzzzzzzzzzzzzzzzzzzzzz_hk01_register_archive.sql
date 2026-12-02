-- HK-01: main register archive (read-only). Five books, year -> month -> date, honest day states, permission scope.
begin;
select tests.fixture();
select tests.hr_fixture();

create function tests.hk_sqlstate(statement text) returns text language plpgsql as $$
begin
  execute statement;
  return null;
exception when others then
  return sqlstate;
end $$;

create function tests.hk_state(p_kind text, p_date date) returns text language sql stable as $$
  select r ->> 'state' from jsonb_array_elements(public.hk_register_days(tests.id('hub_a1'), p_kind, date_trunc('month', p_date::timestamp)::date)) r
   where (r ->> 'date')::date = p_date
$$;
grant execute on function tests.hk_state(text, date) to authenticated;

insert into tests.ids values
  ('hk_acct',  tests.make_user('hk.acct@test.local', 'HK Accountant')),
  ('hk_rider', tests.make_user('hk.rider@test.local', 'HK Rider Login'));
select tests.grant_role(tests.id('hk_acct'), 'accountant', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('hk_rider'), 'rider', 'hub', null, tests.id('hub_a1'));
insert into tests.ids values
  ('hk_e1', tests.active_employee('HK Rider One', '9101', tests.id('hub_a1'), '01711009101', '9100000001', 15000, tests.id('hk_rider'))),
  ('hk_e2', tests.active_employee('HK Rider Two', '9102', tests.id('hub_a1'), '01711009102', '9100000002'));

-- Dates: an old month, yesterday, the day before, three days ago. The business clock decides "today".
create temp table hk_d as select
  private.wf_today() as today,
  (date_trunc('month', private.wf_today()::timestamp) - interval '2 month')::date + 4 as old,
  private.wf_today() - 1 as d1,
  private.wf_today() - 2 as d2,
  private.wf_today() - 3 as d3;
grant select on hk_d to authenticated;

-- ---------- seed (as the owner role: the archive only reads) ----------
-- attendance: old day submitted, yesterday still a draft
with s as (
  insert into public.att_day_sheets (hub_id, zone_id, work_date, status, submitted_at)
  select tests.id('hub_a1'), tests.id('zone_a'), old, 'submitted', now() from hk_d
  union all select tests.id('hub_a1'), tests.id('zone_a'), d1, 'draft', null from hk_d
  returning id, work_date)
insert into public.att_day_lines (sheet_id, employee_id, final_status)
select s.id, tests.id('hk_e1'), 'present' from s union all
select s.id, tests.id('hk_e2'), case when s.work_date = (select d1 from hk_d) then null else 'absent' end from s;

-- delivery_cash + hub_expense share the Accounts sheet: old approved, d1 submitted, d2 open, d3 approved with a waiting claim
insert into public.da_sessions (hub_id, zone_id, account_date, status, started_by, submitted_at, verified_at, verified_by_name, submitted_by_name)
select tests.id('hub_a1'), tests.id('zone_a'), x.d, x.st, tests.id('hub_mgr'),
       case when x.st in ('submitted', 'approved') then now() end, case when x.st = 'approved' then now() end,
       case when x.st = 'approved' then 'Accounts Checker' end, case when x.st in ('submitted', 'approved') then 'Hub Boss' end
  from (select old as d, 'approved' as st from hk_d union all select d1, 'submitted' from hk_d
        union all select d2, 'open' from hk_d union all select d3, 'approved' from hk_d) x;
insert into public.da_rider_lines (session_id, hub_id, zone_id, employee_id, rider_name, delivery_qty, pickup_qty, amount, paid_amount, due)
select s.id, s.hub_id, s.zone_id, tests.id('hk_e1'), 'HK Rider One', 12, 3, 1000, 900, 100 from public.da_sessions s where s.hub_id = tests.id('hub_a1');
insert into public.da_expenses (session_id, hub_id, zone_id, kind, expense_name, category, amount, bill_date)
select s.id, s.hub_id, s.zone_id, 'transport', 'Van fare', 'transport', 250, s.account_date
  from public.da_sessions s where s.hub_id = tests.id('hub_a1') and s.account_date in ((select old from hk_d), (select d3 from hk_d));
insert into public.da_expense_claims (employee_id, employee_name, hub_id, zone_id, expense_name, category, amount, bill_date, status)
select tests.id('hk_e1'), 'HK Rider One', tests.id('hub_a1'), tests.id('zone_a'), 'Parking', 'transport', 40, d3, 'submitted' from hk_d;

-- pickup_return: old day both approved + all-day lock; d1 both approved, not locked; d2 one approved, one returned; d3 one waiting
insert into public.wf_daily_ops (employee_id, hub_id, zone_id, work_date, pickup, pickup_return, delivery, delivery_return)
select tests.id(e), tests.id('hub_a1'), tests.id('zone_a'), d, 10, 1, 20, 2
  from hk_d, (values ('hk_e1'), ('hk_e2')) v(e), lateral (values (old), (d1), (d2)) dd(d);
insert into public.wf_daily_ops (employee_id, hub_id, zone_id, work_date, pickup, pickup_return, delivery, delivery_return)
select tests.id('hk_e1'), tests.id('hub_a1'), tests.id('zone_a'), d3, 7, 0, 5, 0 from hk_d;
insert into public.wf_ops_decisions (entry_id, revision, status, note, decided_by)
select w.id, w.revision,
       case when w.work_date = (select d2 from hk_d) and w.employee_id = tests.id('hk_e2') then 'returned' else 'approved' end,
       case when w.work_date = (select d2 from hk_d) and w.employee_id = tests.id('hk_e2') then 'recount' end, tests.id('hub_mgr')
  from public.wf_daily_ops w where w.work_date in ((select old from hk_d), (select d1 from hk_d), (select d2 from hk_d));
insert into public.wf_register_day_lock (hub_id, work_date, register_kind, locked_by)
select tests.id('hub_a1'), old, 'all', tests.id('hub_mgr') from hk_d
union all select tests.id('hub_a1'), old, 'pending_return', tests.id('hub_mgr') from hk_d;

-- HK-FINAL-01: the people who owe a pending count are the main pending/return duty roster (here both riders, from before `old`)
insert into public.wf_register_duty (hub_id, register_kind, employee_id, is_backup, assigned_by, assigned_at)
select tests.id('hub_a1'), 'pending_return', tests.id(e), false, tests.id('hub_mgr'),
       ((select old from hk_d) - 1)::timestamp at time zone 'Asia/Dhaka'
  from (values ('hk_e1'), ('hk_e2')) v(e);
-- pending_return: old day both approved + lock; d1 one approved and one with no approval; d2 a returned one.
-- one person has an older and a newer snapshot on d1: only the latest counts.
insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
select tests.id('hk_e1'), tests.id('hub_a1'), old, 4, tests.id('hub_mgr') from hk_d
union all select tests.id('hk_e2'), tests.id('hub_a1'), old, 6, tests.id('hub_mgr') from hk_d;
insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
select tests.id('hk_e1'), tests.id('hub_a1'), d1, 5, tests.id('hub_mgr') from hk_d;
insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
select tests.id('hk_e1'), tests.id('hub_a1'), d1, 9, tests.id('hub_mgr') from hk_d
union all select tests.id('hk_e2'), tests.id('hub_a1'), d1, 3, tests.id('hub_mgr') from hk_d
union all select tests.id('hk_e1'), tests.id('hub_a1'), d2, 2, tests.id('hub_mgr') from hk_d;
insert into public.wf_pending_approvals (snapshot_id, approved_by, return_reason)
select s.id, tests.id('hub_mgr'),
       case when s.work_date = (select d2 from hk_d) then 'count again' end
  from public.wf_pending_snapshots s
 where s.hub_id = tests.id('hub_a1')
   and (s.work_date = (select old from hk_d) or s.work_date = (select d2 from hk_d)
        or (s.work_date = (select d1 from hk_d) and s.employee_id = tests.id('hk_e1') and s.pending_count = 9));

-- ---------- 1. the functions only read, and are not open to anonymous callers ----------
select tests.ok((select bool_and(p.provolatile = 's') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname like 'hk\_register\_%'), 'every hk_register_* function is STABLE (cannot write)');
select tests.ok(not has_function_privilege('anon', 'public.hk_register_day(uuid, text, date)', 'execute')
            and not has_function_privilege('authenticated', 'private.hk_day_rows(text, uuid, date, date)', 'execute'),
  'anonymous callers and the private helper are closed');
select tests.login_anon();
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_overview(%L)', tests.id('hub_a1'))) = '42501', 'anonymous: overview refused');

-- ---------- 2. who may read what ----------
select tests.login(tests.id('hk_rider'));
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_months(%L, %L)', tests.id('hub_a1'), 'attendance')) = '42501', 'a rider cannot open the attendance register archive');
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_months(%L, %L)', tests.id('hub_a1'), 'delivery_cash')) = '42501', 'a rider cannot open the delivery and cash archive');
select tests.ok(not exists (select 1 from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) b where (b ->> 'can_view')::boolean),
  'a rider sees all five books as not viewable, never as live');

select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_months(%L, %L)', tests.id('hub_a2'), 'attendance')) = '22023' is false
            and tests.hk_sqlstate(format('select public.hk_register_months(%L, %L)', tests.id('hub_a2'), 'attendance')) = '42501',
  'a hub manager cannot read another hub''s register');
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_months(%L, %L)', tests.id('hub_a1'), 'nonsense')) = '22023', 'an unknown book is refused');
select tests.ok((select count(*) = 5 and bool_and((b ->> 'can_view')::boolean) from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) b),
  'the hub manager sees all five books of the own hub');

select tests.login(tests.id('hk_acct'));
select tests.ok((select (b ->> 'can_view')::boolean from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) b where b ->> 'kind' = 'delivery_cash')
            and (select (b ->> 'can_view')::boolean from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) b where b ->> 'kind' = 'hub_expense')
            and not (select (b ->> 'can_view')::boolean from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) b where b ->> 'kind' = 'attendance')
            and not (select (b ->> 'can_view')::boolean from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) b where b ->> 'kind' = 'pickup_return'),
  'an accountant reads the two Accounts books only');
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_day(%L, %L, %L)', tests.id('hub_a1'), 'attendance', (select d1 from hk_d))) = '42501',
  'an accountant cannot read a day of the attendance register');

select tests.login(tests.id('zonal_a'));
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_months(%L, %L)', tests.id('hub_b1'), 'attendance')) = '42501', 'a zonal manager cannot read a hub of another zone');
select tests.ok((select count(*) = 5 and bool_and((b ->> 'can_view')::boolean) and not bool_or((b ->> 'live')::boolean)
                   from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a2'))) b),
  'a zonal manager may read an empty hub of the zone, and no book of it is called live');

-- ---------- 3. navigation: overview, months, days ----------
select tests.login(tests.id('hub_mgr'));
select tests.ok((select (b ->> 'live')::boolean and (b ->> 'days')::int = 2 and b ->> 'first_date' = (select old::text from hk_d)
                   from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) b where b ->> 'kind' = 'attendance'),
  'overview: attendance is live, two days, starts on the oldest day');
select tests.ok((select jsonb_array_length(public.hk_register_months(tests.id('hub_a1'), 'pickup_return'))) >= 2,
  'months: the old month and the recent month are both listed');
select tests.ok((select (m ->> 'month')::date < (select date_trunc('month', today::timestamp)::date from hk_d)
                   from jsonb_array_elements(public.hk_register_months(tests.id('hub_a1'), 'pickup_return')) m order by m ->> 'month' limit 1),
  'months run back into older months (year/month navigation has a past to walk into)');
select tests.ok((select count(*) = 1 and (min(r ->> 'state')) = 'final'
                   from jsonb_array_elements(public.hk_register_days(tests.id('hub_a1'), 'attendance', (select old from hk_d))) r),
  'days: the old month has one attendance day, final');
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_days(%L, %L, null)', tests.id('hub_a1'), 'attendance')) = '22023', 'a month must be chosen');

-- ---------- 4. honest states, book by book ----------
select tests.ok(tests.hk_state('attendance', (select old from hk_d)) = 'final', 'attendance: a submitted sheet is final');
select tests.ok(tests.hk_state('attendance', (select d1 from hk_d)) = 'draft', 'attendance: a draft sheet is a draft, not complete');
select tests.ok(tests.hk_state('attendance', (select d2 from hk_d)) is null, 'attendance: a day with no sheet is absent from the archive, not shown as complete');
select tests.ok(tests.hk_state('delivery_cash', (select old from hk_d)) = 'final', 'delivery and cash: a verified sheet is final');
select tests.ok(tests.hk_state('delivery_cash', (select d1 from hk_d)) = 'review', 'delivery and cash: a submitted, unverified sheet is under review');
select tests.ok(tests.hk_state('delivery_cash', (select d2 from hk_d)) = 'draft', 'delivery and cash: an open sheet is a draft');
select tests.ok(tests.hk_state('hub_expense', (select old from hk_d)) = 'final', 'expenses: a verified sheet with nothing waiting is final');
select tests.ok(tests.hk_state('hub_expense', (select d3 from hk_d)) = 'review', 'expenses: a verified sheet with a bill claim still waiting is NOT final');
select tests.ok(tests.hk_state('pickup_return', (select old from hk_d)) = 'final', 'pickup and return: all approved and the day locked is final');
select tests.ok(tests.hk_state('pickup_return', (select d1 from hk_d)) = 'approved', 'pickup and return: all approved but not locked is only approved');
select tests.ok(tests.hk_state('pickup_return', (select d2 from hk_d)) = 'review', 'pickup and return: a returned entry keeps the day under review');
select tests.ok(tests.hk_state('pickup_return', (select d3 from hk_d)) = 'review', 'pickup and return: an entry nobody reviewed is under review');
select tests.ok(tests.hk_state('pending_return', (select old from hk_d)) = 'final', 'pending and return: approved, returns approved and locked is final');
select tests.ok(tests.hk_state('pending_return', (select d1 from hk_d)) = 'review', 'pending and return: one person without approval keeps it under review');
select tests.ok(tests.hk_state('pending_return', (select d2 from hk_d)) = 'review', 'pending and return: a returned count is under review');

-- ---------- 5. day detail ----------
select tests.ok((select (d ->> 'exists')::boolean and d ->> 'state' = 'final' and jsonb_array_length(d -> 'rows') = 2
                   and (d -> 'figures' ->> 'absent')::int = 1
                   from (select public.hk_register_day(tests.id('hub_a1'), 'attendance', (select old from hk_d)) d) x),
  'attendance day: two lines, one absent, final');
select tests.ok((select (d -> 'figures' ->> 'unmarked')::int = 1 and d ->> 'state' = 'draft'
                   from (select public.hk_register_day(tests.id('hub_a1'), 'attendance', (select d1 from hk_d)) d) x),
  'attendance draft day: one person still unmarked, shown as unmarked');
select tests.ok((select not (d ->> 'exists')::boolean and d ->> 'state' is null
                   from (select public.hk_register_day(tests.id('hub_a1'), 'attendance', (select d2 from hk_d)) d) x),
  'a day with nothing in the book says so (exists = false)');
select tests.ok((select (d -> 'figures' ->> 'amount')::numeric = 1000 and (d -> 'figures' ->> 'delivery_qty')::int = 12
                   and d -> 'extra' ->> 'verified_by' = 'Accounts Checker' and jsonb_array_length(d -> 'rows') = 1
                   from (select public.hk_register_day(tests.id('hub_a1'), 'delivery_cash', (select old from hk_d)) d) x),
  'delivery and cash day: the Accounts sheet totals and who verified it');
select tests.ok((select (d -> 'figures' ->> 'total')::numeric = 250 and (d -> 'figures' ->> 'claims_waiting')::int = 1
                   and jsonb_array_length(d -> 'extra' -> 'claims_waiting') = 1
                   from (select public.hk_register_day(tests.id('hub_a1'), 'hub_expense', (select d3 from hk_d)) d) x),
  'expense day: the expense total and the waiting claim are both shown');
-- HK-A02: only the approved entry is on the register total (10), the returned one is shown apart
select tests.ok((select (d -> 'figures' ->> 'pickup')::int = 10 and (d -> 'figures' ->> 'returned')::int = 1 and (d -> 'figures' ->> 'approved')::int = 1
                   and (select count(*) = 1 from jsonb_array_elements(d -> 'rows') r where r ->> 'review' = 'returned')
                   from (select public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select d2 from hk_d)) d) x),
  'pickup day: totals, one approved, one returned with its review state per person');
-- HK-A02: the approved 9 is on the register total; the waiting 3 is shown apart (pending_waiting_total)
select tests.ok((select (d -> 'figures' ->> 'pending_total')::int = 9 and (d -> 'figures' ->> 'pending_waiting_total')::int = 3
                   and (d -> 'figures' ->> 'approved')::int = 1 and (d -> 'figures' ->> 'waiting')::int = 1
                   and (d -> 'figures' ->> 'delivery_return')::int = 4
                   from (select public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select d1 from hk_d)) d) x),
  'pending day: only each person''s latest count is used (approved 9, waiting 3 apart), one approved, one waiting, plus the delivery returns');
select tests.ok((select jsonb_array_length(d -> 'rows') = 2 from (select public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select d1 from hk_d)) d) x),
  'pending day: the superseded snapshot is not listed');
select tests.ok(tests.hk_sqlstate(format('select public.hk_register_day(%L, %L, %L)', tests.id('hub_a1'), 'attendance', (select today + 1 from hk_d))) = '22023', 'a future date is refused');

-- ---------- 6. nothing in the archive changed the data ----------
select tests.logout();
select tests.ok((select count(*) from public.att_day_sheets where hub_id = tests.id('hub_a1')) = 2
            and (select count(*) from public.da_sessions where hub_id = tests.id('hub_a1')) = 4
            and (select count(*) from public.wf_daily_ops where hub_id = tests.id('hub_a1')) = 7,
  'reading the archive left every source table as it was');
rollback;
