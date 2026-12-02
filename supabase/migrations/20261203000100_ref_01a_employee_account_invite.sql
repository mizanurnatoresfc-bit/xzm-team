-- ============================================================
-- REF-01a — Employee=User verification + safe account invite
--
-- Owner brief 2026-12-03 "FIVE MODULE FINAL RELEASE" + Re-Audit:
--   - Employee = User invariant: one employee row ↔ one auth user.
--   - Account creation path: look up by Employee/User ID, set phone + password.
--   - MUST NOT allow another person's account to be taken over.
--   - MUST NOT allow password reset through this path.
--   - Reuse existing functions.  No duplicate module.
--
-- This migration is the SAFE PREPARE half only.  It does NOT touch auth.users.
-- A follow-up migration + edge function (REF-01a part 2) will add the CLAIM
-- step, which uses Supabase's admin API to create the auth user from the
-- invite token the referee (not the referrer) presents, together with the
-- phone recorded here.  That split guarantees the referrer never knows the
-- referee's password and never calls an auth.users insert.
--
-- What this migration adds:
--   * table   public.employee_invites           — one open invite per employee
--   * RPC     public.hr_account_invite_create   — look up by Employee/User ID,
--                                                 refuse if employee already
--                                                 has a profile (an auth user),
--                                                 refuse if phone already
--                                                 belongs to another employee,
--                                                 write phone to the employee
--                                                 row, mint a one-time token.
--   * RPC     public.hr_account_invite_status   — read-only look-up of an
--                                                 invite's state (open /
--                                                 claimed / revoked / expired).
--   * RPC     public.hr_account_invite_revoke   — referrer or zonal manager
--                                                 cancels an open invite.
--
-- What this migration DOES NOT do (follow-up, REF-01a part 2):
--   * No auth.users insert.
--   * No password set, hash, or reset.
--   * No edge function.
--
-- Rollback:
--   drop function if exists public.hr_account_invite_revoke(text);
--   drop function if exists public.hr_account_invite_status(text);
--   drop function if exists public.hr_account_invite_create(text, text);
--   drop table if exists public.employee_invites;
-- (No existing object is altered.)
-- ============================================================

-- ---------- table ----------

create table if not exists public.employee_invites (
  id            uuid primary key default extensions.gen_random_uuid(),
  employee_id   uuid not null references public.employees(id) on delete restrict,
  phone         text not null,
  token         text not null unique,
  created_by    uuid not null,                       -- the referrer or manager who prepared the invite
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '7 days',
  claimed_at    timestamptz,
  claimed_user  uuid,                                -- set by the claim step (REF-01a part 2)
  revoked_at    timestamptz,
  revoked_by    uuid,
  revoke_reason text
);

-- one open invite per employee at a time (claimed/revoked ones are kept for audit)
create unique index if not exists employee_invites_one_open
  on public.employee_invites (employee_id)
  where claimed_at is null and revoked_at is null;

-- the token is the only public handle; fast lookup by token
create index if not exists employee_invites_token_idx
  on public.employee_invites (token);

-- an invite's phone belongs to one employee at a time while open
create unique index if not exists employee_invites_phone_open
  on public.employee_invites (phone)
  where claimed_at is null and revoked_at is null;

alter table public.employee_invites enable row level security;
alter table public.employee_invites force row level security;

-- append-only history: no delete, no update to the created_* / token / phone fields
create or replace function private.employee_invites_frozen() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.employee_id is distinct from old.employee_id
       or new.phone is distinct from old.phone
       or new.token is distinct from old.token
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'এই ফিল্ডগুলো বদলানো যাবে না।' using errcode = '55000';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists employee_invites_frozen on public.employee_invites;
create trigger employee_invites_frozen before update on public.employee_invites
  for each row execute function private.employee_invites_frozen();

drop trigger if exists employee_invites_no_delete on public.employee_invites;
create trigger employee_invites_no_delete before delete on public.employee_invites
  for each row execute function private.prevent_delete();

-- the referrer sees their own, the employee sees their own, zonal/HR permission sees all
-- (auth.uid() wrapped in a subquery so Postgres evaluates it once per query, not per row —
-- enforced by 99n_performance_cleanup.sql)
create policy employee_invites_read on public.employee_invites for select to authenticated
  using (
    created_by = (select auth.uid())
    or private.is_self_employee(employee_id)
    or private.employee_has_permission('hr.employee.view', employee_id)
  );

