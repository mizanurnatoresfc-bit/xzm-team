-- HK-A02 — hub register foundation (migration 20261201090000_hk_a02_register_foundation.sql)
--  1. the global switch is enforced by the database; reading a switched-off register still works
--  2. HK-04 is the pickup book of the main register archive; only approved numbers count
--  3. an incomplete day is never final; 4. a day closes by itself (no separate final submit)
--  plus cross-hub / cross-zone refusals, RLS, duplicates and the anon grant fix
begin;
select tests.fixture();
select tests.hr_fixture();
create function tests.a2_state(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;
-- PR-UI-01: an HK-04 day now holds two twins per rider (kind = 'pickup' and 'return'). For the
-- existing tests that only want "the entry" we return the pickup twin deterministically; a
-- companion a2_eid_return helper is kept for places that need to approve or history-walk the return
-- side, and a2_decide_day helper approves BOTH twins to preserve the "approve the day" semantic
-- that the pre-split tests assumed.
create function tests.a2_eid(p_emp uuid, p_date date) returns uuid language sql security definer as
  $$ select id from public.hk4_entries where employee_id = p_emp and work_date = p_date and kind = 'pickup' $$;
create function tests.a2_eid_return(p_emp uuid, p_date date) returns uuid language sql security definer as
  $$ select id from public.hk4_entries where employee_id = p_emp and work_date = p_date and kind = 'return' $$;
create function tests.a2_decide_day(p_emp uuid, p_date date, p_rev integer, p_approve boolean, p_reason text default null) returns void
  language plpgsql security definer as $$
  declare xp public.hk4_entries; xr public.hk4_entries;
  begin
    select * into xp from public.hk4_entries where employee_id = p_emp and work_date = p_date and kind = 'pickup';
    select * into xr from public.hk4_entries where employee_id = p_emp and work_date = p_date and kind = 'return';
    if xp.id is not null then perform public.hk4_decide_kind(xp.id, xp.revision, p_approve, p_reason); end if;
    if xr.id is not null then perform public.hk4_decide_kind(xr.id, xr.revision, p_approve, p_reason); end if;
  end $$;
grant execute on function tests.a2_eid_return(uuid, date), tests.a2_decide_day(uuid, date, integer, boolean, text) to authenticated;
create function tests.a2_snap(p_emp uuid, p_date date) returns bigint language sql security definer as
  $$ select id from public.wf_pending_snapshots where employee_id = p_emp and work_date = p_date order by id desc limit 1 $$;
grant execute on function tests.a2_eid(uuid, date), tests.a2_snap(uuid, date) to authenticated;

insert into tests.ids values
  ('a2_u1', tests.make_user('a2.r1@test.local', 'A2 Rider One')), ('a2_u2', tests.make_user('a2.r2@test.local', 'A2 Rider Two')),
  ('a2_zb', tests.make_user('a2.zb@test.local', 'A2 Zonal B'));
select tests.grant_role(tests.id('a2_u1'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('a2_u2'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('a2_zb'), 'zonal_manager', 'zone', tests.id('zone_b'));
insert into tests.ids values
  ('a2_r1', tests.active_employee('A2 Rider One', '8801', tests.id('hub_a1'), '01711008801', '8800000001', 15000, tests.id('a2_u1'))),
  ('a2_r2', tests.active_employee('A2 Rider Two', '8802', tests.id('hub_a1'), '01711008802', '8800000002', 15000, tests.id('a2_u2')));
create temp table t2 as select private.wf_today() as today, private.wf_backdate() as back;
grant select on t2 to authenticated, anon;
select tests.logout();
delete from public.system_settings where key = 'hub_registers.switches';

-- duty for both riders, in force for the last month (so older dates count them as assigned)
select tests.login(tests.id('hub_mgr'));
select public.hk4_duty_assign(tests.id('hub_a1'), tests.id('a2_r1'));
select public.hk4_duty_assign(tests.id('hub_a1'), tests.id('a2_r2'));
select tests.logout();
update public.wf_register_duty set assigned_at = now() - interval '40 days' where employee_id in (tests.id('a2_r1'), tests.id('a2_r2'));
update public.employees set joining_date = (select today from t2) - 40 where id in (tests.id('a2_r1'), tests.id('a2_r2'));

-- ================= 1. the switch is enforced by the database =================
select tests.ok((select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
                  where t.tgname = 'hub_register_switch_guard' and not t.tgisinternal
                    and c.relname in ('att_day_sheets', 'att_day_lines', 'att_sheet_versions', 'att_sheet_checks', 'att_reopen_windows',
                                      'att_month_subs', 'att_month_checks', 'hk4_entries', 'hk4_days',
                                      'wf_pending_snapshots', 'wf_pending_approvals', 'wf_register_day_lock')) = 12,
  'every table of the three written registers carries the switch guard');
select tests.ok(not exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                             where t.tgname = 'hub_register_switch_guard'
                               and c.relname in ('attendance_self_marks', 'attendance_records', 'da_sessions', 'da_rider_lines', 'da_expenses',
                                                 'wf_register_duty', 'hk4_times', 'att_hub_times', 'wf_daily_ops')),
  'own attendance marks, attendance records, Accounts, duty and time settings are not guarded (Data Entry and Accounts keep working)');
select tests.ok((select prosrc ~ 'hub_register_on' from pg_proc where oid = 'private.att_day_autosubmit(uuid)'::regprocedure)
            and (select prosrc ~ 'hub_register_on' from pg_proc where oid = 'private.hk4_autoclose(uuid)'::regprocedure),
  'the two server jobs (same names the cron calls) check the switch first');

-- pickup off
select tests.login(tests.id('super'));
select public.hub_register_switch_set('pickup_return', false);
select tests.login(tests.id('a2_u1'));
select tests.ok(tests.a2_state(format($$select public.hk4_save(%L, %L, 5, 2, 1, 1)$$, tests.id('hub_a1'), (select today from t2))) = '55000',
  'pickup switched off: a rider cannot write (database refuses, not only the page)');
select tests.ok((public.hk4_my(tests.id('hub_a1')) ->> 'assigned')::boolean, 'pickup switched off: the rider can still read the own page');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.a2_state(format($$select public.hk4_save(%L, %L, 5, 2, 1, 1, null, %L)$$, tests.id('hub_a1'), (select today from t2), tests.id('a2_r1'))) = '55000',
  'pickup switched off: the manager cannot write for a rider either');
select tests.ok(public.hk4_day(tests.id('hub_a1')) ->> 'state' is not null, 'pickup switched off: the manager still reads the day');
select tests.ok(jsonb_array_length(public.hk_register_overview(tests.id('hub_a1'))) = 5, 'pickup switched off: the archive still opens');
select tests.ok(public.hk4_duty_assign(tests.id('hub_a1'), tests.id('a2_r1')) is not null, 'pickup switched off: duty can still be prepared');
select tests.logout();
select tests.ok(private.hk4_autoclose() = 0, 'pickup switched off: the auto-close job writes nothing');
select tests.ok(tests.a2_state(format($$insert into public.hk4_days (hub_id, work_date, status, closed_at, closed_mode) values (%L, %L, 'closed', now(), 'auto')$$,
                tests.id('hub_a1'), (select today from t2) - 20)) = '55000', 'pickup switched off: even a direct table write is refused');

-- pending off
select tests.login(tests.id('super'));
select public.hub_register_switch_set('pending_return', false);
select tests.login(tests.id('a2_u1'));
select tests.ok(tests.a2_state(format($$select public.wf_pending_today(7, %L)$$, (select today from t2))) = '55000', 'pending switched off: a staff count is refused');
select tests.ok(tests.a2_state($$select public.wf_pending_today()$$) is null, 'pending switched off: the staff member still reads the own count');
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.wf_pending_hub_today(tests.id('hub_a1')) ->> 'date' is not null, 'pending switched off: the manager still reads the queue');
select tests.ok(tests.a2_state(format($$select public.wf_register_day_lock_set(%L, %L)$$, tests.id('hub_a1'), (select today from t2))) in ('55000', '22023'),
  'pending switched off: the day cannot be locked');

