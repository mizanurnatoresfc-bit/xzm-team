-- ============================================================
-- REF-01a part 2 — the referee CLAIMS the invite and makes their own login
--
-- Flow (supabase/functions/account-claim, the only caller; every function here is service_role only):
--   1. start     token + phone            → hr_account_invite_claim_start
--                The phone must be the invite's phone (= the mobile on the employee's record, part 1).
--                A 6-digit one-time code is minted; only its hash is stored. The edge function sends
--                it by SMS to that phone — so only the person holding that phone can go on.
--   2. finish    token + phone + code     → hr_account_invite_claim_verify
--                Wrong code: attempts counted (the count is kept even though the call answers "wrong");
--                5 wrong codes cancel the invite. Right code: the code is used up and the invite gets a
--                short claim lock (5 minutes) — a second, concurrent claimer is refused.
--                The edge function then creates the auth user (auth.admin.createUser) with the
--                password the REFEREE typed, and calls
--                             → hr_account_invite_claim_complete
--                which re-checks everything under a row lock, links employee ↔ login, records the
--                verified phone, gives the rider/staff role of the person's post at their hub (the
--                same rule as hub logins, 20261116000400), and marks the invite claimed (single use).
--                If the claim fails after a successful createUser, the edge function switches the new
--                login off (profiles.status = 'inactive'; profiles cannot be deleted) and calls
--                hr_account_invite_claim_abort to release the lock. If createUser itself fails, only
--                the abort runs.
--
-- Never: an update of an existing auth user, a password reset, or a link to an employee that already
-- has a login. The claim only ever creates a NEW user whose e-mail did not exist.
--
-- Rollback:
--   drop function if exists public.hr_account_invite_claim_abort(uuid, uuid);
--   drop function if exists public.hr_account_invite_claim_complete(uuid, uuid, uuid);
--   drop function if exists public.hr_account_invite_claim_verify(text, text, text, date);
--   drop function if exists public.hr_account_invite_claim_start(text, text);
--   drop function if exists private.invite_claim_check(public.employee_invites, text, uuid);
--   alter table public.employee_invites drop column if exists otp_hash, drop column if exists otp_expires_at,
--     drop column if exists otp_attempts, drop column if exists otp_sent_at, drop column if exists otp_sends,
--     drop column if exists claim_lock, drop column if exists claim_lock_at;
-- ============================================================

alter table public.employee_invites
  add column if not exists otp_hash       text check (otp_hash is null or otp_hash ~ '^[0-9a-f]{64}$'),
  add column if not exists otp_expires_at timestamptz,
  add column if not exists otp_attempts   integer not null default 0 check (otp_attempts >= 0),
  add column if not exists otp_sent_at    timestamptz,
  add column if not exists otp_sends      integer not null default 0 check (otp_sends >= 0),
  add column if not exists claim_lock     uuid,
  add column if not exists claim_lock_at  timestamptz;

-- The new columns get no grant: authenticated can read only the columns listed in part 1.

-- Everything an open, usable invite must satisfy at every step. Raises a generic 'invalid' for a wrong
-- token/phone/expired/used invite (the referee is anonymous: no hint which of them it was).
-- p_new_user: at completion, the login the edge function just created is not "someone else".
create or replace function private.invite_claim_check(v_inv public.employee_invites, p_phone text, p_new_user uuid default null)
returns public.employees
language plpgsql stable set search_path = '' as $$
declare v_emp public.employees;
begin
  if v_inv.id is null or v_inv.claimed_at is not null or v_inv.revoked_at is not null
     or v_inv.expires_at <= now() or private.invite_phone_key(p_phone) is distinct from v_inv.phone then
    raise exception 'invalid' using errcode = 'P0002';
  end if;
  select * into v_emp from public.employees e where e.id = v_inv.employee_id;
  -- the employee must still be login-less, active, and still carry this phone
  if v_emp.profile_id is not null or v_emp.archived_at is not null or v_emp.status <> 'active'
     or (private.invite_phone_key(v_emp.mobile) is not null and private.invite_phone_key(v_emp.mobile) <> v_inv.phone) then
    raise exception 'invalid' using errcode = 'P0002';
  end if;
  -- nobody else took the phone or the login e-mail since the invite was made
  if exists (select 1 from public.profiles p where p.id is distinct from p_new_user and private.invite_phone_key(p.phone) = v_inv.phone)
     or exists (select 1 from public.employees x where x.id <> v_emp.id and x.archived_at is null
                  and private.invite_phone_key(x.mobile) = v_inv.phone)
     or exists (select 1 from public.profiles p where p.id is distinct from p_new_user
                  and lower(p.email::text) = private.invite_login_email(v_emp.employee_code::text)) then
    raise exception 'taken' using errcode = '23505';
  end if;
  return v_emp;
