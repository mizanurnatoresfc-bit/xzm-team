-- ============================================================
-- REF-01a — Employee=User verification + safe account invite (PREPARE half)
--
-- Owner brief 2026-12-03 "FIVE MODULE FINAL RELEASE" + Re-Audit:
--   - Employee = User invariant: one employee row ↔ one auth user.
--   - Account creation path: look up by Employee/User ID, set phone + password.
--   - MUST NOT allow another person's account to be taken over.
--   - MUST NOT allow password reset through this path.
--   - Reuse existing functions.  No duplicate module.
--
-- This migration is the PREPARE half only.  It does NOT touch auth.users and
-- does NOT change the employee row.  The CLAIM half (REF-01a part 2,
-- 20261203000200) lets the referee — never the referrer — prove the phone with a
-- one-time code and create the login themselves through the account-claim edge
-- function.  The referrer never learns or sets the password.
--
-- What this migration adds:
--   * table   public.employee_invites           — one open invite per employee;
--                                                 only the SHA-256 of the token is stored
--   * RPC     public.hr_account_invite_create   — look up by Employee ID, mint a one-time token
--   * RPC     public.hr_account_invite_status   — read-only state (open / claimed / revoked / expired)
--   * RPC     public.hr_account_invite_revoke   — the creator or an HR editor cancels an open invite
--   * helper  private.invite_phone_key          — one canonical form for a Bangladeshi mobile
--   * helper  private.invite_token_hash         — SHA-256 hex of a token
--
-- Who may prepare (checked BEFORE anything about the employee is revealed):
--   * HR edit right over the employee        (private.employee_has_permission('hr.employee.edit', …))
--   * the hub-login right at the person's hub (private.has_permission('system.user_hub.create', zone, hub))
--     — the same right a hub manager already uses to make rider/staff logins
--   * the employee's own referrer            (employees.referred_by_employee_id)
--
-- Hijack guards (all enforced before a token is minted):
--   1. the employee is active, not archived, has an Employee ID and NO login yet (profile_id is null);
--   2. the phone must be the mobile already on the employee's record. Nobody — not the referrer,
--      not the hub manager — can point the invite (and so the one-time code) at their own phone.
--      With no mobile on record, only an HR editor may prepare, and the phone must not be anyone else's;
--   3. the phone is not on another employee's record, nor on any existing login's profile;
--   4. the login e-mail the claim will use (id-<code>@xzmteam.com) does not exist yet.
--
-- Rollback (nothing existing is altered):
--   drop function if exists public.hr_account_invite_revoke(text, text);
--   drop function if exists public.hr_account_invite_status(text);
--   drop function if exists public.hr_account_invite_create(text, text);
--   drop table if exists public.employee_invites;
--   drop function if exists private.employee_invites_frozen();
--   drop function if exists private.invite_login_email(text);
--   drop function if exists private.invite_token_hash(text);
--   drop function if exists private.invite_phone_key(text);
-- ============================================================

-- ---------- helpers ----------

-- 01XXXXXXXXX from "01X…", "+8801X…", "8801X…", with spaces or dashes; null when it is not a BD mobile.
-- Same rules as public.login_resolve, so an invite phone is exactly what a phone sign-in would match.
create or replace function private.invite_phone_key(p text) returns text
language sql immutable set search_path = '' as $$
  select case when d ~ '^01[3-9][0-9]{8}$' then d end
  from (select case when x ~ '^8801[0-9]{9}$' then substr(x, 3) else x end as d
        from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as x) a) b
$$;

