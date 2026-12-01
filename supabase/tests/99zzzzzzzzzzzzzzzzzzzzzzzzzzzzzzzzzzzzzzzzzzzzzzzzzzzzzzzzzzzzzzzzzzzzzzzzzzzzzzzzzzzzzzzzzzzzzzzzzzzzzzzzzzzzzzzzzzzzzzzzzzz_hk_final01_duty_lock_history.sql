-- HK-FINAL-01 (GitHub Issue #316) — 20261201150000_hk_final01_duty_lock_history.sql
--   HK-BUG-01 duty-based day lock · HK-BUG-02 append-only approval / lock history · HK-BUG-03 duty-based submit permission
--   Covers: empty roster, main + backup, inactive, approved leave, non-duty staff, cross-hub, duplicate / re-lock,
--           unlock history, reopen history, returned rewrite, archive state, switch OFF, Asia/Dhaka day.
--   Not covered here: true parallel sessions (one psql session cannot race itself) — the hub-day advisory lock is checked
--   by name only.
begin;
select tests.fixture();
select tests.hr_fixture();
create function tests.f1_state(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;
create function tests.f1_msg(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlerrm; end $$;

insert into tests.ids values
  ('f_u1', tests.make_user('f.p1@test.local', 'F Main One')),  ('f_u2', tests.make_user('f.p2@test.local', 'F Main Leave')),
  ('f_u3', tests.make_user('f.p3@test.local', 'F Backup')),    ('f_u4', tests.make_user('f.p4@test.local', 'F No Duty')),
  ('f_u5', tests.make_user('f.p5@test.local', 'F Main Gone')), ('f_ub', tests.make_user('f.pb@test.local', 'F Other Hub'));
select tests.grant_role(tests.id(u), 'rider', 'hub', null, tests.id('hub_a1')) from (values ('f_u1'), ('f_u2'), ('f_u3'), ('f_u4'), ('f_u5')) v(u);
select tests.grant_role(tests.id('f_ub'), 'rider', 'hub', null, tests.id('hub_b1'));
insert into tests.ids values
  ('p1', tests.active_employee('F Main One',   '7101', tests.id('hub_a1'), '01711007101', '7100000001', 15000, tests.id('f_u1'))),
  ('p2', tests.active_employee('F Main Leave', '7102', tests.id('hub_a1'), '01711007102', '7100000002', 15000, tests.id('f_u2'))),
  ('p3', tests.active_employee('F Backup',     '7103', tests.id('hub_a1'), '01711007103', '7100000003', 15000, tests.id('f_u3'))),
  ('p4', tests.active_employee('F No Duty',    '7104', tests.id('hub_a1'), '01711007104', '7100000004', 15000, tests.id('f_u4'))),
  ('p5', tests.active_employee('F Main Gone',  '7105', tests.id('hub_a1'), '01711007105', '7100000005', 15000, tests.id('f_u5'))),
  ('pb', tests.active_employee('F Other Hub',  '7106', tests.id('hub_b1'), '01711007106', '7100000006', 15000, tests.id('f_ub'))),
  ('pa2', tests.active_employee('F Hub A2',    '7107', tests.id('hub_a2'), '01711007107', '7100000007', 15000, null));
create temp table ft as select private.wf_today() as today;
grant select on ft to authenticated;
create function tests.f1_snap(p_emp uuid) returns bigint language sql security definer as
  $$ select id from public.wf_pending_snapshots where employee_id = p_emp and work_date = private.wf_today() order by id desc limit 1 $$;
create function tests.f1_log(p_emp uuid) returns text[] language sql security definer as
  $$ select coalesce(array_agg(g.op order by g.id), '{}') from public.wf_pending_decision_log g
       join public.wf_pending_snapshots s on s.id = g.snapshot_id where s.employee_id = p_emp and s.work_date = private.wf_today() $$;
create function tests.f1_events() returns text[] language sql security definer as
  $$ select coalesce(array_agg(k.action || coalesce(':' || k.reason, '') order by k.id), '{}') from public.wf_register_day_lock_events k
       where k.hub_id = tests.id('hub_a1') and k.work_date = private.wf_today() $$;
grant execute on function tests.f1_snap(uuid), tests.f1_log(uuid), tests.f1_events() to authenticated;

-- ============ 0. Bangladesh day ============
select tests.ok((select today from ft) = (now() at time zone 'Asia/Dhaka')::date, 'the register day is the Asia/Dhaka date');

-- ============ 1. no roster: work goes on, but nothing is ever complete ============
select tests.login(tests.id('hub_mgr'));
select tests.ok((public.wf_pending_queue_summary(tests.id('hub_a1')) ->> 'roster_set')::boolean = false
            and (public.wf_pending_queue_summary(tests.id('hub_a1')) ->> 'total_staff')::int = 0
            and public.wf_pending_queue_summary(tests.id('hub_a1')) -> 'completion' = 'null'::jsonb,
  'no roster: summary says so, counts nobody as due (not 100% done)');
select tests.ok(position('no duty roster' in tests.f1_msg(format($$select public.wf_register_day_lock_set(%L, %L)$$, tests.id('hub_a1'), (select today from ft)))) > 0,
  'no roster: the day cannot be locked');
select tests.login(tests.id('f_u4'));
select tests.ok((public.wf_pending_today() ->> 'can_submit')::boolean and (public.wf_pending_today(3, (select today from ft)) ->> 'count')::int = 3,
  'no roster: staff can still submit (live work is not blocked before the roster is set up)');

-- ============ 2. roster: main, backup, inactive, approved leave — nobody else is added ============
select tests.login(tests.id('hub_mgr'));
select public.wf_register_duty_assign(tests.id('hub_a1'), 'pending_return', tests.id(e), b, 'set')
  from (values ('p1', false), ('p2', false), ('p5', false), ('p3', true)) v(e, b);
select tests.logout();
update public.employees set status = 'inactive' where id = tests.id('p5');
insert into public.leave_requests (employee_id, leave_type_id, from_date, to_date, reason, status)
select tests.id('p2'), (select id from public.leave_types order by code limit 1), today, today, 'family', 'approved' from ft;
select tests.ok((select count(*) from public.wf_register_duty where hub_id = tests.id('hub_a1') and register_kind = 'pending_return' and retired_at is null) = 4,
  'only the four people the manager chose are on duty (no automatic assignment of the whole hub)');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select (s ->> 'roster_set')::boolean and (s ->> 'total_staff')::int = 2 and (s ->> 'backup_count')::int = 1
                    and (s ->> 'on_leave')::int = 1 and (s ->> 'outside_roster')::int = 1 and (s ->> 'completion')::int = 0
                    and (s ->> 'not_submitted_count')::int = 1
                  from (select public.wf_pending_queue_summary(tests.id('hub_a1')) s) x),
  'summary: 2 main (inactive left out), 1 backup, 1 on leave, the early non-duty entry shown apart, 0% done, 1 not reported');
select tests.ok((select jsonb_array_length(s -> 'lists' -> 'missing') = 1 and s -> 'lists' -> 'missing' -> 0 ->> 'name' = 'F Main One'
                  from (select public.wf_pending_queue_summary(tests.id('hub_a1')) s) x),
  'summary: the "not reported" number opens the right name');

-- ============ 3. HK-BUG-03: who may write ============
select tests.login(tests.id('f_u4'));
select tests.ok((public.wf_pending_today() ->> 'can_submit')::boolean = false, 'non-duty staff: the read says they cannot submit');
select tests.ok(tests.f1_state(format($$select public.wf_pending_today(4, %L)$$, (select today from ft))) = '42501', 'non-duty staff: their own count is refused');
select tests.login(tests.id('f_u5'));
select tests.ok(tests.f1_state(format($$select public.wf_pending_today(4, %L)$$, (select today from ft))) = '42501', 'inactive staff cannot submit');
select tests.login(tests.id('f_u3'));
select tests.ok(public.wf_pending_today() ->> 'duty' = 'backup', 'backup staff see their backup duty');
select tests.ok((public.wf_pending_today(2, (select today from ft)) ->> 'count')::int = 2, 'backup staff may submit their own count');
select tests.ok(tests.f1_state(format($$select public.wf_pending_backup_save(%L, 5, 'cover')$$, tests.id('p4'))) = '42501',
  'a backup cannot cover someone who is not on main duty');
select tests.ok(tests.f1_state(format($$select public.wf_pending_backup_save(%L, 5, 'cover')$$, tests.id('pb'))) = '42501', 'nor someone at another hub');
select tests.ok((public.wf_pending_backup_save(tests.id('p1'), 5, 'p1 at the counter') ->> 'count')::int = 5, 'a backup covers a main duty person');
select tests.login(tests.id('f_u1'));
select tests.ok(public.wf_pending_today() ->> 'duty' = 'main' and (public.wf_pending_today() ->> 'count')::int = 5,
  'main staff see their duty and the backup''s count');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.f1_state(format($$select public.wf_pending_manager_save(%L, %L, %L, null, 1, 'phone', false, false)$$,
  tests.id('hub_a1'), tests.id('p5'), (select today from ft))) = '42501', 'manager: no entry for an inactive person');