-- writes only through the RPCs below (which run security definer)
create policy employee_invites_no_direct_write on public.employee_invites for insert to authenticated
  with check (false);
create policy employee_invites_no_direct_update on public.employee_invites for update to authenticated
  using (false) with check (false);

-- ---------- RPCs ----------

-- Mint a one-time invite for an employee who does not yet have a user account.
-- Returns the token (and the opaque employee id for the UI).
create or replace function public.hr_account_invite_create(
  p_code  text,                   -- Employee ID / User ID (the existing hr_lookup_employee input)
  p_phone text                    -- the phone number the referee will use
) returns table (
  invite_id    uuid,
  employee_id  uuid,
  employee_code text,
  full_name    text,
  phone        text,
  token        text,
  expires_at   timestamptz
)
language plpgsql security definer set search_path = '' as $$
declare
  v_me          uuid := auth.uid();
  v_phone       text := nullif(regexp_replace(coalesce(p_phone, ''), '\s+', '', 'g'), '');
  v_emp         public.employees;
  v_token       text;
  v_invite      public.employee_invites;
begin
  if v_me is null then
    raise exception 'লগইন প্রয়োজন।' using errcode = '42501';
  end if;

  -- the caller must be a signed-in site user with at least one grant
  if not exists (select 1 from private.my_grants()) then
    raise exception 'অনুমতি নেই।' using errcode = '42501';
  end if;

  -- phone-number shape check: Bangladesh 11-digit, starting 01
  if v_phone is null or v_phone !~ '^01[0-9]{9}$' then
    raise exception 'সঠিক ১১-ডিজিটের মোবাইল নম্বর দিন (০১xxxxxxxxx)।' using errcode = '22023';
  end if;

  -- find the employee the ID points at — reuse the existing lookup's canonicalisation
  select e.* into v_emp
  from public.employees e
  where e.employee_code = upper(trim(p_code))::extensions.citext
    and e.archived_at is null;

  if v_emp.id is null then
    raise exception 'এই আইডিতে কোনো কর্মী নেই।' using errcode = 'P0002';
  end if;

  -- hijack guard #1: refuse if the employee already has a profile (= already a site user)
  if v_emp.profile_id is not null then
    raise exception 'এই কর্মীর অ্যাকাউন্ট ইতিমধ্যে আছে — invite তৈরি করা যাবে না।' using errcode = '55000';
  end if;

  -- hijack guard #2: refuse if the phone is already on another employee's row
  if exists (
    select 1 from public.employees x
    where x.id <> v_emp.id
      and regexp_replace(coalesce(x.mobile, ''), '\s+', '', 'g') = v_phone
      and x.archived_at is null
  ) then
    raise exception 'এই মোবাইল নম্বর ইতিমধ্যে অন্য কর্মীর সাথে যুক্ত।' using errcode = '23505';
  end if;

  -- hijack guard #3: refuse if the phone already belongs to an auth user that is linked to any other profile
  if exists (
    select 1 from public.employees x
    join public.profiles p on p.id = x.profile_id
    where x.id <> v_emp.id
      and p.phone = v_phone
  ) then
    raise exception 'এই মোবাইল নম্বর ইতিমধ্যে অন্য কর্মীর অ্যাকাউন্টে আছে।' using errcode = '23505';
  end if;

  -- only the referrer, the zonal manager, HR grant holder, or the employee's own draft owner may prepare
  if not (
    private.employee_has_permission('hr.employee.edit', v_emp.id)
    or private.is_open_draft_of_caller(v_emp.id)
    or coalesce(v_emp.referred_by_employee_id, '00000000-0000-0000-0000-000000000000'::uuid)
         = (select id from public.employees where profile_id = v_me limit 1)
  ) then
    raise exception 'এই কর্মীর জন্য invite তৈরি করার অনুমতি নেই।' using errcode = '42501';
  end if;

  -- cancel any older open invite for the same employee (one open invite at a time per unique index).
  -- qualify the column (employee_invites.employee_id) — otherwise it collides with the OUT parameter
  -- of the same name on this function.
  update public.employee_invites
     set revoked_at = now(), revoked_by = v_me,
         revoke_reason = 'নতুন invite তৈরি হওয়ায় পুরোনোটি বাতিল।'
   where employee_invites.employee_id = v_emp.id
     and claimed_at is null and revoked_at is null;

  -- write the phone to the employee record if it is not already there (does not touch other fields)
  perform set_config('app.change_reason', 'REF-01a invite: phone recorded', true);
  update public.employees
     set mobile = v_phone
   where id = v_emp.id
     and coalesce(regexp_replace(mobile, '\s+', '', 'g'), '') <> v_phone;

  -- mint the token: 48 hex chars, cryptographically random
  v_token := encode(extensions.gen_random_bytes(24), 'hex');

  insert into public.employee_invites (employee_id, phone, token, created_by)
  values (v_emp.id, v_phone, v_token, v_me)
  returning * into v_invite;

  return query
  select v_invite.id, v_emp.id, v_emp.employee_code::text, v_emp.full_name, v_invite.phone, v_invite.token, v_invite.expires_at;
