-- A returned bill has at most one successor, independent of the edited values.
-- Apply before deploying the #425 UI. Existing clients/functions stay compatible.
alter table public.da_expense_claims
  add column resubmitted_as uuid references public.da_expense_claims(id),
  add constraint da_claim_resubmitted_as_key unique (resubmitted_as),
  add constraint da_claim_resubmitted_as_valid check (
    resubmitted_as is null or (resubmitted_as <> id and status = 'rejected')
  );

create function public.da_claim_resubmit(
  p_original uuid, p_expense_name text, p_category text, p_amount numeric,
  p_bill_date date, p_kind text default 'employee',
  p_attachment_path text default null, p_remarks text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.da_expense_claims;
  e public.employees;
  v_id uuid;
begin
  select * into e from public.employees where id = private.my_employee_id();
  if e.id is null then raise exception 'Only a member of staff can put up a bill.' using errcode = '42501'; end if;

  -- Restrict access before locking; a concurrent retry waits and sees the same successor.
  select * into c from public.da_expense_claims
   where id = p_original and employee_id = e.id for update;
  if c.id is null or c.hub_id is distinct from e.hub_id or c.zone_id is distinct from e.zone_id then
    raise exception 'You can resubmit only your own claim from your current hub.' using errcode = '42501';
  end if;
  if c.status <> 'rejected' then
    raise exception 'Only a returned claim may be resubmitted.' using errcode = '22023';
  end if;
  if c.resubmitted_as is not null then return c.resubmitted_as; end if;

  -- Reuse the existing validation and insert path. Preserve reference and proof
  -- fields that this correction form does not edit.
  v_id := public.da_claim_save(
    p_expense_name, p_category, p_amount, p_bill_date, p_kind,
    c.bill_no, c.reference_no, c.reference_name, c.reference_phone,
    c.reference_position, c.vehicle_id, coalesce(p_attachment_path, c.attachment_path), p_remarks
  );
  -- The employee may have moved since the first lookup. Do not move the
  -- corrected expense across hubs/ zones; a mismatch rolls back the insert.
  if not exists (
    select 1 from public.da_expense_claims
    where id = v_id and employee_id = c.employee_id and hub_id = c.hub_id and zone_id = c.zone_id
  ) then
    raise exception 'The claim hub changed. Reload and try again.' using errcode = '42501';
  end if;

  update public.da_expense_claims set resubmitted_as = v_id where id = c.id;
  return v_id;
end
$$;

revoke all on function public.da_claim_resubmit(uuid, text, text, numeric, date, text, text, text) from public, anon;
grant execute on function public.da_claim_resubmit(uuid, text, text, numeric, date, text, text, text) to authenticated;

-- Keep the existing da_my_claims return type intact for deployed clients.
create function public.da_my_claims_with_resubmission(p_days integer default 90)
returns table (id uuid, no bigint, kind text, expense_name text, category text, amount numeric,
               bill_date date, bill_no text, reference_no text, reference_name text, reference_phone text,
               reference_position text, vehicle_id uuid, attachment_path text, remarks text,
               status text, review_note text, reviewed_at timestamptz,
               account_date date, shown_date date, created_at timestamptz, resubmitted_as uuid)
language sql stable security invoker set search_path = '' as $$
  select m.*, c.resubmitted_as
  from public.da_my_claims(p_days) m
  join public.da_expense_claims c on c.id = m.id
  order by m.created_at desc
$$;
revoke all on function public.da_my_claims_with_resubmission(integer) from public, anon;
grant execute on function public.da_my_claims_with_resubmission(integer) to authenticated;

notify pgrst, 'reload schema';
