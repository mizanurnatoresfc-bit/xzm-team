-- HK-FINAL-02 (GitHub Issue #316 / PR #317) — 20261202090000_hk_final02_pending_month_duty.sql
--   wf_pending_month counts by the MAIN duty roster (same roster as the day lock and the archive).
--   Covers: no roster, main / backup / inactive / approved leave, non-duty entry, waiting, returned, approved, complete,
--           locked, old keys unchanged, cross-hub, future month, Asia/Dhaka day.
begin;
select tests.fixture();
select tests.hr_fixture();
create function tests.f2_state(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;

insert into tests.ids values
  ('g_u1', tests.make_user('g.p1@test.local', 'G Main One')),  ('g_u2', tests.make_user('g.p2@test.local', 'G Main Leave')),
  ('g_u3', tests.make_user('g.p3@test.local', 'G Backup')),    ('g_u4', tests.make_user('g.p4@test.local', 'G No Duty')),
  ('g_u5', tests.make_user('g.p5@test.local', 'G Main Gone'));
select tests.grant_role(tests.id(u), 'rider', 'hub', null, tests.id('hub_a1')) from (values ('g_u1'), ('g_u2'), ('g_u3'), ('g_u4'), ('g_u5')) v(u);
insert into tests.ids values
  ('q1', tests.active_employee('G Main One',   '7201', tests.id('hub_a1'), '01711007201', '7200000001', 15000, tests.id('g_u1'))),
  ('q2', tests.active_employee('G Main Leave', '7202', tests.id('hub_a1'), '01711007202', '7200000002', 15000, tests.id('g_u2'))),
  ('q3', tests.active_employee('G Backup',     '7203', tests.id('hub_a1'), '01711007203', '7200000003', 15000, tests.id('g_u3'))),
  ('q4', tests.active_employee('G No Duty',    '7204', tests.id('hub_a1'), '01711007204', '7200000004', 15000, tests.id('g_u4'))),
  ('q5', tests.active_employee('G Main Gone',  '7205', tests.id('hub_a1'), '01711007205', '7200000005', 15000, tests.id('g_u5')));
create temp table gt as select private.wf_today() as today, date_trunc('month', private.wf_today()::timestamp)::date as month;
grant select on gt to authenticated;
create function tests.f2_snap(p_emp uuid) returns bigint language sql security definer as
  $$ select id from public.wf_pending_snapshots where employee_id = p_emp and work_date = private.wf_today() order by id desc limit 1 $$;
grant execute on function tests.f2_snap(uuid) to authenticated;
-- today's row of the month report as the hub manager sees it
create function tests.f2_day() returns jsonb language sql as
  $$ select r from jsonb_array_elements(public.wf_pending_month(tests.id('hub_a1'), (select month from gt))) r
      where (r ->> 'date')::date = (select today from gt) $$;

select tests.ok((select today from gt) = (now() at time zone 'Asia/Dhaka')::date, 'the month report day is the Asia/Dhaka date');

-- ============ 1. no roster: nothing due, an entry never makes the day complete ============
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.f2_day() is null, 'no roster and no entry: no row for today (nothing invented)');
select tests.login(tests.id('g_u4'));
select public.wf_pending_today(3, (select today from gt));
select tests.login(tests.id('hub_mgr'));
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('q4'), (select today from gt), tests.f2_snap(tests.id('q4')));
select tests.ok((select d ->> 'state' = 'no_roster' and (d ->> 'roster')::int = 0 and (d ->> 'due')::int = 0
                        and (d ->> 'submissions')::int = 1 and (d ->> 'approvals')::int = 1 and (d ->> 'off_roster')::int = 1
                   from (select tests.f2_day() d) x),
  'no roster: an approved entry is counted, but the day is "no_roster", never complete');

-- ============ 2. roster: 3 main (one inactive, one on approved leave) + 1 backup ============
select public.wf_register_duty_assign(tests.id('hub_a1'), 'pending_return', tests.id(e), b, 'set')
  from (values ('q1', false), ('q2', false), ('q5', false), ('q3', true)) v(e, b);
