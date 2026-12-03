-- HK-04 — Pickup & merchant return register: the whole workflow on a local database.
-- Rider (own entry) · hub manager (approve / correct / return / write for a rider) · zonal manager (duty, report time, auto close, reopen).
-- Covers: duplicate entry, zero entry, permissions, RLS, auto close, monthly totals, and that HK-01 / HK-02 / the old daily numbers are untouched.
begin;
select tests.fixture();
select tests.hr_fixture();
create function tests.hk4_sqlstate(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlstate; end $$;
create function tests.hk4_msg(statement text) returns text language plpgsql as $$
begin execute statement; return null; exception when others then return sqlerrm; end $$;


-- PR-UI-01: hk4_entries now has one row per (employee, work_date, kind). The helpers below prefer
-- the pickup twin so the pre-split tests that count "the entry of the day" keep making sense;
-- hk4_cnt counts distinct work_dates so "ONE row per day" assertions remain valid for the pair.
-- hk4_decide_day approves (or sends back) BOTH twins at once, preserving the pre-split "the
-- manager decides the day" semantic that the tests below assume.
create function tests.hk4_eid(p_emp uuid, p_date date default null) returns uuid language sql security definer as
  $$ select id from public.hk4_entries where employee_id = p_emp and work_date = coalesce(p_date, private.wf_today()) and kind = 'pickup' $$;
create function tests.hk4_eid_return(p_emp uuid, p_date date default null) returns uuid language sql security definer as
  $$ select id from public.hk4_entries where employee_id = p_emp and work_date = coalesce(p_date, private.wf_today()) and kind = 'return' $$;
create function tests.hk4_cnt(p_emp uuid, p_date date) returns bigint language sql security definer as
  $$ select count(distinct work_date) from public.hk4_entries where employee_id = p_emp and work_date = p_date $$;
create function tests.hk4_val(p_emp uuid, p_date date, p_col text) returns text language plpgsql security definer as
  $$ declare v text; begin execute format('select %I::text from public.hk4_entries where employee_id = $1 and work_date = $2 and kind = ''pickup''', p_col) into v using p_emp, p_date; return v; end $$;
create function tests.hk4_decide_day(p_emp uuid, p_date date, p_rev integer, p_approve boolean, p_reason text default null) returns void
  language plpgsql security definer as $$
  declare xp public.hk4_entries; xr public.hk4_entries;
  begin
    select * into xp from public.hk4_entries where employee_id = p_emp and work_date = p_date and kind = 'pickup';
    select * into xr from public.hk4_entries where employee_id = p_emp and work_date = p_date and kind = 'return';
    if xp.id is not null then perform public.hk4_decide(xp.id, coalesce(xp.revision, p_rev), p_approve, p_reason); end if;
    if xr.id is not null then perform public.hk4_decide(xr.id, coalesce(xr.revision, p_rev), p_approve, p_reason); end if;
  end $$;
grant execute on function tests.hk4_eid_return(uuid, date), tests.hk4_decide_day(uuid, date, integer, boolean, text) to authenticated;
create function tests.hk4_note(p_profile uuid, p_like text) returns bigint language sql security definer as
  $$ select count(*) from public.notifications where profile_id = p_profile and title like p_like $$;
create function tests.hk4_duty_id(p_emp uuid) returns bigint language sql security definer as
  $$ select id from public.wf_register_duty where employee_id = p_emp and register_kind = 'pickup_return' and retired_at is null order by id limit 1 $$;
create function tests.hk4_duty_n(p_emp uuid) returns bigint language sql security definer as
  $$ select count(*) from public.wf_register_duty where employee_id = p_emp and register_kind = 'pickup_return' and retired_at is null $$;
grant execute on function tests.hk4_eid(uuid, date), tests.hk4_cnt(uuid, date), tests.hk4_val(uuid, date, text), tests.hk4_note(uuid, text),
  tests.hk4_duty_id(uuid), tests.hk4_duty_n(uuid) to authenticated;

insert into tests.ids values
  ('k_u1', tests.make_user('k.r1@test.local', 'K Rider One')), ('k_u2', tests.make_user('k.r2@test.local', 'K Rider Two')),
  ('k_u3', tests.make_user('k.r3@test.local', 'K Rider Three')), ('k_u4', tests.make_user('k.r4@test.local', 'K Rider Four')),
  ('k_ub', tests.make_user('k.rb@test.local', 'K Rider B')), ('k_um', tests.make_user('k.mgr@test.local', 'K Manager Rider'));
select tests.grant_role(tests.id('k_u1'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('k_u2'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('k_u3'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('k_u4'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('k_ub'), 'rider', 'hub', null, tests.id('hub_b1'));
select tests.grant_role(tests.id('k_um'), 'hub_manager', 'hub', null, tests.id('hub_a2'));
insert into tests.ids values ('zonal_b', tests.make_user('zonal.b@test.local', 'Zonal B'));
select tests.grant_role(tests.id('zonal_b'), 'zonal_manager', 'zone', tests.id('zone_b'));
insert into tests.ids values
  ('k1', tests.active_employee('K Rider One',   '8401', tests.id('hub_a1'), '01711008401', '8400000001', 15000, tests.id('k_u1'))),
  ('k2', tests.active_employee('K Rider Two',   '8402', tests.id('hub_a1'), '01711008402', '8400000002', 15000, tests.id('k_u2'))),
  ('k3', tests.active_employee('K Rider Three', '8403', tests.id('hub_a1'), '01711008403', '8400000003', 15000, tests.id('k_u3'))),
  ('k4', tests.active_employee('K Rider Four',  '8404', tests.id('hub_a1'), '01711008404', '8400000004', 15000, tests.id('k_u4'))),
  ('kb', tests.active_employee('K Rider B',     '8405', tests.id('hub_b1'), '01711008405', '8400000005', 15000, tests.id('k_ub'))),
  ('km', tests.active_employee('K Manager Rider', '8406', tests.id('hub_a2'), '01711008406', '8400000006', 15000, tests.id('k_um')));
create temp table ht as select private.wf_today() as today;
grant select on ht to authenticated;
create temp table ke as select
  (select count(*) from public.wf_daily_ops) as ops_rows, (select count(*) from public.att_day_sheets) as att_sheets,
  (select count(*) from public.da_sessions) as da_sessions;

-- ============ 1. duty: who may assign, and only people of that hub ============
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_duty_assign(%L, %L)$$, tests.id('hub_a1'), tests.id('k1'))) = '42501', 'a rider cannot assign duty (nor see the staff list)');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_staff(%L)$$, tests.id('hub_a1'))) = '42501', 'a rider cannot read the manager staff list');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_duty_assign(%L, %L)$$, tests.id('hub_a1'), tests.id('k1'))) = '42501', 'the manager of another hub cannot assign duty here');
select tests.login(tests.id('zonal_b'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_duty_assign(%L, %L)$$, tests.id('hub_a1'), tests.id('k1'))) = '42501', 'the zonal manager of another zone cannot assign duty here');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_duty_assign(%L, %L)$$, tests.id('hub_a1'), tests.id('kb'))) = '42501', 'a person of another hub cannot be assigned');
select tests.ok(public.hk4_duty_assign(tests.id('hub_a1'), tests.id('k1')) is not null, 'the hub manager assigns rider one');
select tests.ok(public.hk4_duty_assign(tests.id('hub_a1'), tests.id('k2')) is not null, 'the hub manager assigns rider two');
select tests.ok(public.hk4_duty_assign(tests.id('hub_a1'), tests.id('k1')) = public.hk4_duty_assign(tests.id('hub_a1'), tests.id('k1')), 'assigning the same person twice gives the same duty (no duplicate)');
select tests.ok(tests.hk4_duty_n(tests.id('k1')) = 1,
  'it is the existing duty list: one row of kind pickup_return');
