# HK-A02 — Staging-only SQL (copy-paste fallback)

**STAGING ONLY: `mbpjvqeizwjjsvnbjerb` (xzm-team-staging). Never run these on Production `ndgnhvbpmtxrpplgsslz`.**

Use this if the Supabase connector's confirmation question cannot be answered from the session.

1. Supabase Dashboard → project **xzm-team-staging** → SQL Editor.
2. Run the four files **in order**, one at a time: `1_…STAGING.sql`, `2_…`, `3_…`, `4_…`.
   File 1 differs from the repository file only on lines 36 and 86 (`public.` → `private.`), which keeps the #226 wrappers working on Staging.
   Files 2–4 are byte-for-byte copies of the repository migrations.
3. If a file fails, stop and send the error. Rollback: `docs/HK_A02_ROLLBACK.sql` (file 4) and `docs/HUB_REGISTERS_ROLLBACK.sql` (files 1–3).
4. Tell Claude "Staging applied". Claude then runs the read-only checks and the DEMO Hub end-to-end test (`docs/HK_A02_STAGING_RELEASE.md` → "Verify after applying").
