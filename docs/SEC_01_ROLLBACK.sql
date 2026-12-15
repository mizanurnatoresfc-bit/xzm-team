-- SEC-01 rollback: puts the access of the first-attempt menu objects back to what production had on
-- 13 Dec 2026 (read from pg_class.relacl / pg_proc.proacl before the change). No row is touched.
-- Run only if something turns out to need the old access. Safe where the objects do not exist.
-- One statement, so it is applied whole or not at all.
do $sec01_rollback$
begin
  if to_regclass('public.v_user_sidebar') is not null then
    execute 'alter view public.v_user_sidebar reset (security_invoker)';
    execute 'grant all on table public.v_user_sidebar to authenticated';
  end if;
  if to_regprocedure('public.is_menu_admin()') is not null then
    execute 'alter function public.is_menu_admin() reset search_path';
    execute 'grant execute on function public.is_menu_admin() to public, authenticated';
  end if;
  if to_regprocedure('public.log_position_menu_change()') is not null then
    execute 'alter function public.log_position_menu_change() reset search_path';
    execute 'grant execute on function public.log_position_menu_change() to public, authenticated';
  end if;
end
$sec01_rollback$;
