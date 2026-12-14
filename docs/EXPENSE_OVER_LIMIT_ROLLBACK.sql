-- Rollback for 20261214170000_expense_over_limit_approval.sql: back to the state after 20261123000100_cleanup_unused.sql.
-- Decisions already made stay on the expense rows (approval_status/approved_by/approval_note) and in the event log.
-- Any expense still 'pending' stays pending (as before this release). Rules already saved stay in da_approval_rules.
drop function if exists public.da_approval_rule_save(numeric, uuid, uuid, uuid, uuid, boolean, text, text, uuid);
drop function if exists public.da_expense_approve(uuid, boolean, text);
drop function if exists public.da_pending_approvals(uuid, uuid);

create or replace function private.da_expense_after_insert() returns trigger
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare v_limit numeric; v_ref public.da_reference_people; v_u uuid;
begin
  v_limit := private.da_self_limit(coalesce(new.created_by, auth.uid()), new.zone_id, new.hub_id);
  if new.amount > v_limit then
    update public.da_expenses set approval_status = 'pending' where id = new.id;
    for v_u in select * from private.da_approvers(new.zone_id, new.hub_id) loop
      perform private.notify(v_u, 'খরচ অ্যাপ্রুভাল দরকার', new.expense_name || ' · ৳' || new.amount::text || ' (সীমা ৳' || v_limit::text || ')', '/accounts/approvals', 'da_expense_approval');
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
