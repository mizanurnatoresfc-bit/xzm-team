# DEMO Pilot — login check through the app (local Supabase)

Checks #348's 7 pilot logins through the app's **own sign-in**: Login page → `auth-login` Edge Function → `setSession`.
For each one it checks the panel and their own assignment, then runs cleanup and tries the old sessions again.
It uses `seed.sql` and `cleanup.sql` **unchanged**, and only on a local `supabase start` stack (127.0.0.1).
Nothing touches staging or production.

| File | What it is |
|---|---|
| `run.sh` | All steps, in order. Log: `docs/project-control/test-logs/DEMO-PILOT-01_login_local_2026-12-07.txt` |
| `verify.mjs` | Playwright and API checks: `login`, `probe` (API reads with each kept session), `relogin` (after cleanup) |
| `local_base_fixture.sql` | **Local only.** One organization and a stand-in `DEMO-HUB`. The seed's guard needs one on a database named `postgres`, and only the `staging` path sets a password. These are not the real DEMO accounts. |
| `auth_row_workaround.sql` | **Local workaround, not part of the seed.** Fills in the `auth.users` columns GoTrue needs, plus an email identity. Without it, no pilot can sign in (see below). |

The password is read from a private file and is never printed. Sessions are kept in a private folder outside the
repo. The log is checked for the password and for JWTs: 0 of each.

## Result (2026-12-07, tested commit `447fef3`)

| Pilot | Signs in through the app | Panel | Own assignment | Result |
|---|---|---|---|---|
| manager | yes¹ | Hub Manager dashboard, PILOT-HUB only | today's khata open, 7 own staff | **PASS** |
| rider1 | yes¹ | Staff panel (rider) | Pilot route 1, "send → Pilot Hub Manager" | **PASS** |
| rider2 | yes¹ | Staff panel (rider) | own line ৳100 / 1 delivery on My accounts | **PASS** |
| driver | yes¹ | Staff panel | My vehicle: Pilot truck as driver, helper named | **PASS** |
| helper | yes¹ | Staff panel | My vehicle: Pilot truck as helper, driver named | **PASS** |
| sorter | yes¹ | Staff panel | **not visible**: no menu link, no sorting center or today's load, `/app/sorting/*` refused | **FAIL** |
| loader | yes¹ | Staff panel | **not visible** (same as sorter) | **FAIL** |

¹ Only after `auth_row_workaround.sql`. With the seed as it is, all 7 sign-ins fail: **0/7**.

### Blockers found

1. **Sign-in, all 7.** The seed adds `auth.users` rows without the columns GoTrue (v2.197.0) reads. Tested one change at a
   time on one user:
   - `instance_id` NULL gives "Invalid login credentials". The README's fallback, Auth admin `updateUserById`, gives
     **404 user_not_found** for the same reason.
   - NULL `confirmation_token` (and the other token columns) gives a 500 scan error.
   - NULL `created_at` gives a 500 scan error.

   The password hash itself is correct (`crypt()` matched for 7 of 7).
2. **Sorter and loader.** The backend lets the on-duty sorter start the trip: `sorting_dispatch_start` checks
   `sorting_staff`, and it returns 200 with the sorter's own session. The app has no route to it for a `staff` role,
   though: the Start button is in `/app/sorting/parcels` (needs `sorting.parcel.*`), and the panel shows no link to
   `/app/fleet/mine`. After a trip is started, `/app/fleet/mine` does show them "Pilot sorting route 1 · Pilot truck",
   but only if they type that URL.
3. **Cleanup as `postgres`.** On the Supabase Postgres 17 image, `postgres` is not a superuser and may not
   `SET session_replication_role`. Cleanup stops with `permission denied`, and the whole transaction is rolled back
   (nothing changes). Locally it was then run as `supabase_admin`. Before staging, run this read-only check:
   `select has_parameter_privilege('postgres','session_replication_role','SET')`.
4. Side note: `supabase start` cannot apply the repo's migrations as they are. Four versions are used twice:
   20261122001300, 20261122001400, 20261127030000 and 20261130120000. The local copy renumbered the second file of each
   pair to +1, which keeps the same order.

### After cleanup (old sessions)

- API reads with the old access tokens: 77 reads (11 for each of the 7). Before cleanup, 57 of them returned pilot
  data. After cleanup, **0** did (200 empty, and one 403).
- Refresh token: `400 refresh_token_not_found`. Password sign-in: 401.
- A browser reload still shows the login's own name, taken from the session the browser holds, with "no role" and
  "no vehicle". Nothing comes from the server. The old access token is still accepted until it expires (JWT expiry),
  but it reaches no pilot data.