create or replace function private.invite_token_hash(p text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex')
$$;

-- The login e-mail an Employee ID gets everywhere else (web/src/lib/rollout.ts loginEmail).
create or replace function private.invite_login_email(p_code text) returns text
language sql immutable set search_path = '' as $$
  select 'id-' || regexp_replace(lower(coalesce(p_code, '')), '[^a-z0-9]', '', 'g') || '@xzmteam.com'
$$;

revoke all on function private.invite_phone_key(text), private.invite_token_hash(text), private.invite_login_email(text) from public, anon;
grant execute on function private.invite_phone_key(text), private.invite_token_hash(text), private.invite_login_email(text) to authenticated, service_role;

-- ---------- table ----------

create table if not exists public.employee_invites (
  id            uuid primary key default extensions.gen_random_uuid(),
  employee_id   uuid not null references public.employees(id) on delete restrict,
  phone         text not null check (phone ~ '^01[3-9][0-9]{8}$'),
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),  -- the token itself is never stored
  created_by    uuid not null references public.profiles(id),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '7 days',
  claimed_at    timestamptz,
  claimed_user  uuid references public.profiles(id),                       -- set by the claim (part 2)
  revoked_at    timestamptz,
  revoked_by    uuid references public.profiles(id),
  revoke_reason text,
  check (expires_at > created_at),
  check ((claimed_at is null) = (claimed_user is null)),
  check (claimed_at is null or revoked_at is null)
);

-- one open invite per employee, one open invite per phone (claimed/revoked rows stay for audit)
create unique index if not exists employee_invites_one_open
  on public.employee_invites (employee_id) where claimed_at is null and revoked_at is null;
create unique index if not exists employee_invites_phone_open
  on public.employee_invites (phone) where claimed_at is null and revoked_at is null;
-- one login per claimed invite
create unique index if not exists employee_invites_claimed_user
  on public.employee_invites (claimed_user) where claimed_user is not null;
-- foreign-key indexes (supabase/tests/99n_performance_cleanup.sql)
create index if not exists employee_invites_created_by_idx on public.employee_invites (created_by);
create index if not exists employee_invites_revoked_by_idx on public.employee_invites (revoked_by);

alter table public.employee_invites enable row level security;
alter table public.employee_invites force row level security;

-- Append-only: the identity fields never change, a decided invite (claimed or revoked) stays decided.
create or replace function private.employee_invites_frozen() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.id, new.employee_id, new.phone, new.token_hash, new.created_by, new.created_at, new.expires_at)
     is distinct from (old.id, old.employee_id, old.phone, old.token_hash, old.created_by, old.created_at, old.expires_at) then
    raise exception 'An invite''s identity fields cannot change — এই ফিল্ডগুলো বদলানো যাবে না।' using errcode = '55000';
  end if;
  if old.claimed_at is not null and (new.claimed_at, new.claimed_user, new.revoked_at) is distinct from (old.claimed_at, old.claimed_user, old.revoked_at) then
    raise exception 'A claimed invite cannot change — ব্যবহৃত invite বদলানো যায় না।' using errcode = '55000';
  end if;
  if old.revoked_at is not null and (new.revoked_at, new.revoked_by, new.claimed_at) is distinct from (old.revoked_at, old.revoked_by, old.claimed_at) then
    raise exception 'A revoked invite cannot change — বাতিল invite বদলানো যায় না।' using errcode = '55000';
  end if;
  return new;
end $$;

drop trigger if exists employee_invites_frozen on public.employee_invites;
create trigger employee_invites_frozen before update on public.employee_invites
  for each row execute function private.employee_invites_frozen();

drop trigger if exists employee_invites_no_delete on public.employee_invites;
create trigger employee_invites_no_delete before delete on public.employee_invites
  for each row execute function private.prevent_delete();

-- Read: the creator, or an HR viewer of that employee. Writes only through the functions below.
drop policy if exists employee_invites_read on public.employee_invites;
create policy employee_invites_read on public.employee_invites for select to authenticated
  using (created_by = (select auth.uid()) or private.employee_has_permission('hr.employee.view', employee_id));

-- Column grants: the token hash (useless without the token, but nobody needs it) is not readable.
revoke all on public.employee_invites from anon, authenticated;
grant select (id, employee_id, phone, created_by, created_at, expires_at, claimed_at, claimed_user,
              revoked_at, revoked_by, revoke_reason) on public.employee_invites to authenticated;

-- ---------- RPCs ----------

