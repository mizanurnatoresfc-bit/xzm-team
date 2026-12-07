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

## Credentials — never shared, never in git

- The pilot login subflow reads `${PILOT_PASSWORD}` from the environment.
- `PILOT_PASSWORD` is **not** `DEMO_PASSWORD`. They are different secrets for
  different account sets; a rotation or leak of one must not reach the other.
- The pilot password value never appears in this folder, in the PR, in CI logs, or
  in chat. Operator-managed: set as an env var on the machine that runs Maestro, or
  as a GitHub secret if the flow is ever wired into a workflow in a later PR.

## Files

| File | Role | Account email | Writes |
|---|---|---|---|
| `pilot_sorter_start.yaml` | Sorter | `pilot-sorter@pilot.xzmteam.invalid` | `sorting_dispatch_start` RPC (one call) |
| `pilot_loader_view.yaml` | Loader | `pilot-loader@pilot.xzmteam.invalid` | none — view-only |
| `subflows/login.yaml` | shared login (pilot-only) | — | nothing |
| `config.yaml` | explicit flow list | — | — |

## Sample-load precondition

The Sorter flow needs one row in staging `public.sorting_handovers` for today:
`center_id`=Pilot sorting center, `route_id`=PILOT-SR1, `hub_id`=PILOT-HUB,
`direction=sorting_to_hub`, `status=sent`,
`work_date = (now() AT TIME ZONE 'Asia/Dhaka')::date`, `parcel_count=12`, `bag_count=2`.

Seeded by operator approval, outside this PR. Without it the Sorter card shows
"আজ পাঠানোর মতো লোড নেই" and the Sorter flow fails loud on `assertVisible: গাড়ি ছাড়ুন`.

## Loader view-only — the rule and its two layers

**The rule**: a Loader can see own sorting duty, today's load, and the trip status,
but cannot start the vehicle. Only Sorter and Supervisor dispatch.

**Current main enforcement**: NOT enforced in either layer.

- Backend `public.sorting_dispatch_start` → `s.role in ('loader','sorter','supervisor')`
  — accepts a Loader's dispatch call.
- Frontend `web/src/pages/sorting/MySortingRoutes.tsx` → renders the button on any
  role with `loads > 0 && !trip_id`.

**Required fix** (separate PR, held pending approval — NOT in this PR):

- Backend: migration that rewrites `sorting_dispatch_start` with
  `s.role in ('sorter','supervisor')`; sorter/supervisor unchanged; Loader call
  returns SQLSTATE `42501`.
- Frontend: `MySortingRoutes.tsx` renders the button only when
  `r.my_role !== 'loader'`.
- SQL regression test: pilot Loader → `sorting_dispatch_start` → expect `42501`;
  pilot Sorter → same → expect success.

**Why `pilot_loader_view.yaml` currently fails**: until the fix above lands,
`assertNotVisible: "গাড়ি ছাড়ুন"` fires on scenario (1) (Sorter hasn't dispatched
yet) because the button renders for the Loader too. **This is intentional.** The
test's job is to fail until the rule is enforced; loosening the assertion to make
Maestro green would hide the bug. Fix the app; then the flow passes without
touching this file.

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