end $$;

-- 1. start: mint and return a one-time code for the edge function to send by SMS.
create or replace function public.hr_account_invite_claim_start(p_token text, p_phone text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_inv public.employee_invites; v_emp public.employees; v_code text;
begin
  select * into v_inv from public.employee_invites i where i.token_hash = private.invite_token_hash(p_token) for update;
  v_emp := private.invite_claim_check(v_inv, p_phone);
  if v_inv.claim_lock is not null and v_inv.claim_lock_at > now() - interval '5 minutes' then
    raise exception 'busy' using errcode = '55P03';
  end if;
  -- at most one code a minute and five codes per invite
  if v_inv.otp_sent_at > now() - interval '60 seconds' then
    raise exception 'wait' using errcode = '54000';
  end if;
  if v_inv.otp_sends >= 5 then
    raise exception 'too_many' using errcode = '54000';
  end if;
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.employee_invites i
     set otp_hash = private.invite_token_hash(i.id::text || ':' || v_code), otp_expires_at = now() + interval '10 minutes',
         otp_attempts = 0, otp_sent_at = now(), otp_sends = i.otp_sends + 1
   where i.id = v_inv.id;
  return jsonb_build_object('invite_id', v_inv.id, 'phone', v_inv.phone, 'code', v_code,
                            'full_name', v_emp.full_name, 'expires_in', 600);
end $$;

-- 2a. verify the code; on success use it up and take the claim lock.
-- Returns {ok:false, error, left} for a wrong code instead of raising, so the attempt count is kept.
-- p_dob: when a date of birth is on record it must match as well (a second thing only the person knows).
create or replace function public.hr_account_invite_claim_verify(p_token text, p_phone text, p_code text, p_dob date default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_inv public.employee_invites; v_emp public.employees; v_dob date; v_lock uuid; v_ok boolean;
begin
  select * into v_inv from public.employee_invites i where i.token_hash = private.invite_token_hash(p_token) for update;
  v_emp := private.invite_claim_check(v_inv, p_phone);
  if v_inv.claim_lock is not null and v_inv.claim_lock_at > now() - interval '5 minutes' then
    raise exception 'busy' using errcode = '55P03';
  end if;
  if v_inv.otp_hash is null or v_inv.otp_expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'code_expired');
  end if;
  select s.date_of_birth into v_dob from public.employee_sensitive s where s.employee_id = v_emp.id;
  v_ok := coalesce(p_code, '') ~ '^[0-9]{6}$'
          and private.invite_token_hash(v_inv.id::text || ':' || p_code) = v_inv.otp_hash
          and (v_dob is null or v_dob = p_dob);
  if not v_ok then
    if v_inv.otp_attempts + 1 >= 5 then
      update public.employee_invites i
         set otp_attempts = i.otp_attempts + 1, otp_hash = null,
             revoked_at = now(), revoke_reason = 'Five wrong codes — পাঁচবার ভুল কোড।'
       where i.id = v_inv.id;
      return jsonb_build_object('ok', false, 'error', 'locked', 'left', 0);
    end if;
    update public.employee_invites i set otp_attempts = i.otp_attempts + 1 where i.id = v_inv.id;
    return jsonb_build_object('ok', false, 'error', 'code_wrong', 'left', 5 - (v_inv.otp_attempts + 1));
  end if;
  v_lock := extensions.gen_random_uuid();
  update public.employee_invites i
     set otp_hash = null, otp_expires_at = null, claim_lock = v_lock, claim_lock_at = now()
   where i.id = v_inv.id;
  return jsonb_build_object('ok', true, 'invite_id', v_inv.id, 'lock', v_lock, 'employee_id', v_emp.id,
                            'email', private.invite_login_email(v_emp.employee_code::text),
                            'full_name', v_emp.full_name, 'phone', v_inv.phone);
end $$;

-- 2b. complete: the auth user p_user was just created by the edge function. Link it, once.
create or replace function public.hr_account_invite_claim_complete(p_invite uuid, p_lock uuid, p_user uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_inv public.employee_invites; v_emp public.employees; v_prof public.profiles; v_role uuid;
begin
  select * into v_inv from public.employee_invites i where i.id = p_invite for update;
  if v_inv.id is null or p_lock is null or v_inv.claim_lock is distinct from p_lock
     or v_inv.claim_lock_at <= now() - interval '5 minutes' then
    raise exception 'lock' using errcode = '55P03';
  end if;
  select * into v_emp from public.employees e where e.id = v_inv.employee_id for update;
  -- p_user must be a brand-new, unused login with exactly the expected e-mail, linked to nobody, with no role
  select * into v_prof from public.profiles p where p.id = p_user;
  if v_prof.id is null or lower(v_prof.email::text) <> private.invite_login_email(v_emp.employee_code::text)
     or v_prof.last_login_at is not null or v_prof.created_at < now() - interval '10 minutes'
     or exists (select 1 from public.employees x where x.profile_id = p_user)
     or exists (select 1 from public.user_roles ur where ur.user_id = p_user) then
    raise exception 'user' using errcode = '22023';
  end if;
  -- and everything about the invite and the employee still holds (under the row locks)
  v_emp := private.invite_claim_check(v_inv, v_inv.phone, p_user);

  perform set_config('app.change_reason', 'REF-01a account claimed by the employee (phone verified by one-time code)', true);
  update public.employees e
     set profile_id = p_user, mobile = coalesce(e.mobile, v_inv.phone)
   where e.id = v_emp.id and e.profile_id is null;
  update public.profiles p
     set full_name = v_emp.full_name, phone = v_inv.phone, must_change_password = false, preferred_language = 'bn'
   where p.id = p_user;

  -- the role of the person's post, rider / staff only, at their hub (hub-login rule); otherwise none
  select ps.default_role_id into v_role from public.positions ps where ps.id = v_emp.position_id;
  if v_role is not null and v_emp.hub_id is not null and private.hub_login_role(v_role) then
    insert into public.user_roles (user_id, role_id, scope_type, hub_id) values (p_user, v_role, 'hub', v_emp.hub_id);
  else
    v_role := null;
  end if;

  update public.employee_invites i
     set claimed_at = now(), claimed_user = p_user, claim_lock = null, claim_lock_at = null
   where i.id = v_inv.id;
  -- the creator hears that it was used
  perform private.notify(v_inv.created_by, 'অ্যাকাউন্ট তৈরি হয়েছে', v_emp.full_name || ' নিজের লগইন তৈরি করেছেন।', null, 'workforce');
  return jsonb_build_object('ok', true, 'employee_id', v_emp.id, 'user_id', p_user, 'role_id', v_role);
end $$;

-- 2c. abort: release the lock after a failed createUser / complete.
create or replace function public.hr_account_invite_claim_abort(p_invite uuid, p_lock uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.employee_invites i set claim_lock = null, claim_lock_at = null
   where i.id = p_invite and i.claim_lock = p_lock and i.claimed_at is null;
end $$;

revoke all on function private.invite_claim_check(public.employee_invites, text, uuid) from public, anon, authenticated;
revoke all on function public.hr_account_invite_claim_start(text, text)                from public, anon, authenticated;
revoke all on function public.hr_account_invite_claim_verify(text, text, text, date)   from public, anon, authenticated;
revoke all on function public.hr_account_invite_claim_complete(uuid, uuid, uuid)       from public, anon, authenticated;
revoke all on function public.hr_account_invite_claim_abort(uuid, uuid)                from public, anon, authenticated;
grant execute on function public.hr_account_invite_claim_start(text, text)              to service_role;
grant execute on function public.hr_account_invite_claim_verify(text, text, text, date) to service_role;
grant execute on function public.hr_account_invite_claim_complete(uuid, uuid, uuid)     to service_role;
grant execute on function public.hr_account_invite_claim_abort(uuid, uuid)              to service_role;

notify pgrst, 'reload schema';