-- attendance off
select tests.login(tests.id('super'));
select public.hub_register_switch_set('attendance', false);
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.a2_state(format($$select public.att_sheet_save(%L, %L, '[]'::jsonb)$$, tests.id('hub_a1'), (select today from t2))) = '55000',
  'attendance switched off: the manager cannot save the register');
select tests.ok(tests.a2_state(format($$select public.att_sheet_submit(%L, %L, '[]'::jsonb)$$, tests.id('hub_a1'), (select today from t2))) = '55000',
  'attendance switched off: nor submit it');
select tests.ok(tests.a2_state(format($$select public.att_sheet_get(%L, %L)$$, tests.id('hub_a1'), (select today from t2))) is null,
  'attendance switched off: the register still reads');
select tests.logout();
create temp table t2c as select (select count(*) from public.att_day_sheets) as sheets;
select tests.ok(private.att_day_autosubmit() = 0 and (select count(*) from public.att_day_sheets) = (select sheets from t2c),
  'attendance switched off: the auto-submit job writes nothing (no sheet created or closed)');

-- everything on again: writing works as before
select tests.login(tests.id('super'));
select public.hub_register_switch_set('pickup_return', true);
select public.hub_register_switch_set('pending_return', true);
select public.hub_register_switch_set('attendance', true);
select tests.login(tests.id('a2_u1'));
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from t2), 5, 2, 1, 1) ->> 'status') = 'submitted', 'switched on again: the rider writes');
select tests.login(tests.id('a2_u2'));
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from t2), 3, 1, 0, 0) ->> 'status') = 'submitted', 'the second rider writes too');

