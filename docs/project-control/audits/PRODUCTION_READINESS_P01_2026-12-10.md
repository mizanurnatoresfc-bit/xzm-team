# XZM TEAM — Production Readiness Priority 01 (Claude, 2026-12-10)

Rules kept: no new module; no production write (only read-only SELECTs on production); no merge; no duplicate of
ChatGPT Work's tasks (XZM-006B implementation, #330, #352/#355, EM-358 are left to their owners).

| # | Task | Result | PR / evidence |
|---|---|---|---|
| 1 | Database backup verification | **Root cause found:** all 7 `production-backup` settings are empty in both runs → no backup has ever run. Preflight now names every missing setting; offline test 14/14. **Owner must add the secrets.** | #364 · `XZM-006B_BACKUP_RUN_DIAGNOSIS_2026-12-09.md` |
| 2 | PR #338 conflict + CI | Merged main (CHANGELOG, TASK_TRACKER conflicts); restored the Web E2E row the Release Gate summary had lost; fixed a stale CHANGELOG line. Gate logic 8/8 cases locally. **CI all green, mergeable `clean`** on `31e4b0d`. | #338 |
| 3 | PR #323 System Control Center | Merged latest main. Found and fixed 2 merge blockers: (a) main's HK-04 rollback rehearsal (#356) refused SCC's wrapped database → rehearsal now runs SCC rollback → HK-04 rollback → all ten files again in timestamp order; (b) #354's new page `/app/employee/formats/download` was unregistered → would have been closed for everyone; mapped to `hr.formats`. Local PG16: **4,231 assertions / 0 failing**, SCC rollback proof pass, HK-04 rehearsal pass (24 checks + 9 suites), web unit 204/204, registry 29/29, tsc + build pass. | #323 (`2b2eee3`, `6e47e4f`) |
| 4 | Supabase DB / RPC / RLS / roles (production, read-only) | 197 tables, **all RLS on**, 260 policies, 578 public functions, 7 private buckets (0 public), 86 auth users, 229 MB. Advisor: 1 ERROR (`v_user_sidebar` security-definer view — any signed-in user can read every active employee's menu rows), 2 functions without `search_path` (`is_menu_admin`, `log_position_menu_change`; `is_menu_admin` callable by anon), `pg_net` in public, leaked-password protection off. These 3 objects are production-only (not in the repo). **P1: production regression found** — see below. | this file |
| 5 | Employee = User + Account Claim | Production (read-only): 114 active employees, **36 without a login**; 17 Commission Riders + 20 Sorting/Loader hold only `Staff`; 1 Commission Rider holds `Manager`. #343/#346 (role parity + batch sync with dry run/undo) and #333/#334 (invite + claim) brought onto current main; together **4,232 / 0 failing**, parity 17, batch 32, invite 42, claim 37, 12-connection claim race: one winner; tsc, web 199/199, SMS 7/7. #334's `tests.yml` conflict with main resolved. | #343 #346 #333 #334 |
| 6 | Incomplete backend PRs | See table below. | — |

## P1 — production regression found during task 4

On 2026-12-09 03:12–03:16 UTC the twelve #226 module-release files were applied to production without #323's later
files, unrecorded. All 151 modules are `legacy_live` (no lockout), but `public.att_sheet_get` was rolled back to its
2026-11-28 body: the HK-02 attendance register lost `late_informed`, `auto_status` and hub `times`. Production md5
equals a local rebuild in that order; main's `hk02_hub_times_month` test fails there (1/33). Hotfix prepared, **not
applied**: `docs/PROD_HOTFIX_2026-12-09_att_sheet_get.sql`; rehearsal 7/7 (test 33/33 after).

## Task 6 — open backend PRs

| PR | State | What is left |
|---|---|---|
| #323 SCC | CI re-running on `6e47e4f` | Owner: production order = HK-04 split (#326 files) → `20261202120000` → `20261206130000` → `20261206140000` → `20261208160000`, then frontend. Staging already has all five (checked 2026-12-10). Production has only the twelve earlier #226 files. |
| #343 → #346 | on latest main, CI re-running | Owner: which permissions each production role gets; Data Entry/Driver/Helper post defaults; the rider holding `Manager`; then Super Admin runs dry run → pilot hub → rest. |
| #333 → #334 | on latest main, CI re-running | SMS gateway secret (`SMS_WEBHOOK_URL`); staging apply; deploy `account-claim` edge function — all Owner. |
| #338 | green, clean | Owner merge; production `auth-login` deploy still pending since 2026-12-03. |
| #348 | conflict in TASK_TRACKER only | docs/scripts PR; rebase on owner's word. Its finding "6 production-only functions" still true. |
| #330 HK-Expense | conflict in `scripts/role-demo/hka02_staging_web.mjs` | ChatGPT/Codex PR — left to its owner. |
| #355 / #352 | #355 Release Gate red (Web E2E cancelled) | Codex PRs — left to their owner. |
| #359/#361/#363 EM-358 | red / running | New-ID module, in progress in other sessions — out of scope (no new module). |

## Owner actions, in order
1. Approve or reject the `att_sheet_get` hotfix (Final Audit), and record who applied the #226 files on 2026-12-09.
2. Add the 7 `production-backup` settings, run the backup workflow on `main`.
3. Merge order (after Final Audit): #338; #343 → #346; #333 → #334; #323 last (needs HK-04 split on production first).
4. Decide on `v_user_sidebar` (add `where e.profile_id = auth.uid()` or drop it), `search_path` on the two menu functions, leaked-password protection.
