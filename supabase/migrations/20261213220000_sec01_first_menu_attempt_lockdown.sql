-- SEC-01: close the security-advisor findings on the first-attempt menu objects.
--
-- Production carries a few objects from the first position-menu attempt that never came through this
-- repository (DECISION_LOG D-: the menu lives in role_dashboards.menu; the first attempt was to be dropped):
--   public.v_user_sidebar              a SECURITY DEFINER view any signed-in user can read: every active
--                                      employee's user id, position and menu rows            (advisor ERROR)
--   public.is_menu_admin()             SECURITY DEFINER, callable without signing in, no search_path (WARN x2)
--   public.log_position_menu_change()  the same; a trigger function nobody needs to call        (WARN x2)
-- The web app reads none of them. Nothing is dropped and no row changes: this only takes away access that
-- nothing uses, and pins the search_path. Where the objects do not exist (staging, a fresh database) every
-- step is skipped, so the file is safe to apply anywhere and to apply twice.

do $sec01$
begin
  if to_regclass('public.v_user_sidebar') is not null then
    execute 'revoke all on table public.v_user_sidebar from public, anon, authenticated';
    -- even for a role that may read it later, the view answers with the reader's own rights
    execute 'alter view public.v_user_sidebar set (security_invoker = true)';
  end if;

  if to_regprocedure('public.is_menu_admin()') is not null then
    -- the two row policies of the first-attempt tables call it as the signed-in user, so that right stays
    execute 'revoke execute on function public.is_menu_admin() from public, anon';
    execute 'grant execute on function public.is_menu_admin() to authenticated';
    execute $q$alter function public.is_menu_admin() set search_path = ''$q$;
  end if;

  if to_regprocedure('public.log_position_menu_change()') is not null then
    -- a trigger runs its function without asking for EXECUTE, so nobody needs the right
    execute 'revoke execute on function public.log_position_menu_change() from public, anon, authenticated';
    execute $q$alter function public.log_position_menu_change() set search_path = ''$q$;
  end if;
end
$sec01$;