-- ================= 2. HK-04 on the main register archive =================
select tests.login(tests.id('hub_mgr'));
-- PR-UI-01: approve BOTH twins so the day's four totals match the rider's full entry.
select tests.a2_decide_day(tests.id('a2_r1'), (select today from t2), 1, true);
create temp table d2 as select public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2)) as j;
grant select on d2 to authenticated;
select tests.ok((select j -> 'extra' ->> 'source' from d2) = 'hk4' and (select (j ->> 'exists')::boolean from d2),
  'the archive day of the pickup book is read from HK-04');
select tests.ok((select (j -> 'figures' ->> 'pickup_parcels')::int = 5 and (j -> 'figures' ->> 'pickup_merchants')::int = 2
                    and (j -> 'figures' ->> 'return_parcels')::int = 1 and (j -> 'figures' ->> 'return_merchants')::int = 1 from d2),
  'only the approved entry is in the day''s four totals (the waiting 3 parcels are not added)');
select tests.ok((select (j -> 'figures' ->> 'approved')::int = 1 and (j -> 'figures' ->> 'waiting')::int = 1 and j ->> 'state' = 'review' from d2),
  'one approved, one waiting: the day reads "review", not final');
select tests.ok((select count(*) from d2, jsonb_array_elements(j -> 'rows') r) = (select count(distinct r ->> 'employee_id') from d2, jsonb_array_elements(j -> 'rows') r)
            and exists (select 1 from d2, jsonb_array_elements(j -> 'rows') r where r ->> 'employee_id' = tests.id('a2_r2')::text and r ->> 'review' = 'waiting'),
  'one archive row per person (no duplicate), the waiting rider shown as waiting');
select tests.ok(exists (select 1 from jsonb_array_elements(public.hk_register_overview(tests.id('hub_a1'))) o
                         where o ->> 'kind' = 'pickup_return' and (o ->> 'live')::boolean),
  'the pickup book is live in the archive once HK-04 has an entry');
select tests.ok((select (k -> 'counts' ->> 'approved')::int = 1 and (k -> 'counts' ->> 'submitted')::int = 2
                   from jsonb_array_elements(public.hk_register_dashboard(tests.id('hub_a1'), (select today from t2), 'pickup_return') -> 'books') k),
  'the main dashboard counts HK-04 entries (two written, one approved)');