-- Mint a one-time invite for an employee who has no login yet.
-- The token is returned ONCE, here; only its SHA-256 is kept.
create or replace function public.hr_account_invite_create(
  p_code  text,                   -- Employee ID (the existing hr_lookup_employee input)
  p_phone text                    -- the referee's mobile; must be the one on the employee's record
) returns table (
  invite_id     uuid,
  employee_id   uuid,
  employee_code text,
  full_name     text,
  phone         text,
  token         text,
  expires_at    timestamptz
)
language plpgsql security definer set search_path = '' as $$
declare
  v_me      uuid := auth.uid();
  v_phone   text := private.invite_phone_key(p_phone);
  v_emp     public.employees;
  v_hr      boolean;
  v_allowed boolean;
  v_token   text;
  v_invite  public.employee_invites;
begin
  if v_me is null then
    raise exception 'Sign in first — লগইন প্রয়োজন।' using errcode = '42501';
  end if;
  if not exists (select 1 from private.my_grants()) then
    raise exception 'Not authorised — অনুমতি নেই।' using errcode = '42501';
  end if;
  if v_phone is null then
    raise exception 'Enter an 11-digit mobile (01XXXXXXXXX) — সঠিক ১১-ডিজিটের মোবাইল নম্বর দিন।' using errcode = '22023';
  end if;

  select e.* into v_emp from public.employees e
   where e.employee_code = upper(trim(coalesce(p_code, '')))::extensions.citext and e.archived_at is null;

  -- Permission FIRST: an unknown ID and an ID the caller has no right over get the same answer,
  -- so this function cannot be used to discover who exists, who has a login, or whose phone is whose.
  v_hr := v_emp.id is not null and private.employee_has_permission('hr.employee.edit', v_emp.id);
  v_allowed := v_emp.id is not null and (
       v_hr
    or private.has_permission('system.user_hub.create', v_emp.zone_id, v_emp.hub_id)
    or (v_emp.referred_by_employee_id is not null
        and v_emp.referred_by_employee_id = (select x.id from public.employees x where x.profile_id = v_me and x.archived_at is null limit 1)));
  if not coalesce(v_allowed, false) then
    raise exception 'No employee with this ID that you may prepare — এই আইডির কর্মীর জন্য invite তৈরির অনুমতি নেই।' using errcode = '42501';
  end if;

  -- guard 1: an active employee with an Employee ID and no login yet
  if v_emp.profile_id is not null then
    raise exception 'This employee already has a login — এই কর্মীর অ্যাকাউন্ট ইতিমধ্যে আছে।' using errcode = '55000';
  end if;
  if v_emp.status <> 'active' or v_emp.employee_code is null then
    raise exception 'Only an active employee with an Employee ID — শুধু সক্রিয় কর্মী।' using errcode = '55000';
  end if;

  -- guard 2: the phone is the one already on the employee's record
  if private.invite_phone_key(v_emp.mobile) is not null then
    if private.invite_phone_key(v_emp.mobile) <> v_phone then
      raise exception 'The phone must be the mobile on the employee''s record — কর্মীর রেকর্ডের মোবাইল নম্বর দিন।' using errcode = '22023';
    end if;
  elsif not v_hr then
    raise exception 'No mobile on record: HR must add it first — রেকর্ডে মোবাইল নেই, আগে HR যোগ করবে।' using errcode = '42501';
  end if;

  -- guard 3: the phone belongs to nobody else (another employee, or any existing login)
  if exists (select 1 from public.employees x
              where x.id <> v_emp.id and x.archived_at is null and private.invite_phone_key(x.mobile) = v_phone) then
    raise exception 'This mobile is on another employee — এই মোবাইল নম্বর অন্য কর্মীর।' using errcode = '23505';
  end if;
  if exists (select 1 from public.profiles p where private.invite_phone_key(p.phone) = v_phone) then
    raise exception 'This mobile is on an existing login — এই মোবাইল নম্বর অন্য অ্যাকাউন্টে আছে।' using errcode = '23505';
  end if;
  -- an open invite of another employee with the same phone
  if exists (select 1 from public.employee_invites i
              where i.phone = v_phone and i.employee_id <> v_emp.id and i.claimed_at is null and i.revoked_at is null) then
    raise exception 'This mobile has an open invite for another employee — এই নম্বরে অন্য কর্মীর invite খোলা আছে।' using errcode = '23505';
  end if;

  -- guard 4: the login e-mail is free
  if exists (select 1 from public.profiles p where lower(p.email::text) = private.invite_login_email(v_emp.employee_code::text)) then
    raise exception 'A login with this Employee ID already exists — এই আইডির লগইন আছে।' using errcode = '55000';
  end if;

  -- one open invite at a time: the older one is cancelled
  update public.employee_invites i
     set revoked_at = now(), revoked_by = v_me, revoke_reason = 'Replaced by a new invite — নতুন invite তৈরি হওয়ায় বাতিল।'
   where i.employee_id = v_emp.id and i.claimed_at is null and i.revoked_at is null;

  v_token := encode(extensions.gen_random_bytes(24), 'hex');     -- 192 bits, 48 hex characters
  insert into public.employee_invites (employee_id, phone, token_hash, created_by)
  values (v_emp.id, v_phone, private.invite_token_hash(v_token), v_me)
  returning * into v_invite;

  return query select v_invite.id, v_emp.id, v_emp.employee_code::text, v_emp.full_name, v_invite.phone, v_token, v_invite.expires_at;
