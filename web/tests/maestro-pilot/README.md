# PR #349 Android proof — isolated Pilot Sorter / Loader workspace

Two scoped Maestro flows that prove the PR #349 UI (`MySortingRoutes` card at
`/app/fleet/mine`) works inside the Android staging APK, without touching any DEMO-HUB
role.

## Isolation

- This folder is a **separate Maestro workspace** from `../maestro/` (the default
  DEMO workspace). The flows here are NEVER picked up by a `maestro test ../maestro/`
  run — the pilot `config.yaml` lists its flows explicitly, no `*` glob, no sharing.
- To run the pilot flows you must invoke them explicitly:
  `maestro test web/tests/maestro-pilot/`
- The release-tests GitHub workflow does **not** auto-invoke this folder. Its Android
  job runs `scripts/release-tests/android-e2e.sh` against `../maestro/` only.
- CI runs this folder only through its own workflow, `.github/workflows/android-pilot-maestro.yml`
  ("Android pilot Maestro", script `scripts/release-tests/android-pilot-e2e.sh`). It is started by
  hand, is not part of the Release Gate, signs in pilot accounts only and never reads a DEMO secret.

## Credentials — never shared, never in git

- The pilot login subflow reads `${PILOT_PASSWORD}` from the environment.
- `PILOT_PASSWORD` is **not** `DEMO_PASSWORD`. They are different secrets for
  different account sets; a rotation or leak of one must not reach the other.
- The pilot password value never appears in this folder, in the PR, in CI logs, or
  in chat. Operator-managed: set as an env var on the machine that runs Maestro, or
  as the GitHub repository secret `PILOT_PASSWORD` for the "Android pilot Maestro" workflow
  (the workflow stops before the emulator starts when the secret is missing, and scrubs the
  value from all evidence).

## Files

| File | Role | Account email | Writes |
|---|---|---|---|
| `pilot_loader_perm_dispatch.yaml` | Loader WITH correct-zone `sorting.parcel.create` | `pilot-loader-perm@pilot.xzmteam.invalid` (P2 seeding) | `sorting_dispatch_start` RPC (one call) |
| `pilot_sorter_start.yaml` | Sorter | `pilot-sorter@pilot.xzmteam.invalid` | `sorting_dispatch_start` RPC — idempotent (returns existing trip after loader-perm dispatch) |
| `pilot_loader_view.yaml` | Loader without permission | `pilot-loader@pilot.xzmteam.invalid` | none — view-only |
| `subflows/login.yaml` | shared login (pilot-only) | — | nothing |
| `config.yaml` | explicit flow list + required ordering | — | — |

**Why the Loader-with-wrong-zone-permission case has no Maestro flow**: its
UI outcome is identical to the no-permission case (button absent, status
visible), so the no-permission flow already covers that shape. The wrong-zone
denial is uniquely proven at the backend by PR #351's SQL regression test
(scenarios 1 & 2 both expect `42501` and `can_dispatch = false`).

## Sample-load precondition

The Sorter flow needs one row in staging `public.sorting_handovers` for today:
`center_id`=Pilot sorting center, `route_id`=PILOT-SR1, `hub_id`=PILOT-HUB,
`direction=sorting_to_hub`, `status=sent`,
`work_date = (now() AT TIME ZONE 'Asia/Dhaka')::date`, `parcel_count=12`, `bag_count=2`.

Seeded by operator approval, outside this PR. Without it the Sorter card shows
"আজ পাঠানোর মতো লোড নেই" and the Sorter flow fails loud on `assertVisible: গাড়ি ছাড়ুন`.

## Loader view-only — the rule and its two layers

**The rule** (unchanged by this PR; enforced by the separate loader-view-only app
fix PR):

- A Loader on sorting_staff by default only VIEWS: own duty card, today's load,
  trip status. No dispatch button.
- A user who holds the existing `sorting.parcel.create` permission at the
  route's zone (hub_manager, zonal_manager, admin, operations_manager,
  delivery_manager, pickup_manager, head_office_manager) CAN dispatch, Loader
  or not. Permission for another zone does NOT reach this route. No new
  permission is created.
