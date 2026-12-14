-- Hosted Supabase CLI 2.67.1 omits CREATE ROLE for reserved platform roles.
-- The pinned local postgres image may lack the Realtime service role.
-- Source catalog verified on 2026-12-14: all seven privilege/login flags false.
-- Only used within the isolated restore transaction; never applied to production.
DO $restore_role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'supabase_realtime_admin') THEN
    CREATE ROLE supabase_realtime_admin NOLOGIN NOSUPERUSER NOINHERIT NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
  END IF;
END
$restore_role$;
-- The original dump supplies memberships. Do not invent grants or skip failures.
