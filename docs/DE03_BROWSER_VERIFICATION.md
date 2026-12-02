# DE-03 — Signed-in browser verification of DE-02

Date 2026-11-30. Script: `scripts/role-demo/de03.mjs` (modelled on `hk02.mjs`). Code verified: `main` `7bd8c35` (includes DE-02, #274).

## What this is, and what it is not

A real Chromium, signed in as the real app users (Zonal Manager and a staff worker), against a **local throwaway database** that has every migration including DE-02, so the real `data_entry_*` functions and real RLS answer. It is **not** the staging DEMO Hub: signing in there needs the DEMO passwords, which neither the repo nor the session has, and `staging.xzmteam.com` cannot be reached from this container. The owner chose this local route (no password needed). Staging was verified earlier through SQL (DE-02 report, 9 of 9 steps).

Fixture (hub A1, shift clock fixed at 16:05 Dhaka): six Data Entry workers, 600 approved parcels a day for the previous 7 days, one absent (register), one on approved leave, one online self-mark that no manager approved, three pending (one of them senior rank 1 at 110%), all with the same shift rules (480 min, 60 break).

## Result: 48 of 48 checks pass; the one finding (F1) is fixed

First run (before the fix): 44 of 44 checks pass, 1 finding (F1). After the F1 fix: 48 of 48, no finding (section "Finding F1"). Run at PC (1366 px) and phone (390 px) size; English for the assertions, Bengali for the screenshots. 169 Data Entry requests, all answered without error; no script errors; no sideways scrolling on any page.

| Area | Checked in the browser | Result |
|---|---|---|
| Live Control (manager) | forecast pickups tile and the chart show 600 | pass |
| | absent worker "Absent", forecast target 0; worker on leave "Leave", forecast target 0 | pass |
| | three pending workers "Attendance pending" with forecast targets above 0 (147 / 161 / 146) | pass (this was 0 before DE-02) |
| | online self-mark worker "Present" without manager approval, with a forecast | pass |
| | the six forecast targets add up to the hub forecast, 600 | pass |
| | senior rank 1 (110%) gets 161 against 146 for an equal-capacity worker | pass |
| Targets page | hub forecast 600, equal-share figure 150, smart (rank-weighted) mode shown | pass |
| Staff own panel (pending worker) | forecast target 147 shown (not 0 or a dash); 7-day hub history 600 a day | pass |
| | "Why did I receive this target?" shows the new note ("Attendance is not confirmed yet. You are counted in the forecast plan…") and the planned minutes 480 − 60 − 0 → 420 | pass |
| Actual pickups (150 arrive) | the one confirmed worker gets all 150; pending, absent and leave workers 0; nothing unassigned; forecast targets unchanged | pass |
| Report flow (after the F1 fix) | the worker is still **pending**: no register entry, no self-mark. The panel shows "Reports due 1" and "Opening report Due now", the form pops up, the worker submits 40 entries / 3 merchants / 30 minutes in the browser; one row stored; his panel then shows an allocation of 75; Live Control shows him Present (the report is his only evidence) and "Awaiting review 1"; actual work is shared 75 / 75 between the two confirmed workers | pass |
| Bengali, phone | Live Control loads, no errors, no sideways scrolling | pass |

Screenshots are written to `web/role-demo-out/de03/` (git-ignored): `A-zonal-live-{pc,phone}-en`, `A-zonal-live-phone-bn`, `B-zonal-targets-phone-en`, `C-staff-pending-phone-en`, `D-zonal-live-actual-pc-en`, `E-staff-report-form-phone-en`, `E-staff-after-report-phone-en`, `E-zonal-live-after-report-pc-en`.

## Finding F1 — a pending worker could not reach the report from the screen (FIXED)

DE-02 made the **database** accept a due report from a worker whose attendance is still pending (the report then confirms them). The **staff panel** did not offer it: `OwnShift` in `web/src/pages/data-entry/DataEntryShift.tsx` built its list of due reports only for `hub.attendance` in `present`, `late`, `half_day`, and that list drives both the automatic popup and the "Open report / Submit" buttons.

Seen in the browser, same worker, same moment, before the fix:

| Attendance | Server `data_entry_shift_mine` | Screen |
|---|---|---|
| pending | `due_slots=[1]`, `next_slot=1` | "Opening report: Not currently due", no button, no popup |
| present (a manager marks him) | `due_slots=[1]` | "Reports due 1", "Opening report: Due now", the form pops up |

**Fix:** one filter. `pending` is added to the list (`present`, `late`, `half_day`, `pending`); absent and leave are still not offered a report (the server refuses leave). No database change, no other screen change. The manager-side "working" counts (lines 358 and 534) are left as they are: a worker who submits a report becomes present, so he is counted from then on.

**Proof, red then green, same script:** run against the old build the script reports `FINDING F1` and fails E1; run against the fixed build 48 of 48 pass with no finding. `tsc` 0 errors, node tests and the browser smoke test (PC and phone) pass.

## Limits

- Local database, not the staging DEMO Hub. A staging browser run needs the two DEMO passwords supplied by the owner (as secret environment variables, never in chat) or a temporary password the owner approves.
- The shift clock is fixed inside the database (16:05), while the browser's own clock is real, so the "Shift starts in 4 h 54 min" countdown on the timing card is a fixture artefact, not an app fault. The shift state ("Shift active") and the report prompts come from the server clock and are consistent.
- Android is the same web build loaded from `https://xzmteam.com`; the WebView itself was not exercised.
- Bengali was checked for loading, errors and layout (screenshot), not line by line.
- The screen offering the report to a worker on leave or marked absent is excluded by the list itself (they are not in it); the server refusal for leave is covered by the DE-02 database test and the staging run, not by an extra browser case.
