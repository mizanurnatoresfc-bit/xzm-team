-- খরচ ফেরতের নোটিফিকেশন (Easy Approval Centre follow-up to #425).
-- When a manager turns down (returns) a staff expense claim, the person who put it up is told — in the app's
-- notifications and, through the existing push-send path (20261117000200_phone_push.sql), on their phone.
-- Taking a claim in already notifies (da_claim_add); returning did not.
--
-- Only change: one private.notify call at the end of public.da_claim_reject. The checks, the update, the
-- signature and the grants are exactly as in 20261113002400_expense_claims.sql. No table, column or data changes.
-- The link opens the worker's own "আমার জমা" list on /app/approvals, which shows the reason and the resubmit button.
-- Rollback: docs/CLAIM_RETURN_NOTIFY_ROLLBACK.sql (the previous function body).

create or replace function public.da_claim_reject(p_claim uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.da_expense_claims;
begin
  select * into c from public.da_expense_claims where id = p_claim for update;
  if c.id is null then raise exception 'Claim not found.' using errcode = 'P0002'; end if;
  if not private.has_permission('da.sheet.create', c.zone_id, c.hub_id) then
    raise exception 'Not authorised to deal with the claims of this hub.' using errcode = '42501';
  end if;
  if c.status <> 'submitted' then raise exception 'This claim has already been dealt with.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Write why it is turned down.' using errcode = '22023'; end if;
  update public.da_expense_claims set status = 'rejected', review_note = trim(p_note),
         reviewed_by = auth.uid(), reviewed_at = now() where id = p_claim;
  -- tell the person who put it up (private.notify skips a missing profile and the caller themselves)
  perform private.notify(e.profile_id, 'খরচ ফেরত',
    c.expense_name || ' ৳' || c.amount::text || ' · কারণ: ' || trim(p_note) || ' — ঠিক করে আবার জমা দিন।',
    '/app/approvals?tab=mine', 'da_expense_request')
    from public.employees e where e.id = c.employee_id and e.profile_id is not null;
end $$;

revoke all on function public.da_claim_reject(uuid, text) from public, anon;
grant execute on function public.da_claim_reject(uuid, text) to authenticated;