select tests.ok(tests.f1_state(format($$select public.wf_pending_manager_save(%L, %L, %L, %L, 1, 'phone', false, false)$$,
  tests.id('hub_a1'), tests.id('p4'), (select today from ft), tests.f1_snap(tests.id('p4')))) in ('42501', '22023'),
  'manager: no on-behalf entry for a non-duty person once a roster exists');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.f1_state(format($$select public.wf_pending_queue_summary(%L)$$, tests.id('hub_a1'))) = '42501', 'cross-hub: another hub''s manager cannot read the summary');
select tests.ok(tests.f1_state(format($$select public.wf_pending_history(%L, %L)$$, tests.id('hub_a1'), (select today from ft))) = '42501', 'cross-hub: nor the history');
select tests.ok(tests.f1_state(format($$select public.wf_register_day_lock_set(%L, %L)$$, tests.id('hub_a1'), (select today from ft))) = '42501', 'cross-hub: nor lock the day');

-- ============ 4. HK-BUG-01: the lock needs the roster, not the whole hub ============
select tests.login(tests.id('hub_mgr'));
select tests.ok(position('approved count' in tests.f1_msg(format($$select public.wf_register_day_lock_set(%L, %L)$$, tests.id('hub_a1'), (select today from ft)))) > 0,
  'lock refused while a main duty person has no approved count');
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('p1'), (select today from ft), tests.f1_snap(tests.id('p1')));
select tests.ok(position('wait for review' in tests.f1_msg(format($$select public.wf_register_day_lock_set(%L, %L)$$, tests.id('hub_a1'), (select today from ft)))) > 0,
  'lock refused while any entry (backup''s own, non-duty) still waits for review');
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('p3'), (select today from ft), tests.f1_snap(tests.id('p3')));
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('p4'), (select today from ft), tests.f1_snap(tests.id('p4')), null, 'not on duty', true, false);
select tests.ok((public.wf_register_day_lock_set(tests.id('hub_a1'), (select today from ft)) ->> 'roster')::int = 2,
  'lock: main duty approved + the person on approved leave excused = complete (114 other staff would not matter)');
