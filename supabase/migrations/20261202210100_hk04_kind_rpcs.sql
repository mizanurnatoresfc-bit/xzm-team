-- =====================================================================
-- HK-04 PR-UI-01 — the public RPCs that know about kind.
--   * `hk4_save_kind(hub, date, kind, parcels, merchants, note, employee, revision)` — the new kind-aware save,
--     one call per side; a rider submits pickup and return separately. Both sides keep the same rules
--     (0 is a number, empty is not; a parcel needs a merchant; merchants ≤ parcels).
--   * `hk4_save(hub, date, pp, pm, rp, rm, note, employee, revision)` — the legacy nine-arg shim, kept so the
--     current one-card UI keeps working while PR-UI-01 PR-2 (the two-card UI) rolls out. It just calls the
--     kind-aware save twice. Will be dropped in a follow-up after the UI switch.
--   * `hk4_my`, `hk4_day`, `hk4_range`, `hk4_months`, `hk4_overview` — carry per-kind blocks ALONGSIDE the
--     legacy combined block, so both the old and new UI can read the same RPC.
--   * `hk4_decide(entry, revision, approve, reason)` — unchanged in signature; it already operates on one
--     entry id, which is now one kind-row, so it approves / sends back that side alone.
-- =====================================================================

create or replace function public.hk4_save_kind(
  p_hub uuid, p_date date, p_kind text, p_parcels integer, p_merchants integer,
  p_note text default null, p_employee uuid default null, p_revision integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me public.employees := private.wf_me(); v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today());
  v_zone uuid; v_target uuid; v_self boolean; v_note text := private.wf_clean(p_note);
  cur public.hk4_entries; v_id uuid; v_rev integer; v_emp public.employees; v_info jsonb; v_old jsonb; v_action text;
  v_pp integer := case when p_kind = 'pickup' then p_parcels   else 0 end;
  v_pm integer := case when p_kind = 'pickup' then p_merchants else 0 end;
  v_rp integer := case when p_kind = 'return' then p_parcels   else 0 end;
  v_rm integer := case when p_kind = 'return' then p_merchants else 0 end;
  v_kind_bn text := case when p_kind = 'pickup' then 'পিকআপ' else 'রিটার্ন' end;
  v_kind_en text := case when p_kind = 'pickup' then 'pickup' else 'return' end;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_kind not in ('pickup', 'return') then
    raise exception 'Kind must be pickup or return — ধরন pickup বা return হতে হবে' using errcode = '22023'; end if;
  select h.zone_id into v_zone from public.hubs h where h.id = p_hub;
  if not found then raise exception 'Hub not found — হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if p_parcels is null then
    raise exception 'Write the % parcels (0 if none) — % পার্সেল লিখুন (না থাকলে ০)', v_kind_en, v_kind_bn using errcode = '22023'; end if;
  if p_merchants is null then
    raise exception 'Write the % merchants (0 if none) — % মার্চেন্ট লিখুন (না থাকলে ০)', v_kind_en, v_kind_bn using errcode = '22023'; end if;
  if least(p_parcels, p_merchants) < 0 or greatest(p_parcels, p_merchants) > 100000 then
    raise exception 'Each number is 0 to 100000 — প্রতিটি সংখ্যা ০ থেকে ১,০০,০০০ এর মধ্যে' using errcode = '22023'; end if;
  if p_merchants > p_parcels or (p_parcels = 0) <> (p_merchants = 0) then
    raise exception '%: merchants cannot be more than parcels, and parcels need a merchant — %: মার্চেন্ট পার্সেলের বেশি হতে পারে না, আবার পার্সেল থাকলে অন্তত ১ মার্চেন্ট লাগবে',
      v_kind_en, v_kind_bn using errcode = '22023'; end if;
  if v_date > v_today then raise exception 'A future date cannot be written — আগামী তারিখ লেখা যায় না' using errcode = '22023'; end if;

  v_self := p_employee is null or (me.id is not null and p_employee = me.id);
  v_target := case when v_self then me.id else p_employee end;
  if v_target is null then raise exception 'No active staff profile is linked to your login — আপনার লগইনের সাথে সক্রিয় কর্মী প্রোফাইল যুক্ত নেই' using errcode = '42501'; end if;
  select * into v_emp from public.employees where id = v_target;
  if v_self then
    if not exists (select 1 from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return'
                      and d.employee_id = v_target and d.retired_at is null and v_emp.hub_id = p_hub) then
      raise exception 'You are not assigned to this register — এই খাতায় আপনাকে দায়িত্ব দেওয়া হয়নি' using errcode = '42501'; end if;
  else
    if not private.hk4_may_review(p_hub) then
      raise exception 'You may not write for another person — অন্যের পক্ষে লেখার অনুমতি আপনার নেই' using errcode = '42501'; end if;
    if v_emp.id is null or v_emp.hub_id is distinct from p_hub or v_emp.archived_at is not null or v_emp.status <> 'active'
       or not (exists (select 1 from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return' and d.employee_id = v_target and d.retired_at is null)
               or exists (select 1 from public.hk4_entries z where z.employee_id = v_target and z.work_date = v_date and z.hub_id = p_hub)) then
      raise exception 'This person is not on the register of this hub — এই ব্যক্তি এই হাবের খাতায় নেই' using errcode = '42501'; end if;
  end if;

  v_info := private.hk4_day_info(p_hub, v_date);
  if (v_info ->> 'closed')::boolean then
    raise exception 'This day''s register is closed — only the zonal manager can open it again with a reason — দিনের খাতা বন্ধ, জোনাল ম্যানেজার কারণসহ খুললে তবেই লেখা যাবে' using errcode = '42501'; end if;
  if not private.hk4_writable(p_hub, v_date) then
    raise exception 'This day is too old to write — ask the zonal manager to open it — দিনটি অনেক পুরোনো, জোনাল ম্যানেজারকে খুলতে বলুন' using errcode = '42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended('hk4:' || v_target::text || ':' || v_date::text || ':' || p_kind, 0));
  select * into cur from public.hk4_entries where employee_id = v_target and work_date = v_date and kind = p_kind for update;
  if cur.id is not null and cur.hub_id is distinct from p_hub then
    raise exception 'This person already has an entry on that day in another hub — একই দিনে অন্য হাবে এন্ট্রি আছে' using errcode = '42501'; end if;
  if p_revision is distinct from cur.revision then
    raise exception 'This entry changed — open it again — এন্ট্রি বদলেছে, আবার খুলুন' using errcode = '40001'; end if;

  if cur.id is null then
    insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, kind,
      pickup_parcels, pickup_merchants, return_parcels, return_merchants, note,
      status, written_by, decided_by, decided_at, created_by, updated_by)
    values (p_hub, v_zone, v_target, v_date, p_kind, v_pp, v_pm, v_rp, v_rm, v_note,
      case when v_self then 'submitted' else 'approved' end, case when v_self then 'rider' else 'manager' end,
      case when v_self then null else auth.uid() end, case when v_self then null else now() end, auth.uid(), auth.uid())
    returning id into v_id;
    v_rev := 1; v_action := case when v_self then 'submitted' else 'written' end; v_old := null;
  else
    v_id := cur.id; v_rev := cur.revision + 1;
    v_old := jsonb_build_object('parcels',
      case when p_kind = 'pickup' then cur.pickup_parcels else cur.return_parcels end,
      'merchants', case when p_kind = 'pickup' then cur.pickup_merchants else cur.return_merchants end,
      'status', cur.status);
    if v_self then
      if cur.status = 'approved' then
        raise exception 'This entry is approved — ask the manager to correct it — এন্ট্রি অনুমোদিত, বদলাতে ম্যানেজারকে বলুন' using errcode = '42501'; end if;
      v_action := case when cur.status = 'returned' then 'resubmitted' else 'edited' end;
      update public.hk4_entries set pickup_parcels = v_pp, pickup_merchants = v_pm, return_parcels = v_rp, return_merchants = v_rm,
             note = v_note, status = 'submitted', revision = v_rev, return_reason = null,
             decided_by = null, decided_at = null, updated_at = now(), updated_by = auth.uid()
       where id = cur.id;
    else
      v_action := case when cur.written_by = 'manager' then 'written' else 'corrected' end;
      update public.hk4_entries set pickup_parcels = v_pp, pickup_merchants = v_pm, return_parcels = v_rp, return_merchants = v_rm,
             note = coalesce(v_note, cur.note), status = 'approved', revision = v_rev, return_reason = null,
             corrected_by_manager = cur.written_by = 'rider', decided_by = auth.uid(), decided_at = now(), updated_at = now(), updated_by = auth.uid()
       where id = cur.id;
    end if;
  end if;
  insert into public.hk4_entry_log (entry_id, revision, action, from_vals, to_vals, note, by_user)
  values (v_id, v_rev, v_action, v_old,
    jsonb_build_object('parcels', p_parcels, 'merchants', p_merchants, 'kind', p_kind,
                       'status', case when v_self then 'submitted' else 'approved' end), v_note, auth.uid());
  if not v_self then
    perform private.notify(v_emp.profile_id,
      case when cur.id is null then 'ম্যানেজার আপনার ' || v_kind_bn || ' সংখ্যা লিখেছেন' else 'ম্যানেজার আপনার ' || v_kind_bn || ' সংখ্যা সংশোধন করেছেন' end,
      to_char(v_date, 'DD-MM-YYYY'), '/app/hub-registers/pickup-return', 'workforce');
  end if;
  return (select private.hk4_entry_kind_json(x) from public.hk4_entries x where x.id = v_id);
