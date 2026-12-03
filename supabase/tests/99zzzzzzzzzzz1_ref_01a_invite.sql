-- REF-01a part 1 — PREPARE: who may mint an invite, the hijack guards, token handling, status and revoke.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v text);
grant all on t to authenticated;

-- people in Hub A1
insert into tests.ids values ('ref_login', tests.make_user('referrer@test.local', 'Referrer'));
insert into tests.ids values
  ('ro1',     tests.active_employee('Invite Target', '901', tests.id('hub_a1'), '01711000901', '9010101010', 15000, null)),
  ('ro2',     tests.active_employee('Has Login',     '902', tests.id('hub_a1'), '01711000902', '9020101010', 15000, tests.id('rider_login'))),
  ('ro_ref',  tests.active_employee('Referrer',      '904', tests.id('hub_a1'), '01711000904', '9040101010', 15000, tests.id('ref_login'))),
  ('ro_nomob',tests.active_employee('No Mobile',     '905', tests.id('hub_a1'), null,          '9050101010', 15000, null)),
  ('ro_b',    tests.active_employee('Zone B Person', '906', tests.id('hub_b1'), '01711000906', '9060101010', 15000, null));
select tests.grant_role(tests.id('ref_login'), 'rider', 'hub', null, tests.id('hub_a1'));
select tests.grant_role(tests.id('rider_login'), 'rider', 'hub', null, tests.id('hub_a1'));
update public.employees set referred_by_employee_id = tests.id('ro_ref') where id = tests.id('ro1');

-- ---------- happy path: the referrer prepares ----------
select tests.login(tests.id('ref_login'));
insert into t values ('tok', (select token from public.hr_account_invite_create('901', '+880 1711-000901')));
select tests.ok((select v ~ '^[0-9a-f]{48}$' from t where k = 'tok'), 'token is 48 hex characters (192 random bits)');
select tests.logout();
select tests.ok((select phone = '01711000901' and token_hash = private.invite_token_hash((select v from t where k = 'tok'))
                   and token_hash <> (select v from t where k = 'tok')
                 from public.employee_invites where employee_id = tests.id('ro1') and revoked_at is null),
  'only the SHA-256 of the token is stored, the phone is kept in one canonical form');
select tests.ok(not exists (select 1 from public.employee_invites, t where t.k = 'tok' and employee_invites.token_hash = t.v),
  'the plain token is nowhere in the table');
select tests.ok((select profile_id is null and mobile = '01711000901' from public.employees where id = tests.id('ro1')),
  'prepare changes nothing on the employee row and creates no login');

select tests.login(tests.id('ref_login'));
select tests.ok((select state = 'open' from public.hr_account_invite_status((select v from t where k = 'tok'))), 'the creator sees the invite open');
select tests.throws($$select token_hash from public.employee_invites$$, 'the token hash column cannot be read through the API', '42501');

-- ---------- one open invite per employee ----------
insert into t values ('tok2', (select token from public.hr_account_invite_create('901', '01711000901')));
select tests.ok((select state = 'revoked' from public.hr_account_invite_status((select v from t where k = 'tok'))), 'a new invite cancels the older one');
select tests.ok((select state = 'open' from public.hr_account_invite_status((select v from t where k = 'tok2'))), 'the new invite is open');
select tests.logout();
select tests.ok((select count(*) = 1 from public.employee_invites where employee_id = tests.id('ro1') and claimed_at is null and revoked_at is null),
  'exactly one open invite remains');

-- ---------- phone ownership: the invite can only go to the mobile on record ----------
select tests.login(tests.id('ref_login'));
select tests.throws($$select public.hr_account_invite_create('901', '01999000111')$$,
  'the referrer cannot point the invite at another phone (their own, say)', '22023');
select tests.login(tests.id('hub_mgr'));
select tests.throws($$select public.hr_account_invite_create('901', '01999000111')$$,
  'neither can the hub manager', '22023');
select tests.throws($$select public.hr_account_invite_create('905', '01999000555')$$,
  'no mobile on record: the hub manager cannot supply one', '42501');
select tests.login(tests.id('hr'));
select tests.throws($$select public.hr_account_invite_create('905', '01711000902')$$,
  'HR may supply a missing mobile, but not one that is another employee''s', '23505');
select tests.logout();
update public.profiles set phone = '01999000777' where id = tests.id('hr2');
select tests.login(tests.id('hr'));
select tests.throws($$select public.hr_account_invite_create('905', '8801999000777')$$,
  'nor one that is on an existing login''s profile (any spelling of the number)', '23505');
insert into t values ('tok_nomob', (select token from public.hr_account_invite_create('905', '01999000555')));
select tests.ok((select state = 'open' from public.hr_account_invite_status((select v from t where k = 'tok_nomob'))), 'HR prepares with a fresh mobile');

-- ---------- hijack guards ----------
select tests.throws($$select public.hr_account_invite_create('902', '01711000902')$$,
  'refused when the employee already has a login', '55000');