select tests.ok((public.wf_pending_queue_summary(tests.id('hub_a1')) ->> 'completion')::int = 100, 'summary: 100% once every due person is approved');
select tests.ok(position('already locked' in tests.f1_msg(format($$select public.wf_register_day_lock_set(%L, %L)$$, tests.id('hub_a1'), (select today from ft)))) > 0,
  'duplicate lock is refused');
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from ft)) ->> 'state' = 'final'
            and (public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from ft)) -> 'figures' ->> 'roster')::int = 2,
  'archive: the locked, complete day is final and names a roster of 2');

-- ============ 5. HK-BUG-02: unlock and re-lock keep every reason ============
select tests.login(tests.id('zonal_a'));
select public.wf_register_day_lock_release(tests.id('hub_a1'), (select today from ft), 'pending_return', 'recount p1');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.f1_events() = array['lock', 'unlock:recount p1'], 'events: lock, then unlock with its reason');

-- reopen keeps the earlier approval (it used to be deleted)
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('p1'), (select today from ft), tests.f1_snap(tests.id('p1')), null, 'recount', false, true);
select tests.ok(tests.f1_log(tests.id('p1')) = array['approve', 'reopen'], 'decision log: approve, then reopen (nothing deleted)');
select tests.logout();
select tests.ok((select g.prev_approved_by = tests.id('hub_mgr') and g.prev_return_reason is null and g.return_reason = 'recount'
                   from public.wf_pending_decision_log g where g.snapshot_id = tests.f1_snap(tests.id('p1')) and g.op = 'reopen'),
  'decision log: the reopen row keeps who approved before');