end $$;

-- ---------------------------------------------------------------------
-- Legacy nine-arg shim. Writes pickup and return separately using the kind-aware save; returns the
-- combined row shape the old UI already knows about.
-- ---------------------------------------------------------------------
create or replace function public.hk4_save(
  p_hub uuid, p_date date, p_pickup_parcels integer, p_pickup_merchants integer, p_return_parcels integer, p_return_merchants integer,
  p_note text default null, p_employee uuid default null, p_revision integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_target uuid; me public.employees := private.wf_me(); v_date date := coalesce(p_date, private.wf_today()); v_cur_rev integer;
begin
  v_target := coalesce(p_employee, me.id);
  -- the old UI sent one revision for the whole day; map it onto EACH twin's current revision by reading it live
  select revision into v_cur_rev from public.hk4_entries where employee_id = v_target and work_date = v_date and kind = 'pickup';
  perform public.hk4_save_kind(p_hub, p_date, 'pickup', p_pickup_parcels, p_pickup_merchants, p_note, p_employee,
    case when p_revision is null then null else v_cur_rev end);
  select revision into v_cur_rev from public.hk4_entries where employee_id = v_target and work_date = v_date and kind = 'return';
  perform public.hk4_save_kind(p_hub, p_date, 'return', p_return_parcels, p_return_merchants, p_note, p_employee,
    case when p_revision is null then null else v_cur_rev end);
  return private.hk4_entry_combined_json(v_target, v_date, p_hub);
end $$;

-- ---------------------------------------------------------------------
-- The rider panel: both twins + per-side can_write/why, plus the legacy combined entry.
-- ---------------------------------------------------------------------
create or replace function public.hk4_my(p_hub uuid, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.employees := private.wf_me(); v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today());
  v_assigned boolean := false; v_info jsonb; xp public.hk4_entries; xr public.hk4_entries;
  v_can_p boolean := false; v_can_r boolean := false; v_why_p text := 'ok'; v_why_r text := 'ok';
  v_month jsonb; v_recent jsonb; v_closed boolean; v_writable boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) then
    raise exception 'Hub not found — হাব পাওয়া যায়নি' using errcode = 'P0002'; end if;
  if v_date > v_today then raise exception 'A future date — আগামী তারিখ' using errcode = '22023'; end if;
  if e.id is not null then
    v_assigned := exists (select 1 from public.wf_register_duty d where d.hub_id = p_hub and d.register_kind = 'pickup_return'
                            and d.employee_id = e.id and d.retired_at is null and e.hub_id = p_hub);
  end if;
  if not v_assigned then
    return jsonb_build_object('assigned', false, 'date', v_date, 'today', v_today,
      'employee', case when e.id is not null then jsonb_build_object('id', e.id, 'name', e.full_name) end);
  end if;
  v_info := private.hk4_day_info(p_hub, v_date);
  v_closed := (v_info ->> 'closed')::boolean;
  v_writable := private.hk4_writable(p_hub, v_date);
  select * into xp from public.hk4_entries where employee_id = e.id and work_date = v_date and kind = 'pickup';
  select * into xr from public.hk4_entries where employee_id = e.id and work_date = v_date and kind = 'return';
  -- per-side can_write/why: closed/too old applies to both; approved/corrected/manager_wrote is per side
  if v_closed then v_why_p := 'closed'; v_why_r := 'closed';
  elsif not v_writable then v_why_p := 'too_old'; v_why_r := 'too_old';
  else
    if xp.id is not null and xp.status = 'approved' then
      v_why_p := case when xp.written_by = 'manager' then 'manager_wrote' when xp.corrected_by_manager then 'corrected' else 'approved' end;
    else v_can_p := true; end if;
    if xr.id is not null and xr.status = 'approved' then
      v_why_r := case when xr.written_by = 'manager' then 'manager_wrote' when xr.corrected_by_manager then 'corrected' else 'approved' end;
    else v_can_r := true; end if;
  end if;
  select jsonb_build_object('days', count(distinct work_date),
           'pickup_parcels',   coalesce(sum(pickup_parcels)   filter (where kind = 'pickup'), 0),
           'pickup_merchants', coalesce(sum(pickup_merchants) filter (where kind = 'pickup'), 0),
           'return_parcels',   coalesce(sum(return_parcels)   filter (where kind = 'return'), 0),
           'return_merchants', coalesce(sum(return_merchants) filter (where kind = 'return'), 0))
    into v_month from public.hk4_entries m
   where m.employee_id = e.id and m.status = 'approved'
     and m.work_date >= date_trunc('month', v_date::timestamp)::date and m.work_date <= v_date;
  select coalesce(jsonb_agg(private.hk4_entry_kind_json(r) order by r.work_date desc, r.kind), '[]'::jsonb) into v_recent
    from (select * from public.hk4_entries q where q.employee_id = e.id and q.hub_id = p_hub
            order by q.work_date desc, q.kind limit 14) r;
  return jsonb_build_object(
    'assigned', true, 'date', v_date, 'today', v_today,
    'employee', jsonb_build_object('id', e.id, 'name', e.full_name, 'code', e.employee_code::text),
    'hub', jsonb_build_object('id', p_hub, 'name', private.hub_name(p_hub)),
    'day', v_info, 'on_leave', private.wf_leave_on(e.id, v_date) is not null,
    -- new per-kind shape: each side carries its own entry + can_write + why
    'pickup', jsonb_build_object('entry', case when xp.id is not null then private.hk4_entry_kind_json(xp) end,
                                  'can_write', v_can_p, 'why', v_why_p),
    'return', jsonb_build_object('entry', case when xr.id is not null then private.hk4_entry_kind_json(xr) end,
                                  'can_write', v_can_r, 'why', v_why_r),
    -- legacy combined shape (kept so the old one-card UI still works until PR-2 ships)
    'entry', private.hk4_entry_combined_json(e.id, v_date, p_hub),
    'can_write', v_can_p or v_can_r,
    'why', case when v_closed then 'closed' when not v_writable then 'too_old'
                when not v_can_p and not v_can_r then coalesce(v_why_p, v_why_r) else 'ok' end,
    'month', v_month, 'recent', v_recent);