select tests.login(tests.id('zonal_a'));
select tests.ok(public.hk4_duty_assign(tests.id('hub_a1'), tests.id('k3'), true, 'backup') is not null, 'the zonal manager assigns a backup');
select tests.ok((select jsonb_array_length(public.hk4_staff(tests.id('hub_a1')) -> 'assigned') = 3 and (public.hk4_staff(tests.id('hub_a1')) ->> 'can_edit')::boolean
        and not exists (select 1 from jsonb_array_elements(public.hk4_staff(tests.id('hub_a1')) -> 'candidates') c where c ->> 'employee_id' = tests.id('k1')::text)
        and exists (select 1 from jsonb_array_elements(public.hk4_staff(tests.id('hub_a1')) -> 'candidates') c where c ->> 'employee_id' = tests.id('k4')::text)),
  'three assigned; an assigned person is no longer a candidate, an unassigned one is');

-- ============ 2. the rider panel ============
select tests.login(tests.id('k_u1'));
select tests.ok((public.hk4_my(tests.id('hub_a1')) ->> 'assigned')::boolean and public.hk4_my(tests.id('hub_a1')) -> 'employee' ->> 'name' = 'K Rider One'
                and (public.hk4_my(tests.id('hub_a1')) ->> 'can_write')::boolean and public.hk4_my(tests.id('hub_a1')) -> 'entry' = 'null'::jsonb,
  'the rider panel: assigned, the rider''s name comes from the login, nothing written yet');
select tests.login(tests.id('k_u4'));
select tests.ok(not (public.hk4_my(tests.id('hub_a1')) ->> 'assigned')::boolean, 'a person with no duty is not assigned');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 1, 1)$$, tests.id('hub_a1'), (select today from ht))) = '42501', 'a person with no duty cannot write');
select tests.login(tests.id('k_ub'));
select tests.ok(not (public.hk4_my(tests.id('hub_a1')) ->> 'assigned')::boolean, 'a rider of another hub is not assigned here');

-- ============ 3. zero entry: empty is not zero ============
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, null, 1, 1, 1)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'an empty pickup-parcels box is refused (not read as 0)');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, null, 1, 1)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'an empty pickup-merchants box is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, null, 1)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'an empty return-parcels box is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 1, null)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'an empty return-merchants box is refused');
select tests.ok(tests.hk4_msg(format($$select public.hk4_save(%L, %L, null, 1, 1, 1)$$, tests.id('hub_a1'), (select today from ht))) like '%পিকআপ পার্সেল%', 'the refusal says which box in Bangla');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, -1, 0, 0, 0)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'a negative number is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 100001, 1, 0, 0)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'more than 100000 is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 3, 5, 0, 0)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'more merchants than parcels is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 5, 0, 0, 0)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'parcels with no merchant is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 0, 0, 2, 3)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'return: more merchants than parcels is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 0, 0, 0, 1)$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'return: a merchant with no parcel is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 1, 1)$$, tests.id('hub_a1'), (select today from ht) + 1)) = '22023', 'tomorrow cannot be written');
select tests.ok((select count(*) from public.hk4_my(tests.id('hub_a1')) x where false) = 0
                and (public.hk4_my(tests.id('hub_a1')) -> 'entry') = 'null'::jsonb, 'nothing was stored by the refused tries');
