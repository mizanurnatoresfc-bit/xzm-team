# Role & permission tests (staging)

Signs in as the seeded DEMO accounts on the **staging** Supabase project (`mbpjvqeizwjjsvnbjerb`) and checks which
pages each role can open, that hub pages show only the user's own hub, and that write buttons appear only for writers.
Read-only: nothing is saved or submitted. A URL pointing at production is refused.

```bash
cd web
E2E_DEMO_PASSWORD=<demo password> npm run test:roles   # staging URL + public key are the defaults; any other project is refused
ROLES=hub_mgr npm run test:roles      # one role; CHROME=/path/to/chromium for an installed browser
```

The matrix is in `matrix.mjs`. PR 1: staff (4@xzm.com), hub manager (3@xzm.com). Next: zonal, super admin, rider.

The browser opens `https://staging.xzmteam.com` and every request for it is answered from the local staging build: staging's
`auth-login` accepts only that origin, so a page served from `localhost` cannot sign in (it answers `403 origin`).
This runner is the `roles` module of the release test system: `docs/RELEASE_TESTING.md` (`E2E_OUT` = evidence folder).
