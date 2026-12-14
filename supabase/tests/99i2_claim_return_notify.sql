-- Returning (turning down) a staff expense claim tells the person who put it up; nothing else changes.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v text);
grant all on t to authenticated;

-- the rider login gets a staff record of its own in hub A1, so it can put up a bill (as in 99i)
insert into tests.ids values ('r1', tests.active_employee('Claim Rider One', '711', tests.id('hub_a1'), '01711000711', '7110101010'));
update public.employees set profile_id = tests.id('rider_login') where id = tests.id('r1');

select tests.login(tests.id('rider_login'));
insert into t values ('c1', public.da_claim_save('Rickshaw to merchant', 'transport', 80, private.da_today())::text);
insert into t values ('c2', public.da_claim_save('Tea for guests', 'entertainment', 120, private.da_today())::text);

select tests.login(tests.id('hub_mgr'));
-- a refused return (no reason) sends nothing
select tests.throws(format($$select public.da_claim_reject(%L, '  ')$$, (select v from t where k = 'c1')),
  'no return without a reason', '22023');
select tests.logout();
select tests.ok((select count(*) = 0 from public.notifications where profile_id = tests.id('rider_login') and title = 'খরচ ফেরত'),
  'a refused return sends no notification');
select tests.login(tests.id('hub_mgr'));

select public.da_claim_reject((select v::uuid from t where k = 'c1'), 'মেমোর ছবি নেই');
select tests.ok((select status = 'rejected' and review_note = 'মেমোর ছবি নেই'
                 from public.da_expense_claims where id = (select v::uuid from t where k = 'c1')),
  'the claim is returned with its reason, as before');
select tests.logout();
select tests.ok((select count(*) = 1 from public.notifications
                 where profile_id = tests.id('rider_login') and title = 'খরচ ফেরত' and kind = 'da_expense_request'
                   and link = '/app/approvals?tab=mine' and body like '%মেমোর ছবি নেই%' and body like 'Rickshaw to merchant%'),
  'the person who put it up is told why, with a link to their own list');
select tests.login(tests.id('hub_mgr'));
select tests.logout();
select tests.ok((select count(*) = 0 from public.notifications where profile_id = tests.id('hub_mgr') and title = 'খরচ ফেরত'),
  'the manager who returned it is not told');
select tests.login(tests.id('hub_mgr'));

-- returning it again is refused and does not send a second notification
select tests.throws(format($$select public.da_claim_reject(%L, 'আবার')$$, (select v from t where k = 'c1')),
  'a claim already returned cannot be returned again', '22023');
select tests.logout();
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('rider_login') and title = 'খরচ ফেরত'),
  'still exactly one return notification');
select tests.login(tests.id('hub_mgr'));

-- someone without the right to deal with the hub's claims cannot return one, and nobody is told
select tests.login(tests.id('rider_login'));
select tests.throws(format($$select public.da_claim_reject(%L, 'না')$$, (select v from t where k = 'c2')),
  'a rider cannot return a claim', '42501');
select tests.logout();
select tests.ok((select count(*) = 1 from public.notifications where profile_id = tests.id('rider_login') and title = 'খরচ ফেরত'),
  'a refused call sends nothing');
select tests.login(tests.id('rider_login'));
select tests.ok((select status = 'submitted' from public.da_expense_claims where id = (select v::uuid from t where k = 'c2')),
  'the other claim still waits');

rollback;