-- an explicit zero is an answer
select tests.login(tests.id('k_u2'));
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from ht), 0, 0, 0, 0, 'আজ কাজ নেই') ->> 'status') = 'submitted', 'rider two: all four zero is a valid entry, waiting for the manager');
select tests.ok((public.hk4_my(tests.id('hub_a1')) -> 'entry' ->> 'pickup_parcels')::int = 0 and public.hk4_my(tests.id('hub_a1')) -> 'entry' ->> 'status' = 'submitted', 'and it is stored as a real zero, not as "nothing"');

-- ============ 4. duplicate entry ============
select tests.login(tests.id('k_u1'));
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from ht), 10, 4, 3, 2, 'first') ->> 'revision')::int = 1, 'rider one writes 10/4/3/2 (revision 1)');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 11, 4, 3, 2)$$, tests.id('hub_a1'), (select today from ht))) = '40001', 'writing again without opening the saved entry is refused (no silent second row)');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 11, 4, 3, 2, null, null, 7)$$, tests.id('hub_a1'), (select today from ht))) = '40001', 'a stale revision is refused');
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from ht), 12, 5, 3, 2, 'second', null, 1) ->> 'revision')::int = 2
                and tests.hk4_cnt(tests.id('k1'), (select today from ht)) = 1, 'the rider changes his own waiting entry: still ONE row, revision 2');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 1, 1, null, %L, 2)$$, tests.id('hub_a1'), (select today from ht), tests.id('k2'))) = '42501', 'a rider cannot write for another rider');
reset role; reset request.jwt.claims;
-- PR-UI-01: the unique is now (employee, work_date, kind). A second row with the SAME kind on the
-- same day is refused (23505); the insert must specify kind too (not-null column).
select tests.ok(tests.hk4_sqlstate(format($$insert into public.hk4_entries (hub_id, employee_id, work_date, kind, pickup_parcels, pickup_merchants, return_parcels, return_merchants) values (%L, %L, %L, 'pickup', 1, 1, 0, 0)$$,
  tests.id('hub_a1'), tests.id('k1'), (select today from ht))) = '23505', 'the database itself refuses a second pickup row for the same person and date');
select tests.ok(tests.hk4_sqlstate(format($$insert into public.hk4_entries (hub_id, employee_id, work_date, kind, pickup_parcels, pickup_merchants, return_parcels, return_merchants) values (%L, %L, %L, 'pickup', 1, 2, 0, 0)$$,
  tests.id('hub_a1'), tests.id('k4'), (select today from ht))) = '23514', 'the database itself refuses merchants above parcels');

-- ============ 5. the smart dashboard and the manager''s view ============
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_day(%L)$$, tests.id('hub_a1'))) = '42501', 'a rider cannot open the manager''s day');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select (c ->> 'total_assigned')::int = 3 and (c ->> 'self_written')::int = 2 and (c ->> 'pending')::int = 1 and (c ->> 'manager_wrote')::int = 0
                        and (c ->> 'approved')::int = 0 and (c ->> 'returned')::int = 0 and (c ->> 'waiting')::int = 2
                   from (select public.hk4_day(tests.id('hub_a1')) -> 'counts' c) x), 'dashboard: 3 assigned · 2 wrote themselves · 1 not sent · 0 manager wrote · 0 approved · 0 sent back');
select tests.ok((select jsonb_array_length(n -> 'pending') = 1 and n -> 'pending' -> 0 ->> 'name' = 'K Rider Three' and jsonb_array_length(n -> 'self_written') = 2
                   from (select public.hk4_day(tests.id('hub_a1')) -> 'names' n) x), 'the names behind the numbers: rider three has not sent; two wrote themselves');
select tests.ok(public.hk4_day(tests.id('hub_a1')) ->> 'state' = 'review', 'the day says "review" while entries wait');
select tests.ok((public.hk4_day(tests.id('hub_a1')) -> 'totals' ->> 'pickup_parcels')::int = 0, 'waiting entries are NOT on the main register yet (totals 0)');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_day(%L)$$, tests.id('hub_b1'))) = '42501', 'the hub A manager cannot open hub B');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_day(%L)$$, tests.id('hub_a1'))) = '42501', 'the hub B manager cannot open hub A');
select tests.login(tests.id('zonal_b'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_day(%L)$$, tests.id('hub_a1'))) = '42501', 'the zonal manager of another zone cannot open hub A');

-- ============ 6. approve / return / correct / write for a rider ============
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 99, true)$$, tests.hk4_eid(tests.id('k1')))) = '40001', 'approving a stale revision is refused');
-- PR-UI-01: approve BOTH twins so the day's four totals land on the main register.
select public.hk4_decide_kind(tests.hk4_eid(tests.id('k1')), 2, true);
select tests.ok((public.hk4_day(tests.id('hub_a1')) -> 'people') @> jsonb_build_array(
  jsonb_build_object('employee_id', tests.id('k1'), 'entry', jsonb_build_object('status', 'submitted'))),
  'pickup can be approved independently while return still waits');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 3, true)$$, tests.hk4_eid(tests.id('k1')))) = '40001',
  'the combined decision rejects a stale token for a mixed-revision day');
select tests.ok((public.hk4_decide(tests.hk4_eid(tests.id('k1')), -10, true) ->> 'status') = 'approved',
  'the combined decision completes a partially approved day with different side revisions');
select tests.ok((public.hk4_day(tests.id('hub_a1')) -> 'totals' ->> 'pickup_parcels')::int = 12 and (public.hk4_day(tests.id('hub_a1')) -> 'totals' ->> 'pickup_merchants')::int = 5
                and (public.hk4_day(tests.id('hub_a1')) -> 'totals' ->> 'return_parcels')::int = 3 and (public.hk4_day(tests.id('hub_a1')) -> 'totals' ->> 'return_merchants')::int = 2,
  'approval puts 12/5/3/2 on the main register — the four totals are apart');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 3, true)$$, tests.hk4_eid(tests.id('k1')))) = '22023', 'an approved entry cannot be approved twice');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 1, false, '')$$, tests.hk4_eid(tests.id('k2')))) = '22023', 'sending back needs a reason');
