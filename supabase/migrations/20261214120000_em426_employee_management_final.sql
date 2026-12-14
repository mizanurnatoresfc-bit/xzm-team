-- =====================================================================
-- EM-426 — Employee Management final: from submission to completion. Add-only on the EXISTING modules.
--
--  No new role, no new permission code, no parallel module. Reuses:
--    referral_prospects ("আমার লোক আছে"), manpower_requests + manpower_pool ("লোক লাগবে" + zone pool),
--    hr_requests / hr_request_events (New ID, Active, Inactive, Transfer, custom = correction),
--    employees / employee_applications / employee_status_history (lifecycle), workflow_nudges (idempotent reminders),
--    notifications (in-app only), system_settings, audit_row / stamp_row / prevent_delete / append_only.
--
--  1. Referral, server-resolved: ref_my_person_add(name, mobile, position) — the referrer, hub, zone, time and availability
--     come from the signed-in person's own employee record, never from the client. Normalised mobile is de-duplicated
--     against open referrals and live employees without telling who holds it; the same referrer retrying gets the same row.
--     ref_my_people() — own submissions and their status only. ref_people_scope(hub, status) — Manager own hub, Zonal own zone.
--     A guard trigger also refuses a duplicate open mobile on the old direct-insert path.
--  2. Manpower: mp_new_id_prefill(entry) / mp_start_new_id(entry) — an assigned pool person becomes a New ID draft with the
--     reference filled, once (retry returns the same draft; the employees mobile index refuses a second hire).
--     Vacancies count ACTUAL joins (manpower_pool.joined_on), not assignments: mp_vacancies(zone, hub).
--     Replacement draft after an exit: mp_replacement_draft(employee, reason) → status 'draft' → mp_draft_submit / mp_draft_cancel.
--  3. Operation Manager (OM) tracking — hr_request_handoffs + hr_request_handoff_events (append-only).
--     Stages kept distinct: zonal approval (hr_requests.status = done) → handed to OM (recipient, channel, Dhaka time, proof)
--     → follow-up / returned (reason) / resubmitted (new attempt) / cancelled → company completed (official company ID + evidence)
--     → joined (actual first day, New ID only). Manual tracking: the OM may be outside the system.
--     om_handoff, om_follow_up, om_return, om_complete, om_cancel, om_record_joining, om_tracking.
--     Reminders: om_reminders_run() at the hours in system_settings 'em426.om_reminder_hours' (default 24/48/72),
--     idempotent through workflow_nudges, in-app notifications to internal users only — nothing is sent outside.
--  4. em_hub_report(from, to, zone, hub, position) — authorised hub × position totals computed by aggregates (never from a
--     truncated list): requests, pending, handoffs, overdue, confirmed IDs, joins, exits, available candidates, referrals.
--
--  Permissions (existing codes only):
--    Staff            ref_my_person_add / ref_my_people (own record only). Nothing else.
--    Manager (hub)    hr.request.create / hr.request.view / hr.application.create / hr.referral.view at the own hub.
--                     om_tracking shows only the requests the Manager submitted, never proof paths.
--    Zonal (zone)     hr.request.approve at the zone: every OM action, proof and evidence paths, reminders.
--    Super Admin      everything; the only role that can give roles (unchanged private.can_assign_role).
--  Rollback: docs/EM426_ROLLBACK.sql.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. settings
-- ---------------------------------------------------------------------
insert into public.system_settings (key, value, description)
values ('em426.om_reminder_hours', '[24, 48, 72]'::jsonb,
        'EM-426: hours after a handoff to the Operation Manager (or the last follow-up) when the zonal side is reminded. In-app only.')
on conflict (key) do nothing;

create or replace function private.em426_reminder_hours() returns integer[]
language sql stable security definer set search_path = '' as $$
  select coalesce((select array_agg(x::integer order by x::integer)
                     from public.system_settings s, jsonb_array_elements_text(s.value) x
                    where s.key = 'em426.om_reminder_hours' and jsonb_typeof(s.value) = 'array'
                      and x ~ '^[0-9]{1,4}$' and x::integer > 0), array[24, 48, 72])
$$;
revoke all on function private.em426_reminder_hours() from public, anon, authenticated;