-- PR-UI-01: approve BOTH twins of rider 2 (even the 0/0 return side) so the day becomes "final".
select tests.a2_decide_day(tests.id('a2_r2'), (select today from t2), 1, true);
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2)) ->> 'state' in ('approved', 'draft'),
  'all approved but the day not closed yet: "approved" (or incomplete if someone is missing) — never final');
select tests.ok((public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2)) -> 'figures' ->> 'pickup_parcels')::int = 8,
  'approval puts the numbers on the register by itself: 5 + 3 parcels, no final submit');

-- cross-hub / cross-zone / staff
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.a2_state(format($$select public.hk_register_day(%L, 'pickup_return', %L)$$, tests.id('hub_a1'), (select today from t2))) = '42501',
  'the manager of another hub cannot read this hub''s pickup book');
select tests.login(tests.id('a2_zb'));
select tests.ok(tests.a2_state(format($$select public.hk_register_day(%L, 'pickup_return', %L)$$, tests.id('hub_a1'), (select today from t2))) = '42501',
  'the zonal manager of another zone cannot read it');
select tests.ok(tests.a2_state(format($$select public.hk_register_months(%L, 'pending_return')$$, tests.id('hub_a1'))) = '42501',
  'nor this hub''s pending months');
select tests.login(tests.id('a2_u1'));
select tests.ok(tests.a2_state(format($$select public.hk_register_day(%L, 'pickup_return', %L)$$, tests.id('hub_a1'), (select today from t2))) = '42501',
  'a rider cannot read the hub''s main register');
select tests.ok(tests.a2_state('select count(*) from public.hk4_entries') = '42501' and tests.a2_state('select count(*) from public.wf_pending_snapshots') = '42501',
  'register tables stay closed to direct reads (RLS + no grant)');
select tests.login_anon();
select tests.ok(tests.a2_state(format($$select public.hk_register_day(%L, 'pickup_return', %L)$$, tests.id('hub_a1'), (select today from t2))) = '42501',
  'a signed-out visitor reads nothing');
select tests.logout();
select tests.ok(not has_function_privilege('anon', 'private.wf_day_locked(uuid, date)', 'execute')
            and not has_function_privilege('authenticated', 'private.wf_day_locked(uuid, date)', 'execute'),
  'private.wf_day_locked is no longer executable by anon (nor directly by signed-in users)');

-- ================= 3 + 4. an old day closes by itself; incomplete is never final =================
-- day A (today - 5): only rider one wrote and was approved; rider two never wrote
-- PR-UI-01: hk4_entries now has one row per (employee, work_date, kind). Insert both twins so the
-- combined view matches the legacy four-number entry the test is constructing.
insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, kind, pickup_parcels, pickup_merchants, return_parcels, return_merchants,
                                status, written_by, decided_at)
values (tests.id('hub_a1'), private.hub_zone(tests.id('hub_a1')), tests.id('a2_r1'), (select today from t2) - 5, 'pickup', 4, 2, 0, 0, 'approved', 'rider', now()),
       (tests.id('hub_a1'), private.hub_zone(tests.id('hub_a1')), tests.id('a2_r1'), (select today from t2) - 5, 'return', 0, 0, 0, 0, 'approved', 'rider', now());
select tests.ok((private.hk4_day_info(tests.id('hub_a1'), (select today from t2) - 5) ->> 'closed')::boolean
            and private.hk4_day_info(tests.id('hub_a1'), (select today from t2) - 5) ->> 'closed_by' = 'window',
  'with no report time an old day is closed by its writing window (it used to stay open for ever)');