-- PR-UI-01: send BOTH twins back so the combined status is 'returned' and the rider can re-submit via the shim.
select tests.ok((public.hk4_decide(tests.hk4_eid(tests.id('k2')), 1, false, 'মার্চেন্ট সংখ্যা যাচাই করুন') ->> 'status') = 'returned', 'the legacy one-card decision sends back both sides in one request');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide_kind(%L, 2, true)$$, tests.hk4_eid_return(tests.id('k2')))) = '22023',
  'return side was sent back and must be resubmitted before approval');
select tests.ok((select (c ->> 'returned')::int = 1 and (c ->> 'approved')::int = 1 from (select public.hk4_day(tests.id('hub_a1')) -> 'counts' c) x), 'dashboard: 1 approved, 1 sent back');
select tests.login(tests.id('k_u2'));
select tests.ok((public.hk4_my(tests.id('hub_a1')) -> 'entry' ->> 'return_reason') = 'মার্চেন্ট সংখ্যা যাচাই করুন' and (public.hk4_my(tests.id('hub_a1')) ->> 'can_write')::boolean, 'rider two sees the reason and may write again');
select tests.ok(tests.hk4_note(tests.id('k_u2'), 'পিকআপ ও ফেরত এন্ট্রি ফেরত%') > 0, 'rider two is told it was sent back');
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from ht), 6, 3, 1, 1, 'ঠিক করেছি', null, 2) ->> 'status') = 'submitted'
                and tests.hk4_val(tests.id('k2'), (select today from ht), 'return_reason') is null, 'rider two writes again: back to waiting, the reason is cleared');
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 9, 3, 3, 2, null, null, 3)$$, tests.id('hub_a1'), (select today from ht))) = '42501', 'an approved entry cannot be changed by the rider');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 3, false, 'no')$$, tests.hk4_eid(tests.id('k1')))) = '42501', 'a rider cannot decide');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 2, true)$$, tests.hk4_eid(tests.id('k2')))) = '42501', 'the manager of another hub cannot decide');
select tests.login(tests.id('hub_mgr'));
-- manager writes for the backup rider who sent nothing
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from ht), 7, 2, 0, 0, null, tests.id('k3')) ->> 'status') = 'approved'
                and tests.hk4_val(tests.id('k3'), (select today from ht), 'written_by') = 'manager', 'the manager writes for rider three: saved straight onto the main register');
select tests.ok((select (c ->> 'manager_wrote')::int = 1 and (c ->> 'pending')::int = 0 and (c ->> 'approved')::int = 2 from (select public.hk4_day(tests.id('hub_a1')) -> 'counts' c) x), 'dashboard: 1 manager wrote, nobody left to send, 2 approved');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 1, false, 'wrong')$$, tests.hk4_eid(tests.id('k3')))) = '22023', 'a manager-written entry cannot be "sent back" (it is corrected instead)');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 1, 1, null, %L)$$, tests.id('hub_a1'), (select today from ht), tests.id('kb'))) = '42501', 'the manager cannot write for a person of another hub');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 1, 1, null, %L)$$, tests.id('hub_a1'), (select today from ht), tests.id('k4'))) = '42501', 'the manager cannot write for a person who is not on the register');
-- manager corrects an approved rider entry
select tests.ok((public.hk4_save(tests.id('hub_a1'), (select today from ht), 14, 5, 3, 2, 'ম্যানেজার সংশোধন', tests.id('k1'), 3) ->> 'revision')::int = 4
                and (tests.hk4_val(tests.id('k1'), (select today from ht), 'corrected_by_manager') = 'true' and tests.hk4_val(tests.id('k1'), (select today from ht), 'written_by') = 'rider' and tests.hk4_val(tests.id('k1'), (select today from ht), 'status') = 'approved'), 'the manager corrects rider one''s numbers: approved, marked as corrected, still "wrote himself"');
select tests.ok((select string_agg(a, ',' order by r) from (select (l ->> 'action') a, (l ->> 'revision')::int r from jsonb_array_elements(public.hk4_entry_history(tests.hk4_eid(tests.id('k1')))) l) q) = 'submitted,edited,approved,corrected',
  'the history keeps every step: submitted, edited, approved, corrected');
select tests.login(tests.id('k_u1'));
select tests.ok(jsonb_array_length(public.hk4_entry_history(tests.hk4_eid(tests.id('k1')))) = 4, 'the rider can read his own history');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_entry_history(%L)$$, tests.hk4_eid(tests.id('k3')))) = '42501', 'but not another rider''s');
-- PR-UI-01: notifications are per-kind now (one for pickup, one for return) — the title names the
-- side that changed ("পিকআপ সংখ্যা সংশোধন" / "রিটার্ন সংখ্যা সংশোধন" instead of the legacy
-- "পিকআপ ও ফেরত সংখ্যা সংশোধন"), so the LIKE just looks for the suffix.
select tests.ok(tests.hk4_note(tests.id('k_u1'), 'ম্যানেজার আপনার%সংখ্যা সংশোধন%') > 0
                and tests.hk4_note(tests.id('k_u3'), 'ম্যানেজার আপনার%সংখ্যা লিখেছেন%') > 0, 'riders are told when the manager corrected or wrote for them');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select (c ->> 'approved')::int = 2 from (select public.hk4_day(tests.id('hub_a1')) -> 'counts' c) x)
                and (public.hk4_day(tests.id('hub_a1')) -> 'totals' ->> 'pickup_parcels')::int = 14 + 7 and (public.hk4_day(tests.id('hub_a1')) -> 'totals' ->> 'pickup_merchants')::int = 5 + 2,
  'the register now holds 21 parcels / 7 merchants of pickup (rider two still waits)');