select tests.logout();
select tests.make_user('id-907@xzmteam.com', 'Squatter');
insert into tests.ids values ('ro7', tests.active_employee('Email Taken', '907', tests.id('hub_a1'), '01711000907', '9070101010', 15000, null));
select tests.login(tests.id('hr'));
select tests.throws($$select public.hr_account_invite_create('907', '01711000907')$$,
  'refused when the login e-mail id-<code>@xzmteam.com already exists', '55000');
select tests.logout();
update public.employees set status = 'inactive' where id = tests.id('ro7');
select tests.login(tests.id('hr'));
select tests.throws($$select public.hr_account_invite_create('907', '01711000907')$$,
  'refused for an employee who is not active', '55000');

-- ---------- phone shape ----------
select tests.throws($$select public.hr_account_invite_create('901', '12345')$$,       'short phone refused',  '22023');
select tests.throws($$select public.hr_account_invite_create('901', 'abcd')$$,        'letters refused',      '22023');
select tests.throws($$select public.hr_account_invite_create('901', '01211000901')$$, 'not a mobile prefix',  '22023');

-- ---------- zone / hub permission and no enumeration ----------
select tests.login(tests.id('hub_b_mgr'));
select tests.throws($$select public.hr_account_invite_create('901', '01711000901')$$, 'a manager of another hub is refused', '42501');
select tests.throws($$select public.hr_account_invite_create('902', '01711000902')$$,
  'and learns nothing: an employee who already has a login gives the same refusal', '42501');
select tests.throws($$select public.hr_account_invite_create('ZZZ999', '01711000901')$$,
  'and an unknown ID gives the same refusal too', '42501');
select tests.login(tests.id('zonal_a'));
select tests.throws($$select public.hr_account_invite_create('901', '01711000901')$$, 'a zonal manager (view only) is refused', '42501');
select tests.login(tests.id('rider_login'));
select tests.throws($$select public.hr_account_invite_create('901', '01711000901')$$, 'a rider who is not the referrer is refused', '42501');
select tests.login(tests.id('hub_mgr'));
select tests.throws($$select public.hr_account_invite_create('906', '01711000906')$$, 'the Hub A1 manager cannot prepare for Hub B1', '42501');
select tests.login(tests.id('hub_b_mgr'));
insert into t values ('tok_b', (select token from public.hr_account_invite_create('906', '01711000906')));
select tests.ok((select state = 'open' from public.hr_account_invite_status((select v from t where k = 'tok_b'))), 'the Hub B1 manager prepares for own hub');
select tests.logout();
select tests.throws($$select public.hr_account_invite_create('901', '01711000901')$$, 'anonymous caller refused', '42501');
select tests.login_anon();
select tests.throws($$select public.hr_account_invite_create('901', '01711000901')$$, 'the anon role cannot even call it', '42501');

-- ---------- status is scoped ----------
select tests.login(tests.id('rider_login'));
select tests.ok((select count(*) = 0 from public.hr_account_invite_status((select v from t where k = 'tok2'))), 'a stranger cannot read the invite');
select tests.ok((select count(*) = 0 from public.employee_invites), 'nor see any invite row');
select tests.ok((select count(*) = 0 from public.hr_account_invite_status(repeat('0', 48))), 'an unknown token returns nothing');
select tests.login(tests.id('zonal_a'));
select tests.ok((select state = 'open' from public.hr_account_invite_status((select v from t where k = 'tok2'))), 'an HR viewer of that zone can read it');
select tests.ok((select count(*) = 0 from public.hr_account_invite_status((select v from t where k = 'tok_b'))), 'but not one from another zone');

-- ---------- revoke rules ----------
select tests.login(tests.id('rider_login'));
select tests.throws(format($$select public.hr_account_invite_revoke(%L)$$, (select v from t where k = 'tok2')), 'a stranger cannot revoke', 'P0002');
select tests.login(tests.id('ref_login'));
select public.hr_account_invite_revoke((select v from t where k = 'tok2'), 'duplicate submission');
select tests.ok((select state = 'revoked' from public.hr_account_invite_status((select v from t where k = 'tok2'))), 'the creator revokes');
select tests.throws(format($$select public.hr_account_invite_revoke(%L)$$, (select v from t where k = 'tok2')), 'a revoked invite cannot be revoked again', '55000');

-- ---------- append-only ----------
select tests.logout();
select tests.throws($$update public.employee_invites set phone = '01711000999'$$, 'identity fields cannot change', '55000');
select tests.throws($$update public.employee_invites set revoked_at = null where revoked_at is not null$$, 'a revoked invite cannot be reopened', '55000');
select tests.throws($$delete from public.employee_invites$$, 'invites cannot be deleted', 'P0001');
select tests.login(tests.id('hr'));
select tests.throws($$insert into public.employee_invites (employee_id, phone, token_hash, created_by) values (gen_random_uuid(), '01711000999', repeat('a', 64), auth.uid())$$,
  'no direct insert through the API', '42501');
rollback;
