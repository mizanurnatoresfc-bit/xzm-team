# DE-F01 — Data Entry Module Audit (read-only)

Date: 2026-11-30 (Asia/Dhaka) · Code audited: `main` `37ed4d8` · Scope: Staff, Manager and Zonal Manager Data Entry surfaces, backend (migrations/RPC/RLS), mobile UI.
This is a **read-only** audit. No production change, no migration, no code change. Production and staging were only asked for their migration list (names), no data.
Out of scope by owner rule: no new Pickup or Merchant Return khata integration; all times Asia/Dhaka; no Hub/Zone selector inside a page.

## 1. Summary

- DE-UI-01…04, DE-01-F, DE-02 and DE-03 are merged in `main`; DE-V2 R1/R2 code is in `main`.
- Production has every Data Entry migration, including DE-02 (`data_entry_de02_attendance_targets`) and office start. Staging has them too.
- Open: DE-03 finding F1 (pending worker cannot open the due report) — fix is draft PR #278, not merged.
- Four gaps against the owner's rules or expectations: in-page Hub/Zone selectors, no Notification, no Hub Manager Data Entry panel, no report return/correction step.

## 2. Evidence (re-run in this audit, clean checkout of `main` in a scratch directory)

| Check | Result |
|---|---|
| `tsc -b` | 0 errors |
| Node tests: nav 17, routes 24, plan 16, registers 14, hk02 20, checkin 19, parser 11 | all pass |
| Full DB suite, all 168 migrations on a throwaway local PostgreSQL 16 | 3301 assertions passed, 0 failing files |
| Supabase migration list, production and staging (names only) | all `data_entry_*` present incl. DE-02 and office_start |

Not run here (needs credentials or a device): signed-in browser run (`scripts/role-demo/de03.mjs`), real Android/APK run, DEMO Hub sign-in. Claims from earlier PRs about those are quoted from their reports, not re-verified.

## 3. Work status by PR

| Work | State | Reference |
|---|---|---|
| DE-UI-01 compact Staff panel, Shift Timing card, green tick | Done | #260, #261, #265 |
| DE-UI-02 add / assign / remove / re-add | Done | #267; DB test 17 assertions |
| DE-01-F access flips on add/remove | Done | #271; DB test 10 assertions |
| DE-UI-03 per-hub office start | Done; no hub has a value set yet | #269 |
| DE-UI-04 compact senior ranks | Done; no signed-in run | #272 |
| DE-02 attendance → target engine | Done, on production; rollback `docs/DE02_ROLLBACK.sql` | #274 |
| DE-03 browser verification of DE-02 | Merged; finding F1 open | #277, fix #278 (draft) |

## 4. Findings by area