end $$;

-- ---------------------------------------------------------------------
-- The manager's day: people list carries BOTH twin entries per person + the legacy combined entry.
-- ---------------------------------------------------------------------
create or replace function public.hk4_day(p_hub uuid, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.wf_today(); v_date date := coalesce(p_date, private.wf_today()); s jsonb; v_people jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_view(p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501'; end if;
  if v_date > v_today then raise exception 'A future date — আগামী তারিখ' using errcode = '22023'; end if;
  s := private.hk4_summary(p_hub, v_date, true);
  -- per-person people list: we walk the union of assigned + has-either-twin and attach pickup / return separately
  with ids as (
    select employee_id from private.hk4_assigned(p_hub, v_date)
    union
    select employee_id from public.hk4_entries where hub_id = p_hub and work_date = v_date)
  select coalesce(jsonb_agg(jsonb_build_object(
      'employee_id', e.id, 'name', e.full_name, 'code', e.employee_code::text,
      'position', (select coalesce(nullif(po.name_bn, ''), po.name) from public.positions po where po.id = e.position_id),
      'is_backup', coalesce(a.is_backup, false), 'assigned', a.employee_id is not null,
      'on_leave', private.wf_leave_on(e.id, v_date) is not null,
      'is_self', e.profile_id is not null and e.profile_id = auth.uid(),
      -- new per-kind shape
      'pickup', case when xp.id is null then null else jsonb_build_object(
        'id', xp.id, 'status', xp.status, 'revision', xp.revision,
        'parcels', xp.pickup_parcels, 'merchants', xp.pickup_merchants,
        'written_by', xp.written_by, 'corrected_by_manager', xp.corrected_by_manager,
        'note', xp.note, 'return_reason', xp.return_reason,
        'submitted_at', xp.created_at, 'updated_at', xp.updated_at,
        'decided_by', (select pr.full_name from public.profiles pr where pr.id = xp.decided_by),
        'decided_at', xp.decided_at) end,
      'return', case when xr.id is null then null else jsonb_build_object(
        'id', xr.id, 'status', xr.status, 'revision', xr.revision,
        'parcels', xr.return_parcels, 'merchants', xr.return_merchants,
        'written_by', xr.written_by, 'corrected_by_manager', xr.corrected_by_manager,
        'note', xr.note, 'return_reason', xr.return_reason,
        'submitted_at', xr.created_at, 'updated_at', xr.updated_at,
        'decided_by', (select pr.full_name from public.profiles pr where pr.id = xr.decided_by),
        'decided_at', xr.decided_at) end,
      -- legacy combined shape for the old UI
      'entry', private.hk4_entry_combined_json(e.id, v_date, p_hub))
      order by e.full_name, e.id), '[]'::jsonb)
    into v_people
    from ids
    join public.employees e on e.id = ids.employee_id
    left join private.hk4_assigned(p_hub, v_date) a on a.employee_id = ids.employee_id
    left join public.hk4_entries xp on xp.employee_id = ids.employee_id and xp.work_date = v_date and xp.hub_id = p_hub and xp.kind = 'pickup'
    left join public.hk4_entries xr on xr.employee_id = ids.employee_id and xr.work_date = v_date and xr.hub_id = p_hub and xr.kind = 'return';
  return jsonb_build_object(
    'hub', jsonb_build_object('id', p_hub, 'name', private.hub_name(p_hub), 'zone_id', private.hub_zone(p_hub)),
    'date', v_date, 'today', v_today,
    'day', s -> 'day', 'state', s ->> 'state',
    'counts', s -> 'counts', 'names', s -> 'names', 'totals', s -> 'totals',
    'pickup', s -> 'pickup', 'return', s -> 'return',
    'writable', private.hk4_writable(p_hub, v_date),
    'can', jsonb_build_object('review', private.hk4_may_review(p_hub), 'zonal', private.hk4_zonal(p_hub)),
    'people', v_people);
end $$;

-- ---------------------------------------------------------------------
-- The month list: per-kind totals (approved rows only). Combined kept too.
-- ---------------------------------------------------------------------
create or replace function public.hk4_months(p_hub uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_view(p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(m order by m ->> 'month' desc) from (
    select jsonb_build_object('month', date_trunc('month', x.work_date::timestamp)::date,
      'days', count(distinct x.work_date) filter (where x.status = 'approved'),
      'waiting', count(*) filter (where x.status <> 'approved'),
      'pickup_parcels',   coalesce(sum(x.pickup_parcels)   filter (where x.status = 'approved' and x.kind = 'pickup'), 0),
      'pickup_merchants', coalesce(sum(x.pickup_merchants) filter (where x.status = 'approved' and x.kind = 'pickup'), 0),
      'return_parcels',   coalesce(sum(x.return_parcels)   filter (where x.status = 'approved' and x.kind = 'return'), 0),
      'return_merchants', coalesce(sum(x.return_merchants) filter (where x.status = 'approved' and x.kind = 'return'), 0),
      'pickup', jsonb_build_object(
        'days',     count(distinct x.work_date) filter (where x.status = 'approved' and x.kind = 'pickup'),
        'waiting',  count(*) filter (where x.status <> 'approved' and x.kind = 'pickup'),
        'parcels',  coalesce(sum(x.pickup_parcels)   filter (where x.status = 'approved' and x.kind = 'pickup'), 0),
        'merchants',coalesce(sum(x.pickup_merchants) filter (where x.status = 'approved' and x.kind = 'pickup'), 0)),
      'return', jsonb_build_object(
        'days',     count(distinct x.work_date) filter (where x.status = 'approved' and x.kind = 'return'),
        'waiting',  count(*) filter (where x.status <> 'approved' and x.kind = 'return'),
        'parcels',  coalesce(sum(x.return_parcels)   filter (where x.status = 'approved' and x.kind = 'return'), 0),
        'merchants',coalesce(sum(x.return_merchants) filter (where x.status = 'approved' and x.kind = 'return'), 0))) as m
      from public.hk4_entries x where x.hub_id = p_hub group by date_trunc('month', x.work_date::timestamp)) q), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- The main register over a span: per-kind totals and per-kind per-staff aggregates.
-- ---------------------------------------------------------------------
create or replace function public.hk4_range(p_hub uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.wf_today(); v_to date := least(p_to, private.wf_today()); v_days jsonb; v_staff jsonb; v_tot jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first — আগে লগইন করুন' using errcode = '42501'; end if;
  if p_hub is null or not exists (select 1 from public.hubs where id = p_hub) or not private.hk4_may_view(p_hub) then
    raise exception 'You may not view this register — এই খাতা দেখার অনুমতি নেই' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Choose the dates — তারিখ বাছুন' using errcode = '22023'; end if;
  if v_to - p_from > 62 then raise exception 'At most two months at a time — একবারে সর্বোচ্চ দুই মাস' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'state', s ->> 'state', 'closed', (s -> 'day' ->> 'closed')::boolean,
            'counts', s -> 'counts', 'totals', s -> 'totals',
            'pickup', s -> 'pickup', 'return', s -> 'return') order by d.day), '[]'::jsonb)
    into v_days
    from (select g::date as day from generate_series(p_from, v_to, interval '1 day') g) d
    cross join lateral (select private.hk4_summary(p_hub, d.day, false) as s) q;
  -- per-staff aggregates: each staff shows pickup days/numbers and return days/numbers separately
  select coalesce(jsonb_agg(jsonb_build_object(
      'employee_id', t.employee_id, 'name', t.name, 'code', t.code,
      'days', t.days_any, 'waiting', t.waiting_any, 'returned', t.returned_any,
      'pickup_parcels',   t.pp, 'pickup_merchants', t.pm,
      'return_parcels',   t.rp, 'return_merchants', t.rm,
      'pickup', jsonb_build_object('days', t.pdays, 'waiting', t.pwait, 'returned', t.preturned, 'parcels', t.pp, 'merchants', t.pm),
      'return', jsonb_build_object('days', t.rdays, 'waiting', t.rwait, 'returned', t.rreturned, 'parcels', t.rp, 'merchants', t.rm))
      order by t.name, t.employee_id), '[]'::jsonb)
    into v_staff
    from (select e.id as employee_id, e.full_name as name, e.employee_code::text as code,
             count(distinct x.work_date) filter (where x.status = 'approved') as days_any,
             count(*) filter (where x.status = 'submitted') as waiting_any,
             count(*) filter (where x.status = 'returned') as returned_any,
             count(distinct x.work_date) filter (where x.status = 'approved' and x.kind = 'pickup') as pdays,
             count(*)                    filter (where x.status = 'submitted' and x.kind = 'pickup') as pwait,
             count(*)                    filter (where x.status = 'returned' and x.kind = 'pickup') as preturned,
             count(distinct x.work_date) filter (where x.status = 'approved' and x.kind = 'return') as rdays,
             count(*)                    filter (where x.status = 'submitted' and x.kind = 'return') as rwait,
             count(*)                    filter (where x.status = 'returned' and x.kind = 'return') as rreturned,
             coalesce(sum(x.pickup_parcels)   filter (where x.status = 'approved' and x.kind = 'pickup'), 0) as pp,
             coalesce(sum(x.pickup_merchants) filter (where x.status = 'approved' and x.kind = 'pickup'), 0) as pm,
             coalesce(sum(x.return_parcels)   filter (where x.status = 'approved' and x.kind = 'return'), 0) as rp,
             coalesce(sum(x.return_merchants) filter (where x.status = 'approved' and x.kind = 'return'), 0) as rm
        from public.hk4_entries x join public.employees e on e.id = x.employee_id
       where x.hub_id = p_hub and x.work_date between p_from and v_to
       group by e.id, e.full_name, e.employee_code) t;
  select jsonb_build_object(
    'pickup_parcels',   coalesce(sum(x.pickup_parcels)   filter (where x.kind = 'pickup'), 0),
    'pickup_merchants', coalesce(sum(x.pickup_merchants) filter (where x.kind = 'pickup'), 0),
    'return_parcels',   coalesce(sum(x.return_parcels)   filter (where x.kind = 'return'), 0),
    'return_merchants', coalesce(sum(x.return_merchants) filter (where x.kind = 'return'), 0),
    'entries', count(*), 'days', count(distinct x.work_date),
    'pickup', jsonb_build_object(
      'entries', count(*) filter (where x.kind = 'pickup'),
      'days',    count(distinct x.work_date) filter (where x.kind = 'pickup'),
      'parcels', coalesce(sum(x.pickup_parcels)   filter (where x.kind = 'pickup'), 0),
      'merchants', coalesce(sum(x.pickup_merchants) filter (where x.kind = 'pickup'), 0)),
    'return', jsonb_build_object(
      'entries', count(*) filter (where x.kind = 'return'),
      'days',    count(distinct x.work_date) filter (where x.kind = 'return'),
      'parcels', coalesce(sum(x.return_parcels)   filter (where x.kind = 'return'), 0),
      'merchants', coalesce(sum(x.return_merchants) filter (where x.kind = 'return'), 0)))
    into v_tot from public.hk4_entries x where x.hub_id = p_hub and x.status = 'approved' and x.work_date between p_from and v_to;
  return jsonb_build_object('hub_id', p_hub, 'from', p_from, 'to', v_to, 'today', v_today,
    'days', v_days, 'staff', v_staff, 'totals', v_tot);
end $$;

-- hk4_overview reuses hk4_summary which now carries per-kind blocks; no code change needed, just re-grant.

-- ---------------------------------------------------------------------
-- Grants: the new public function joins its siblings.
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname as ns from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.proname like 'hk4\_%' loop
    if f.ns = 'public' then
      execute format('revoke all on function %s from public, anon', f.sig);
      execute format('grant execute on function %s to authenticated', f.sig);
    else
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