select tests.login(tests.id('hub_mgr'));
-- returned → the manager may now write on behalf (it used to be stuck)
select tests.ok(tests.f1_state(format($$select public.wf_pending_manager_save(%L, %L, %L, %L, 6, 'counted with p1', false, false)$$,
  tests.id('hub_a1'), tests.id('p1'), (select today from ft), tests.f1_snap(tests.id('p1')))) is null, 'a returned entry can be rewritten on behalf');
select tests.ok(tests.f1_state(format($$select public.wf_pending_manager_save(%L, %L, %L, %L, 7, 'again', false, false)$$,
  tests.id('hub_a1'), tests.id('p1'), (select today from ft), tests.f1_snap(tests.id('p1')))) = '22023', 'an approved entry cannot be overwritten that way');
select public.wf_register_day_lock_set(tests.id('hub_a1'), (select today from ft));
select tests.ok(tests.f1_events() = array['lock', 'unlock:recount p1', 'lock'], 'events: the second lock does not wipe the earlier unlock reason');
select tests.ok((select jsonb_array_length(h -> 'decisions') = 5 and jsonb_array_length(h -> 'locks') = 3 and jsonb_array_length(h -> 'entries') = 4
                  from (select public.wf_pending_history(tests.id('hub_a1'), (select today from ft)) h) x),
  'history RPC returns entries, decisions and lock events for the day');
select tests.login(tests.id('f_u3'));
select tests.ok(tests.f1_state(format($$select public.wf_pending_backup_save(%L, 1, 'late')$$, tests.id('p2'))) = '42501', 'a locked day refuses the backup too');
select tests.logout();

-- append-only
select tests.ok(tests.f1_state('update public.wf_pending_decision_log set op = ''change''') = '42501', 'decision log refuses UPDATE');
select tests.ok(tests.f1_state('delete from public.wf_pending_decision_log') = '42501', 'decision log refuses DELETE');
select tests.ok(tests.f1_state('delete from public.wf_register_day_lock_events') = '42501', 'lock events refuse DELETE');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.f1_state('select count(*) from public.wf_pending_decision_log') = '42501', 'signed-in people cannot read the log table directly');
select tests.logout();

-- ============ 6. archive: entries without a roster are never "final" ============
insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
select tests.id('pa2'), tests.id('hub_a2'), today - 20, 4, tests.id('admin') from ft;
insert into public.wf_pending_approvals (snapshot_id, approved_by)
select id, tests.id('admin') from public.wf_pending_snapshots where employee_id = tests.id('pa2');
select tests.login(tests.id('admin'));
select tests.ok((select d ->> 'state' = 'draft' and (d -> 'figures' ->> 'no_roster')::boolean
                  from (select public.hk_register_day(tests.id('hub_a2'), 'pending_return', (select today - 20 from ft)) d) x),
  'archive: an old, fully approved day of a hub with no duty roster is draft, never final');

-- ============ 7. switch OFF still guards the new paths ============
select public.hub_register_switch_set('pending_return', false);
select tests.login(tests.id('f_u1'));
select tests.ok(tests.f1_state(format($$select public.wf_pending_today(1, %L)$$, (select today from ft))) in ('55000', '42501'), 'switch off: no new count');
select tests.login(tests.id('admin'));
select public.hub_register_switch_set('pending_return', true);
select tests.logout();
rollback;
