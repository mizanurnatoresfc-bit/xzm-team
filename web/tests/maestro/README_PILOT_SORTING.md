# PR #349 Android proof — Pilot Sorter / Loader (isolated)

Two scoped Maestro flows that prove the PR #349 UI (`MySortingRoutes` card at
`/app/fleet/mine`) works inside the Android staging APK, without touching any DEMO-HUB role.

## Files

| File | Role tested | Account | Reads | Writes |
|---|---|---|---|---|
| `07_pilot_sorter_start.yaml` | Sorter | `pilot-sorter@pilot.xzmteam.invalid` | own sorting duty card | `sorting_dispatch_start` (one RPC) |
| `08_pilot_loader_view.yaml` | Loader | `pilot-loader@pilot.xzmteam.invalid` | own sorting duty card + trip status | nothing — view only |

## Scope

- **PILOT-HUB only** — isolated hub, separate from DEMO-HUB / DEMO-HUB-2 / DEMO-HUB-3.
- **Sorter + Loader only** — the two Android-relevant roles for PR #349.
- Driver / Hub Manager / Helper steps happen server-side via Web; Android does not exercise them
  (mobile scope decision 2026-11-29: parcel entry stays off-mobile).
- Never reuses a DEMO account. Never writes outside the PILOT scope.

## Sample load precondition

The sorter flow needs one row in `public.sorting_handovers` on staging for today, matching:

```
center_id    = Pilot sorting center
route_id     = PILOT-SR1
hub_id       = PILOT-HUB
direction    = sorting_to_hub
status       = sent
work_date    = (now() AT TIME ZONE 'Asia/Dhaka')::date
parcel_count = 12
bag_count    = 2
```

Seeded by operator approval, outside this Maestro file. Without it the card shows
"আজ পাঠানোর মতো লোড নেই" and the `গাড়ি ছাড়ুন` button never renders — the flow
fails loudly on the `assertVisible: "(গাড়ি ছাড়ুন|...)"` step rather than silently.

## How to run (NOT auto-triggered)

This PR deliberately does NOT carry the `release-candidate` label and does NOT modify
any workflow file, so none of the shared-staging CI jobs
(`android-staging-apk`, `release-tests` Android E2E) fire from merging this PR.

Manual local run once the APK is in hand:

```
ANDROID_SERIAL=<emulator>  EMAIL=<pilot-sorter@…>  DEMO_PASSWORD=<staging secret> \
  maestro test web/tests/maestro/07_pilot_sorter_start.yaml
ANDROID_SERIAL=<emulator>  EMAIL=<pilot-loader@…>  DEMO_PASSWORD=<staging secret> \
  maestro test web/tests/maestro/08_pilot_loader_view.yaml
```

## What the flow asserts (per step)

### 07 Pilot Sorter — start
1. Login as Pilot Sorter on the staging APK (via `subflows/login.yaml`).
2. Open the "More" menu → "আমার সর্টিং ডিউটি". Screenshot `pilot-sorter-01-duty-card`.
3. Assert the card shows "Pilot sorting center", the "১২ পার্সেল · ২ ব্যাগ" load line,
   and the "গাড়ি ছাড়ুন" button. Screenshot `pilot-sorter-02-ready-to-dispatch`.
4. Tap "গাড়ি ছাড়ুন" → wait for the badge "ছেড়েছে HH:MM". Screenshot
   `pilot-sorter-03-departed`.
5. Assert no error banner is visible.

### 08 Pilot Loader — view
1. Login as Pilot Loader on the staging APK.
2. Open the "More" menu → "আমার সর্টিং ডিউটি". Screenshot `pilot-loader-01-duty-card`.
3. Assert the card shows "Pilot sorting center" and does NOT show the
   "গাড়ি ছাড়ুন" button (loader is a view-only role on this card).
4. Wait for the trip-status badge "ট্রিপ শেষ" (full chain complete) or
   "ছেড়েছে" (intermediate). Screenshot `pilot-loader-02-trip-status`.
5. Assert no error banner.

## What this proof does NOT cover

- Does NOT exercise Driver arrive, Hub Manager receive, or Helper end-trip on Android —
  those happen server-side / on Web.
- Does NOT retest generic DEMO-HUB roles — those are covered by `01..06_*.yaml`.
- Does NOT run the Zonal Manager flow — unrelated to PR #349.
