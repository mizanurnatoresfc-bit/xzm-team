-- সীমার বেশি খরচের অনুমোদন — bring the dormant over-limit approval back to life (Easy Approval Centre follow-up).
--
-- What already exists and is kept as it is (20261115002420_cash_payments_refs_approvals_requests.sql):
--   * public.da_approval_rules (who may spend how much without approval, per person / position / hub / zone)
--   * public.da_expenses.approval_status / approved_by / approved_at / approval_note
--   * private.da_self_limit, private.da_approvers (holders of da.sheet.approve for the zone/hub)
--   * trigger da_expenses_after_insert: an expense above the writer's limit becomes 'pending' and the approvers are told
-- What 20261123000100_cleanup_unused.sql dropped because no page called them (definitions kept in private.dropped_objects_backup):
--   public.da_approval_rule_save, public.da_expense_approve, public.da_pending_approvals
-- Without them a limit cannot be set and a pending expense can never be decided. This brings the three back under the same
-- names and argument lists, with these tightenings:
--   * only an expense that is still 'pending' can be decided (no second decision, no flipping an approved one)
--   * nobody decides their own expense
--   * a limit cannot be negative; the rule's scope must be one the caller may configure
--   * every decision is written to the sheet's event log (da_event) and the row audit trigger, and the writer is told
-- Notification links now open pages that exist: /app/approvals (approvers) and the sheet (the writer).
-- Permissions are unchanged: deciding needs da.sheet.approve (the existing approver right), setting limits da.settings.configure.
-- No table, column, policy or data change. Rollback: docs/EXPENSE_OVER_LIMIT_ROLLBACK.sql.

