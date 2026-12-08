# DEMO Pilot — separate pilot hub: seed, acceptance, cleanup (DEMO-PILOT-01)

Test data only. **No migration, no new module, no new role, no frontend change.** The shared DEMO accounts (1@…5@),
real staff and their roles, DEMO-HUB and the Release Gate are not touched: everything sits in its own zone and hub.

| File | What it does |
|---|---|
| `seed.sql` | Builds the pilot. Re-runnable: fixed ids (`md5('xzm-demo-pilot/<key>')`), so a second run adds nothing. |
| `acceptance.sql` | Runs the three flows as the pilot logins through the existing RPCs and RLS, plus isolation both ways (25 checks). Raises if any check fails. |
| `cleanup.sql` | Removes only the pilot's rows (dry run with `xzm.pilot_dry = 'on'`). |
| `test-local.sh` | Local proof on a throwaway database (see below). |

## What the seed builds

- Zone **PILOT-DEMO** and hub **PILOT-HUB** (own GPS 24.41, 88.99), inside the oldest organization.
- 8 pilot logins `pilot-<k>@pilot.xzmteam.invalid` with staff records 990701–990708, all scoped to PILOT-HUB:
  manager (`hub_manager`, or `manager` where that is the hub role), rider1 and rider2 (`rider`), and driver, helper, sorter
  and loader (`staff`; their duty comes from the vehicle crew and sorting staff tables, not from a role).
- `pilot-loader-perm` (990708, "Pilot Loader (trip start)") is a second Loader on the same duty who may start the
  trip. That needs the existing `sorting.parcel.create` permission in the route's zone, which no role carries on its
  own, so this login also holds `zonal_manager` at the pilot zone only. `pilot-loader` keeps `staff` alone and is
  view-only. On staging a login added after the others takes their password (the stored hash is copied).
- **Rider:** route PILOT-R1 is given to rider1. The pilot manager opens today's khata, and their part starts with one line
  for rider2. Rider1 can then send and take back lines (`da_rider_submit` / `da_rider_withdraw`), and the manager sees them
  on `da_sheet`.
- **Driver/Helper:** truck PILOT-V1 at PILOT-HUB, with the driver and the helper each assigned separately. Each one sees
  it in `fleet_mine`.
- **Sorter/Loader:** sorting center PILOT-SC with the sorter and the loader on duty, and sorting route PILOT-SR1 to
  PILOT-HUB (PILOT-V1 and its driver). Today's sample load is 12 parcels in 2 bags, sent to PILOT-HUB. The flow is: the
  sorter starts the dispatch, the driver arrives, the pilot manager receives the load (GPS within 150 m), and the helper
  finishes the trip.

The khata and the sample load are **per day**: run the seed on the day of the test. If the hub's `da.start_time` has
not come yet, the seed reports `khata: not opened: …` and the rest is still built.

## Guards

Set exactly one target before running:

- `set xzm.pilot_env = 'local'` runs only on a database not named `postgres` (a throwaway local one).
- `set xzm.pilot_env = 'staging'` runs only on a database named `postgres` that has `DEMO-HUB`, which is staging.
- Production has no DEMO-HUB, so it fails both checks. Nothing set means the script refuses.

Cleanup builds the set to delete from the pilot zone and the 8 pilot logins. It follows every foreign key, in every
schema, and also includes the pilot logins' own notifications, which have no foreign key. It **stops and changes
nothing** if that set would reach any of these:

- a zone, hub, login, profile or staff record that is not the pilot's (for example a real person moved into PILOT-HUB);
- a shared table (organizations, roles, permissions, role_permissions, positions, departments, system_settings);
- a non-pilot row that points at pilot data through an `ON DELETE SET NULL` key.

The hub registers carry "never delete" and append-only guards. Cleanup disables only those guard triggers
(`prevent_delete`, `append_only`, `da_append_only`, `wf_append_only`, `audit_immutable`, `hub_register_write_guard`),
only on the tables in the pilot set, and enables them again before it ends, all in one transaction. It does not use
`session_replication_role`: on Supabase the `postgres` role may not set it (checked on staging, 2026-12-07). Foreign
keys stay on, so cleanup deletes children first and retries a table that a key still blocks. Afterwards it scans every uuid column for a pilot id that is still there. Only the append-only `audit_logs`
is expected to keep any: its history rows naming the pilot logins as actors.

## Local proof

```bash
PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres bash scripts/demo-pilot/test-local.sh
# or, faster, from a database that already has every migration + supabase/tests/00_helpers.sql:
BASE_DB=xzm_pilot_base bash scripts/demo-pilot/test-local.sh
```

The script runs these steps in order:

1. Adds other hubs' data first: the Zone A/B test fixture, plus a khata, a rider line, a sorting load and a vehicle at
   Hub A1.
2. Takes a fingerprint (an md5 of all rows) of every table in public, private, auth and storage.
3. Checks the guards: no target refused, and `staging` on a local database refused.
4. Runs the seed twice. The second run must change **0 tables**.
5. Runs the 21 acceptance checks.
6. Runs cleanup as a dry run, then for real. Every table must equal the pre-seed fingerprint except `audit_logs`, and
   the other hubs' rows must be unchanged.
7. Seeds again after cleanup.
8. Moves a real Hub A1 person into PILOT-HUB. Cleanup must refuse and change 0 tables, and after the person is moved
   back, cleanup must work.

Log of the run: `docs/project-control/test-logs/DEMO-PILOT-01_local_2026-12-07.txt`.

## Staging — needs OWNER APPROVAL (not run)

```sql
-- SQL editor / psql on the staging project only
set xzm.pilot_env = 'staging';
-- optional, so the pilot logins can sign in:  set xzm.pilot_password = '<owner-chosen>';
\i scripts/demo-pilot/seed.sql
\i scripts/demo-pilot/acceptance.sql      -- keeps the flow's rows (they are pilot rows)
set xzm.pilot_dry = 'on';  \i scripts/demo-pilot/cleanup.sql   -- read the list
reset xzm.pilot_dry;       \i scripts/demo-pilot/cleanup.sql   -- when the pilot is over
```

Check these before the first staging run:

- **No clash:** no staging rows already use employee codes 990701–990708, or the codes PILOT-DEMO, PILOT-HUB, PILOT-R1,
  PILOT-V1, PILOT-SC or PILOT-SR1.
- **Signing in:** the seed writes `auth.users` directly, so on real Supabase Auth it also fills the columns GoTrue
  reads: `instance_id`, `created_at`/`updated_at`, the token columns (`''`) and the `email` identity. Without them,
  sign-in and the Auth admin API both answer "not found" (see `login-verify/README.md`). Do not create new users in the
  dashboard: the seed uses fixed ids.
- **Positions:** each pilot gets an existing hub position if there is one (`hub_manager`, `rider`, `staff`, or
  `DEMO-…`); none is created. Without one, the staff lists show none of them.
- **Cleanup on Supabase:** runs as `postgres`. It does not need `session_replication_role`.
- **Sorter / loader in the app:** they need the migration `20261207000100_sorting_my_routes.sql` (a read-only list of
  their own routes). Without it, the app shows them no sorting duty.
