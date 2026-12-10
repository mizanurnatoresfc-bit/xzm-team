-- REF-01a part 2 — CLAIM: the referee proves the phone with a one-time code and gets a NEW login, once.
-- Covers token expiry, single use, phone ownership (code, attempts, date of birth), zone permission,
-- concurrent claims (the claim lock), and account hijacking (no existing login can be reached).
-- The edge function's steps are played here as the service_role; "createUser" = an insert into auth.users.
begin;
select tests.fixture();
select tests.hr_fixture();
create temp table t (k text primary key, v text);
grant all on t to anon, authenticated, service_role;

create function pg_temp.svc() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;
grant execute on function pg_temp.svc() to authenticated, service_role, anon;
-- the edge function's createUser
create function pg_temp.new_user(p_email text) returns uuid language plpgsql security definer as $$
declare v uuid;
begin
  insert into auth.users (email, raw_user_meta_data) values (p_email, '{}') returning id into v;
  return v;
end $$;
grant execute on function pg_temp.new_user(text) to service_role;

-- the rider post gives the rider role (hub-login rule)
update public.positions set default_role_id = (select id from public.roles where code = 'rider') where id = tests.id('pos_rider');
insert into tests.ids values
  ('c1', tests.active_employee('Claim One',   '921', tests.id('hub_a1'), '01711000921', '9210101010', 15000, null)),
  ('c2', tests.active_employee('Claim Two',   '922', tests.id('hub_a1'), '01711000922', '9220101010', 15000, null)),
  ('c3', tests.active_employee('Claim Three', '923', tests.id('hub_a1'), '01711000923', '9230101010', 15000, null)),
  ('c4', tests.active_employee('Claim Four',  '924', tests.id('hub_b1'), '01711000924', '9240101010', 15000, null));

-- HR / the hub managers prepare the invites
select tests.login(tests.id('hub_mgr'));
insert into t values ('k1', (select token from public.hr_account_invite_create('921', '01711000921')));
insert into t values ('k2', (select token from public.hr_account_invite_create('922', '01711000922')));
insert into t values ('k3', (select token from public.hr_account_invite_create('923', '01711000923')));
select tests.login(tests.id('hub_b_mgr'));
insert into t values ('k4', (select token from public.hr_account_invite_create('924', '01711000924')));

-- ---------- nobody but the service role can call the claim steps ----------
select tests.login(tests.id('hub_mgr'));
select tests.throws(format($$select public.hr_account_invite_claim_start(%L, '01711000921')$$, (select v from t where k = 'k1')),
  'a signed-in user cannot start a claim', '42501');
select tests.throws($$select public.hr_account_invite_claim_complete(gen_random_uuid(), gen_random_uuid(), auth.uid())$$,
  'nor complete one (so nobody can link a login of their choice)', '42501');
select tests.login_anon();
select tests.throws(format($$select public.hr_account_invite_claim_verify(%L, '01711000921', '000000')$$, (select v from t where k = 'k1')),
  'the anon role cannot call it directly either', '42501');

-- ---------- phone ownership ----------
select pg_temp.svc();
select tests.throws(format($$select public.hr_account_invite_claim_start(%L, '01711000922')$$, (select v from t where k = 'k1')),
  'a token with someone else''s phone is refused', 'P0002');
select tests.throws($$select public.hr_account_invite_claim_start(repeat('0', 48), '01711000921')$$,
  'an unknown token is refused with the same answer', 'P0002');
insert into t values ('code1', (select public.hr_account_invite_claim_start((select v from t where k = 'k1'), '+8801711000921') ->> 'code'));
select tests.ok((select v ~ '^[0-9]{6}$' from t where k = 'code1'), 'a six-digit code is minted for the phone on the invite');
select tests.ok((select otp_hash is not null and otp_hash <> (select v from t where k = 'code1') and otp_sends = 1
                 from public.employee_invites where employee_id = tests.id('c1') and revoked_at is null), 'only the code''s hash is kept');
select tests.throws(format($$select public.hr_account_invite_claim_start(%L, '01711000921')$$, (select v from t where k = 'k1')),
  'a second code within a minute is refused', '54000');

select tests.ok((select public.hr_account_invite_claim_verify((select v from t where k = 'k1'), '01711000921', '12345') ->> 'error' = 'code_wrong'),
  'a malformed code is wrong');
select tests.ok((select (public.hr_account_invite_claim_verify((select v from t where k = 'k1'), '01711000921',
                   lpad(((((select v from t where k = 'code1')::int) + 1) % 1000000)::text, 6, '0')) ->> 'left')::int = 3),
  'a wrong code counts an attempt (3 left) — the count survives the answer');