end $$;

-- Read-only invite status (does NOT reveal the token; takes the token as input).
create or replace function public.hr_account_invite_status(p_token text)
returns table (
  invite_id      uuid,
  employee_id    uuid,
  employee_code  text,
  full_name      text,
  phone          text,
  state          text,            -- 'open' / 'claimed' / 'revoked' / 'expired'
  expires_at     timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare v_inv public.employee_invites; v_emp public.employees;
begin
  if auth.uid() is null then
    raise exception 'লগইন প্রয়োজন।' using errcode = '42501';
  end if;
  select * into v_inv from public.employee_invites where token = p_token;
  if v_inv.id is null then
    return;    -- unknown token: return nothing rather than confirming non-existence
  end if;
  -- the caller must either own the invite, be the employee, or have hr.employee.view
  if not (
    v_inv.created_by = auth.uid()
    or private.is_self_employee(v_inv.employee_id)
    or private.employee_has_permission('hr.employee.view', v_inv.employee_id)
  ) then
    return;
  end if;
  select * into v_emp from public.employees where id = v_inv.employee_id;
  return query select v_inv.id, v_emp.id, v_emp.employee_code::text, v_emp.full_name, v_inv.phone,
    case
      when v_inv.claimed_at is not null then 'claimed'
      when v_inv.revoked_at is not null then 'revoked'
      when v_inv.expires_at < now()     then 'expired'
      else 'open'
    end,
    v_inv.expires_at;
end $$;

-- Referrer or zonal manager cancels an open invite.
create or replace function public.hr_account_invite_revoke(
  p_token  text,
  p_reason text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := auth.uid(); v_inv public.employee_invites;
begin
  if v_me is null then
    raise exception 'লগইন প্রয়োজন।' using errcode = '42501';
  end if;
  select * into v_inv from public.employee_invites where token = p_token for update;
  if v_inv.id is null then
    raise exception 'এই invite পাওয়া যায়নি।' using errcode = 'P0002';
  end if;
  if v_inv.claimed_at is not null or v_inv.revoked_at is not null then
    raise exception 'এই invite ইতিমধ্যে ব্যবহৃত বা বাতিল হয়েছে।' using errcode = '55000';
  end if;
  if not (
    v_inv.created_by = v_me
    or private.employee_has_permission('hr.employee.edit', v_inv.employee_id)
  ) then
    raise exception 'এই invite বাতিল করার অনুমতি নেই।' using errcode = '42501';
  end if;
  update public.employee_invites
     set revoked_at = now(), revoked_by = v_me,
         revoke_reason = nullif(trim(coalesce(p_reason, '')), '')
   where id = v_inv.id;
end $$;

-- ---------- grants ----------

revoke all on function public.hr_account_invite_create(text, text) from public;
revoke all on function public.hr_account_invite_status(text)       from public;
revoke all on function public.hr_account_invite_revoke(text, text) from public;

grant execute on function public.hr_account_invite_create(text, text) to authenticated;
grant execute on function public.hr_account_invite_status(text)       to authenticated;
grant execute on function public.hr_account_invite_revoke(text, text) to authenticated;

-- schema cache reload for the API
notify pgrst, 'reload schema';