-- approve rider two; then the day is "approved" (nobody left, not closed)
-- PR-UI-01: approve BOTH twins so the day's combined status rolls to approved.
select tests.ok((public.hk4_decide(tests.hk4_eid(tests.id('k2')), 3, true) ->> 'status') = 'approved', 'the legacy one-card decision approves both sides in one request');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide_kind(%L, 4, true)$$, tests.hk4_eid_return(tests.id('k2')))) = '22023',
  'return side was approved by the combined decision');
select tests.ok(public.hk4_day(tests.id('hub_a1')) ->> 'state' = 'approved', 'every person is in and approved: the day says "approved" (open until the report time)');

-- ============ 7. a manager''s own entry needs somebody else''s approval ============
select tests.login(tests.id('zonal_a'));
select public.hk4_duty_assign(tests.id('hub_a2'), tests.id('km'));
select tests.login(tests.id('k_um'));
select tests.ok((public.hk4_save(tests.id('hub_a2'), (select today from ht), 5, 2, 0, 0) ->> 'status') = 'submitted', 'a hub manager who is also a rider writes his own entry');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 1, true)$$, tests.hk4_eid(tests.id('km')))) = '42501', 'he cannot approve his own entry');
select tests.login(tests.id('zonal_a'));
select tests.ok((public.hk4_decide(tests.hk4_eid(tests.id('km')), 1, true) ->> 'status') = 'approved', 'the zonal manager can approve it');

-- ============ 8. permissions and RLS ============
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate('select * from public.hk4_entries') = '42501', 'RLS/grants: a rider cannot read the table directly');
select tests.ok(tests.hk4_sqlstate($$update public.hk4_entries set pickup_parcels = 999$$) = '42501', 'a rider cannot write the table directly');
select tests.ok(tests.hk4_sqlstate('select * from public.hk4_days') = '42501' and tests.hk4_sqlstate('select * from public.hk4_times') = '42501'
                and tests.hk4_sqlstate('select * from public.hk4_entry_log') = '42501' and tests.hk4_sqlstate('select * from public.hk4_day_log') = '42501', 'the other four tables are closed to direct reads too');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk4_sqlstate('select * from public.hk4_entries') = '42501' and tests.hk4_sqlstate('delete from public.hk4_entries') = '42501', 'a manager cannot read or delete the table directly either');
select tests.login_anon();
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_day(%L)$$, tests.id('hub_a1'))) = '42501' and tests.hk4_sqlstate(format($$select public.hk4_my(%L)$$, tests.id('hub_a1'))) = '42501', 'a visitor cannot call the register');
select tests.logout();
select tests.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'hk4\_%'
                              and (has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute') or not p.prosecdef or not coalesce(p.proconfig @> array['search_path=""'], false))),
  'every public hk4 function: signed-in only, security definer, empty search path');
select tests.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'hk4\_%'
                              and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))), 'the private helpers cannot be called from the API');
select tests.ok((select bool_and(c.relrowsecurity) from pg_class c where c.oid = any (array['public.hk4_entries'::regclass, 'public.hk4_entry_log'::regclass, 'public.hk4_times'::regclass, 'public.hk4_days'::regclass, 'public.hk4_day_log'::regclass])), 'row level security is on for all five tables');
select tests.ok(tests.hk4_sqlstate(format($$delete from public.hk4_entries where employee_id = %L$$, tests.id('k1'))) = 'P0001', 'even the owner cannot delete an entry (nothing is erased)');
select tests.ok(tests.hk4_sqlstate($$update public.hk4_entry_log set note = 'x'$$) = '42501', 'the history cannot be rewritten');

-- ============ 9. the zonal view of every hub ============
select tests.login(tests.id('zonal_a'));
select tests.ok((select count(*) = 2 and bool_and((h ->> 'can_set_time')::boolean) from jsonb_array_elements(public.hk4_overview() -> 'hubs') h), 'the zonal manager sees both hubs of the zone (and not hub B)');
select tests.ok((select (h -> 'counts' ->> 'approved')::int = 3 and (h ->> 'state') = 'approved' from jsonb_array_elements(public.hk4_overview() -> 'hubs') h where h ->> 'hub_id' = tests.id('hub_a1')::text), 'overview: hub A1 has 3 approved');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select count(*) = 1 and not bool_or((h ->> 'can_set_time')::boolean) from jsonb_array_elements(public.hk4_overview() -> 'hubs') h), 'a hub manager sees only his hub and cannot set its time');
select tests.login(tests.id('super'));
select tests.ok((select count(*) >= 3 from jsonb_array_elements(public.hk4_overview() -> 'hubs') h), 'the super admin sees every hub');
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate('select public.hk4_overview()') is null and jsonb_array_length(public.hk4_overview() -> 'hubs') = 0, 'a rider sees no hub on the overview');