- Sorter and Supervisor on sorting_staff dispatch as before, unchanged.

**Why the Pilot Loader case is cleanly view-only here**: `pilot-loader@…`
has been verified in staging to hold NO `sorting.parcel.create` in any zone, so
both branches refuse. The frontend reads the backend's `can_dispatch` boolean
(added by the app-fix migration to `sorting_my_routes`) and hides the button.
If someone later grants the Pilot Loader a zonal_manager role at the pilot
zone, the button would show and this flow would then need updating — it is
scoped to the current permission set.

**Current main enforcement (before the app-fix PR lands)**: NOT enforced in
either layer.

- Backend `public.sorting_dispatch_start` → `s.role in ('loader','sorter','supervisor')`
  accepts any Loader regardless of permission.
- Frontend `web/src/pages/sorting/MySortingRoutes.tsx` → renders the button
  purely on `loads > 0 && !trip_id`, no backend decision read.

**Why `pilot_loader_view.yaml` currently fails on main**: the
`assertNotVisible: "গাড়ি ছাড়ুন"` assertion fires in scenario (1) (Sorter
hasn't dispatched yet). **This is intentional.** Fix the app, don't loosen the
test. After the loader-view-only app fix merges and its migration is applied
to staging, this flow passes with no edit here.

## Per-step assertions

### `pilot_sorter_start.yaml` — Sorter can dispatch
1. Login (`subflows/login.yaml`, reads `PILOT_PASSWORD`).
2. Open "আরও" → "আমার সর্টিং ডিউটি". Screenshot `pilot-sorter-01-duty-card`.
3. Assert card shows "Pilot sorting center", the "১২ পার্সেল · ২ ব্যাগ" line, and
   the "গাড়ি ছাড়ুন" button. Screenshot `pilot-sorter-02-ready-to-dispatch`.
4. Tap "গাড়ি ছাড়ুন", wait for the "ছেড়েছে HH:MM" badge. Screenshot
   `pilot-sorter-03-departed`.
5. Assert no error banner.

### `pilot_loader_view.yaml` — Loader cannot dispatch
1. Login (reads `PILOT_PASSWORD`).
2. Open "আরও" → "আমার সর্টিং ডিউটি". Screenshot `pilot-loader-01-duty-card`.
3. Assert card shows "Pilot sorting center".
4. **Assert the "গাড়ি ছাড়ুন" button is NOT visible.** (Fails until the loader-view-only
   app fix lands.) Screenshot `pilot-loader-02-view-only`.
5. Assert trip status or load line is readable. Screenshot `pilot-loader-03-trip-status`.
6. Assert no error banner.

## Scope — what this proof does NOT cover

- Driver arrive / Hub Manager receive / Helper end-trip on Android (server-side / Web).
- Generic DEMO-HUB roles (covered by `../maestro/01..06_*.yaml`).
- Zonal Manager flow (unrelated to PR #349).
- Backend-side enforcement of Loader view-only (SQL regression test lives in the
  separate loader-view-only app fix PR — Maestro drives the UI, not the DB).

## How to run locally (manual, operator-side)

```
export PILOT_PASSWORD=<set-at-runtime-only>    # NEVER commit the value
export ANDROID_SERIAL=<emulator-serial>
maestro test web/tests/maestro-pilot/
```

## How to run in CI

Actions → **Android pilot Maestro** → Run workflow (input `site`: the staging site the app opens;
default is the Loader-rule preview, use `https://staging.xzmteam.com` once that change is on main).

Before a run, on staging: (1) repository secret `PILOT_PASSWORD` is set, (2) PILOT-SR1 has a
`sent` load for today (Asia/Dhaka) and no trip yet — the permitted Loader flow starts today's
trip, so a second run on the same day needs a fresh load/trip state. Evidence (screenshots, screen
recording, logcat, JUnit) is the `android-pilot-evidence` artifact; the result table is in the run summary.