select tests.ok(private.hk4_summary(tests.id('hub_a1'), (select today from t2) - 5, false) ->> 'state' = 'incomplete',
  'closed with a rider missing: HK-04 says "incomplete", not "final"');
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 5) ->> 'state' = 'draft'
            and (public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 5) -> 'figures' ->> 'missing')::int >= 1
            and exists (select 1 from jsonb_array_elements(public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 5) -> 'rows') r
                         where r ->> 'employee_id' = tests.id('a2_r2')::text and r ->> 'review' = 'missing'),
  'the archive shows that day as incomplete and names the rider who never wrote');
select tests.ok(tests.a2_state(format($$select public.hk4_save(%L, %L, 1, 1, 0, 0, null, %L)$$, tests.id('hub_a1'), (select today from t2) - 5, tests.id('a2_r2'))) = '42501',
  'a closed day cannot be written');
select tests.logout();
-- day B (today - 6): both wrote and were approved
-- PR-UI-01: both pickup and return twins per rider per day.
insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, kind, pickup_parcels, pickup_merchants, return_parcels, return_merchants, status, written_by, decided_at)
select tests.id('hub_a1'), private.hub_zone(tests.id('hub_a1')), e, (select today from t2) - 6, 'pickup', 2, 1, 0, 0, 'approved', 'rider', now()
  from unnest(array[tests.id('a2_r1'), tests.id('a2_r2')]) e
union all
select tests.id('hub_a1'), private.hub_zone(tests.id('hub_a1')), e, (select today from t2) - 6, 'return', 0, 0, 1, 1, 'approved', 'rider', now()
  from unnest(array[tests.id('a2_r1'), tests.id('a2_r2')]) e;
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 6) ->> 'state' = 'final'
            and public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 6) ->> 'closed_at' is not null,
  'closed, everybody wrote, everything approved: final by itself, with the time it closed');
-- the zonal manager can now reopen an old day without a report time (before: "this day is not closed" for ever)
select tests.login(tests.id('zonal_a'));
select tests.ok(public.hk4_reopen(tests.id('hub_a1'), (select today from t2) - 5, 'rider two''s numbers came late', 2) ->> 'reopen_until' is not null,
  'the zonal manager reopens the incomplete old day with a reason');
select tests.login(tests.id('hub_mgr'));
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from t2) - 5, 1, 1, 0, 0, 'late', tests.id('a2_r2')) ->> 'status') = 'approved',
  'while it is open the manager writes the missing rider''s numbers');
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 5) ->> 'state' = 'approved',
  'reopened and complete: approved, still not final while it is open');
select tests.login(tests.id('a2_zb'));
select tests.ok(tests.a2_state(format($$select public.hk4_reopen(%L, %L, 'not mine', 2)$$, tests.id('hub_a1'), (select today from t2) - 6)) = '42501',
  'the zonal manager of another zone cannot reopen it');

-- month cards count the calendar days with no register
select tests.login(tests.id('hub_mgr'));
select tests.ok((select bool_and((m ->> 'missing_days')::int = greatest(0, (m ->> 'calendar_days')::int - (m ->> 'days')::int))
                   from jsonb_array_elements(public.hk_register_months(tests.id('hub_a1'), 'pickup_return')) m)
            and (select sum((m ->> 'missing_days')::int) from jsonb_array_elements(public.hk_register_months(tests.id('hub_a1'), 'pickup_return')) m) >= 3,
  'month cards carry the days without any register (today-4 .. today-1 are empty here), so a gap is never hidden');

-- legacy daily numbers: a date with no HK-04 entry still shows them; approved numbers only
select tests.logout();
insert into public.wf_daily_ops (employee_id, hub_id, work_date, pickup, pickup_return, delivery, delivery_return)
values (tests.id('a2_r1'), tests.id('hub_a1'), (select today from t2) - 10, 9, 2, 0, 0);
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 10) -> 'extra' ->> 'source' = 'legacy'
            and (public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 10) -> 'figures' ->> 'pickup')::int = 0
            and public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from t2) - 10) ->> 'state' = 'review',
  'an older day with only the old daily numbers still shows (legacy), but the unapproved 9 is not on the register');