-- ============ 10. the report time ============
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_time_save(%L, '22:00')$$, tests.id('hub_a1'))) = '42501', 'a hub manager cannot set the report time');
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_time_save(%L, '22:00')$$, tests.id('hub_a1'))) = '42501', 'a rider cannot set the report time');
select tests.login(tests.id('zonal_b'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_time_save(%L, '22:00')$$, tests.id('hub_a1'))) = '42501', 'another zone''s manager cannot set it');
select tests.login(tests.id('zonal_a'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_time_save(%L, '05:00')$$, tests.id('hub_a1'))) = '22023', 'a time before 06:00 is refused');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_time_save(%L, 'late')$$, tests.id('hub_a1'))) = '22023', 'a wrongly written time is refused');
select tests.ok((public.hk4_time_save(tests.id('hub_a1'), '23:59') ->> 'effective_from')::date = (select today from ht), 'a time still ahead counts from today');
select tests.ok((select h -> 'time' ->> 'time' = '23:59' and (h -> 'time' ->> 'set')::boolean from jsonb_array_elements(public.hk4_overview() -> 'hubs') h where h ->> 'hub_id' = tests.id('hub_a1')::text), 'the overview shows 23:59 as the report time');
select tests.ok((public.hk4_time_save(tests.id('hub_a1'), '') ->> 'effective_from')::date = (select today from ht), 'an empty time is accepted and counts from today');
select tests.ok(not (select (h -> 'time' ->> 'set')::boolean from jsonb_array_elements(public.hk4_overview() -> 'hubs') h where h ->> 'hub_id' = tests.id('hub_a1')::text), 'it clears the report time (no automatic close)');
select tests.ok((public.hk4_time_save(tests.id('hub_a1'), '06:00') ->> 'effective_from')::date = case when time '06:00' > (now() at time zone 'Asia/Dhaka')::time then (select today from ht) else (select today from ht) + 1 end,
  'a time already past counts from tomorrow (it never closes today''s open book at once)');

-- ============ 11. auto close, and opening a closed day with a reason ============
reset role; reset request.jwt.claims;
-- yesterday: the report time was 06:00 (Dhaka) — long past, so yesterday is closed by the clock itself
alter table public.hk4_times disable trigger hk4_times_no_delete;
delete from public.hk4_times where hub_id = tests.id('hub_a1');
alter table public.hk4_times enable trigger hk4_times_no_delete;
insert into public.hk4_times (hub_id, zone_id, effective_from, report_time) values
  (tests.id('hub_a1'), tests.id('zone_a'), (select today from ht) - 1, time '06:00'), (tests.id('hub_a1'), tests.id('zone_a'), (select today from ht), null);
-- PR-UI-01: hk4_entries now has one row per (employee, work_date, kind). Write both twins.
insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, kind, pickup_parcels, pickup_merchants, return_parcels, return_merchants, status, written_by, decided_by, decided_at)
  values (tests.id('hub_a1'), tests.id('zone_a'), tests.id('k1'), (select today from ht) - 1, 'pickup', 20, 8, 0, 0, 'approved', 'rider', tests.id('hub_mgr'), now()),
         (tests.id('hub_a1'), tests.id('zone_a'), tests.id('k1'), (select today from ht) - 1, 'return', 0, 0, 4, 3, 'approved', 'rider', tests.id('hub_mgr'), now()),
         (tests.id('hub_a1'), tests.id('zone_a'), tests.id('k2'), (select today from ht) - 1, 'pickup', 9, 3, 0, 0, 'submitted', 'rider', null, null),
         (tests.id('hub_a1'), tests.id('zone_a'), tests.id('k2'), (select today from ht) - 1, 'return', 0, 0, 0, 0, 'submitted', 'rider', null, null);
select tests.login(tests.id('hub_mgr'));
select tests.ok((public.hk4_day(tests.id('hub_a1'), (select today from ht) - 1) -> 'day' ->> 'closed')::boolean, 'yesterday is closed by the clock (report time passed)');
select tests.ok(public.hk4_day(tests.id('hub_a1'), (select today from ht) - 1) ->> 'state' = 'review', 'closed with an entry still waiting: the day says "review", not final');
select tests.ok(not (public.hk4_day(tests.id('hub_a1')) -> 'day' ->> 'closed')::boolean, 'today is not closed (from today there is no report time: an older day keeps its own time)');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_decide(%L, 1, true)$$, tests.hk4_eid(tests.id('k2'), (select today from ht) - 1))) = '42501', 'the manager cannot approve in a closed book');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 0, 0, null, %L)$$, tests.id('hub_a1'), (select today from ht) - 1, tests.id('k3'))) = '42501', 'the manager cannot write in a closed book');
select tests.login(tests.id('k_u2'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 0, 0, null, null, 1)$$, tests.id('hub_a1'), (select today from ht) - 1)) = '42501', 'the rider cannot write in a closed book');
select tests.ok(public.hk4_my(tests.id('hub_a1'), (select today from ht) - 1) ->> 'why' = 'closed' and not (public.hk4_my(tests.id('hub_a1'), (select today from ht) - 1) ->> 'can_write')::boolean, 'the rider panel says the book is closed');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_reopen(%L, %L, 'reason')$$, tests.id('hub_a1'), (select today from ht) - 1)) = '42501', 'the hub manager cannot open a closed book');
select tests.login(tests.id('zonal_b'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_reopen(%L, %L, 'reason')$$, tests.id('hub_a1'), (select today from ht) - 1)) = '42501', 'another zone''s manager cannot open it');
select tests.login(tests.id('zonal_a'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_reopen(%L, %L, '')$$, tests.id('hub_a1'), (select today from ht) - 1)) = '22023', 'opening needs a reason');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_reopen(%L, %L, 'রিপোর্ট বাকি')$$, tests.id('hub_a1'), (select today from ht))) = '22023', 'an open day cannot be "opened"');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_reopen(%L, %L, 'রিপোর্ট বাকি', 100)$$, tests.id('hub_a1'), (select today from ht) - 1)) = '22023', 'more than 72 hours is refused');
select tests.ok((public.hk4_reopen(tests.id('hub_a1'), (select today from ht) - 1, 'ম্যানেজারের অনুমোদন বাকি ছিল', 6) ->> 'reopen_until') is not null, 'the zonal manager opens yesterday for 6 hours, with a reason');
select tests.ok(not (public.hk4_day(tests.id('hub_a1'), (select today from ht) - 1) -> 'day' ->> 'closed')::boolean and (public.hk4_day(tests.id('hub_a1'), (select today from ht) - 1) -> 'day' ->> 'reopened')::boolean, 'it is open now');
select tests.ok(tests.hk4_note(tests.id('hub_mgr'), 'পিকআপ ও ফেরত খাতা সংশোধনের জন্য খোলা%') > 0, 'the hub manager is told');
select tests.login(tests.id('hub_mgr'));
select tests.ok((public.hk4_decide(tests.hk4_eid(tests.id('k2'), (select today from ht) - 1), 1, true) ->> 'status') = 'approved', 'while open, the manager approves the waiting entry');
select tests.login(tests.id('k_u1'));
select tests.ok((public.hk4_my(tests.id('hub_a1'), (select today from ht) - 1) ->> 'why') = 'approved', 'the rider panel is back to normal rules (his entry is approved)');
reset role; reset request.jwt.claims;
-- the hours run out: closed again by itself
update public.hk4_days set reopen_until = now() - interval '1 minute' where hub_id = tests.id('hub_a1') and work_date = (select today from ht) - 1;
select tests.ok((private.hk4_day_info(tests.id('hub_a1'), (select today from ht) - 1) ->> 'closed')::boolean, 'when the hours are over the day is closed again');
select tests.ok(private.hk4_autoclose(tests.id('hub_a1')) >= 1, 'the minute job writes the close down');
select tests.ok((select status = 'closed' and closed_mode = 'auto' from public.hk4_days where hub_id = tests.id('hub_a1') and work_date = (select today from ht) - 1), 'the day row says closed (auto)');
select tests.ok((select count(*) from public.hk4_day_log where hub_id = tests.id('hub_a1') and action = 'closed') >= 1 and (select count(*) from public.hk4_day_log where action = 'reopened' and reason like 'ম্যানেজারের%') = 1,
  'the log keeps both the automatic close and the reopening with its reason');
