# DE-02 — Final Release Report (prepared for Production approval)

PR #274 (draft), branch `claude/compact-senior-rank-settings-aet3e2`, base `main` `2bd6806` (unchanged). Prepared 2026-11-30.
Scope is closed: **no new function and no new migration** since the reviewed version. The only addition in this round is the docs-only rollback script `docs/DE02_ROLLBACK.sql` (not a migration).

**Verdict: READY for Production approval.** Nothing has been applied to production. One CI job (`website`) was still running when this report was written; see section 2.

## 1. The rule being released (owner-confirmed 2026-11-30)

| Plan | Who counts | Source |
|---|---|---|
| **Forecast (সম্ভাব্য) target** | present, late, half day **and pending** (attendance not recorded yet). Absent, leave, holiday, weekly off get 0 | `planned_minutes` |
| **Actual (প্রকৃত) target** | **confirmed attendance only** (present, late, half day). Pending, absent, leave get none; unassigned parcels stay visible | `entry_minutes` |

Also in this release: a due report is accepted unless the worker is on approved leave, and a submitted report makes the worker present; the staff own panel and own target are computed live instead of from the shift-time cache.

## 2. Re-verification of the latest commit

| Area | Check | Result |
|---|---|---|
| CI | head `ceefdd9` (docs-only on top of the reviewed code `3940cfd`) | `database` success, Workers build success, Netlify checks neutral, **`website` still running at report time** (it passed on `3940cfd`; no web code changed since) |
| Code unchanged | `git diff 7e125ab..HEAD -- web supabase` | empty: no code change since the last full test run |
| Regression, DB | full suite on a fresh throwaway PG16, all migrations | **3254 assertions, 0 failing files** (3232 baseline + 22 new) |
| Regression, web | `tsc -b`; node tests nav 17, routes 24, plan 16, registers 14, hk02 12, checkin 19, parser 11 | 0 errors; all pass. Browser smoke (PC + phone) passed on this code |
| Permissions | `anon` / `authenticated` / `public` execute on the four functions, staging **and** production | identical: `shift_action`, `shift_mine`, `target_mine` = authenticated only; private `target_snapshot` = nobody; all SECURITY DEFINER with empty `search_path` |
| Permissions, behaviour | anon calls the three public functions | `permission denied` for all three |
| Permissions, scope | signed-in user who is not a team member | `shift_mine` returns empty hubs, `target_mine` returns `[]`, a report is refused |
| Migration safety, content | static scan of `20261130090000` | exactly four `create or replace function`; no table, column, index, trigger, grant, revoke, insert, update or delete |
| Migration safety, idempotent | applied twice, and again after rollback | no error; same bodies every time |
| Migration safety, rollback | `docs/DE02_ROLLBACK.sql` applied after the migration | the four bodies return to production's current md5 (`3759e3d7…`, `07d6eee1…`, `2f741b31…`, `516bb373…`); grants preserved; re-applying gives staging's md5 again |
| Migration safety, production drift | production bodies re-read today; latest migration | the four production bodies still equal the repo's previous bodies; latest is still `data_entry_office_start` (183 migrations); `main` has not moved |
| Staging | 14 migrations applied on explicit approval; DEMO Hub end-to-end | the four functions byte-identical to the PR; **9 of 9 steps passed**, rolled back, 0 rows left (see `DE02_ATTENDANCE_TARGET_REPORT.md`) |
| Compatibility | new JSON fields are additive; the Targets page falls back to `entry_minutes` when `planned_minutes` is absent | web and database can ship in either order. Android loads `https://xzmteam.com` (same build), no APK |

## 3. What changes for users on Production (so nobody is surprised)

- The hub that currently shows a zero forecast target (forecast 580, six workers, all pending) will show the 580 parcels split across the six workers straight away, rank-weighted.
- Actual pickups are still assigned only to workers with confirmed attendance. If nobody is confirmed when pickups arrive, the actual parcels show as unassigned until attendance arrives. That is intended.
- Workers can now submit a due report even before their attendance is confirmed; the report then confirms them. Workers on approved leave are still refused.
- Nothing changes for hubs that do not use Data Entry targets. No data is modified by the migration.

## 4. Production release plan (only after approval)

1. **Pre-flight (read-only), expect a match:** whitespace-stripped md5 of `data_entry_target_snapshot` = `3759e3d76e7370882e7192ede4588a4a`, `data_entry_shift_action` = `07d6eee1d5e8635b43ce8514296e0952`, `data_entry_shift_mine` = `2f741b313c8a11bb9973d71941bade33`, `data_entry_target_mine` = `516bb373f63bd7eda0fa9beefcea7c3f`; latest migration still `data_entry_office_start`. If anything differs, stop.
2. Apply `supabase/migrations/20261130090000_data_entry_de02_attendance_targets.sql` to `ndgnhvbpmtxrpplgsslz` with `apply_migration` (the exact file, nothing else).
3. **Post-check:** the four bodies equal staging's (`9b4319d1…` snapshot, `f3aeeb4f…` shift_action, `ebd816cf…` shift_mine, `99e875de…` target_mine); grants unchanged (anon false, authenticated true); read-only snapshot for the enabled hub shows a non-zero forecast and still-unassigned actual until attendance is confirmed.
4. Merge #274 (squash). The Targets page note deploys through the normal Cloudflare build. Then update TASK_TRACKER, AI_HANDOVER and DEPLOYMENT_LOG (the DE-02 entries are not written yet on purpose, because they describe a release that has not happened).
5. **Rollback:** apply `docs/DE02_ROLLBACK.sql`. No data is involved. (Rolling back restores the old report gate, so unconfirmed workers can no longer submit a report.)

## 5. Known limits (not blockers)

- The staging DEMO run exercised the real functions through SQL as the real DEMO accounts, not a signed-in browser session on the DEMO Hub.
- The staging senior-rank step compares workers with different configured minutes (indicative); the exact 110 : 100 proof is the local DB test.
- A manager "absent" in the register still outranks a submitted report (a manager decision beats unapproved evidence). Unchanged by DE-02.
- `assign_duty` still reads the cached run for "confirmed attendance". Unchanged by DE-02.
- Office start (DE-UI-03) is applied but no hub has a value yet. A Zone Manager sets it in Live Control.
- Production holds `data_entry_grant_admin_de_permission` (20261129151538) with no file in the repo; staging keeps the older `de_report_presence_gate_fix` history row. Neither affects this release.

## 6. Approval requested

Approve, in one answer: **apply `20261130090000` to production (`ndgnhvbpmtxrpplgsslz`) following section 4, then merge #274.**
