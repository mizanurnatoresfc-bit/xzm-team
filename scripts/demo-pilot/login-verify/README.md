# DEMO Pilot — login check through the app (local Supabase)

This checks the 7 pilot logins through the app's **own sign-in**: the Login page → the `auth-login` Edge Function →
`setSession`. For each login it checks the panel and the person's own assignment. Then it runs cleanup and tries the old
sessions again.

It runs on a local `supabase start` stack (Postgres 17, GoTrue v2.197.0, PostgREST, Edge Runtime). Every SQL step runs as
the **`postgres`** role, the same as on staging. `TARGET=staging` points `verify.mjs` at staging (the staging origin is
routed to a local build), but that run has not been done yet: staging writes still need approval.

| File | What it is |
|---|---|
| `run.sh` | All steps, in order. Log: `docs/project-control/test-logs/DEMO-PILOT-01_login_local_2026-12-07.txt` |
| `verify.mjs` | Playwright + API checks: `login`, `probe` (API reads with each kept session), `relogin` (after cleanup) |
| `local_base_fixture.sql` | **Local only.** It adds 1 organization, a stand-in `DEMO-HUB` and staging's 3 hub positions. The seed's guard needs DEMO-HUB on a database named `postgres`. |

The password is read from a private file and is never printed. Sessions are kept in a private folder outside the
repository. The log is checked for both: the password appears 0 times and JWTs appear 0 times.

## Round 1 (seed / cleanup at `447fef3`): 5/7, and only with a workaround

- **Sign-in failed for all 7 (0/7).** The seed wrote `auth.users` rows without the columns GoTrue reads:
  - a NULL `instance_id` gave "Invalid login credentials", and the admin API `updateUserById` gave 404;
  - NULL token columns, and then a NULL `created_at`, each gave a 500 scan error.
- **Sorter and loader could not see their duty in the app.** RLS hides the center, route and load from a `staff` login,
  and the app had no link or Start button for them.
- **Cleanup as `postgres` was refused:** `SET session_replication_role` is not allowed. This is the same on staging,
  checked read-only.

## Round 2 (this branch): 7/7

| Pilot | Panel | Own assignment | Result |
|---|---|---|---|
| manager | Hub Manager dashboard, only PILOT-HUB | today's khata open; all 6 others in the staff list | **PASS** |
| rider1 | Staff panel (rider) | Pilot route 1, "send → Pilot Hub Manager" | **PASS** |
| rider2 | Staff panel (rider) | own line ৳100 / 1 delivery on My accounts | **PASS** |
| driver | Staff panel | My vehicle: Pilot truck as driver, helper named | **PASS** |
| helper | Staff panel | My vehicle: Pilot truck as helper, driver named | **PASS** |
| sorter | Staff panel → "My sorting duty — Pilot sorting center" | route PILOT-SR1, today's 12 parcels / 2 bags; **starts the trip with the app's button** | **PASS** |
| loader | Staff panel → "My sorting duty" | route PILOT-SR1 and the trip the sorter started | **PASS** |

What changed:

- **`seed.sql`:**
  - On real Supabase Auth it fills the GoTrue columns and adds the email identity. The local shim has no
    `auth.identities`, so it is unchanged there.
  - It gives each pilot an existing hub position. None is created.
- **`cleanup.sql`:**
  - It no longer uses `session_replication_role`. It disables only the guard triggers on the pilot set's own tables,
    and enables them again in the same transaction. The run checks this: 0 guard triggers are still disabled afterwards.
  - Foreign keys stay on: it deletes children first and retries.
- **`acceptance.sql`:** +4 checks for the new function (25 on the shim database).
- **Migration `20261207000100_sorting_my_routes.sql`:** a read-only list of the caller's own sorting routes. It uses the
  same on-duty rule as `sorting_dispatch_start`. Driver, rider and manager get `[]`, and anon gets 401.
- **Web:**
  - The Staff panel shows "My sorting duty" only when that list is not empty.
  - `/app/fleet/mine` shows today's load and a "গাড়ি ছাড়ুন" (Start) button.
  - When the migration is missing, both stay hidden.

Also run in round 2:

- **`test-local.sh` (shim database):**
  - The second seed run changes 0 tables.
  - Acceptance passes 25/25.
  - After cleanup, only the append-only `audit_logs` differs.
  - Cleanup refuses when a real person is in the pilot hub.
  - Log: `DEMO-PILOT-01_local_2026-12-07_v2.txt`.
- **In `run.sh`:** acceptance passes 23/23 on local Supabase, and cleanup as `postgres` runs after the acceptance flows.

### After cleanup (old sessions)

- API reads with the old access tokens: 57 of 77 returned pilot data before cleanup, and **0** after (200 empty, or
  403).
- The refresh token gives `400 refresh_token_not_found`. Password sign-in gives 401.
- A browser reload still shows the login's own name, taken from the session the browser holds, with "no role" and
  "no vehicle". Nothing comes from the server. The old access token is still accepted until it expires, but it reaches
  no pilot data.

### Side note

`supabase start` cannot apply the repository's migrations as they are. Four versions are used twice: 20261122001300,
20261122001400, 20261127030000 and 20261130120000. The local copy renumbered the second file of each pair to +1, which
keeps the same order.