select tests.ok(private.hk4_autoclose(tests.id('hub_a1')) = 0, 'the job is idempotent: nothing new on the second run');
-- two days back is past the writing window even with no report time
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_save(%L, %L, 1, 1, 0, 0)$$, tests.id('hub_a1'), (select today from ht) - 2)) = '42501', 'a day older than the writing window cannot be written by the rider');

-- ============ 12. leave: a rider on approved leave is not "not sent" ============
reset role; reset request.jwt.claims;
insert into public.leave_requests (employee_id, leave_type_id, from_date, to_date, reason, status)
select tests.id('k4'), lt.id, (select today from ht), (select today from ht), 'test', 'approved' from (select id from public.leave_types limit 1) lt;
select tests.login(tests.id('zonal_a'));
select public.hk4_duty_assign(tests.id('hub_a1'), tests.id('k4'));
select tests.ok((select (c ->> 'on_leave')::int = 1 and (c ->> 'pending')::int = 0 and (c ->> 'total_assigned')::int = 4 from (select public.hk4_day(tests.id('hub_a1')) -> 'counts' c) x),
  'rider four is on approved leave: counted as assigned, not as "not sent"');
select tests.ok(public.hk4_day(tests.id('hub_a1')) -> 'names' -> 'on_leave' -> 0 ->> 'name' = 'K Rider Four', 'and his name is on the leave list');
-- retire him again: the duty goes, an old entry would stay
select tests.ok((select (p ->> 'employee_id')::uuid is not null from jsonb_array_elements(public.hk4_day(tests.id('hub_a1')) -> 'people') p where p ->> 'employee_id' = tests.id('k4')::text limit 1), 'he is on the people list of the day');
select public.hk4_duty_retire(tests.hk4_duty_id(tests.id('k4')));
select tests.ok((select (c ->> 'total_assigned')::int = 3 from (select public.hk4_day(tests.id('hub_a1')) -> 'counts' c) x), 'removing the duty takes him off the day''s list');
select tests.login(tests.id('k_u4'));
select tests.ok(not (public.hk4_my(tests.id('hub_a1')) ->> 'assigned')::boolean, 'and he can no longer write');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_duty_retire(%L)$$, tests.hk4_duty_id(tests.id('k1')))) = '42501', 'the manager of another hub cannot remove a duty');

-- ============ 13. the main register: month, per person, per date, four totals apart ============
reset role; reset request.jwt.claims;
-- a spread of approved days (today − 2 … today − 5) written by the owner role: the register only reads
-- PR-UI-01: each (employee, date) now holds a pickup twin and a return twin. Write both so the
-- range sums below match. The kind_side check keeps pickup_* on pickup rows and return_* on return rows.
insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, kind, pickup_parcels, pickup_merchants, return_parcels, return_merchants, status, written_by, decided_by, decided_at)
select tests.id('hub_a1'), tests.id('zone_a'), tests.id(e), (select today from ht) - d, 'pickup', p, pm, 0, 0, 'approved', 'rider', tests.id('hub_mgr'), now()
  from (values ('k1', 2, 10, 4, 2, 1), ('k2', 2, 8, 3, 1, 1), ('k1', 3, 5, 2, 0, 0), ('k3', 3, 6, 6, 2, 2), ('k2', 4, 0, 0, 0, 0), ('k1', 5, 12, 5, 3, 2)) v(e, d, p, pm, r, rm)
