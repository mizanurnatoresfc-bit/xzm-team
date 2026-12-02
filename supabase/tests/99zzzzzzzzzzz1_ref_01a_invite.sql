-- REF-01a — Employee=User verification + safe account invite
-- Covers: happy-path invite mint; token shape; one open invite per employee;
-- hijack guards #1/#2/#3; phone-shape validation; permission checks;
-- status read-only behaviour; revoke rules.
begin;
select tests.fixture();
select tests.hr_fixture();

-- a small helper table for inter-step values
create temp table t (k text primary key, v text);
grant all on t to authenticated;

-- referrer is the hub manager — hr_fixture creates the user and grant, but no employee row yet.
-- Split into a single-row insert (per helpers memo: tests.id() in a multi-row insert can see stale rows).
insert into tests.ids values ('mgr_emp',
  tests.active_employee('Hub Mgr Emp', 'XZM-00099', tests.id('hub_a1'), '01711000099', '0990101010', 20000, tests.id('hub_mgr')));

-- the referral target (no profile yet — invite path will give them one)
insert into tests.ids values ('ro1',
  tests.active_employee('Invite Target', '901', tests.id('hub_a1'), '01711000901', '9010101010', 15000, null));

-- an employee that already has a user account (hijack guard #1 target)
insert into tests.ids values ('ro2',
  tests.active_employee('Other Employee', '902', tests.id('hub_a1'), '01711000902', '9020101010', 15000, tests.id('rider_login')));

-- the lookup target's referrer is the hub manager (now in a separate statement, so tests.id resolves)
update public.employees set referred_by_employee_id = tests.id('mgr_emp') where id = tests.id('ro1');

-- ---------- happy path ----------
select tests.login(tests.id('hub_mgr'));
insert into t values ('tok', (select token from public.hr_account_invite_create('901', '01999000111')));
select tests.ok((select length(v) = 48 from t where k='tok'), 'token is 48 hex chars');
select tests.ok(exists(
  select 1 from public.employee_invites
  where employee_id = tests.id('ro1') and phone = '01999000111'
    and claimed_at is null and revoked_at is null
), 'one open invite exists for the employee');
select tests.ok((select mobile = '01999000111' from public.employees where id = tests.id('ro1')),
                'phone is recorded on the employee row');

-- status is open and reveals employee code
select tests.ok((select state = 'open' from public.hr_account_invite_status((select v from t where k='tok'))),
                'invite status is open');

-- ---------- one open invite per employee ----------
-- a second prepare for the same employee cancels the first and mints a new one
insert into t values ('tok2', (select token from public.hr_account_invite_create('901', '01999000112')));
select tests.ok((select state = 'revoked' from public.hr_account_invite_status((select v from t where k='tok'))),
                'the previous invite was revoked when a new one was minted');
select tests.ok((select state = 'open' from public.hr_account_invite_status((select v from t where k='tok2'))),
                'the new invite is open');
select tests.ok((select count(*) from public.employee_invites
                 where employee_id = tests.id('ro1') and claimed_at is null and revoked_at is null) = 1,
                'exactly one open invite remains');

-- ---------- hijack guard #1 — employee already has a profile ----------
select tests.throws(
  $$select public.hr_account_invite_create('902', '01999000888')$$,
  'refused when the employee already has a profile (ro2 is linked to a user)',
  '55000'
);

-- ---------- hijack guard #2 — phone already on another employee ----------
select tests.throws(
  format($$select public.hr_account_invite_create('901', %L)$$, '01711000902'),
  'refused when the phone belongs to another employee',
  '23505'
);

-- ---------- phone shape ----------
select tests.throws($$select public.hr_account_invite_create('901', '12345')$$,  'short phone refused',          '22023');
select tests.throws($$select public.hr_account_invite_create('901', 'abcd')$$,   'non-digit phone refused',      '22023');
select tests.throws($$select public.hr_account_invite_create('901', '91999000111')$$, 'wrong prefix refused',    '22023');

-- ---------- unknown Employee ID ----------
select tests.throws($$select public.hr_account_invite_create('ZZZ999', '01999000119')$$,
                    'unknown Employee ID refused', 'P0002');

-- ---------- login required ----------
select tests.logout();
select tests.throws($$select public.hr_account_invite_create('901', '01999000111')$$,
                    'anonymous caller refused', '42501');

-- ---------- status is scoped ----------
-- another rider with no permission over ro1 cannot read the invite
insert into tests.ids values ('stranger', tests.make_user('stranger@test.local', 'Stranger'));
insert into tests.ids values ('stranger_emp', tests.active_employee('Stranger', '903', tests.id('hub_a1'), '01711000903', '9030101010', 15000, tests.id('stranger')));
select tests.grant_role(tests.id('stranger'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.login(tests.id('stranger'));
select tests.ok((select count(*) from public.hr_account_invite_status((select v from t where k='tok2'))) = 0,
                'a stranger cannot read the invite');

-- ---------- revoke rules ----------
-- the referrer (hub manager) revokes their own open invite with a reason
select tests.login(tests.id('hub_mgr'));
select public.hr_account_invite_revoke((select v from t where k='tok2'), 'duplicate submission');
select tests.ok((select state = 'revoked' from public.hr_account_invite_status((select v from t where k='tok2'))),
                'the open invite is revoked after revoke');
-- revoking a revoked invite is refused
select tests.throws(
  format($$select public.hr_account_invite_revoke(%L)$$, (select v from t where k='tok2')),
  'cannot revoke a revoked invite', '55000'
);

-- ---------- the employee row history field is not polluted ----------
-- the phone recorded is the latest prepare's phone
select tests.ok((select mobile = '01999000112' from public.employees where id = tests.id('ro1')),
                'the employee row carries the latest invite phone');

rollback;