select tests.ok((select public.hr_account_invite_claim_verify((select v from t where k = 'k1'), '01711000921',
                   (select v from t where k = 'code1'), '1990-01-01') ->> 'error' = 'code_wrong'),
  'the right code with the wrong date of birth is still refused');
select tests.ok((select otp_attempts = 3 from public.employee_invites where employee_id = tests.id('c1') and revoked_at is null),
  'three attempts are on record');
select tests.throws(format($$select public.hr_account_invite_claim_verify(%L, '01711000922', %L, '1995-05-05')$$,
                           (select v from t where k = 'k1'), (select v from t where k = 'code1')),
  'the right code with another phone is refused', 'P0002');

-- ---------- the code expires ----------
select tests.logout();
update public.employee_invites set otp_expires_at = now() - interval '1 second' where employee_id = tests.id('c1') and revoked_at is null;
select pg_temp.svc();
select tests.ok((select public.hr_account_invite_claim_verify((select v from t where k = 'k1'), '01711000921',
                   (select v from t where k = 'code1'), '1995-05-05') ->> 'error' = 'code_expired'),
  'an expired code is refused');
select tests.logout();
update public.employee_invites set otp_sent_at = now() - interval '2 minutes' where employee_id = tests.id('c1') and revoked_at is null;
select pg_temp.svc();
insert into t values ('code1b', (select public.hr_account_invite_claim_start((select v from t where k = 'k1'), '01711000921') ->> 'code'));
select tests.ok((select otp_attempts = 0 and otp_sends = 2 from public.employee_invites where employee_id = tests.id('c1') and revoked_at is null),
  'a new code (after a minute) starts the attempts again');

-- ---------- success, then the concurrency lock ----------
insert into t values ('v1', (select public.hr_account_invite_claim_verify((select v from t where k = 'k1'), '01711000921',
                               (select v from t where k = 'code1b'), '1995-05-05')::text));
select tests.ok((select (v::jsonb ->> 'ok')::boolean and v::jsonb ->> 'email' = 'id-921@xzmteam.com' from t where k = 'v1'),
  'the right code + date of birth is accepted and names the login e-mail');
select tests.ok((select otp_hash is null and claim_lock is not null from public.employee_invites where employee_id = tests.id('c1') and revoked_at is null),
  'the code is used up and a claim lock is taken');
select tests.throws(format($$select public.hr_account_invite_claim_verify(%L, '01711000921', %L, '1995-05-05')$$,
                           (select v from t where k = 'k1'), (select v from t where k = 'code1b')),
  'a concurrent second claimer (even with the same code) is refused while the lock is held', '55P03');
select tests.throws(format($$select public.hr_account_invite_claim_start(%L, '01711000921')$$, (select v from t where k = 'k1')),
  'and cannot start a fresh code meanwhile', '55P03');

-- "createUser"
insert into t values ('u1', pg_temp.new_user('id-921@xzmteam.com')::text);
select tests.throws(format($$select public.hr_account_invite_claim_complete(%L, gen_random_uuid(), %L)$$,
                           (select v::jsonb ->> 'invite_id' from t where k = 'v1'), (select v from t where k = 'u1')),
  'completing with a wrong lock is refused', '55P03');
select tests.throws(format($$select public.hr_account_invite_claim_complete(%L, %L, %L)$$,
                           (select v::jsonb ->> 'invite_id' from t where k = 'v1'), (select v::jsonb ->> 'lock' from t where k = 'v1'),
                           tests.id('rider_login')),
  'completing onto an existing login (hijack) is refused', '22023');
select public.hr_account_invite_claim_complete((select (v::jsonb ->> 'invite_id')::uuid from t where k = 'v1'),
                                               (select (v::jsonb ->> 'lock')::uuid from t where k = 'v1'), (select v::uuid from t where k = 'u1'));
select tests.logout();
select tests.ok((select profile_id = (select v::uuid from t where k = 'u1') from public.employees where id = tests.id('c1')),
  'the employee is linked to the new login');
select tests.ok((select phone = '01711000921' and not must_change_password from public.profiles where id = (select v::uuid from t where k = 'u1')),
  'the verified phone is on the profile; the password the person chose stays');
select tests.ok((select count(*) = 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                 where ur.user_id = (select v::uuid from t where k = 'u1') and r.code = 'rider' and ur.scope_type = 'hub' and ur.hub_id = tests.id('hub_a1')),
  'the login gets only the rider role of the post, at the person''s hub');
select tests.ok((select claimed_at is not null and claimed_user = (select v::uuid from t where k = 'u1') and claim_lock is null
                 from public.employee_invites where employee_id = tests.id('c1') and revoked_at is null), 'the invite is marked claimed');