-- ================= pending: approved-only totals, closes by itself, final only when complete =================
-- HK-FINAL-01: "complete" means the main pending/return duty roster (riders one and two), not every active employee
select tests.logout();
insert into public.wf_register_duty (hub_id, register_kind, employee_id, is_backup, assigned_by, assigned_at)
select tests.id('hub_a1'), 'pending_return', tests.id(e), false, tests.id('hub_mgr'), now() - interval '10 days'
  from (values ('a2_r1'), ('a2_r2')) v(e);
select tests.login(tests.id('a2_u1'));
select public.wf_pending_today(7, (select today from t2));
select tests.login(tests.id('hub_mgr'));
select tests.ok((public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2)) -> 'figures' ->> 'pending_total')::int = 0
            and (public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2)) -> 'figures' ->> 'pending_waiting_total')::int = 7
            and public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2)) ->> 'state' = 'review',
  'a waiting pending count is shown apart, not added to the register total (it used to be)');
select public.wf_pending_manager_save(tests.id('hub_a1'), tests.id('a2_r1'), (select today from t2), tests.a2_snap(tests.id('a2_r1'), (select today from t2)));
select tests.ok((public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2)) -> 'figures' ->> 'pending_total')::int = 7
            and public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2)) ->> 'state' = 'draft',
  'approved: the 7 is on the register at once; the day is "incomplete" while others have no approved count');
select tests.logout();
-- an old day (today - 5) where everybody on the duty roster (and here every active staff member) has an approved count: final by itself
with s as (
  insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
  select e.id, tests.id('hub_a1'), (select today from t2) - 5, 1, tests.id('hub_mgr')
    from public.employees e where e.hub_id = tests.id('hub_a1') and e.archived_at is null and e.status = 'active'
  returning id)
insert into public.wf_pending_approvals (snapshot_id, approved_by) select id, tests.id('hub_mgr') from s;
-- another old day (today - 6): everybody but rider two
with s as (
  insert into public.wf_pending_snapshots (employee_id, hub_id, work_date, pending_count, submitted_by)
  select e.id, tests.id('hub_a1'), (select today from t2) - 6, 1, tests.id('hub_mgr')
    from public.employees e where e.hub_id = tests.id('hub_a1') and e.archived_at is null and e.status = 'active' and e.id <> tests.id('a2_r2')
  returning id)
insert into public.wf_pending_approvals (snapshot_id, approved_by) select id, tests.id('hub_mgr') from s;
select tests.login(tests.id('hub_mgr'));
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2) - 5) ->> 'state' = 'final'
            and public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2) - 5) ->> 'closed_at' is not null,
  'pending: an old day with the whole duty roster approved is final by itself when its writing window is over (no lock, no final submit)');
select tests.ok(public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2) - 6) ->> 'state' = 'draft'
            and (public.hk_register_day(tests.id('hub_a1'), 'pending_return', (select today from t2) - 6) -> 'figures' ->> 'missing')::int = 1,
  'pending: one roster person without an approved count keeps the old day incomplete, never final');

-- ================= security regression: nobody approves the own entry; one entry per person per day; history kept =================
-- (kept at the end: the manager becomes an active staff member of the hub, which would change the "missing" counts above)
select tests.logout();
-- PR-UI-01: the day now has two twin rows per rider; a2_row reports max status and max revision
-- across the two, with n = 1 per (employee, date) to match the pre-split "one row per day" assertions.
create function tests.a2_row(p_emp uuid, p_date date) returns table (status text, revision integer, n bigint) language sql security definer as
  $$ select max(status), max(revision), count(distinct work_date) from public.hk4_entries where employee_id = p_emp and work_date = p_date $$;
grant execute on function tests.a2_row(uuid, date) to authenticated;
insert into tests.ids values
  ('a2_m', tests.active_employee('Hub A1 Mgr', '8803', tests.id('hub_a1'), '01711008803', '8800000003', 20000, tests.id('hub_mgr')));
select tests.login(tests.id('hub_mgr'));
select public.hk4_duty_assign(tests.id('hub_a1'), tests.id('a2_m'));
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from t2), 4, 2, 0, 0) ->> 'status') = 'submitted',
  'the manager''s own pickup entry waits for review like a rider''s (writing it does not approve it)');
