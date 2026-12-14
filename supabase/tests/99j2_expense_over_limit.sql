-- সীমার বেশি খরচ: a limit rule, an expense above it waits, the zone's approver decides once, nobody decides their own,
-- the writer and the approvers are told, and everything is logged.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v text);
grant all on t to authenticated;
-- a zone-level approver for zone A (the existing approver right, da.sheet.approve, given on the zone)
select tests.grant_role(tests.id('zonal_a'), 'accounts_manager', 'zone', tests.id('zone_a'));

-- ---------- the limit rule ----------
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.da_approval_rule_save(500, null, null, null, %L)$$, tests.id('hub_a1')),
  'a hub manager cannot set limits', '42501');
select tests.login(tests.id('acct_mgr'));
select tests.throws(format($$select public.da_approval_rule_save(-1, null, null, null, %L)$$, tests.id('hub_a1')),
  'a negative limit is refused', '22023');
select tests.throws(format($$select public.da_approval_rule_save(500, null, null, %L, %L)$$, tests.id('zone_b'), tests.id('hub_a1')),
  'a hub and a zone that do not match are refused', '22023');
insert into t values ('rule', public.da_approval_rule_save(500, null, null, null, tests.id('hub_a1'), true, 'হাব A1: ৫০০ পর্যন্ত নিজে')::text);
select tests.ok((select zone_id = tests.id('zone_a') and hub_id = tests.id('hub_a1') and self_limit = 500 and status = 'active'
                 from public.da_approval_rules where id = (select v::uuid from t where k = 'rule')),
  'the rule is saved for the hub, with the hub''s zone filled in');

-- ---------- writing: under the limit goes straight in, above waits ----------
select tests.login(tests.id('hub_mgr'));
insert into t values ('s1', public.da_start_session(tests.id('hub_a1'))::text);
insert into t values ('small', public.da_save_expense((select v::uuid from t where k = 's1'), 'transport', null,
  'Rickshaw', 'transport', 300, private.da_today())::text);
insert into t values ('big', public.da_save_expense((select v::uuid from t where k = 's1'), 'transport', null,
  'Van hire', 'transport', 1200, private.da_today())::text);
insert into t values ('big2', public.da_save_expense((select v::uuid from t where k = 's1'), 'transport', null,
  'Generator fuel', 'fuel', 900, private.da_today())::text);
select tests.ok((select approval_status = 'approved' from public.da_expenses where id = (select v::uuid from t where k = 'small')),
  'an expense within the limit needs no approval');
select tests.ok((select bool_and(approval_status = 'pending') from public.da_expenses where id in (select v::uuid from t where k in ('big', 'big2'))),
  'an expense above the limit waits');
select tests.logout();
select tests.ok((select count(*) >= 2 from public.notifications where profile_id = tests.id('zonal_a') and kind = 'da_expense_approval'
                   and link = '/app/approvals'),
  'the zone''s approver is told, with a link to the approval centre');
select tests.login(tests.id('hub_mgr'));

-- ---------- who sees and who decides ----------
select tests.ok((select jsonb_array_length(public.da_pending_approvals()) = 0), 'the hub manager has nothing to decide');
select tests.throws(format($$select public.da_expense_approve(%L, true)$$, (select v from t where k = 'big')),
  'the hub manager cannot approve the expense he wrote', '42501');
select tests.login(tests.id('hub_b_mgr'));
select tests.throws(format($$select public.da_expense_approve(%L, true)$$, (select v from t where k = 'big')),
  'another hub''s manager cannot decide it', '42501');

select tests.login(tests.id('zonal_a'));
select tests.ok((select jsonb_array_length(public.da_pending_approvals()) = 2), 'the zone approver sees both waiting');
select tests.ok((select (e ->> 'amount')::numeric = 1200 and (e ->> 'limit')::numeric = 500 and e ->> 'hub_id' = tests.id('hub_a1')::text
                        and e ->> 'session_id' is not null and (e ->> 'mine')::boolean = false
                 from jsonb_array_elements(public.da_pending_approvals()) e where e ->> 'name' = 'Van hire'),
  'with amount, the writer''s limit, hub and sheet');
select tests.throws(format($$select public.da_expense_approve(%L, false, '  ')$$, (select v from t where k = 'big2')),
  'no return without a reason', '22023');
select public.da_expense_approve((select v::uuid from t where k = 'big'), true, 'ভাড়ার রসিদ দেখা হয়েছে');
select public.da_expense_approve((select v::uuid from t where k = 'big2'), false, 'জেনারেটরের লগ নেই');
select tests.ok((select approval_status = 'approved' and approved_by = tests.id('zonal_a') and approved_at is not null
                 from public.da_expenses where id = (select v::uuid from t where k = 'big')), 'approved, with who and when');
select tests.ok((select approval_status = 'rejected' and approval_note = 'জেনারেটরের লগ নেই'
                 from public.da_expenses where id = (select v::uuid from t where k = 'big2')), 'returned, with the reason');
select tests.throws(format($$select public.da_expense_approve(%L, false, 'মত বদল')$$, (select v from t where k = 'big')),
  'an approved expense cannot be decided again', '22023');
select tests.throws(format($$select public.da_expense_approve(%L, true)$$, (select v from t where k = 'small')),
  'an expense that never waited cannot be decided', '22023');
select tests.ok((select jsonb_array_length(public.da_pending_approvals()) = 0), 'nothing waits any more');

-- ---------- the trail ----------
select tests.logout();
select tests.ok((select count(*) = 2 from public.da_events where session_id = (select v::uuid from t where k = 's1') and note like 'সীমার বেশি খরচ%'),
  'both decisions are in the sheet''s event log');
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('hub_mgr') and title = 'খরচ ফেরত'
                   and body like '%জেনারেটরের লগ নেই%' and link = '/app/accounts/daily/' || (select v from t where k = 's1')),
  'the writer is told why, with a link to the sheet');
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('hub_mgr') and title = 'খরচ অনুমোদিত'),
  'and told about the approval');

-- ---------- nobody decides their own, even an approver ----------
-- (as owner: an expense the zone approver wrote himself, waiting)
select tests.logout();
alter table public.da_expenses disable trigger da_expenses_stamp;   -- the stamp keeps created_by; this is test setup only (rolled back)
update public.da_expenses set created_by = tests.id('zonal_a'), approval_status = 'pending' where id = (select v::uuid from t where k = 'small');
alter table public.da_expenses enable trigger da_expenses_stamp;
select tests.login(tests.id('zonal_a'));
select tests.ok((select (e ->> 'mine')::boolean from jsonb_array_elements(public.da_pending_approvals()) e where e ->> 'name' = 'Rickshaw'),
  'his own waiting expense is marked as his');
select tests.throws(format($$select public.da_expense_approve(%L, true)$$, (select v from t where k = 'small')),
  'an approver cannot approve his own expense', '42501');

-- ---------- rules change only through the function ----------
select tests.login(tests.id('acct_mgr'));
update public.da_approval_rules set self_limit = 0 where id = (select v::uuid from t where k = 'rule');
select tests.logout();
select tests.ok((select self_limit = 500 from public.da_approval_rules where id = (select v::uuid from t where k = 'rule')),
  'a direct write to the rules table changes nothing (no write policy)');

rollback;