### 4.1 Staff panel
- Data Entry card, forecast and actual target, three reports, duties and weekly history are present.
- **F1 (open, PR #278):** `OwnShift` in `web/src/pages/data-entry/DataEntryShift.tsx` builds `due` only for `present`, `late`, `half_day`, so a `pending` worker is not offered a report the server already accepts.

### 4.2 Manager (Hub Manager)
- No Hub Manager Data Entry page. `data_entry.team.edit` is granted to `zonal_manager` and `admin` (migration `20261129160000`).
- A Hub Manager can act only when a Zonal Manager appoints them Data Entry Head; the controls then appear inside the Staff panel (`<details>`).
- Hub Manager refusal on team writes was shown in the DE-01-F staging run (from `TASK_TRACKER`, not re-run here).
- `DATA_ENTRY_PHASE_1.md` listed "Hub Manager: own-hub pickup and progress" for Phase 2; it was never built.

### 4.3 Zonal Manager
- Six pages (Live, Team, Targets, Reports, Updates, Performance), all gated by the single permission `data_entry.team.edit` (`AppShell.tsx`, `navAccess.ts`, `accessCatalog.ts`).
- The permission is coarse: viewing reports, changing team and changing targets cannot be granted separately. Only Head has separate verify/duty flags.

### 4.4 Attendance
- DE-02 rule: forecast counts `pending`; actual counts confirmed attendance only. Office start cut applies only when a hub has a value (none set).
- Local DB test for DE-02 passes (22 assertions).

### 4.5 Assign / Remove, Role permission
- Remove keeps employee, attendance and old reports; re-add works; revision check present. Covered by the two DB tests above.

### 4.6 Target engine
- Equal and smart modes, rank multipliers, 7-day forecast from `pickup_consolidations` (existing read; no new integration found), live `planned_minutes` / `entry_minutes` split.

### 4.7 Three cumulative reports
- Slots 1–3. `attempted` and `entry_minutes` must not go down or exceed the neighbouring slot; slot 3 needs minutes; slot 3 verification writes an observation (`data_entry_shift_action`, migration `20261130090000`).
- **Gap:** `merchants` has no cumulative check. Table check is only `0 ≤ merchants ≤ attempted`, so slot 1 = 10 and slot 2 = 3 is accepted.

### 4.8 Merchant count
- Optional field on the report, shown in reports and performance, used in work points (5 per merchant). Only gap is 4.7.

### 4.9 Approval
- Zonal Manager or Head verifies with a `correct` count; duties can be approved; a person cannot verify their own report.
- **Gap:** no return/reject/reopen with a reason. Reports are keyed `(hub_id, work_date, member_id, slot)`, so a wrong submission cannot be corrected by the worker.

### 4.10 Notification
- **Gap:** no `data_entry_*` migration and no Data Entry page calls `private.notify` or push. The platform has both (attendance, vehicle flows use them). Today the only alert is a 60-second poll while the Staff panel is open.
- `DATA_ENTRY_PHASE_1.md` lists notifications under Phase 4.

### 4.11 Bangladesh time
- Database uses `Asia/Dhaka` (`private.wf_today()`, `data_entry_shift_now`, explicit `at time zone 'Asia/Dhaka'`). Frontend passes `timeZone: 'Asia/Dhaka'`.
- Minor: one `toLocaleTimeString(undefined, { timeZone: 'Asia/Dhaka' })` in `DataEntryTargets.tsx` formats by browser locale; the time itself is correct.

### 4.12 Mobile UI/UX
- Static check of `data-entry.css`: 44 px tap targets, breakpoints at 420/480 px, reduced-motion handled.
- Earlier 360 px runs used mocked RPCs; no real-device or APK run exists.

### 4.13 Pickup and Merchant Return
- No new integration found; the engine reads existing `pickup_consolidations` only.

## 5. Rule violation: Hub/Zone selector inside pages

| File | Line | Selector |
|---|---|---|
| `web/src/pages/data-entry/DataEntryTeam.tsx` | ~62 | Zone `<select>` when more than one zone |
| `web/src/pages/data-entry/DataEntryShift.tsx` | ~123 | Hub `<select>` in `DataEntryShiftHub`, always shown (also in Head `delegated` view) |
| `web/src/pages/data-entry/DataEntryTargets.tsx` | ~192 | Hub `<select>` when more than one hub |

These remember their choice in `lib/zoneHubMemory.ts` (its own localStorage keys), separate from the app-wide `WorkHubSelector` in the AppShell header, so the two can disagree. There is no app-wide Zone selector, so removing the in-page one needs a decision on where the zone comes from.

## 6. Other risks and documentation drift

1. Production has `data_entry_grant_admin_de_permission` (`20261129151538`) with no file in the repo; staging has the older `de_report_presence_gate_fix`. **Correction (DE-R02):** this is a record difference, not a behaviour difference. Production granted `data_entry.team.edit` to `zonal_manager` in `data_entry_master_audit_fixes` and to `admin` in that follow-up; the repo's `20261129160000_data_entry_master_audit_fixes.sql` grants both in one file, so a fresh database ends in the same state. No extra migration file is needed.
2. Applied migration timestamps differ from the repo filenames (names match).
3. `TASK_TRACKER` still shows DE-01 and DE-V2-R1 as REVIEW and DE-01-F as "PR #TBD"; DE-03 has no entry. `AI_HANDOVER` says EM-02 is "production untouched" while production lists `em02*` and `em04*` migrations.
4. Office start is not set on any hub, so the attendance cut-off is inactive.

## 7. Remaining work

| # | Work | Type | Risk |
|---|---|---|---|
| 1 | Merge #278 (F1) | frontend | low |
| 2 | Remove in-page Hub/Zone selectors | frontend | medium (zone source) |
| 3 | Notifications: report due, submitted, verified, duty, returned | DB + frontend | medium |
| 4 | Report return / correction with reason | DB + frontend | medium–high |
| 5 | Cumulative check for `merchants` | DB migration | low |
| 6 | Hub Manager own-hub Data Entry view | frontend + permission | medium |
| 7 | Split `data_entry.team.edit` into finer permissions | DB + RBAC | high |
| 8 | Add the missing migration file for `grant_admin_de_permission`; refresh tracker/handover | docs/migration file | low |
| 9 | Signed-in DEMO and Android device verification | verification | — |
| 10 | Set office start per hub (owner data entry, not code) | data | — |

## 8. Proposed small releases

- **R-1 (frontend only):** merge #278; remove in-page selectors.
- **R-2 (small migration + docs):** merchants cumulative check; repo file for `grant_admin_de_permission`; tracker/handover fixes.
- **R-3:** Notifications using the existing `private.notify`, no new table.
- **R-4:** Report return and correction, wired to R-3.
- **R-5:** Hub Manager read-only view, then permission split.
- Each step: staging first, DB suite, then production, with its own rollback script.

## 9. Owner decisions needed

1. Start with R-1?
2. Zone source once the in-page selector is gone: add an app-wide Zone selector, or take the zone from the user's own scope (simple when there is one zone)?
3. Hub Manager: view only, or also verify reports?
4. After a report is returned: resubmit the same slot, or a new slot?