-- ---------------------------------------------------------------------------------------------------------------
-- The limit rules
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.da_approval_rule_save(p_self_limit numeric, p_user uuid default null, p_position uuid default null,
  p_zone uuid default null, p_hub uuid default null, p_breakdown_required boolean default true, p_note text default null,
  p_status text default 'active', p_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, private, pg_temp as $$
declare v_id uuid; old public.da_approval_rules; v_zone uuid := p_zone;
begin
  if p_hub is not null then
    select h.zone_id into v_zone from public.hubs h where h.id = p_hub;
    if v_zone is null then raise exception 'হাব পাওয়া যায়নি।' using errcode = 'P0002'; end if;
    if p_zone is not null and p_zone <> v_zone then raise exception 'হাবটি এই জোনের নয়।' using errcode = '22023'; end if;
  end if;
  if not private.has_permission('da.settings.configure', v_zone, p_hub) then raise exception 'অনুমতি নেই।' using errcode = '42501'; end if;
  if p_self_limit is null or p_self_limit < 0 then raise exception 'সীমা শূন্য বা তার বেশি হতে হবে।' using errcode = '22023'; end if;
  if p_status not in ('active', 'inactive') then raise exception 'অবস্থা active বা inactive।' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.da_approval_rules (zone_id, hub_id, user_id, position_id, self_limit, transport_breakdown_required, note, status)
    values (v_zone, p_hub, p_user, p_position, p_self_limit, coalesce(p_breakdown_required, true), nullif(trim(p_note), ''), p_status)
    returning id into v_id;
  else
    select * into old from public.da_approval_rules where id = p_id for update;
    if old.id is null then raise exception 'নিয়মটি পাওয়া যায়নি।' using errcode = 'P0002'; end if;
    if not private.has_permission('da.settings.configure', old.zone_id, old.hub_id) then raise exception 'অনুমতি নেই।' using errcode = '42501'; end if;
    update public.da_approval_rules set self_limit = p_self_limit, user_id = p_user, position_id = p_position, zone_id = v_zone, hub_id = p_hub,
      transport_breakdown_required = coalesce(p_breakdown_required, true), note = nullif(trim(p_note), ''), status = p_status,
      updated_at = now(), updated_by = auth.uid()
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Deciding a pending expense
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.da_expense_approve(p_expense uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public, private, pg_temp as $$
declare x public.da_expenses;
begin
  select * into x from public.da_expenses where id = p_expense and removed_at is null for update;
  if x.id is null then raise exception 'খরচ পাওয়া যায়নি।' using errcode = 'P0002'; end if;
  if not private.has_permission('da.sheet.approve', x.zone_id, x.hub_id) then raise exception 'অনুমতি নেই।' using errcode = '42501'; end if;
  if x.approval_status <> 'pending' then raise exception 'এই খরচের সিদ্ধান্ত আগেই হয়ে গেছে।' using errcode = '22023'; end if;
  if x.created_by = auth.uid() then raise exception 'নিজের লেখা খরচ নিজে অনুমোদন করা যায় না।' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'অনুমোদন না ফেরত — বলুন।' using errcode = '22023'; end if;
  if not p_approve and nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'ফেরতের কারণ লিখুন।' using errcode = '22023'; end if;
  update public.da_expenses set approval_status = case when p_approve then 'approved' else 'rejected' end,
         approved_by = auth.uid(), approved_at = now(), approval_note = nullif(trim(p_note), '')
   where id = x.id;
  perform private.da_event(x.session_id, 'note', 'সীমার বেশি খরচ ' || case when p_approve then 'অনুমোদিত' else 'ফেরত' end || ': '
    || x.expense_name || ' ৳' || x.amount::text || coalesce(' · ' || nullif(trim(p_note), ''), ''), false);
  perform private.notify(x.created_by, case when p_approve then 'খরচ অনুমোদিত' else 'খরচ ফেরত' end,
    x.expense_name || ' ৳' || x.amount::text || coalesce(' · ' || nullif(trim(p_note), ''), ''),
    '/app/accounts/daily/' || x.session_id::text, 'da_expense_approval');
end $$;

-- What waits for the caller's decision (only the hubs where they hold da.sheet.approve)
create or replace function public.da_pending_approvals(p_zone uuid default null, p_hub uuid default null)
returns jsonb language sql stable security definer set search_path = public, private, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'session_id', x.session_id, 'date', s.account_date, 'hub_id', x.hub_id, 'hub', h.name,
      'name', x.expense_name, 'category', x.category, 'amount', x.amount, 'by', x.created_by,
      'by_name', coalesce(pe.full_name, pr.full_name), 'by_code', pe.employee_code::text, 'employee', x.employee_name,
      'limit', private.da_self_limit(x.created_by, x.zone_id, x.hub_id),
      'reference', x.reference_name, 'remarks', x.remarks, 'bill', x.attachment_path is not null,
      'attachment_path', x.attachment_path, 'claim_file', x.claim_file, 'voucher', x.voucher_no,
      'breakdown', x.transport_breakdown, 'created_at', x.created_at, 'mine', x.created_by = auth.uid())
    order by s.account_date desc, x.no), '[]'::jsonb)
  from public.da_expenses x
  join public.da_sessions s on s.id = x.session_id
  join public.hubs h on h.id = x.hub_id
  left join public.profiles pr on pr.id = x.created_by
  left join public.employees pe on pe.profile_id = x.created_by and pe.archived_at is null
  where x.removed_at is null and x.approval_status = 'pending'
    and (p_zone is null or x.zone_id = p_zone) and (p_hub is null or x.hub_id = p_hub)
    and private.has_permission('da.sheet.approve', x.zone_id, x.hub_id)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- The trigger keeps its rule; only the approvers' link now opens the approval centre (the old /accounts/approvals is gone)
-- ---------------------------------------------------------------------------------------------------------------
create or replace function private.da_expense_after_insert() returns trigger
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare v_limit numeric; v_ref public.da_reference_people; v_u uuid;
begin
  v_limit := private.da_self_limit(coalesce(new.created_by, auth.uid()), new.zone_id, new.hub_id);
  if new.amount > v_limit then
    update public.da_expenses set approval_status = 'pending' where id = new.id;
    for v_u in select * from private.da_approvers(new.zone_id, new.hub_id) loop
      perform private.notify(v_u, 'খরচ অ্যাপ্রুভাল দরকার', new.expense_name || ' · ৳' || new.amount::text || ' (সীমা ৳' || v_limit::text || ')', '/app/approvals', 'da_expense_approval');
    end loop;
  end if;
  if new.reference_person_id is not null then
    select * into v_ref from public.da_reference_people where id = new.reference_person_id;
    if v_ref.profile_id is not null then
      perform private.notify(v_ref.profile_id, 'আপনার রেফারেন্সে খরচ', new.expense_name || ' · ৳' || new.amount::text || ' · ' || coalesce(new.remarks,''), '/accounts/referenced', 'da_expense_reference');
    end if;
  end if;
  return new;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.da_approval_rule_save(numeric, uuid, uuid, uuid, uuid, boolean, text, text, uuid)',
    'public.da_expense_approve(uuid, boolean, text)',
    'public.da_pending_approvals(uuid, uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
