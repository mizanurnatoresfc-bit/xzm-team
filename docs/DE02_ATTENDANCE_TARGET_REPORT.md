# DE-02 — Attendance, Shift Timing & Target Integration (test report and release status)

Branch `claude/compact-senior-rank-settings-aet3e2`, draft PR #274. Base `main` `984bc9c` (includes #269 DE-UI-03 and #271 DE-01-F). DE-UI-04 was not touched.

## 1. Requirement-by-requirement result

| # | Requirement | Result |
|---|---|---|
| 1 | Office start time and attendance counting in effect | Already in `main` (#269) and applied to production. **Not yet in effect:** no hub has an office start set (0 rows). Owner/Zone Manager must set it per hub in Live Control ("অফিস শুরু ও হাজিরা গণনা"), e.g. 10:00. |
| 2 | Verify pending migration, apply to Staging with approval | Verified by a local replay, then **applied to staging on the owner's explicit approval** (14 migrations, section 4). |
| 3 | Online attendance shows in Data Entry without manager approval | Snapshot side already done (#236, `status <> 'rejected'`). **Gap fixed:** the staff panel (`data_entry_shift_mine`, `data_entry_target_mine`) read the cached run, which only refreshes while a shift is open. Both now compute the operating day live. |
| 4 | A valid report also identifies presence | Snapshot side already done (`rpt` evidence). **Gap fixed:** production still had the old report gate (report allowed only if the cached run already said present), so a worker with no other evidence could never submit and the rule never fired. Only approved leave blocks a due report now. This is the staging-only hotfix `de_report_presence_gate_fix`, now in the repo. |
| 5 | Absent and on-leave workers excluded from distribution | Verified (forecast and actual), new assertions. Holiday and weekly off are also excluded. |
| 6 | Forecast and actual pickup based distribution | Verified: forecast plan from 7-day history, actual remaining from approved pickups. |
| 7 | Fair split by senior rank, capacity and other duties | Verified: rank multiplier (110 : 100 gives about +10%), duty minutes (30 of 60 min gives about half the share), per-worker rates. |
| 8 | Forecast and Target showing zero | **Root cause found and fixed**, see section 2. |
| 9 | Real DEMO Hub end-to-end test | **Done on the staging DEMO Hub** (9 steps, all passed, rolled back, section 3). Plus the local DEMO fixture run (22 assertions). |
| 10 | Web and Android consistency | Android is `server.url = https://xzmteam.com` (Capacitor), the same web build. No Android-specific code in `pages/data-entry`. No APK is needed. |

## 2. Root cause of the zero target

Read-only production check (aggregates only, no names): one enabled hub, forecast pickups 580 from 5 sample days, every worker with 480 working minutes and approved initial rates 60 / 120 per hour, **but all six workers `pending`**. A pending worker had 0 entry minutes, so total capacity 0 and assignable 0: the hub and every person showed a zero forecast target until some attendance evidence arrived.

Fix: the forecast plan now counts `pending` as expected (`planned_minutes`). Only `absent`, `leave`, `holiday`, `weekly_off` get 0. The actual-remaining split is unchanged and still needs confirmed attendance (present, late, half day). This also keeps the DE-UI-03 office-start cut meaningful: an early mark that is not counted leaves the worker pending, so they are in the forecast but receive no actual work until counted attendance exists.

**Owner decision to confirm:** "pending counts in the forecast" changes the documented rule "pending ... receive no new work" for the forecast only. Nothing else in the distribution changed.

## 3. Test report

| Check | Result |
|---|---|
| DB suite, throwaway PG16, all migrations + tests | **3254 assertions, 0 failing files** (baseline 3232 + 22 new) |
| New test `..._data_entry_de02_attendance_targets.sql` | 22 assertions; fails on the old code at "whole 600-parcel forecast is assigned, not zero" |
| `..._data_entry_equal_and_attendance.sql` | updated: five expected workers x 100 (the worker whose self-mark was rejected stays pending and is expected); absent still 0 |
| Staging replay (hotfix inserted after `evening_workflow`, then the 13 missing + DE-02) | all 41 `data_entry*` function bodies identical to a clean replay |
| Production function bodies (whitespace-stripped md5) | `target_snapshot`, `shift_mine`, `target_mine`, `shift_action` equal the repo's previous bodies, so `create or replace` is a clean replacement |
| `tsc -b` | 0 errors |
| Node tests (nav 17, routes 24, plan 16, registers 14, hk02 12, checkin 19, parser 11) | all pass |
| Build + browser smoke (PC and phone) | all checks passed |
| DEMO Hub end-to-end on staging (rolled back, forced exception, 0 rows left) | **9 of 9 steps passed**, see below |
| Staging after the apply | 185 migrations (171 + 14), the four replaced functions are byte-identical (whitespace-stripped md5) to the PR, cron job `data-entry-smart-targets` active, 40 other `data_entry*` function bodies identical to the local replay |

Staging DEMO Hub end-to-end (real functions, real DEMO accounts 2@ Zonal Manager and 4@ staff, clock fixed to 16:05 Dhaka inside the transaction, four extra zone employees added to the roster inside the transaction):

| Step | Result |
|---|---|
| 2 Nobody has evidence (all pending) | forecast 380 from the opening history, all 380 assigned (61 / 85 / 78 / 78 / 78). Was zero before DE-02. |
| 3 Evidence: one absent, one on approved leave, one online self-mark (waiting, no manager approval), two pending | absent and leave get 0 forecast; the self-mark worker is present with a forecast; pending workers keep a forecast; sum 380 of 380; the real Live Control RPC answers |
| 4 Senior rank | rank 1 (110%) 145 vs 103 for a rank-less worker. These two have different configured working minutes, so this step is indicative only; the controlled 110 : 100 proof is the local DB test |
| 5 Actual pickups, 150 parcels | all 150 go to the one confirmed worker; pending, absent and leave get 0 |
| 6 Staff 4@ own panel | "pending" with an own target of 103 before the report (live, not zero); a due report is accepted; own panel and engine then show present; actual split 66 / 84 between the two confirmed workers |
| 7 Same worker on approved leave | the report is refused with 42501 |
| 8 Office start 10:00 via the Zone Manager RPC | the 08:00 self-mark no longer counts (pending), an 11:00 one counts; clearing restores it |
| Leak check after the forced rollback | 1 member, 0 ranks, 0 test merchants, 0 test leave, 0 self-marks, 0 pickups, 0 reports today, clock override gone, office start null |

## 4. Release status

- **PR:** #274 (draft), CI green on head `3940cfd`. Not merged (GitHub still shows it open and draft).
- **Staging** (`mbpjvqeizwjjsvnbjerb`): **APPLIED 2026-11-30 on the owner's explicit approval** ("apply to staging"): the 13 migrations below, then `20261130090000_data_entry_de02_attendance_targets`. The 13 had been missing: `senior_ranks`, `rank_wire_split`, `rank_hotfix`, `staff_week`, `r2b_equal_mode_protection`, `attendance_sync_fix`, `shift_control_live_snapshot`, `equal_mode_and_attendance_order`, `refresh_triggers_never_block`, `target_admin_distribution_mode`, `departure_time`, `master_audit_fixes`, `office_start`. The master-audit migration also granted `data_entry.team.edit` to the zonal_manager and admin roles and back-filled default rules for existing members (same as it did on production). Staging keeps its older `de_report_presence_gate_fix` history row; the DE-02 migration replaces its function, and the final body is the same as production will get.
- **Production** (`ndgnhvbpmtxrpplgsslz`): NOT applied. Needs Owner approval after staging passes. Only `20261130090000` is to be applied there.
- **Drift to know about:** production has `data_entry_grant_admin_de_permission` (20261129151538), which has no file in the repo. Staging has `de_report_presence_gate_fix`, now superseded by this migration.
- **Rollback:** `create or replace` the previous bodies of the four functions (`target_snapshot` from 20261129200000, `shift_action` and `shift_mine` from 20261127190000, `target_mine` from 20261127170000). No table or data change.
- **Owner actions:** set the office start per hub; confirm the "pending is expected in the forecast" rule; **approve production**. Production gets only `20261130090000` (its four functions match the repo's previous bodies); do it after #274 is merged so the repo and production agree.
