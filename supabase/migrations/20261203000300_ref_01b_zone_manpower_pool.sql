-- =====================================================================
-- REF-01b — Pre-assigned zone-wise manpower ("জোনের লোকের তালিকা"). Add-only.
--
--  Owner brief (TASK_TRACKER REF-FINAL-01 (a)): each zone's eligible manpower pool is pre-listed; a hub's
--  "লোক লাগবে" request (public.manpower_requests, mp_submit / mp_decide / mp_close) pulls ONLY from the
--  pool of the zone that owns the hub. Cross-zone picks are refused.
--
--  * public.manpower_pool          one row per person listed for a zone: an existing employee of that zone
--                                  OR a referral prospect (আমার লোক) meant for that zone. State
--                                  available -> assigned (to one approved request of a hub of the same zone)
--                                  -> available again (released) ; available -> withdrawn (final).
--                                  A person can be open (available / assigned) in at most one pool row.
--  * public.manpower_pool_events   append-only history of every add / assign / release / withdraw.
--  * RPCs (security definer, search_path = ''):
--      mp_pool_list(zone, state)            read the zone pool
--      mp_pool_add(zone, employee | prospect, position, note)
--      mp_pool_withdraw(entry, reason)
--      mp_pool_assign(request, entry, note) the hub-request fulfilment path; same zone only; row locks
--      mp_pool_release(entry, reason)       undo a wrong assignment while the request is still open
--
--  Permissions — the existing Employee Management model only (no new role, no new permission, no Auth change):
--    hr.request.view    at ZONE level (zonal_manager zone grant, hr_manager / admin / super global): read the pool.
--                       A hub-scoped holder (Manager) sees only the people assigned to his own hub.
--    hr.request.approve at ZONE level for add / withdraw; at the request's hub (zone or global grant) for
--                       assign / release — the same right mp_decide / mp_close already use.
--  Staff and Rider hold neither, so they are refused.
--
--  Not done here (by design): assigning a pooled person does not transfer the employee or create an ID —
--  those keep going through the existing hr_transfer_employee / hr_requests flows. mp_close still closes requests.
--
--  Rollback (no other object depends on these; nothing existing is changed):
--    drop function if exists public.mp_pool_list(uuid, text), public.mp_pool_add(uuid, uuid, uuid, uuid, text),
--      public.mp_pool_withdraw(uuid, text), public.mp_pool_assign(uuid, uuid, text), public.mp_pool_release(uuid, text),
--      private.mp_pool_log(uuid, text, uuid, uuid, text);
--    drop table if exists public.manpower_pool_events; drop table if exists public.manpower_pool;
--    (manpower_requests.filled values raised by mp_pool_assign stay as they are.)
-- =====================================================================

create table public.manpower_pool (
  id                 uuid primary key default gen_random_uuid(),
  zone_id            uuid not null references public.zones(id),
  employee_id        uuid references public.employees(id),
  prospect_id        uuid references public.referral_prospects(id),
  position_id        uuid references public.positions(id),
  note               text check (note is null or length(note) <= 500),
  state              text not null default 'available' check (state in ('available','assigned','withdrawn')),
  assigned_request_id uuid references public.manpower_requests(id),
  assigned_hub_id    uuid references public.hubs(id),
  assigned_at        timestamptz,
  withdrawn_at       timestamptz,
  withdraw_reason    text,
  created_at         timestamptz not null default now(), created_by uuid,
  updated_at         timestamptz not null default now(), updated_by uuid,
  constraint manpower_pool_one_person_chk check ((employee_id is null) <> (prospect_id is null)),
  constraint manpower_pool_assigned_chk check ((state = 'assigned') = (assigned_request_id is not null and assigned_hub_id is not null)),
  constraint manpower_pool_withdrawn_chk check ((state = 'withdrawn') = (withdrawn_at is not null))
);
comment on table public.manpower_pool is
  'REF-01b: the zone''s pre-listed manpower. Hub requests (manpower_requests) may only be filled from the pool of the hub''s own zone (mp_pool_assign). Written only through mp_pool_* functions.';
create index manpower_pool_zone_idx on public.manpower_pool (zone_id, state);
create index manpower_pool_employee_idx on public.manpower_pool (employee_id);
create index manpower_pool_prospect_idx on public.manpower_pool (prospect_id);
create index manpower_pool_position_idx on public.manpower_pool (position_id);
create index manpower_pool_request_idx on public.manpower_pool (assigned_request_id);
create index manpower_pool_hub_idx on public.manpower_pool (assigned_hub_id);
-- One open listing per person, across all zones.
create unique index manpower_pool_open_employee_uq on public.manpower_pool (employee_id) where state <> 'withdrawn' and employee_id is not null;
create unique index manpower_pool_open_prospect_uq on public.manpower_pool (prospect_id) where state <> 'withdrawn' and prospect_id is not null;
create trigger manpower_pool_stamp before insert or update on public.manpower_pool for each row execute function private.stamp_row();
create trigger manpower_pool_audit after insert or update or delete on public.manpower_pool for each row execute function private.audit_row('hr');
create trigger manpower_pool_no_delete before delete on public.manpower_pool for each row execute function private.prevent_delete();

