-- Hub registers — audit follow-up (20261130120000_hub_registers_audit_fixes.sql)
--   1. backup save: duty list, approved target, locked day
--   2. day lock enforced on every write path (manager save, backdate, mark leave, backup) and released by the zonal reviewer
--   3. one active duty row per person/role (assign twice = same row, a direct duplicate is refused)
--   4. queue summary `locked` is true for an 'all' lock even when a released pending_return row exists
begin;
select tests.fixture();
select tests.hr_fixture();
create function tests.wr_state(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;
create function tests.wr_msg(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlerrm; end $$;

insert into tests.ids values
  ('w_u1', tests.make_user('w.s1@test.local', 'W Staff One')), ('w_u2', tests.make_user('w.s2@test.local', 'W Staff Two')),
  ('w_u3', tests.make_user('w.s3@test.local', 'W Staff Three')), ('w_ub', tests.make_user('w.sb@test.local', 'W Staff B'));
select tests.grant_role(tests.id('w_u1'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('w_u2'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('w_u3'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('w_ub'), 'rider', 'hub', null, tests.id('hub_b1'));
insert into tests.ids values
  ('w1', tests.active_employee('W Staff One',   '9101', tests.id('hub_a1'), '01711009101', '9100000001', 15000, tests.id('w_u1'))),
  ('w2', tests.active_employee('W Staff Two',   '9102', tests.id('hub_a1'), '01711009102', '9100000002', 15000, tests.id('w_u2'))),
  ('w3', tests.active_employee('W Staff Three', '9103', tests.id('hub_a1'), '01711009103', '9100000003', 15000, tests.id('w_u3'))),
  ('wb', tests.active_employee('W Staff B',     '9104', tests.id('hub_b1'), '01711009104', '9100000004', 15000, tests.id('w_ub')));
create temp table wt as select private.wf_today() as today;
grant select on wt to authenticated;
create temp table wp as select array_agg(e.id) as ids from public.employees e
  where e.hub_id = tests.id('hub_a1') and e.archived_at is null and e.status = 'active';
grant select on wp to authenticated;
create function tests.wr_snap(p_emp uuid) returns bigint language sql security definer as
  $$ select id from public.wf_pending_snapshots where employee_id = p_emp and work_date = private.wf_today() order by id desc limit 1 $$;
create function tests.wr_approved(p_emp uuid) returns boolean language sql security definer as
  $$ select exists (select 1 from public.wf_pending_approvals a where a.snapshot_id = tests.wr_snap(p_emp) and a.return_reason is null) $$;
create function tests.wr_duty_n(p_emp uuid, p_kind text) returns bigint language sql security definer as
  $$ select count(*) from public.wf_register_duty where employee_id = p_emp and register_kind = p_kind and retired_at is null $$;
grant execute on function tests.wr_snap(uuid), tests.wr_approved(uuid), tests.wr_duty_n(uuid, text) to authenticated;

-- ============ 3. duty rows: no duplicate active row ============
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.wf_register_duty_assign(tests.id('hub_a1'), 'pending_return', tests.id('w2'), true, 'cover') = public.wf_register_duty_assign(tests.id('hub_a1'), 'pending_return', tests.id('w2'), true, 'cover'),
  'assigning the same person to the same book and role twice returns the same duty row');
select tests.ok(tests.wr_duty_n(tests.id('w2'), 'pending_return') = 1, 'only one active duty row exists');
select tests.logout();
select tests.throws(format($$insert into public.wf_register_duty (hub_id, register_kind, employee_id, is_backup, assigned_by) values (%L, 'pending_return', %L, true, %L)$$,
  tests.id('hub_a1'), tests.id('w2'), tests.id('hub_mgr')), 'a second active duty row for the same person and role is refused by the database', '23505');

-- ============ 1. backup save ============
select tests.login(tests.id('w_u1'));
select tests.ok(tests.wr_state(format($$select public.wf_pending_backup_save(%L, 4, 'covering')$$, tests.id('w3'))) = '42501',
  'a teammate who is not on the pending/return duty list cannot enter for someone else');
select tests.login(tests.id('w_u2'));
select tests.ok(tests.wr_state(format($$select public.wf_pending_backup_save(%L, 4, 'covering')$$, tests.id('w2'))) = '42501', 'a person cannot back up themselves');
select tests.ok(tests.wr_state(format($$select public.wf_pending_backup_save(%L, 4, 'covering')$$, tests.id('wb'))) = '42501', 'nor someone from another hub');
select tests.ok((public.wf_pending_backup_save(tests.id('w3'), 7, 'covering absent rider') ->> 'count')::integer = 7, 'a person on the duty list enters for a teammate');
select tests.logout();
select tests.ok(not tests.wr_approved(tests.id('w3')), 'the backup entry waits for the manager (not auto-approved)');
select tests.login(tests.id('hub_mgr'));
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('w3'), (select today from wt), tests.wr_snap(tests.id('w3')), null, null, false, false);
select tests.ok(tests.wr_approved(tests.id('w3')), 'the manager approves it');
select tests.login(tests.id('w_u2'));
select tests.ok(tests.wr_state(format($$select public.wf_pending_backup_save(%L, 99, 'again')$$, tests.id('w3'))) = '42501',
  'a backup entry cannot replace an approved count');
select tests.logout();
select tests.ok(tests.wr_approved(tests.id('w3')), 'the approved count is still the latest and still approved');

-- ============ 2. day lock on every write path (admin / hub manager write, only the zonal reviewer opens) ============
-- HK-FINAL-01 (#316): a hub without a main pending/return roster can never be locked as complete
select tests.login(tests.id('admin'));
select tests.ok(position('no duty roster' in tests.wr_msg(format($$select public.wf_register_day_lock_set(%L, %L, 'pending_return')$$,
  tests.id('hub_a1'), (select today from wt)))) > 0, 'an empty duty roster is refused, never locked as a finished register');
select tests.login(tests.id('hub_mgr'));
select public.wf_register_duty_assign(tests.id('hub_a1'), 'pending_return', tests.id('w1'), false, 'main');
select tests.login(tests.id('admin'));
select tests.ok(tests.wr_state(format($$select public.wf_register_day_lock_set(%L, %L, 'pending_return')$$, tests.id('hub_a1'), (select today from wt))) = '22023',
  'the day cannot be locked while somebody has no approved entry');
select public.wf_pending_mark_leave(tests.id('hub_a1'), (select today from wt), (select ids from wp), 'ছুটি');
select tests.ok(not (public.wf_pending_queue_summary(tests.id('hub_a1')) ->> 'locked')::boolean, 'summary: not locked yet');
select public.wf_register_day_lock_set(tests.id('hub_a1'), (select today from wt), 'pending_return');
select tests.ok((public.wf_pending_queue_summary(tests.id('hub_a1')) ->> 'locked')::boolean, 'summary: locked');

select tests.ok(tests.wr_state(format($$select public.wf_pending_manager_save(%L, %L, %L, %L, null, null, false, false)$$,
  tests.id('hub_a1'), tests.id('w1'), (select today from wt), tests.wr_snap(tests.id('w1')))) = '42501'
  and position('লক' in tests.wr_msg(format($$select public.wf_pending_manager_save(%L, %L, %L, %L, null, null, false, false)$$,
  tests.id('hub_a1'), tests.id('w1'), (select today from wt), tests.wr_snap(tests.id('w1'))))) > 0, 'a locked day refuses the manager''s approve');
select tests.ok(tests.wr_state(format($$select public.wf_pending_manager_save(%L, %L, %L, %L, null, 'why', false, true)$$,
  tests.id('hub_a1'), tests.id('w1'), (select today from wt), tests.wr_snap(tests.id('w1')))) = '42501', 'a locked day refuses the manager''s reopen');
select tests.ok(tests.wr_state(format($$select public.wf_pending_mark_leave(%L, %L, %L::uuid[], 'x')$$,
  tests.id('hub_a1'), (select today from wt), array[tests.id('w1')])) = '42501', 'a locked day refuses bulk leave');
select tests.ok(tests.wr_state(format($$select public.wf_pending_backdate_save(%L, %L, %L, 5, 'fix')$$,
  tests.id('hub_a1'), tests.id('w1'), (select today from wt))) = '42501', 'a locked day refuses a backdated correction');
select tests.login(tests.id('w_u2'));
select tests.ok(tests.wr_state(format($$select public.wf_pending_backup_save(%L, 5, 'cover')$$, tests.id('w1'))) = '42501', 'a locked day refuses a backup entry');
select tests.login(tests.id('w_u1'));
select tests.ok(tests.wr_state(format($$select public.wf_pending_today(5, %L)$$, (select today from wt))) = '42501', 'a locked day refuses the staff''s own entry (unchanged)');

-- only the zonal reviewer opens it; then the writes work again
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.wr_state(format($$select public.wf_register_day_lock_release(%L, %L, 'pending_return', 'need fix')$$, tests.id('hub_a1'), (select today from wt))) = '42501',
  'the hub manager cannot open a locked day');
select tests.login(tests.id('zonal_a'));
select public.wf_register_day_lock_release(tests.id('hub_a1'), (select today from wt), 'pending_return', 'need to fix a count');
select tests.ok(not (public.wf_pending_queue_summary(tests.id('hub_a1')) ->> 'locked')::boolean, 'summary: open again after release');
select tests.login(tests.id('admin'));
select tests.ok(tests.wr_state(format($$select public.wf_pending_backdate_save(%L, %L, %L, 5, 'fix')$$,
  tests.id('hub_a1'), tests.id('w1'), (select today from wt))) is null, 'after the release a correction can be written');

-- ============ 4. summary: an 'all' lock counts even when a released pending_return row exists ============
select tests.logout();
insert into public.wf_register_day_lock (hub_id, work_date, register_kind, locked_by)
  values (tests.id('hub_a1'), (select today from wt), 'all', tests.id('zonal_a'));
select tests.login(tests.id('admin'));
select tests.ok((public.wf_pending_queue_summary(tests.id('hub_a1')) ->> 'locked')::boolean, 'summary: an active "all" lock shows as locked although the pending_return row was released');
select tests.ok(tests.wr_state(format($$select public.wf_pending_backdate_save(%L, %L, %L, 5, 'fix')$$,
  tests.id('hub_a1'), tests.id('w1'), (select today from wt))) = '42501', 'and it blocks writes too');
select tests.logout();
rollback;
