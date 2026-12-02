# HK-01 — Main Register Menu & Archive (XZM-018 slice)

Scope: **only HK-01.** The five main registers in the sidebar, and a read-only archive per register by year → month → date.
HK-02 (another AI) is not part of this task; this file fixes the shared Route / Schema / API contract so the two do not collide.

## 1. Shared contract (HK-01 owns; HK-02 must not change)

| Item | Owner | Value |
|---|---|---|
| Archive page route | HK-01 | `/app/registers?book=<kind>&hub=<id>&y=YYYY&m=YYYY-MM&d=YYYY-MM-DD` (one address; everything after `book` is optional) |
| Writing pages (manager / staff enter today's entries) | HK-02 / existing | `/app/hub-registers`, `/app/hub-registers/duties` — **unchanged paths**, HK-01 only changed the page title and sidebar label to "খাতা লেখা" |
| Book list, permissions, state words | HK-01 | `web/src/lib/registerBooks.ts` (pure; also read by `navAccess.ts`, sidebar, tests) |
| Archive pages | HK-01 | `web/src/pages/registers/*` |
| Database API | HK-01 | `hk_register_overview`, `hk_register_months`, `hk_register_days`, `hk_register_day` (prefix `hk_` reserved for HK-01 read functions) |
| Book kinds | existing | `delivery_cash`, `pickup_return`, `pending_return`, `attendance`, `hub_expense` (same keys as `wf_register_duty.register_kind`) |
| Schema | — | **No table, column, trigger or existing function is created or changed.** One migration adds four read-only (`STABLE`) functions + three private helpers. |

Shared files touched by HK-01 (kept to the smallest edit; HK-02 should rebase, not rewrite them):
`AppShell.tsx` (one sidebar block, one PANEL_PAGES row, the writing-page row renamed), `navAccess.ts` (one `pagePermissions` entry), `App.tsx` (one route), `pages/hub/HubRegisters.tsx` (title string only), `package.json` (`test:registers`), `tests/smoke.mjs`.

## 2. The five books and their data (existing data only)

| Book | Source tables | Day state rule |
|---|---|---|
| ডেলিভারি ও টাকা খাতা `delivery_cash` | `da_sessions` + `da_rider_lines` (read) | sheet `approved` → final · `submitted` → review · open / correction → draft |
| পিকআপ ও মার্চেন্ট ফেরত খাতা `pickup_return` | `wf_daily_ops` + `wf_ops_decisions` + `wf_register_day_lock('all')` | all approved + day locked → final · all approved, not locked → approved · else review |
| পেন্ডিং ও রিটার্ন খাতা `pending_return` | latest `wf_pending_snapshots` per person/day/hub + approvals + `wf_daily_ops.delivery_return` + day lock | same as above, both parts must be approved |
| হাজিরা খাতা `attendance` | `att_day_sheets` + `att_day_lines` | `submitted` → final · draft → draft |
| হাবের খরচের খাতা `hub_expense` | `da_expenses` + waiting `da_expense_claims` | sheet approved and no claim waiting → final · approved/submitted with a claim waiting or unverified → review · else draft |

Honesty rules (owner requirement): there is **no "complete" state**. Only a person closing the day makes it *চূড়ান্ত*. A returned, waiting or unsubmitted entry keeps the day *যাচাই বাকি / অসম্পূর্ণ* and the page says why. A day with no row is "খাতায় কিছু নেই", never complete. A book is called **live** (`আর্কাইভ চালু`) only when the viewer may read it **and** it holds at least one real day; otherwise the page says "চালু নয়" / "অনুমতি নেই". The archive starts at the hub's first recorded day; nothing earlier is invented.

## 3. Permissions (database re-checks every call; `private.hk_can`)

`attendance` → `hr.attendance.view` · `pickup_return`, `pending_return` → `ops.staff_daily.view` · `delivery_cash`, `hub_expense` → `da.sheet.view`, each at the hub (global / zone / hub grant, via `private.has_permission`). `zonal.dashboard.view` alone gives nothing. Staff/riders hold none → no sidebar rows, page says "no permission", RPCs answer 42501. The page opens for anyone holding one of the five; each book re-checks its own. The page is one pickable row ("মূল খাতা (আর্কাইভ)") in a role's page list; roles with no page list see it by permission.

## 4. Accounts — verification of the direct read (final release check, 2026-11-29)

Two books (`delivery_cash`, `hub_expense`) are views over the Accounts daily sheet. What exactly touches Accounts:

| Touch | Detail |
|---|---|
| Tables read | `da_sessions`, `da_rider_lines`, `da_expenses`, `da_expense_claims` — `SELECT` only, inside `STABLE` functions (the database refuses writes in them; test: source rows unchanged) |
| Tables / functions / triggers / policies / pages of Accounts changed | **none** (the migration creates only `hk_*` functions; the diff touches no `da_*` object, `/app/accounts/*` or Accounts RPC) |
| Who may read | `da.sheet.view` at the hub — the same permission the Accounts sheet list uses; no wider |
| Dependence | the archive follows what Accounts shows, it never feeds back; if Accounts changes a sheet the day mark changes with it |

Owner direction: the registers stay separate from Accounts. Implemented as: separate page, separate route, separate API, no write path either way, Accounts behaviour untouched. **Open question for the Owner:** if "separate" also means a *frozen copy* of each day kept apart from the live Accounts sheet, that needs a new table and a snapshot step (a separate task). Until then these two books mirror the sheet. Real data today: production and staging hold **0** Accounts sheets, so both books honestly show "চালু নয়" there.

## 5. API (all `hub` = hubs.id, signed-in only)

- `hk_register_overview(p_hub)` → `[{kind, can_view, first_date, last_date, days, final_days, last_state, live}]` ×5
- `hk_register_months(p_hub, p_kind)` → `[{month, days, final_days, approved_days, review_days, draft_days}]` newest first
- `hk_register_days(p_hub, p_kind, p_month)` → `[{date, state, entries, figures{…}, closed_at}]`
- `hk_register_day(p_hub, p_kind, p_date)` → `{kind, date, exists, hub_name, state, entries, figures, closed_at, rows[], extra{}}` (`exists:false` for a day with nothing)
Errors: `42501` no permission, `22023` bad book / month / future date; messages carry a Bangla tail.

## 6. Release notes

Frontend ships with the merge (Cloudflare Pages). **The migration `20261129100000_hk01_register_archive.sql` is additive and read-only but is not applied to any live database by this PR.** Until it is applied, the new pages show "এই সুবিধা এখনো চালু হয়নি" and nothing else changes. Rollback: `drop function public.hk_register_{overview,months,days,day}; drop function private.hk_{can,guard,day_rows};` — no data involved.

## 7. Final release record (2026-11-29)

- **Staging (`xzm-team-staging`, `mbpjvqeizwjjsvnbjerb`):** migration `hk01_register_archive` applied; the seven functions' definitions match the repo (md5 of the normalised definition). Staging was missing `wf_register_day_lock` and `wf_register_duty` (main's #227 migration was never applied there), so those two tables were created first with the same DDL as main (`if not exists`); the rest of #227's functions are still **not** on staging (staging drift, not part of HK-01).
- **Hosted DEMO check (DB level, real DEMO logins' identities, all rolled back):** Manager `3@`: five books readable, states final/review/draft correct, another hub and another zone → 42501. Zonal `2@`: all five readable on the own zone's hubs, only attendance "live" on `DEMO-HUB-2` (the only book with real data there), other zone → 42501. Staff `4@`, Rider `5@`: no book readable, day read → 42501. Anonymous → 42501. Rollback verified (row counts unchanged).
- **UI on hosted staging:** not run — no DEMO passwords are available to this session and DEMO accounts were not touched. Substituted by the repo's role-demo walk (real build, real RLS and these functions on a local database, seeded days): rider, hub manager, zonal manager at PC and phone — 29 register pages per manager role, 0 failed database calls, 0 browser errors, no sideways scroll; rider is shown no register row and reaches no register page.
- **Production (`xzm-team-erp-dev`, `ndgnhvbpmtxrpplgsslz`) before release:** all source tables and the #227 objects exist; no `hk_*` functions yet; 15 hubs, 32 attendance sheets, 0 Accounts sheets, 1 ops row, 0 pending snapshots.