union all
select tests.id('hub_a1'), tests.id('zone_a'), tests.id(e), (select today from ht) - d, 'return', 0, 0, r, rm, 'approved', 'rider', tests.id('hub_mgr'), now()
  from (values ('k1', 2, 10, 4, 2, 1), ('k2', 2, 8, 3, 1, 1), ('k1', 3, 5, 2, 0, 0), ('k3', 3, 6, 6, 2, 2), ('k2', 4, 0, 0, 0, 0), ('k1', 5, 12, 5, 3, 2)) v(e, d, p, pm, r, rm);
create temp table kx as select coalesce(sum(pickup_parcels), 0)::int as pp, coalesce(sum(pickup_merchants), 0)::int as pm, coalesce(sum(return_parcels), 0)::int as rp, coalesce(sum(return_merchants), 0)::int as rm
  from public.hk4_entries where hub_id = tests.id('hub_a1') and status = 'approved' and work_date >= (select today from ht) - 6;
grant select on kx to authenticated;
select tests.login(tests.id('hub_mgr'));
create temp table kr as select public.hk4_range(tests.id('hub_a1'), (select today from ht) - 6, (select today from ht)) as j;
grant select on kr to authenticated;
select tests.ok(jsonb_array_length((select j -> 'days' from kr)) = 7, 'the range lists every date, one row each');
select tests.ok((select (j -> 'totals' ->> 'pickup_parcels')::int from kr) = (select pp from kx),
  'the register''s pickup-parcel total = the sum of the approved rows');
select tests.ok((select (j -> 'totals' ->> 'pickup_merchants')::int from kr) = (select pm from kx)
                and (select (j -> 'totals' ->> 'return_parcels')::int from kr) = (select rp from kx)
                and (select (j -> 'totals' ->> 'return_merchants')::int from kr) = (select rm from kx),
  'each of the four totals is its own sum');
select tests.ok((select (j -> 'totals' ->> 'pickup_merchants')::int from kr) = (select sum((d -> 'totals' ->> 'pickup_merchants')::int) from kr, jsonb_array_elements(kr.j -> 'days') d)
                and (select (j -> 'totals' ->> 'return_merchants')::int from kr) = (select sum((d -> 'totals' ->> 'return_merchants')::int) from kr, jsonb_array_elements(kr.j -> 'days') d),
  'the month''s merchant number is the SUM of the daily merchant numbers (never a distinct count)');
select tests.ok((select (j -> 'totals' ->> 'pickup_parcels')::int from kr) = (select sum((s ->> 'pickup_parcels')::int) from kr, jsonb_array_elements(kr.j -> 'staff') s), 'the per-person totals add up to the register total');
select tests.ok((select (s ->> 'pickup_merchants')::int = 5 + 8 + 4 + 2 + 5 and (s ->> 'days')::int = 5 and s ->> 'name' = 'K Rider One' from kr, jsonb_array_elements(kr.j -> 'staff') s where s ->> 'employee_id' = tests.id('k1')::text),
  'rider one: five approved days, 5 + 8 + 4 + 2 + 5 = 24 pickup merchants (summed per day, not distinct)');
select tests.ok(exists (select 1 from kr, jsonb_array_elements(kr.j -> 'days') d where d ->> 'date' = ((select today from ht) - 2)::text and (d -> 'totals' ->> 'pickup_parcels')::int = 18), 'one date: today − 2 holds 10 + 8 = 18 pickup parcels');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_range(%L, %L, %L)$$, tests.id('hub_a1'), (select today from ht) - 90, (select today from ht))) = '22023', 'a span over two months is refused');
select tests.ok(jsonb_array_length(public.hk4_months(tests.id('hub_a1'))) >= 1 and (public.hk4_months(tests.id('hub_a1')) -> 0 ->> 'days')::int >= 1, 'the archive lists the months that hold entries');
select tests.login(tests.id('k_u1'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_range(%L, %L, %L)$$, tests.id('hub_a1'), (select today from ht) - 6, (select today from ht))) = '42501', 'a rider cannot read the register of the hub');
select tests.login(tests.id('hub_b_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_range(%L, %L, %L)$$, tests.id('hub_a1'), (select today from ht) - 6, (select today from ht))) = '42501', 'the manager of another hub cannot read it');
select tests.ok(tests.hk4_sqlstate(format($$select public.hk4_months(%L)$$, tests.id('hub_a1'))) = '42501', 'nor its months');

-- ============ 14. HK-01, HK-02, Accounts and the old daily numbers are untouched ============
select tests.logout();
select tests.ok((select ops_rows = (select count(*) from public.wf_daily_ops) and att_sheets = (select count(*) from public.att_day_sheets) and da_sessions = (select count(*) from public.da_sessions) from ke),
  'no row of the old daily numbers, the attendance sheets or the Accounts sheets was written');
select tests.login(tests.id('hub_mgr'));
select tests.ok(tests.hk4_sqlstate(format($$select public.hk_register_overview(%L)$$, tests.id('hub_a1'))) is null
                and public.hk_register_day(tests.id('hub_a1'), 'pickup_return', (select today from ht)) -> 'extra' ->> 'source' = 'hk4',
  'HK-01 still answers, and (HK-A02) its pickup book now reads these HK-04 rows');
select tests.ok(jsonb_array_length(public.hk_register_dashboard(tests.id('hub_a1'), (select today from ht), 'pickup_return') -> 'books') = 1, 'the HK-01 dashboard still answers');
select tests.ok(tests.hk4_sqlstate(format($$select public.att_sheet_get(%L)$$, tests.id('hub_a1'))) is null, 'the HK-02 attendance sheet still opens');
select tests.logout();
rollback;
