-- =====================================================================
-- HK-04 PR-UI-01 — fix the legacy nine-arg hk4_save shim so a stale revision is still refused.
--
-- Bug: the first shim replaced the caller's p_revision with the pickup twin's current revision before
-- calling hk4_save_kind. That made the optimistic-concurrency check `p_revision is distinct from
-- cur.revision` always pass, so a caller sending a stale revision (what the old test checks with
-- `hk4_save(..., null, null, 7)` where the row is at revision 1) no longer got SQLSTATE 40001.
--
-- Fix: pass the caller's p_revision straight to the pickup save. If it mismatches, 40001 fires there
-- and the whole call is rolled back (no return twin is touched). After pickup succeeds, pass null to
-- the return save — the one-card legacy UI only carried one revision and the pickup check already
-- caught staleness; a return side whose revision diverged (someone used the new per-kind API) is
-- opportunistically overwritten, which is the best the legacy caller can hope for and never worse
-- than its single-row predecessor.
-- =====================================================================

create or replace function public.hk4_save(
  p_hub uuid, p_date date, p_pickup_parcels integer, p_pickup_merchants integer, p_return_parcels integer, p_return_merchants integer,
  p_note text default null, p_employee uuid default null, p_revision integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_target uuid; me public.employees := private.wf_me(); v_date date := coalesce(p_date, private.wf_today());
begin
  v_target := coalesce(p_employee, me.id);
  -- the caller's revision goes to the pickup save, exactly as the legacy single-row semantic expects;
  -- stale → 40001 here, nothing else happens.
  perform public.hk4_save_kind(p_hub, p_date, 'pickup', p_pickup_parcels, p_pickup_merchants, p_note, p_employee, p_revision);
  -- the return twin's revision diverged only if someone used the new per-kind API; the legacy caller
  -- has no way to know, so pass null and let the return save overwrite opportunistically.
  perform public.hk4_save_kind(p_hub, p_date, 'return', p_return_parcels, p_return_merchants, p_note, p_employee, null);
  return private.hk4_entry_combined_json(v_target, v_date, p_hub);
end $$;