-- ---------- single use ----------
select pg_temp.svc();
select tests.throws(format($$select public.hr_account_invite_claim_start(%L, '01711000921')$$, (select v from t where k = 'k1')),
  'a claimed token cannot start again', 'P0002');
select tests.throws(format($$select public.hr_account_invite_claim_complete(%L, %L, %L)$$,
                           (select v::jsonb ->> 'invite_id' from t where k = 'v1'), (select v::jsonb ->> 'lock' from t where k = 'v1'),
                           (select v from t where k = 'u1')),
  'nor complete a second time', '55P03');
select tests.logout();
select tests.throws($$update public.employee_invites set claimed_at = null, claimed_user = null where employee_id = tests.id('c1') and claimed_at is not null$$,
  'a claimed invite cannot be reopened', '55000');
select tests.login(tests.id('hub_mgr'));
select tests.throws($$select public.hr_account_invite_create('921', '01711000921')$$,
  'and no new invite can be made for an employee who now has a login', '55000');

-- ---------- token expiry ----------
select tests.logout();
alter table public.employee_invites disable trigger employee_invites_frozen;
update public.employee_invites set created_at = now() - interval '8 days', expires_at = now() - interval '1 day'
 where employee_id = tests.id('c2') and revoked_at is null;
alter table public.employee_invites enable trigger employee_invites_frozen;
select pg_temp.svc();
select tests.throws(format($$select public.hr_account_invite_claim_start(%L, '01711000922')$$, (select v from t where k = 'k2')),
  'an expired invite cannot be claimed', 'P0002');
select tests.login(tests.id('hub_mgr'));
select tests.ok((select state = 'expired' from public.hr_account_invite_status((select v from t where k = 'k2'))), 'its status reads expired');

-- ---------- five wrong codes cancel the invite ----------
select pg_temp.svc();
insert into t values ('code3', (select public.hr_account_invite_claim_start((select v from t where k = 'k3'), '01711000923') ->> 'code'));
select public.hr_account_invite_claim_verify((select v from t where k = 'k3'), '01711000923', '000000', '1995-05-05')
  from generate_series(1, 4) where (select v from t where k = 'code3') <> '000000';
select tests.ok((select public.hr_account_invite_claim_verify((select v from t where k = 'k3'), '01711000923',
                   case when (select v from t where k = 'code3') = '000001' then '000002' else '000001' end, '1995-05-05') ->> 'error' = 'locked'),
  'the fifth wrong code locks the invite');
select tests.throws(format($$select public.hr_account_invite_claim_verify(%L, '01711000923', %L, '1995-05-05')$$,
                           (select v from t where k = 'k3'), (select v from t where k = 'code3')),
  'after that even the right code is refused (the invite is cancelled)', 'P0002');

-- ---------- hijack: the world changes between prepare and claim ----------
select pg_temp.svc();
insert into t values ('code4', (select public.hr_account_invite_claim_start((select v from t where k = 'k4'), '01711000924') ->> 'code'));
insert into t values ('v4', (select public.hr_account_invite_claim_verify((select v from t where k = 'k4'), '01711000924',
                               (select v from t where k = 'code4'), '1995-05-05')::text));
select tests.logout();
-- meanwhile an admin made a login for the same person and linked it
insert into tests.ids values ('other_login', tests.make_user('someone@test.local', 'Someone'));
update public.employees set profile_id = tests.id('other_login') where id = tests.id('c4');
select pg_temp.svc();
insert into t values ('u4', pg_temp.new_user('id-924@xzmteam.com')::text);
select tests.throws(format($$select public.hr_account_invite_claim_complete(%L, %L, %L)$$,
                           (select v::jsonb ->> 'invite_id' from t where k = 'v4'), (select v::jsonb ->> 'lock' from t where k = 'v4'),
                           (select v from t where k = 'u4')),
  'the claim cannot take over an employee who got a login meanwhile', 'P0002');
select tests.logout();
select tests.ok((select profile_id = tests.id('other_login') from public.employees where id = tests.id('c4')), 'the existing link is untouched');
select public.hr_account_invite_claim_abort((select (v::jsonb ->> 'invite_id')::uuid from t where k = 'v4'), (select (v::jsonb ->> 'lock')::uuid from t where k = 'v4'));
select tests.ok((select claim_lock is null and claimed_at is null from public.employee_invites where employee_id = tests.id('c4') and revoked_at is null),
  'abort releases the lock and nothing is claimed');

-- ---------- no password path ----------
select tests.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname in ('public', 'private') and p.proname like 'hr_account_invite%'
                              and (pg_get_functiondef(p.oid) ~* 'auth\.users' or pg_get_functiondef(p.oid) ~* '(^|[^_a-z])password\s*=')),
  'no invite/claim function writes auth.users or a password');
rollback;