create or replace function private.em426_dhaka(p timestamptz) returns text
language sql immutable set search_path = '' as $$
  select to_char(p at time zone 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI')
$$;

create or replace function private.em426_norm_mobile(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^(88)?', ''), '')
$$;

-- ---------------------------------------------------------------------
-- 1. Referral ("আমার লোক আছে")
-- ---------------------------------------------------------------------
-- The old direct-insert path keeps working, but can no longer add a second OPEN referral for the same mobile.
create or replace function private.em426_prospect_dedupe() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.mobile is null or new.archived_at is not null or new.status not in ('available', 'contacted') then return new; end if;
  if tg_op = 'UPDATE' and new.mobile is not distinct from old.mobile and old.archived_at is null
     and old.status in ('available', 'contacted') then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('em426:mobile:' || new.mobile, 0));
  if exists (select 1 from public.referral_prospects p
              where p.mobile = new.mobile and p.id <> new.id and p.archived_at is null and p.status in ('available', 'contacted')) then
    raise exception 'This mobile number is already registered — এই মোবাইল নম্বর আগেই জমা আছে' using errcode = '23505';
  end if;
  return new;
end $$;
revoke all on function private.em426_prospect_dedupe() from public, anon, authenticated;
-- runs after referral_prospects_guard (alphabetical), which normalises the mobile
drop trigger if exists referral_prospects_zz_em426_dedupe on public.referral_prospects;
create trigger referral_prospects_zz_em426_dedupe before insert or update of mobile, status, archived_at on public.referral_prospects
  for each row execute function private.em426_prospect_dedupe();

create or replace function public.ref_my_person_add(p_full_name text, p_mobile text, p_position uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me public.employees;
  v_mobile text := private.em426_norm_mobile(p_mobile);
  v_name text := regexp_replace(trim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v public.referral_prospects;
  v_zone uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into me from public.employees e where e.profile_id = auth.uid() and e.archived_at is null limit 1;
  if me.id is null or me.status <> 'active' or me.hub_id is null then
    raise exception 'Only an active staff member with a hub can refer — শুধু হাবের সক্রিয় কর্মী লোক দিতে পারেন' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then raise exception 'Write the name — নাম লিখুন' using errcode = '22023'; end if;
  if v_mobile is null or v_mobile !~ private.setting_text('hr.mobile_pattern') then
    raise exception 'Invalid mobile number — মোবাইল নম্বর ঠিক নয়' using errcode = '22023';
  end if;
  if p_position is null or not exists (select 1 from public.positions po where po.id = p_position) then
    raise exception 'Choose the position — পদ বাছুন' using errcode = '22023';
  end if;
  v_zone := private.hub_zone(me.hub_id);

  perform pg_advisory_xact_lock(hashtextextended('em426:mobile:' || v_mobile, 0));
  -- a retry by the same referrer returns the same row
  select * into v from public.referral_prospects p
   where p.referrer_id = me.id and p.mobile = v_mobile and p.archived_at is null and p.status in ('available', 'contacted')
   order by p.created_at limit 1;
  if v.id is not null then
    return jsonb_build_object('id', v.id, 'status', v.status, 'created_at', v.created_at,
                              'created_at_dhaka', private.em426_dhaka(v.created_at), 'repeat', true);
  end if;
  -- someone else's open referral, or a live employee: refused without saying who
  if exists (select 1 from public.referral_prospects p where p.mobile = v_mobile and p.archived_at is null and p.status in ('available', 'contacted'))
     or exists (select 1 from public.employees e where private.em426_norm_mobile(e.mobile) = v_mobile and e.archived_at is null and e.status <> 'rejected') then
    raise exception 'This mobile number is already registered — এই মোবাইল নম্বর আগেই জমা আছে' using errcode = '23505';
  end if;

  perform set_config('app.change_reason', 'EM-426 referral', true);
  insert into public.referral_prospects (referrer_id, full_name, mobile, position_id, status, target_hub_id, extra)
  values (me.id, v_name, v_mobile, p_position, 'available', me.hub_id,
          jsonb_build_object('em426', jsonb_build_object('source', 'ref_my_person_add', 'referrer_code', me.employee_code::text,
                             'referrer_name', me.full_name, 'hub_id', me.hub_id, 'zone_id', v_zone, 'submitted_at_dhaka', private.em426_dhaka(now()))))
  returning * into v;
  return jsonb_build_object('id', v.id, 'status', v.status, 'created_at', v.created_at,
                            'created_at_dhaka', private.em426_dhaka(v.created_at), 'repeat', false);
end $$;

create or replace function public.ref_my_people()
returns table (id uuid, full_name text, mobile text, position_name text, status text, created_at timestamptz, created_at_dhaka text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.mobile, (select coalesce(po.name_bn, po.name) from public.positions po where po.id = p.position_id),
         p.status, p.created_at, private.em426_dhaka(p.created_at)
    from public.referral_prospects p
   where p.archived_at is null and p.referrer_id = private.my_employee_id() and private.my_employee_id() is not null
   order by p.created_at desc
$$;

create or replace function public.ref_people_scope(p_hub uuid default null, p_status text default null)
returns table (id uuid, full_name text, mobile text, position_id uuid, position_name text, status text, hub_id uuid, hub_name text,
               zone_id uuid, referrer_code text, referrer_name text, in_pool boolean, created_at timestamptz, created_at_dhaka text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not private.has_permission_anywhere('hr.referral.view') then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  return query
    select p.id, p.full_name, p.mobile, p.position_id, (select coalesce(po.name_bn, po.name) from public.positions po where po.id = p.position_id),
           p.status, h.id, h.name, h.zone_id, r.employee_code::text, r.full_name,
           exists (select 1 from public.manpower_pool mp where mp.prospect_id = p.id and mp.state <> 'withdrawn'),
           p.created_at, private.em426_dhaka(p.created_at)
      from public.referral_prospects p
      join public.employees r on r.id = p.referrer_id
      join public.hubs h on h.id = coalesce(p.target_hub_id, r.hub_id)
     where p.archived_at is null
       and (p_hub is null or h.id = p_hub)
       and (p_status is null or p.status = p_status)
       and private.has_permission('hr.referral.view', h.zone_id, h.id)
     order by p.created_at desc;
end $$;

-- ---------------------------------------------------------------------
-- 2. Manpower: New ID from the pool, actual joins, replacement draft
-- ---------------------------------------------------------------------
alter table public.manpower_pool add column if not exists hired_employee_id uuid references public.employees(id);
alter table public.manpower_pool add column if not exists joined_on date;
create unique index if not exists manpower_pool_hired_uq on public.manpower_pool (hired_employee_id) where hired_employee_id is not null;

alter table public.manpower_requests add column if not exists replaces_employee_id uuid references public.employees(id);
create index if not exists manpower_requests_replaces_idx on public.manpower_requests (replaces_employee_id) where replaces_employee_id is not null;
create unique index if not exists manpower_requests_one_open_replacement
  on public.manpower_requests (replaces_employee_id) where replaces_employee_id is not null and status in ('draft', 'submitted', 'approved');
alter table public.manpower_requests drop constraint if exists manpower_requests_status_check;
alter table public.manpower_requests add constraint manpower_requests_status_check
  check (status in ('draft', 'submitted', 'approved', 'rejected', 'filled', 'closed', 'cancelled'));

alter table public.manpower_pool_events drop constraint if exists manpower_pool_events_action_check;
alter table public.manpower_pool_events add constraint manpower_pool_events_action_check
  check (action in ('added', 'assigned', 'released', 'withdrawn', 'new_id', 'joined'));

create or replace function public.mp_new_id_prefill(p_entry uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v public.manpower_pool; r public.manpower_requests; rp public.referral_prospects; ref public.employees;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into v from public.manpower_pool where id = p_entry;
  if v.id is null then raise exception 'Pool entry not found — তালিকায় এই লোক পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if v.state <> 'assigned' then raise exception 'Assign the person to a request first — আগে চাহিদায় দিন' using errcode = '55000'; end if;
  if not (private.has_permission('hr.application.create', v.zone_id, v.assigned_hub_id) or private.has_permission('hr.request.approve', v.zone_id, v.assigned_hub_id)) then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  select * into r from public.manpower_requests where id = v.assigned_request_id;
  if v.prospect_id is null then
    raise exception 'An existing employee is moved by transfer, not a New ID — বিদ্যমান কর্মীর জন্য বদলি করুন' using errcode = '22023';
  end if;
  select * into rp from public.referral_prospects where id = v.prospect_id;
  select * into ref from public.employees where id = rp.referrer_id;
  return jsonb_build_object(
    'entry_id', v.id, 'request_id', r.id, 'request_no', r.request_no, 'hub_id', v.assigned_hub_id, 'zone_id', v.zone_id,
    'full_name', rp.full_name, 'mobile', rp.mobile, 'position_id', coalesce(v.position_id, r.position_id, rp.position_id),
    'reference', jsonb_build_object('employee_id', ref.id, 'employee_code', ref.employee_code::text, 'full_name', ref.full_name),
    'reference_text', ref.full_name || coalesce(' (ID: ' || ref.employee_code::text || ')', ''),
    'hired_employee_id', v.hired_employee_id);
end $$;

create or replace function public.mp_start_new_id(p_entry uuid, p_department uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v public.manpower_pool; pre jsonb; v_id uuid; v_dept uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into v from public.manpower_pool where id = p_entry for update;
  if v.id is null then raise exception 'Pool entry not found — তালিকায় এই লোক পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.application.create', v.zone_id, v.assigned_hub_id) then
    raise exception 'No permission to open a New ID here — এখানে নতুন আইডি খোলার অনুমতি নেই' using errcode = '42501';
  end if;
  if v.hired_employee_id is not null then return v.hired_employee_id; end if;   -- retry: the same draft
  pre := public.mp_new_id_prefill(p_entry);
  v_dept := coalesce(p_department, (select po.department_id from public.positions po where po.id = (pre ->> 'position_id')::uuid));
  begin
    insert into public.employees (full_name, mobile, hub_id, department_id, position_id, referred_by_employee_id, reference_info)
    values (pre ->> 'full_name', pre ->> 'mobile', v.assigned_hub_id, v_dept, (pre ->> 'position_id')::uuid,
            (pre -> 'reference' ->> 'employee_id')::uuid, pre ->> 'reference_text')
    returning id into v_id;
  exception when unique_violation then
    raise exception 'This mobile already belongs to a staff record — এই মোবাইলে আগেই কর্মী আছে' using errcode = '23505';
  end;
  perform private.create_application_row(v_id);
  update public.manpower_pool set hired_employee_id = v_id where id = v.id;
  update public.referral_prospects set status = 'contacted' where id = v.prospect_id and status = 'available';
  perform private.mp_pool_log(v.id, 'new_id', v.assigned_request_id, v.assigned_hub_id, 'New ID draft opened');
  return v_id;
end $$;

-- Open vacancies by actual joins.
create or replace function public.mp_vacancies(p_zone uuid default null, p_hub uuid default null)
returns table (request_id uuid, request_no text, status text, zone_id uuid, hub_id uuid, hub_name text, position_id uuid, position_name text,
               needed integer, assigned integer, new_ids integer, joined integer, open integer, replaces_employee_id uuid, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.id, m.request_no, m.status, m.zone_id, m.hub_id, h.name, m.position_id, (select coalesce(po.name_bn, po.name) from public.positions po where po.id = m.position_id),
         m.needed,
         (select count(*)::integer from public.manpower_pool p where p.assigned_request_id = m.id and p.state = 'assigned'),
         (select count(*)::integer from public.manpower_pool p where p.assigned_request_id = m.id and p.hired_employee_id is not null),
         (select count(*)::integer from public.manpower_pool p where p.assigned_request_id = m.id and p.joined_on is not null),
         greatest(m.needed - (select count(*)::integer from public.manpower_pool p where p.assigned_request_id = m.id and p.joined_on is not null), 0),
         m.replaces_employee_id, m.created_at
    from public.manpower_requests m join public.hubs h on h.id = m.hub_id
   where (p_zone is null or m.zone_id = p_zone) and (p_hub is null or m.hub_id = p_hub)
     and m.status in ('submitted', 'approved', 'draft')
     and (private.has_permission('hr.request.view', m.zone_id, m.hub_id) or m.submitted_by = auth.uid())
   order by m.created_at desc
$$;

create or replace function public.mp_replacement_draft(p_employee uuid, p_reason text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.employees; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into e from public.employees where id = p_employee and archived_at is null;
  if e.id is null then raise exception 'Employee not found — কর্মী পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.request.create', e.zone_id, e.hub_id) then raise exception 'No permission — অনুমতি নেই' using errcode = '42501'; end if;
  if e.status not in ('inactive', 'resigned', 'terminated') then
    raise exception 'A replacement is drafted only after the person is inactive or has left — আগে আইডি বন্ধ/চাকরি ছাড়া হোক' using errcode = '55000';
  end if;
  select m.id into v_id from public.manpower_requests m
   where m.replaces_employee_id = e.id and m.status in ('draft', 'submitted', 'approved');
  if v_id is not null then return v_id; end if;   -- retry
  insert into public.manpower_requests (zone_id, hub_id, position_id, needed, reason, status, submitter_employee_id, replaces_employee_id)
  values (e.zone_id, e.hub_id, e.position_id, 1,
          coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Replacement — ' || e.full_name || coalesce(' (' || e.employee_code::text || ')', '')),
          'draft', private.my_employee_id(), e.id)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.mp_draft_submit(p_id uuid, p_needed integer default null, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare r public.manpower_requests; v_hub text; v_post text; a uuid;
begin
  select * into r from public.manpower_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found — চাহিদা পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not (r.submitted_by = auth.uid() or private.has_permission('hr.request.create', r.zone_id, r.hub_id)) then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  if r.status = 'submitted' then return; end if;   -- retry
  if r.status <> 'draft' then raise exception 'Only a draft can be sent — শুধু খসড়া পাঠানো যায়' using errcode = '55000'; end if;
  if p_needed is not null and (p_needed < 1 or p_needed > 200) then raise exception 'How many — কতজন লাগবে লিখুন' using errcode = '22023'; end if;
  update public.manpower_requests set status = 'submitted', needed = coalesce(p_needed, needed),
         reason = coalesce(nullif(trim(coalesce(p_reason, '')), ''), reason) where id = p_id returning * into r;
  select name into v_hub from public.hubs where id = r.hub_id;
  select coalesce(name_bn, name) into v_post from public.positions where id = r.position_id;
  for a in select private.request_approvers(r.zone_id) loop
    perform private.notify(a, 'লোক লাগবে: ' || v_hub || ' — ' || coalesce(v_post, 'যেকোনো পদ') || ' ' || r.needed || ' জন',
      r.request_no || ' · ' || r.reason, '/app/manpower?id=' || r.id, 'manpower');
  end loop;
end $$;

create or replace function public.mp_draft_cancel(p_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare r public.manpower_requests;
begin
  select * into r from public.manpower_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found — চাহিদা পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not (r.submitted_by = auth.uid() or private.has_permission('hr.request.create', r.zone_id, r.hub_id)) then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  if r.status <> 'draft' then raise exception 'Only a draft can be dropped here — শুধু খসড়া বাদ দেওয়া যায়' using errcode = '55000'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why — কারণ লিখুন' using errcode = '22023'; end if;
  update public.manpower_requests set status = 'cancelled', decision_note = trim(p_reason) where id = p_id;   -- kept, never deleted
end $$;

-- ---------------------------------------------------------------------
-- 3. Operation Manager handoff tracking
-- ---------------------------------------------------------------------
create table if not exists public.hr_request_handoffs (
  id                   uuid primary key default gen_random_uuid(),
  request_id           uuid not null references public.hr_requests(id),
  attempt_no           integer not null default 1 check (attempt_no between 1 and 50),
  zone_id              uuid not null references public.zones(id),
  hub_id               uuid references public.hubs(id),
  recipient_name       text not null check (length(trim(recipient_name)) between 2 and 120),
  recipient_profile_id uuid references public.profiles(id),
  channel              text not null check (channel in ('whatsapp', 'email', 'phone', 'in_person', 'paper', 'system', 'other')),
  sent_at              timestamptz not null,
  proof_path           text check (proof_path is null or length(proof_path) <= 500),
  state                text not null default 'with_om' check (state in ('with_om', 'returned', 'completed', 'cancelled')),
  follow_ups           integer not null default 0,
  last_action_at       timestamptz not null,
  returned_at          timestamptz, return_reason text,
  completed_at         timestamptz, company_id text check (company_id is null or length(trim(company_id)) between 1 and 60),
  evidence_path        text check (evidence_path is null or length(evidence_path) <= 500),
  completion_note      text,
  joined_on            date,
  cancelled_at         timestamptz, cancel_reason text,
  client_key           text check (client_key is null or length(client_key) <= 80),
  note                 text,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  constraint hr_request_handoffs_attempt_uq unique (request_id, attempt_no),
  constraint hr_request_handoffs_returned_chk check ((state = 'returned') = (returned_at is not null)),
  constraint hr_request_handoffs_completed_chk check ((state = 'completed') = (completed_at is not null and company_id is not null)),
  constraint hr_request_handoffs_cancelled_chk check ((state = 'cancelled') = (cancelled_at is not null)),
  constraint hr_request_handoffs_join_chk check (joined_on is null or state = 'completed'),
  constraint hr_request_handoffs_order_chk check (completed_at is null or completed_at >= sent_at)
);
comment on table public.hr_request_handoffs is
  'EM-426: hand-off of a zonal-approved HR request to the (possibly external) Operation Manager, one row per attempt. Written only through om_* functions.';
create unique index if not exists hr_request_handoffs_one_live on public.hr_request_handoffs (request_id) where state in ('with_om', 'completed');
create unique index if not exists hr_request_handoffs_client_key on public.hr_request_handoffs (request_id, client_key) where client_key is not null;
create index if not exists hr_request_handoffs_zone_idx on public.hr_request_handoffs (zone_id, state, last_action_at);
create index if not exists hr_request_handoffs_hub_idx on public.hr_request_handoffs (hub_id);
create index if not exists hr_request_handoffs_recipient_idx on public.hr_request_handoffs (recipient_profile_id) where recipient_profile_id is not null;
drop trigger if exists hr_request_handoffs_stamp on public.hr_request_handoffs;
create trigger hr_request_handoffs_stamp before insert or update on public.hr_request_handoffs for each row execute function private.stamp_row();
drop trigger if exists hr_request_handoffs_audit on public.hr_request_handoffs;
create trigger hr_request_handoffs_audit after insert or update or delete on public.hr_request_handoffs for each row execute function private.audit_row('hr');
drop trigger if exists hr_request_handoffs_no_delete on public.hr_request_handoffs;
create trigger hr_request_handoffs_no_delete before delete on public.hr_request_handoffs for each row execute function private.prevent_delete();

create table if not exists public.hr_request_handoff_events (
  id          uuid primary key default gen_random_uuid(),
  handoff_id  uuid not null references public.hr_request_handoffs(id),
  request_id  uuid not null references public.hr_requests(id),
  action      text not null check (action in ('handed_over', 'resubmitted', 'follow_up', 'returned', 'completed', 'cancelled', 'joined', 'reminder')),
  channel     text,
  note        text,
  actor_id    uuid default auth.uid(),
  actor_name  text,
  at          timestamptz not null default now()
);
create index if not exists hr_request_handoff_events_handoff_idx on public.hr_request_handoff_events (handoff_id, at);
create index if not exists hr_request_handoff_events_request_idx on public.hr_request_handoff_events (request_id);
drop trigger if exists hr_request_handoff_events_append_only on public.hr_request_handoff_events;
create trigger hr_request_handoff_events_append_only before update or delete on public.hr_request_handoff_events
  for each row execute function private.append_only();

-- No direct table access: proof and evidence paths are restricted, so everything is read through om_tracking.
alter table public.hr_request_handoffs enable row level security;
alter table public.hr_request_handoff_events enable row level security;
revoke all on public.hr_request_handoffs, public.hr_request_handoff_events from public, anon, authenticated;

create or replace function private.om_log(p_handoff uuid, p_action text, p_channel text, p_note text)
returns void language sql security definer set search_path = '' as $$
  insert into public.hr_request_handoff_events (handoff_id, request_id, action, channel, note, actor_name)
  select h.id, h.request_id, p_action, p_channel, nullif(trim(coalesce(p_note, '')), ''),
         case when auth.uid() is null then 'System' else private.my_display_name() end
    from public.hr_request_handoffs h where h.id = p_handoff
$$;
revoke all on function private.om_log(uuid, text, text, text) from public, anon, authenticated;

create or replace function private.om_lock(p_handoff uuid, p_allow_recipient boolean default false)
returns public.hr_request_handoffs
language plpgsql security definer set search_path = '' as $$
declare h public.hr_request_handoffs;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into h from public.hr_request_handoffs where id = p_handoff for update;
  if h.id is null then raise exception 'Handoff not found — হস্তান্তর পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not (private.has_permission('hr.request.approve', h.zone_id, h.hub_id)
          or (p_allow_recipient and h.recipient_profile_id is not null and h.recipient_profile_id = auth.uid())) then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  return h;
end $$;
revoke all on function private.om_lock(uuid, boolean) from public, anon, authenticated;

create or replace function public.om_handoff(p_request uuid, p_recipient_name text, p_channel text,
                                             p_sent_at timestamptz default null, p_proof_path text default null, p_note text default null,
                                             p_recipient_profile uuid default null, p_client_key text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.hr_requests; prev public.hr_request_handoffs; v_id uuid; v_sent timestamptz := coalesce(p_sent_at, now()); v_attempt integer;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into r from public.hr_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found — রিকুয়েস্ট পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.request.approve', r.zone_id, r.hub_id) then raise exception 'No permission — অনুমতি নেই' using errcode = '42501'; end if;
  if p_client_key is not null then
    select h.id into v_id from public.hr_request_handoffs h where h.request_id = r.id and h.client_key = p_client_key;
    if v_id is not null then return v_id; end if;   -- retry of the same submission
  end if;
  if r.kind not in ('id_create', 'id_active', 'id_inactive', 'id_transfer', 'custom') then
    raise exception 'This kind is not handed to the Operation Manager — এই ধরন হস্তান্তর হয় না' using errcode = '22023';
  end if;
  if r.status <> 'done' then
    raise exception 'Zonal approval first — আগে জোনাল অনুমোদন দিন' using errcode = '55000';
  end if;
  if p_channel is null or p_channel not in ('whatsapp', 'email', 'phone', 'in_person', 'paper', 'system', 'other') then
    raise exception 'Choose how it was sent — কীভাবে পাঠানো হলো বাছুন' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_recipient_name, ''))) < 2 then raise exception 'Who received it — কাকে দেওয়া হলো লিখুন' using errcode = '22023'; end if;
  if v_sent > now() + interval '5 minutes' or v_sent < r.created_at then
    raise exception 'The handoff time is not possible — হস্তান্তরের সময় ঠিক নয়' using errcode = '22023';
  end if;
  if p_recipient_profile is not null and not exists (select 1 from public.profiles p where p.id = p_recipient_profile) then
    raise exception 'Recipient not found — প্রাপক পাওয়া যায়নি' using errcode = 'P0002';
  end if;
  select * into prev from public.hr_request_handoffs h where h.request_id = r.id order by h.attempt_no desc limit 1;
  if prev.id is not null and prev.state in ('with_om', 'completed') then
    raise exception 'Already with the Operation Manager — আগেই হস্তান্তর হয়েছে' using errcode = '23505';
  end if;
  v_attempt := coalesce(prev.attempt_no, 0) + 1;
  insert into public.hr_request_handoffs (request_id, attempt_no, zone_id, hub_id, recipient_name, recipient_profile_id, channel, sent_at,
                                          proof_path, last_action_at, client_key, note)
  values (r.id, v_attempt, r.zone_id, r.hub_id, trim(p_recipient_name), p_recipient_profile, p_channel, v_sent,
          nullif(trim(coalesce(p_proof_path, '')), ''), v_sent, p_client_key, nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  perform private.om_log(v_id, case when v_attempt = 1 then 'handed_over' else 'resubmitted' end, p_channel,
                         concat_ws(' · ', trim(p_recipient_name), nullif(trim(coalesce(p_note, '')), '')));
  insert into public.hr_request_events (request_id, status, note, by_name)
  values (r.id, r.status, case when v_attempt = 1 then 'Operation Manager-কে দেওয়া হলো: ' else 'আবার পাঠানো হলো: ' end || trim(p_recipient_name), private.my_display_name());
  return v_id;
end $$;

create or replace function public.om_follow_up(p_handoff uuid, p_note text, p_channel text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare h public.hr_request_handoffs;
begin
  h := private.om_lock(p_handoff);
  if h.state <> 'with_om' then raise exception 'Not waiting on the Operation Manager — এখন অপেক্ষায় নেই' using errcode = '55000'; end if;
  if length(trim(coalesce(p_note, ''))) < 2 then raise exception 'Write the follow-up — ফলো-আপ লিখুন' using errcode = '22023'; end if;
  update public.hr_request_handoffs set follow_ups = follow_ups + 1, last_action_at = now() where id = h.id;
  perform private.om_log(h.id, 'follow_up', coalesce(p_channel, h.channel), p_note);
end $$;

create or replace function public.om_return(p_handoff uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare h public.hr_request_handoffs; r public.hr_requests;
begin
  h := private.om_lock(p_handoff, true);
  if h.state = 'returned' then return; end if;   -- retry
  if h.state <> 'with_om' then raise exception 'Only an open handoff can be returned — শুধু খোলা হস্তান্তর ফেরত হয়' using errcode = '55000'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why it came back — ফেরতের কারণ লিখুন' using errcode = '22023'; end if;
  update public.hr_request_handoffs set state = 'returned', returned_at = now(), return_reason = trim(p_reason), last_action_at = now() where id = h.id;
  perform private.om_log(h.id, 'returned', null, p_reason);
  select * into r from public.hr_requests where id = h.request_id;
  perform private.notify_p(r.submitted_by, 'Operation Manager ফেরত দিয়েছেন · ' || r.request_no, trim(p_reason), '/app/zonal/requests?id=' || r.id, 'hr_request', 'high');
end $$;

create or replace function public.om_complete(p_handoff uuid, p_company_id text, p_evidence_path text default null,
                                              p_note text default null, p_completed_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare h public.hr_request_handoffs; r public.hr_requests; e public.employees; v_at timestamptz := coalesce(p_completed_at, now()); v_cid text := upper(trim(coalesce(p_company_id, '')));
begin
  h := private.om_lock(p_handoff, true);
  if h.state = 'completed' then
    if h.company_id = v_cid then return jsonb_build_object('handoff_id', h.id, 'company_id', h.company_id, 'repeat', true); end if;
    raise exception 'Already completed with another ID — অন্য আইডি দিয়ে আগেই শেষ হয়েছে' using errcode = '23505';
  end if;
  if h.state <> 'with_om' then raise exception 'Only an open handoff can be completed — শুধু খোলা হস্তান্তর শেষ করা যায়' using errcode = '55000'; end if;
  if v_cid = '' then raise exception 'Write the company ID — কোম্পানির আইডি লিখুন' using errcode = '22023'; end if;
  if v_at < h.sent_at or v_at > now() + interval '5 minutes' then raise exception 'The completion time is not possible — সম্পন্নের সময় ঠিক নয়' using errcode = '22023'; end if;
  select * into r from public.hr_requests where id = h.request_id;
  select * into e from public.employees where id = r.employee_id;
  update public.hr_request_handoffs set state = 'completed', completed_at = v_at, company_id = v_cid,
         evidence_path = nullif(trim(coalesce(p_evidence_path, '')), ''), completion_note = nullif(trim(coalesce(p_note, '')), ''), last_action_at = now()
   where id = h.id;
  perform private.om_log(h.id, 'completed', null, concat_ws(' · ', v_cid, nullif(trim(coalesce(p_note, '')), '')));
  insert into public.hr_request_events (request_id, status, note, by_name)
  values (r.id, r.status, 'কোম্পানিতে সম্পন্ন · ID ' || v_cid, private.my_display_name());
  perform private.notify_p(r.submitted_by, 'কোম্পানিতে সম্পন্ন · ' || r.request_no, 'ID ' || v_cid, '/app/hr/requests?id=' || r.id, 'hr_request', 'normal');
  return jsonb_build_object('handoff_id', h.id, 'company_id', v_cid, 'repeat', false,
                            'system_code', e.employee_code::text, 'company_id_differs', e.id is not null and e.employee_code::text is distinct from v_cid);
end $$;

create or replace function public.om_cancel(p_handoff uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare h public.hr_request_handoffs;
begin
  h := private.om_lock(p_handoff);
  if h.state = 'cancelled' then return; end if;
  if h.state not in ('with_om', 'returned') then raise exception 'A completed handoff stays — সম্পন্ন হস্তান্তর বাতিল হয় না' using errcode = '55000'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why — কারণ লিখুন' using errcode = '22023'; end if;
  update public.hr_request_handoffs set state = 'cancelled', cancelled_at = now(), cancel_reason = trim(p_reason), last_action_at = now(),
         returned_at = null   -- the return stays in hr_request_handoff_events
   where id = h.id;
  perform private.om_log(h.id, 'cancelled', null, p_reason);
end $$;

-- Joining is the actual first day, recorded separately from the company ID.
create or replace function public.om_record_joining(p_request uuid, p_joined_on date)
returns void
language plpgsql security definer set search_path = '' as $$
declare r public.hr_requests; h public.hr_request_handoffs; v public.manpower_pool;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into r from public.hr_requests where id = p_request;
  if r.id is null then raise exception 'Request not found — রিকুয়েস্ট পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not (private.has_permission('hr.request.approve', r.zone_id, r.hub_id) or private.has_permission('hr.request.create', r.zone_id, r.hub_id)) then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  if r.kind <> 'id_create' then raise exception 'Joining is recorded for a New ID only — শুধু নতুন আইডির যোগদান' using errcode = '22023'; end if;
  select * into h from public.hr_request_handoffs where request_id = r.id and state = 'completed' for update;
  if h.id is null then raise exception 'The company ID is not confirmed yet — কোম্পানির আইডি এখনো নিশ্চিত হয়নি' using errcode = '55000'; end if;
  if p_joined_on is null or p_joined_on > (now() at time zone 'Asia/Dhaka')::date or p_joined_on < (h.sent_at at time zone 'Asia/Dhaka')::date - 60 then
    raise exception 'The joining date is not possible — যোগদানের তারিখ ঠিক নয়' using errcode = '22023';
  end if;
  if h.joined_on = p_joined_on then return; end if;   -- retry
  if h.joined_on is not null then raise exception 'Joining is already recorded — যোগদান আগেই লেখা আছে' using errcode = '23505'; end if;
  update public.hr_request_handoffs set joined_on = p_joined_on, last_action_at = now() where id = h.id;
  perform private.om_log(h.id, 'joined', null, to_char(p_joined_on, 'YYYY-MM-DD'));
  -- the pool entry that produced this New ID: the vacancy is now filled by an actual join
  select * into v from public.manpower_pool where hired_employee_id = r.employee_id for update;
  if v.id is not null and v.joined_on is null then
    update public.manpower_pool set joined_on = p_joined_on where id = v.id;
    perform private.mp_pool_log(v.id, 'joined', v.assigned_request_id, v.assigned_hub_id, to_char(p_joined_on, 'YYYY-MM-DD'));
    if v.prospect_id is not null then
      update public.referral_prospects set status = 'joined', joined_employee_id = r.employee_id where id = v.prospect_id;
    end if;
  end if;
end $$;

-- One list for both sides. Zonal: the zone, with proof/evidence paths. Manager: only the requests the Manager submitted, no paths.
create or replace function public.om_tracking(p_zone uuid default null, p_hub uuid default null, p_stage text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; v_hours integer[] := private.em426_reminder_hours(); v_max integer;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  v_max := v_hours[array_upper(v_hours, 1)];
  select coalesce(jsonb_agg(x.obj order by x.created_at desc), '[]'::jsonb) into v from (
    select r.created_at, s.stage, jsonb_build_object(
      'request_id', r.id, 'request_no', r.request_no, 'kind', r.kind, 'request_status', r.status, 'stage', s.stage,
      'hub_id', r.hub_id, 'hub_name', hb.name, 'zone_id', r.zone_id,
      'employee_id', r.employee_id, 'employee_name', coalesce(e.full_name, r.data ->> 'full_name'), 'system_code', e.employee_code::text,
      'submitted_at_dhaka', private.em426_dhaka(r.created_at), 'approved_at_dhaka', private.em426_dhaka(r.decided_at),
      'own', r.submitted_by = auth.uid(),
      'handoff', case when h.id is not null then jsonb_build_object(
          'id', h.id, 'attempt_no', h.attempt_no, 'state', h.state, 'recipient_name', h.recipient_name, 'channel', h.channel,
          'sent_at', h.sent_at, 'sent_at_dhaka', private.em426_dhaka(h.sent_at), 'follow_ups', h.follow_ups,
          'last_action_at_dhaka', private.em426_dhaka(h.last_action_at),
          'hours_waiting', case when h.state = 'with_om' then floor(extract(epoch from now() - h.last_action_at) / 3600)::integer end,
          'overdue', h.state = 'with_om' and now() - h.last_action_at >= make_interval(hours => v_max),
          'returned_at_dhaka', private.em426_dhaka(h.returned_at), 'return_reason', h.return_reason,
          'completed_at_dhaka', private.em426_dhaka(h.completed_at), 'company_id', h.company_id, 'joined_on', h.joined_on,
          'cancelled_at_dhaka', private.em426_dhaka(h.cancelled_at), 'cancel_reason', h.cancel_reason,
          'proof_path', case when s.zonal then h.proof_path end, 'evidence_path', case when s.zonal then h.evidence_path end,
          'has_proof', h.proof_path is not null, 'has_evidence', h.evidence_path is not null) end,
      'attempts', (select count(*) from public.hr_request_handoffs x where x.request_id = r.id)) as obj
    from public.hr_requests r
    join public.hubs hb on hb.id = r.hub_id
    left join public.employees e on e.id = r.employee_id
    left join lateral (select * from public.hr_request_handoffs x where x.request_id = r.id order by x.attempt_no desc limit 1) h on true
    cross join lateral (select private.has_permission('hr.request.approve', r.zone_id, r.hub_id) as zonal) z
    cross join lateral (select z.zonal,
        case when r.status = 'submitted' then 'awaiting_zonal'
             when r.status = 'processing' then 'zonal_processing'
             when r.status = 'rejected' then 'zonal_rejected'
             when r.status = 'cancelled' then 'cancelled'
             when h.id is null then 'approved_not_handed'
             when h.state = 'with_om' then case when now() - h.last_action_at >= make_interval(hours => v_max) then 'om_overdue' else 'with_om' end
             when h.state = 'returned' then 'returned_by_om'
             when h.state = 'cancelled' then 'handoff_cancelled'
             when h.joined_on is not null then 'joined'
             else 'company_done' end as stage) s
   where r.kind in ('id_create', 'id_active', 'id_inactive', 'id_transfer', 'custom')
     and (z.zonal or (r.submitted_by = auth.uid() and private.has_permission('hr.request.create', r.zone_id, r.hub_id)))
     and (p_zone is null or r.zone_id = p_zone) and (p_hub is null or r.hub_id = p_hub)
  ) x where p_stage is null or x.stage = p_stage;
  return jsonb_build_object('rows', v, 'reminder_hours', to_jsonb(v_hours), 'now_dhaka', private.em426_dhaka(now()));
end $$;

-- Reminders: idempotent (workflow_nudges key = handoff × attempt-clock × threshold), in-app only.
create or replace function public.om_reminders_run()
returns integer
language plpgsql security definer set search_path = '' as $$
declare h record; t integer; i integer; n integer := 0; u uuid; v_hours integer[] := private.em426_reminder_hours(); v_step integer;
begin
  -- the scheduler (no JWT) or a zonal approver may run it; nobody else
  if auth.uid() is not null and not private.has_permission_anywhere('hr.request.approve') then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  for h in select x.*, r.request_no, r.submitted_by from public.hr_request_handoffs x join public.hr_requests r on r.id = x.request_id
            where x.state = 'with_om' loop
    for i in 1 .. coalesce(array_length(v_hours, 1), 0) loop
      t := v_hours[i];
      continue when now() - h.last_action_at < make_interval(hours => t);
      v_step := h.follow_ups * 1000 + t;   -- a follow-up starts a new clock
      if private.wf_nudge('em426_om', h.id, v_step) then
        insert into public.hr_request_handoff_events (handoff_id, request_id, action, note, actor_name)
        values (h.id, h.request_id, 'reminder', t || 'h', 'System');
        for u in select distinct q.profile_id from (
                   select h.created_by as profile_id
                   union select h.submitted_by
                   union select w.profile_id from private.profiles_with_perm('hr.request.approve', h.zone_id, h.hub_id) w) q
                  where q.profile_id is not null loop
          perform private.notify_p(u, 'Operation Manager — ' || t || ' ঘণ্টা কোনো সাড়া নেই · ' || h.request_no,
                                   h.recipient_name || ' · ' || private.em426_dhaka(h.sent_at), '/app/zonal/requests?id=' || h.request_id,
                                   'om_reminder', case when i = array_length(v_hours, 1) then 'high' else 'normal' end);
        end loop;
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('em426-om-reminders', '17 * * * *', $c$select public.om_reminders_run()$c$);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. Hub-wise report (aggregates only, Dhaka dates, caller's scope)
-- ---------------------------------------------------------------------
create or replace function public.em_hub_report(p_from date, p_to date, p_zone uuid default null, p_hub uuid default null, p_position uuid default null)
returns table (hub_id uuid, hub_name text, zone_id uuid, position_id uuid, position_name text,
               manpower_requests integer, manpower_needed integer, manpower_pending integer, open_vacancies integer,
               hr_requests integer, hr_pending integer, handoffs integer, om_open integer, om_overdue integer, om_returned integer,
               confirmed_ids integer, joins integer, exits integer, inactive_now integer, active_now integer,
               available_candidates integer, referrals integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_start timestamptz; v_end timestamptz; v_max integer;
begin
  if auth.uid() is null or not private.has_permission_anywhere('hr.request.view') then
    raise exception 'No permission — অনুমতি নেই' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 366 then
    raise exception 'Choose a date range up to one year — এক বছরের মধ্যে তারিখ বাছুন' using errcode = '22023';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Dhaka';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Dhaka';
  v_max := (select x[array_upper(x, 1)] from (select private.em426_reminder_hours() x) q);
  return query
  with hubs as (
    select h.id, h.name, h.zone_id from public.hubs h
     where h.archived_at is null and (p_zone is null or h.zone_id = p_zone) and (p_hub is null or h.id = p_hub)
       and private.has_permission('hr.request.view', h.zone_id, h.id)),
  mr as (
    select m.hub_id, m.position_id,
           count(*) filter (where m.created_at >= v_start and m.created_at < v_end and m.status <> 'draft')::integer n,
           coalesce(sum(m.needed) filter (where m.created_at >= v_start and m.created_at < v_end and m.status <> 'draft'), 0)::integer needed,
           count(*) filter (where m.status = 'submitted')::integer pending,
           coalesce(sum(greatest(m.needed - (select count(*) from public.manpower_pool p where p.assigned_request_id = m.id and p.joined_on is not null), 0))
                    filter (where m.status in ('submitted', 'approved')), 0)::integer vac
      from public.manpower_requests m join hubs on hubs.id = m.hub_id group by 1, 2),
  hr as (
    select r.hub_id, e.position_id,
           count(*) filter (where r.created_at >= v_start and r.created_at < v_end)::integer n,
           count(*) filter (where r.status in ('submitted', 'processing'))::integer pending
      from public.hr_requests r join hubs on hubs.id = r.hub_id left join public.employees e on e.id = r.employee_id
     where r.kind in ('id_create', 'id_active', 'id_inactive', 'id_transfer', 'custom') group by 1, 2),
  om as (
    select x.hub_id, e.position_id,
           count(*) filter (where x.sent_at >= v_start and x.sent_at < v_end)::integer handed,
           count(*) filter (where x.state = 'with_om')::integer open_n,
           count(*) filter (where x.state = 'with_om' and now() - x.last_action_at >= make_interval(hours => v_max))::integer overdue,
           count(*) filter (where x.state = 'returned')::integer returned,
           count(*) filter (where x.state = 'completed' and x.completed_at >= v_start and x.completed_at < v_end)::integer confirmed
      from public.hr_request_handoffs x join hubs on hubs.id = x.hub_id
      join public.hr_requests r on r.id = x.request_id left join public.employees e on e.id = r.employee_id group by 1, 2),
  st as (
    select e.hub_id, e.position_id,
           count(*) filter (where s.to_status = 'active' and (s.from_status is null or s.from_status = 'applicant'))::integer joins,
           count(*) filter (where s.to_status in ('resigned', 'terminated'))::integer exits
      from public.employee_status_history s join public.employees e on e.id = s.employee_id join hubs on hubs.id = e.hub_id
     where s.effective_date between p_from and p_to group by 1, 2),
  now_ as (
    select e.hub_id, e.position_id, count(*) filter (where e.status = 'active')::integer act, count(*) filter (where e.status = 'inactive')::integer inact
      from public.employees e join hubs on hubs.id = e.hub_id where e.archived_at is null group by 1, 2),
  cand as (
    select hubs.id hub_id, coalesce(p.position_id, rp.position_id) position_id, count(*)::integer n
      from public.referral_prospects rp
      join public.employees re on re.id = rp.referrer_id
      join hubs on hubs.id = coalesce(rp.target_hub_id, re.hub_id)
      left join public.manpower_pool p on p.prospect_id = rp.id and p.state <> 'withdrawn'
     where rp.archived_at is null and rp.status in ('available', 'contacted') and (p.id is null or p.state = 'available') group by 1, 2),
  refs as (
    select hubs.id hub_id, rp.position_id, count(*)::integer n
      from public.referral_prospects rp join public.employees re on re.id = rp.referrer_id
      join hubs on hubs.id = coalesce(rp.target_hub_id, re.hub_id)
     where rp.archived_at is null and rp.created_at >= v_start and rp.created_at < v_end group by 1, 2),
  keys as (
    select hub_id, position_id from mr union select hub_id, position_id from hr union select hub_id, position_id from om
    union select hub_id, position_id from st union select hub_id, position_id from now_ union select hub_id, position_id from cand
    union select hub_id, position_id from refs)
  select hubs.id, hubs.name, hubs.zone_id, k.position_id, coalesce(po.name_bn, po.name, 'পদ ছাড়া'),
         coalesce(mr.n, 0), coalesce(mr.needed, 0), coalesce(mr.pending, 0), coalesce(mr.vac, 0),
         coalesce(hr.n, 0), coalesce(hr.pending, 0), coalesce(om.handed, 0), coalesce(om.open_n, 0), coalesce(om.overdue, 0), coalesce(om.returned, 0),
         coalesce(om.confirmed, 0), coalesce(st.joins, 0), coalesce(st.exits, 0), coalesce(now_.inact, 0), coalesce(now_.act, 0),
         coalesce(cand.n, 0), coalesce(refs.n, 0)
    from keys k join hubs on hubs.id = k.hub_id
    left join public.positions po on po.id = k.position_id
    left join mr on mr.hub_id = k.hub_id and mr.position_id is not distinct from k.position_id
    left join hr on hr.hub_id = k.hub_id and hr.position_id is not distinct from k.position_id
    left join om on om.hub_id = k.hub_id and om.position_id is not distinct from k.position_id
    left join st on st.hub_id = k.hub_id and st.position_id is not distinct from k.position_id
    left join now_ on now_.hub_id = k.hub_id and now_.position_id is not distinct from k.position_id
    left join cand on cand.hub_id = k.hub_id and cand.position_id is not distinct from k.position_id
    left join refs on refs.hub_id = k.hub_id and refs.position_id is not distinct from k.position_id
   where p_position is null or k.position_id = p_position
   order by hubs.name, coalesce(po.sort_order, 999);
end $$;

-- ---------------------------------------------------------------------
-- grants
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.ref_my_person_add(text, text, uuid)', 'public.ref_my_people()', 'public.ref_people_scope(uuid, text)',
    'public.mp_new_id_prefill(uuid)', 'public.mp_start_new_id(uuid, uuid)', 'public.mp_vacancies(uuid, uuid)',
    'public.mp_replacement_draft(uuid, text)', 'public.mp_draft_submit(uuid, integer, text)', 'public.mp_draft_cancel(uuid, text)',
    'public.om_handoff(uuid, text, text, timestamptz, text, text, uuid, text)', 'public.om_follow_up(uuid, text, text)',
    'public.om_return(uuid, text)', 'public.om_complete(uuid, text, text, text, timestamptz)', 'public.om_cancel(uuid, text)',
    'public.om_record_joining(uuid, date)', 'public.om_tracking(uuid, uuid, text)', 'public.om_reminders_run()',
    'public.em_hub_report(date, date, uuid, uuid, uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function private.em426_dhaka(timestamptz), private.em426_norm_mobile(text) from public, anon;