create table public.manpower_pool_events (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null references public.manpower_pool(id),
  zone_id     uuid not null references public.zones(id),
  action      text not null check (action in ('added','assigned','released','withdrawn')),
  request_id  uuid references public.manpower_requests(id),
  hub_id      uuid references public.hubs(id),
  note        text,
  actor_id    uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
comment on table public.manpower_pool_events is 'REF-01b: append-only history of the zone manpower pool.';
create index manpower_pool_events_entry_idx on public.manpower_pool_events (entry_id, created_at);
create index manpower_pool_events_zone_idx on public.manpower_pool_events (zone_id, created_at desc);
create index manpower_pool_events_request_idx on public.manpower_pool_events (request_id);
create index manpower_pool_events_hub_idx on public.manpower_pool_events (hub_id);
create trigger manpower_pool_events_append_only before update or delete on public.manpower_pool_events
  for each row execute function private.append_only();

alter table public.manpower_pool enable row level security;
alter table public.manpower_pool_events enable row level security;
revoke all on public.manpower_pool, public.manpower_pool_events from public, anon, authenticated;
grant select on public.manpower_pool, public.manpower_pool_events to authenticated;

create policy manpower_pool_read on public.manpower_pool for select to authenticated
  using (private.has_permission('hr.request.view', zone_id)
         or (state = 'assigned' and private.has_permission('hr.request.view', zone_id, assigned_hub_id)));
create policy manpower_pool_events_read on public.manpower_pool_events for select to authenticated
  using (private.has_permission('hr.request.view', zone_id)
         or (hub_id is not null and private.has_permission('hr.request.view', zone_id, hub_id)));

create or replace function private.mp_pool_log(p_entry uuid, p_action text, p_request uuid, p_hub uuid, p_note text)
returns void language sql security definer set search_path = '' as $$
  insert into public.manpower_pool_events (entry_id, zone_id, action, request_id, hub_id, note)
  select p.id, p.zone_id, p_action, p_request, p_hub, nullif(trim(coalesce(p_note, '')), '')
    from public.manpower_pool p where p.id = p_entry
$$;
revoke all on function private.mp_pool_log(uuid, text, uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Read the pool of one zone.
-- ---------------------------------------------------------------------
create or replace function public.mp_pool_list(p_zone uuid, p_state text default null)
returns table (id uuid, zone_id uuid, source text, employee_id uuid, prospect_id uuid, employee_code text,
               full_name text, mobile text, position_id uuid, position_name text, current_hub_name text,
               state text, note text, assigned_request_id uuid, assigned_request_no text,
               assigned_hub_id uuid, assigned_hub_name text, assigned_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_zone_view boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_zone is null then raise exception 'Choose the zone — জোন বাছুন' using errcode = '22023'; end if;
  if p_state is not null and p_state not in ('available','assigned','withdrawn') then
    raise exception 'Unknown pool state — ভুল অবস্থা' using errcode = '22023';
  end if;
  v_zone_view := private.has_permission('hr.request.view', p_zone);
  if not v_zone_view and not exists (
       select 1 from public.hubs h where h.zone_id = p_zone and private.has_permission('hr.request.view', p_zone, h.id)) then
    raise exception 'You cannot see this zone''s manpower pool — এই জোনের লোকের তালিকা দেখার অনুমতি নেই' using errcode = '42501';
  end if;
  return query
    select p.id, p.zone_id, case when p.employee_id is not null then 'employee' else 'prospect' end,
           p.employee_id, p.prospect_id, e.employee_code::text,
           coalesce(e.full_name, rp.full_name), coalesce(e.mobile, rp.mobile),
           coalesce(p.position_id, e.position_id, rp.position_id),
           (select coalesce(po.name_bn, po.name) from public.positions po where po.id = coalesce(p.position_id, e.position_id, rp.position_id)),
           eh.name, p.state, p.note, p.assigned_request_id, mr.request_no, p.assigned_hub_id, ah.name, p.assigned_at, p.created_at
      from public.manpower_pool p
      left join public.employees e on e.id = p.employee_id
      left join public.hubs eh on eh.id = e.hub_id
      left join public.referral_prospects rp on rp.id = p.prospect_id
      left join public.manpower_requests mr on mr.id = p.assigned_request_id
      left join public.hubs ah on ah.id = p.assigned_hub_id
     where p.zone_id = p_zone
       and (p_state is null or p.state = p_state)
       and (v_zone_view or (p.state = 'assigned' and private.has_permission('hr.request.view', p.zone_id, p.assigned_hub_id)))
     order by case p.state when 'available' then 0 when 'assigned' then 1 else 2 end, p.created_at;
end $$;

-- ---------------------------------------------------------------------
-- List a person in a zone's pool (employee of that zone, or a prospect meant for it).
-- ---------------------------------------------------------------------
create or replace function public.mp_pool_add(p_zone uuid, p_employee uuid default null, p_prospect uuid default null,
                                              p_position uuid default null, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid; v_person_zone uuid; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_zone is null or not exists (select 1 from public.zones z where z.id = p_zone) then
    raise exception 'Zone not found — জোন পাওয়া যায়নি' using errcode = 'P0002';
  end if;
  if not private.has_permission('hr.request.approve', p_zone) then
    raise exception 'Only the zone''s manager can list people in its pool — শুধু এই জোনের ম্যানেজার তালিকায় লোক যোগ করতে পারেন' using errcode = '42501';
  end if;
  if (p_employee is null) = (p_prospect is null) then
    raise exception 'Choose one employee or one referred person — একজন কর্মী অথবা একজন রেফার করা লোক বাছুন' using errcode = '22023';
  end if;
  if length(coalesce(p_note, '')) > 500 then raise exception 'The note is too long — নোট খুব বড়' using errcode = '22023'; end if;
  if p_position is not null and not exists (select 1 from public.positions po where po.id = p_position) then
    raise exception 'Position not found — পদ পাওয়া যায়নি' using errcode = 'P0002';
  end if;

  if p_employee is not null then
    select e.zone_id, e.status in ('active','inactive','applicant') into v_person_zone, v_ok
      from public.employees e where e.id = p_employee and e.archived_at is null;
    if not found then raise exception 'Employee not found — কর্মী পাওয়া যায়নি' using errcode = 'P0002'; end if;
    if not v_ok then
      raise exception 'A person who left or was rejected cannot be listed — চলে যাওয়া বা বাতিল কর্মীকে তালিকায় রাখা যায় না' using errcode = '22023';
    end if;
  else
    select coalesce(private.hub_zone(rp.target_hub_id), re.zone_id), rp.status in ('available','contacted')
      into v_person_zone, v_ok
      from public.referral_prospects rp join public.employees re on re.id = rp.referrer_id
     where rp.id = p_prospect and rp.archived_at is null;
    if not found then raise exception 'Referred person not found — রেফার করা লোক পাওয়া যায়নি' using errcode = 'P0002'; end if;
    if not v_ok then
      raise exception 'This referred person already joined or is not interested — এই লোক যোগ দিয়েছেন বা আগ্রহী নন' using errcode = '22023';
    end if;
  end if;
  if v_person_zone is distinct from p_zone then
    raise exception 'This person belongs to another zone — এই লোক অন্য জোনের' using errcode = '42501';
  end if;

  begin
    insert into public.manpower_pool (zone_id, employee_id, prospect_id, position_id, note)
    values (p_zone, p_employee, p_prospect, p_position, nullif(trim(coalesce(p_note, '')), ''))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'This person is already in a manpower pool — এই লোক আগেই তালিকায় আছেন' using errcode = '23505';
  end;
  perform private.mp_pool_log(v_id, 'added', null, null, p_note);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Take an AVAILABLE person off the pool (final; list again with mp_pool_add if needed).
-- ---------------------------------------------------------------------
create or replace function public.mp_pool_withdraw(p_entry uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v public.manpower_pool;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into v from public.manpower_pool where id = p_entry for update;
  if v.id is null then raise exception 'Pool entry not found — তালিকায় এই লোক পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.request.approve', v.zone_id) then
    raise exception 'Only the zone''s manager can change its pool — শুধু এই জোনের ম্যানেজার তালিকা বদলাতে পারেন' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Write why — কেন সরানো হচ্ছে লিখুন' using errcode = '22023';
  end if;
  if v.state <> 'available' then
    raise exception 'Only an available person can be withdrawn (release the assignment first) — শুধু খালি লোককে সরানো যায়' using errcode = '55000';
  end if;
  update public.manpower_pool set state = 'withdrawn', withdrawn_at = now(), withdraw_reason = trim(p_reason) where id = v.id;
  perform private.mp_pool_log(v.id, 'withdrawn', null, null, p_reason);
end $$;

-- ---------------------------------------------------------------------
-- Fulfil a hub's approved request from the pool of the hub's OWN zone.
-- Locks the request, then the pool row (always in this order), so the same person can never be given twice.
-- ---------------------------------------------------------------------
create or replace function public.mp_pool_assign(p_request uuid, p_entry uuid, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare r public.manpower_requests; v public.manpower_pool; v_hub_zone uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select * into r from public.manpower_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found — চাহিদা পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.request.approve', r.zone_id, r.hub_id) then
    raise exception 'You cannot fill this hub''s request — এই হাবের চাহিদা পূরণের অনুমতি নেই' using errcode = '42501';
  end if;
  select * into v from public.manpower_pool where id = p_entry for update;
  if v.id is null then raise exception 'Pool entry not found — তালিকায় এই লোক পাওয়া যায়নি' using errcode = 'P0002'; end if;
  v_hub_zone := private.hub_zone(r.hub_id);
  if v.zone_id <> r.zone_id or v.zone_id is distinct from v_hub_zone then
    raise exception 'A hub can only take people from its own zone''s pool — হাব শুধু নিজের জোনের তালিকা থেকে লোক নিতে পারে' using errcode = '42501';
  end if;
  if r.status <> 'approved' then
    raise exception 'Only an approved, open request can be filled — শুধু অনুমোদিত খোলা চাহিদা পূরণ করা যায়' using errcode = '55000';
  end if;
  if v.state <> 'available' then
    raise exception 'This person is not available (already assigned or withdrawn) — এই লোক খালি নেই' using errcode = '55000';
  end if;
  if r.filled >= r.needed then
    raise exception 'This request already has all the people it needs — চাহিদা পূরণ হয়ে গেছে' using errcode = '55000';
  end if;
  if r.position_id is not null and v.position_id is not null and v.position_id <> r.position_id then
    raise exception 'This person is listed for another post — এই লোক অন্য পদের জন্য তালিকাভুক্ত' using errcode = '22023';
  end if;

  update public.manpower_pool
     set state = 'assigned', assigned_request_id = r.id, assigned_hub_id = r.hub_id, assigned_at = now()
   where id = v.id;
  update public.manpower_requests set filled = filled + 1 where id = r.id;
  perform private.mp_pool_log(v.id, 'assigned', r.id, r.hub_id, p_note);
end $$;

-- ---------------------------------------------------------------------
-- Undo an assignment (wrong person / did not join) while the request is still open.
-- ---------------------------------------------------------------------
create or replace function public.mp_pool_release(p_entry uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare r public.manpower_requests; v public.manpower_pool; v_req uuid; v_zone uuid; v_hub uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  select p.assigned_request_id, p.zone_id, p.assigned_hub_id into v_req, v_zone, v_hub from public.manpower_pool p where p.id = p_entry;
  if not found then raise exception 'Pool entry not found — তালিকায় এই লোক পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if not private.has_permission('hr.request.approve', v_zone, v_hub) then
    raise exception 'You cannot change this hub''s request — এই হাবের চাহিদা বদলানোর অনুমতি নেই' using errcode = '42501';
  end if;
  if v_req is null then raise exception 'This person is not assigned — এই লোক কোথাও দেওয়া হয়নি' using errcode = '55000'; end if;
  select * into r from public.manpower_requests where id = v_req for update;   -- same lock order as mp_pool_assign
  select * into v from public.manpower_pool where id = p_entry for update;
  if v.state <> 'assigned' or v.assigned_request_id is distinct from r.id then
    raise exception 'This person is not assigned — এই লোক কোথাও দেওয়া হয়নি' using errcode = '55000';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why — কেন ফেরত দেওয়া হচ্ছে লিখুন' using errcode = '22023'; end if;
  if r.status <> 'approved' then
    raise exception 'The request is closed; its people stay as recorded — চাহিদা বন্ধ, আর বদলানো যায় না' using errcode = '55000';
  end if;
  update public.manpower_pool
     set state = 'available', assigned_request_id = null, assigned_hub_id = null, assigned_at = null
   where id = v.id;
  update public.manpower_requests set filled = greatest(filled - 1, 0) where id = r.id;
  perform private.mp_pool_log(v.id, 'released', r.id, r.hub_id, p_reason);
end $$;

revoke all on function public.mp_pool_list(uuid, text) from public, anon;
revoke all on function public.mp_pool_add(uuid, uuid, uuid, uuid, text) from public, anon;
revoke all on function public.mp_pool_withdraw(uuid, text) from public, anon;
revoke all on function public.mp_pool_assign(uuid, uuid, text) from public, anon;
revoke all on function public.mp_pool_release(uuid, text) from public, anon;
grant execute on function public.mp_pool_list(uuid, text) to authenticated;
grant execute on function public.mp_pool_add(uuid, uuid, uuid, uuid, text) to authenticated;
grant execute on function public.mp_pool_withdraw(uuid, text) to authenticated;
grant execute on function public.mp_pool_assign(uuid, uuid, text) to authenticated;
grant execute on function public.mp_pool_release(uuid, text) to authenticated;