end $$;

-- Read-only invite state for the creator or an HR viewer. An unknown token and a token the caller
-- may not see both return no row.
create or replace function public.hr_account_invite_status(p_token text)
returns table (
  invite_id     uuid,
  employee_id   uuid,
  employee_code text,
  full_name     text,
  phone         text,
  state         text,            -- 'open' / 'claimed' / 'revoked' / 'expired'
  expires_at    timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare v_inv public.employee_invites; v_emp public.employees;
begin
  if auth.uid() is null then
    raise exception 'Sign in first — লগইন প্রয়োজন।' using errcode = '42501';
  end if;
  select * into v_inv from public.employee_invites i where i.token_hash = private.invite_token_hash(p_token);
  if v_inv.id is null
     or not (v_inv.created_by = auth.uid() or private.employee_has_permission('hr.employee.view', v_inv.employee_id)) then
    return;
  end if;
  select * into v_emp from public.employees e where e.id = v_inv.employee_id;
  return query select v_inv.id, v_emp.id, v_emp.employee_code::text, v_emp.full_name, v_inv.phone,
    case
      when v_inv.claimed_at is not null then 'claimed'
      when v_inv.revoked_at is not null then 'revoked'
      when v_inv.expires_at <= now()    then 'expired'
      else 'open'
    end,
    v_inv.expires_at;
end $$;

-- The creator, or an HR editor of the employee, cancels an open invite.
create or replace function public.hr_account_invite_revoke(p_token text, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := auth.uid(); v_inv public.employee_invites;
begin
  if v_me is null then
    raise exception 'Sign in first — লগইন প্রয়োজন।' using errcode = '42501';
  end if;
  select * into v_inv from public.employee_invites i where i.token_hash = private.invite_token_hash(p_token) for update;
  if v_inv.id is null
     or not (v_inv.created_by = v_me or private.employee_has_permission('hr.employee.edit', v_inv.employee_id)) then
    raise exception 'Invite not found — এই invite পাওয়া যায়নি।' using errcode = 'P0002';
  end if;
  if v_inv.claimed_at is not null or v_inv.revoked_at is not null then
    raise exception 'Already used or cancelled — এই invite ইতিমধ্যে ব্যবহৃত বা বাতিল।' using errcode = '55000';
  end if;
  update public.employee_invites i
     set revoked_at = now(), revoked_by = v_me, revoke_reason = nullif(trim(coalesce(p_reason, '')), '')
   where i.id = v_inv.id;
end $$;

-- ---------- grants ----------

revoke all on function public.hr_account_invite_create(text, text) from public, anon;
revoke all on function public.hr_account_invite_status(text)       from public, anon;
revoke all on function public.hr_account_invite_revoke(text, text) from public, anon;
grant execute on function public.hr_account_invite_create(text, text) to authenticated;
grant execute on function public.hr_account_invite_status(text)       to authenticated;
grant execute on function public.hr_account_invite_revoke(text, text) to authenticated;

notify pgrst, 'reload schema';