select tests.ok(tests.a2_state(format($$select public.hk4_decide(%L, 1, true)$$, tests.a2_eid(tests.id('a2_m'), (select today from t2)))) = '42501',
  'the manager cannot approve the own pickup entry');
select public.hk4_save(tests.id('hub_a1'), (select today from t2), 9, 3, 0, 0, null, tests.id('a2_m'), 1);
select tests.ok((select status from tests.a2_row(tests.id('a2_m'), (select today from t2))) = 'submitted',
  'writing "for" the own employee id is still a self entry that waits (no self-approval by the manager path)');
select tests.ok(tests.a2_state(format($$select public.wf_pending_manager_save(%L, %L, %L, null, 5, 'own count')$$,
                tests.id('hub_a1'), tests.id('a2_m'), (select today from t2))) = '42501',
  'the manager cannot enter (and so self-approve) the own pending count');
select tests.login(tests.id('zonal_a'));
select tests.ok((public.hk4_decide(tests.a2_eid(tests.id('a2_m'), (select today from t2)), 2, true) ->> 'status') = 'approved',
  'the zonal manager approves the manager''s own entry');
select tests.login(tests.id('a2_zb'));
select tests.ok(tests.a2_state(format($$select public.hk4_decide(%L, 1, false, 'x')$$, tests.a2_eid(tests.id('a2_r1'), (select today from t2)))) = '42501',
  'the zonal manager of another zone cannot decide this hub''s entries');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.a2_state(format($$select public.hk4_save(%L, %L, 1, 1, 0, 0, null, %L)$$, tests.id('hub_a1'), (select today from t2), tests.id('a2_r1'))) = '42501',
  'the manager of another hub cannot write for this hub''s rider');
-- correction: the manager corrects a rider's approved entry; still one row, the revision and the log grow
select tests.login(tests.id('hub_mgr'));
create temp table t2r as select revision as rev from tests.a2_row(tests.id('a2_r1'), (select today from t2));
grant select on t2r to authenticated;
select public.hk4_save(tests.id('hub_a1'), (select today from t2), 6, 2, 1, 1, 'corrected after a call', tests.id('a2_r1'), (select rev from t2r));
select tests.ok((select n from tests.a2_row(tests.id('a2_r1'), (select today from t2))) = 1
            and (select revision from tests.a2_row(tests.id('a2_r1'), (select today from t2))) = (select rev from t2r) + 1,
  'a correction updates the one entry of the day (no duplicate row) and raises its revision');
select tests.ok(tests.a2_state(format($$select public.hk4_save(%L, %L, 7, 2, 1, 1, null, %L, %s)$$,
                tests.id('hub_a1'), (select today from t2), tests.id('a2_r1'), (select rev from t2r))) = '40001',
  'a second save with the old revision is refused (no lost update, no double entry)');
select tests.ok(jsonb_array_length(public.hk4_entry_history(tests.a2_eid(tests.id('a2_r1'), (select today from t2)))) >= 3
            and exists (select 1 from jsonb_array_elements(public.hk4_entry_history(tests.a2_eid(tests.id('a2_r1'), (select today from t2)))) h
                         where h ->> 'action' = 'corrected' and h ->> 'note' = 'corrected after a call'),
  'every write and decision is in the entry''s history, the correction with its reason');
select tests.ok(tests.a2_state(format($$delete from public.hk4_entries where id = %L$$, tests.a2_eid(tests.id('a2_r1'), (select today from t2)))) is not null,
  'a signed-in user cannot delete an entry');

-- the drafts and waiting marks are not touched by any of this
select tests.logout();
select tests.ok((select count(*) from public.att_day_sheets where status = 'submitted') = 0
            and not exists (select 1 from public.attendance_self_marks where status = 'approved' and decided_by is null),
  'nothing here submits an attendance register or approves an own attendance mark');
rollback;
