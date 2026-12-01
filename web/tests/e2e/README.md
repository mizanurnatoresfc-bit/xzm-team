# Role & permission tests (staging)

Signs in as the seeded DEMO accounts on the **staging** Supabase project (`mbpjvqeizwjjsvnbjerb`) and checks which
pages each role can open, that hub pages show only the user's own hub, and that write buttons appear only for writers.
Read-only: nothing is saved or submitted. A URL pointing at production is refused.

```bash
cd web
E2E_DEMO_PASSWORD=<demo password> npm run test:roles   # staging URL + public key are the defaults; any other project is refused
ROLES=hub_mgr npm run test:roles      # one role; CHROME=/path/to/chromium for an installed browser
```

The matrix is in `matrix.mjs`: staff 4@, hub manager 3@, zonal 2@, super admin 1@, rider 5@ (all `@xzm.com`).
In CI the password comes from the `E2E_DEMO_PASSWORD` repository secret (manual run, `.github/workflows/e2e-staging.yml`).
