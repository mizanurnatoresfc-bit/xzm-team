-- Rollback for 20261214150000_claim_return_notify.sql: puts back da_claim_reject without the notification
-- (body as in 20261113002400_expense_claims.sql). Data is untouched; notifications already sent stay.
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
end $$;
revoke all on function public.da_claim_reject(uuid, text) from public, anon;
grant execute on function public.da_claim_reject(uuid, text) to authenticated;
