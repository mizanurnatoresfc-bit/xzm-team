-- XZM-TEAM Phase 2 — menu SECURITY DEFINER hardening candidate
-- REVIEWED, NOT APPLIED.
-- Apply only after checking any external/legacy client dependency and running Staging regression tests.

begin;

-- Boolean helper: keep authenticated use, remove anonymous invocation, and pin search_path.
alter function public.is_menu_admin() set search_path = '';
revoke execute on function public.is_menu_admin() from public, anon;
grant execute on function public.is_menu_admin() to authenticated;

-- Trigger-only audit function: the only current attachment is trg_pma_log on
-- public.position_menu_access. Trigger execution does not require app callers to have EXECUTE.
alter function public.log_position_menu_change() set search_path = '';
revoke execute on function public.log_position_menu_change() from public, anon, authenticated;

-- Intentionally public branding endpoint is unchanged:
-- public.branding() already uses an empty search_path and returns only system_settings rows
-- with is_public = true.

commit;