select tests.logout();
update public.employees set status = 'inactive' where id = tests.id('q5');
insert into public.leave_requests (employee_id, leave_type_id, from_date, to_date, reason, status)
select tests.id('q2'), (select id from public.leave_types order by code limit 1), today, today, 'family', 'approved' from gt;
select tests.login(tests.id('hub_mgr'));
select tests.ok((select (d ->> 'roster')::int = 2 and (d ->> 'on_leave')::int = 1 and (d ->> 'due')::int = 1
                        and (d ->> 'reported')::int = 0 and (d ->> 'missing')::int = 1 and d ->> 'state' = 'open'
                   from (select tests.f2_day() d) x),
  'roster 2 (inactive left out), 1 on leave, 1 due, nobody on duty reported → 1 missing, open');
select tests.ok((select count(*) = count(distinct r ->> 'date') and bool_and((r ->> 'date')::date between (select month from gt) and (select today from gt))
                   from jsonb_array_elements(public.wf_pending_month(tests.id('hub_a1'), (select month from gt))) r),
  'one row per day, only inside this month and never after today');

-- ============ 3. backup writes own + main writes: waiting ============
select tests.login(tests.id('g_u3'));
select public.wf_pending_today(2, (select today from gt));
select tests.login(tests.id('g_u1'));
select public.wf_pending_today(5, (select today from gt));
select tests.login(tests.id('hub_mgr'));
select tests.ok((select (d ->> 'reported')::int = 1 and (d ->> 'waiting_duty')::int = 1 and (d ->> 'missing')::int = 0
                        and (d ->> 'off_roster')::int = 2 and (d ->> 'submissions')::int = 3 and (d ->> 'submitted_count')::int = 10
                        and d ->> 'state' = 'open'
                   from (select tests.f2_day() d) x),
  'main person waiting: reported 1, missing 0; backup + non-duty entries are off-roster; old keys still sum all entries');

-- ============ 4. sent back for correction counts as missing ============
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('q1'), (select today from gt), tests.f2_snap(tests.id('q1')), null, 'recount', true, false);
select tests.ok((select (d ->> 'returned_duty')::int = 1 and (d ->> 'reported')::int = 0 and (d ->> 'missing')::int = 1
                        and (d ->> 'returned')::int = 1
                   from (select tests.f2_day() d) x),
  'returned entry: counted as returned and as missing until corrected');

-- ============ 5. corrected, everything approved: complete, then locked ============
select tests.login(tests.id('g_u1'));
select public.wf_pending_today(6, (select today from gt));
select tests.login(tests.id('hub_mgr'));
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('q1'), (select today from gt), tests.f2_snap(tests.id('q1')));
select tests.ok((select d ->> 'state' = 'open' from (select tests.f2_day() d) x),
  'all duty approved but the backup''s own entry still waits: not complete');
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('q3'), (select today from gt), tests.f2_snap(tests.id('q3')));
select tests.ok((select (d ->> 'approved_duty')::int = 1 and (d ->> 'missing')::int = 0 and d ->> 'state' = 'complete'
                        and (d ->> 'approved_count')::int = 11 and not (d ->> 'locked')::boolean
                   from (select tests.f2_day() d) x),
  'every due person approved and nothing waiting: complete; approved_count unchanged meaning');
select public.wf_register_day_lock_set(tests.id('hub_a1'), (select today from gt));
select tests.ok((select d ->> 'state' = 'locked' and (d ->> 'locked')::boolean from (select tests.f2_day() d) x),
  'locked day shows as locked');

-- ============ 6. guards ============
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.f2_state(format($$select public.wf_pending_month(%L, %L)$$, tests.id('hub_a1'), (select month from gt))) = '42501',
  'cross-hub: another hub''s manager cannot read the month');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.f2_state(format($$select public.wf_pending_month(%L, %L)$$, tests.id('hub_a1'), (select (month + interval '1 month')::date from gt))) = '22023',
  'future month refused');
select tests.ok(public.wf_pending_month(tests.id('hub_a1'), (select (month - interval '1 month')::date from gt)) = '[]'::jsonb,
  'previous month with nothing in it: empty list');
select tests.logout();
rollback;
