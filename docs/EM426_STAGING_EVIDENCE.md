# EM-426 — test results and staging evidence (14 Dec 2026)

**Production (`ndgnhvbpmtxrpplgsslz`) not touched** — no migration, no write, no deploy. Codex's branch and `web/src/pages/employee/IdFiles.tsx` not touched.
This PR changes no web code.

## 1. Local throwaway PostgreSQL 16 (all 199 migrations, `scripts/test-db.sh`)

- Whole SQL suite: **4354 assertions passed, 0 failing files** (137 files, including the existing EM-02/EM-358/REF-01b/role tests).
- New file `supabase/tests/99zzz…_em426_employee_management_final.sql`: **82 assertions**, covering:
  - referral: server-resolved referrer/hub/zone/time/availability, normalised mobile, retry = same row, duplicate mobile refused for another referrer **without disclosing the holder**, employee mobile refused, spoofed `referrer_id` refused by RLS, staff sees own status only;
  - scope: Manager own hub, Zonal own zone, **cross-hub and cross-zone denial** for referrals, prefill, New ID, handoff, joining, tracking and report;
  - roles: Zonal and Manager cannot give roles, Super Admin can;
  - demand → zonal approval → pool → prefill → New ID (retry same draft, **duplicate hire refused**), vacancy closed only by an actual join;
  - OM: approval first, client-key **retry**, second live handoff refused, follow-up restarts clock, return → resubmission (attempt 2, first kept), cancel (retry safe, append-only history), **delayed completion**, same ID repeat / other ID refused, completion stops reminders, company-done and joined are separate stages;
  - reminders 24/48/72 h fire once each (**idempotent**), configurable, in-app only, Manager cannot run them;
  - Manager sees own requests only and never proof/evidence paths; no direct table read;
  - replacement draft after exit (retry same, send once), exit history kept;
  - hub report totals, scope, range validation.
- Rollback rehearsal: `docs/EM426_ROLLBACK.sql` applied → objects gone → migration applied again twice (idempotent) → all present.

## 2. Staging (`mbpjvqeizwjjsvnbjerb`, DEMO Zone / DEMO Hub)

Migration applied as `20261214190617 em426_employee_management_final`. All 24 function bodies compared with the repository file
(comments/whitespace ignored): **identical**. Cron `em426-om-reminders` = `17 * * * *  select public.om_reminders_run()`.

Scenario run as the real DEMO accounts (4@ staff, 5@ rider, 3@ hub manager, 2@ zonal manager), with the API role and JWT claims
PostgREST uses, inside one transaction that is **rolled back at the end** — staging row counts before and after are identical
(referrals 0, manpower requests 1, HR requests 41, handoffs 0). Synthetic names/mobiles only. 254 ms for the whole flow.

| Step | Result |
|---|---|
| Staff adds referral (3 inputs) | `available`, Dhaka time `2026-12-14 19:08` |
| Staff retry | same row |
| Staff lists others' referrals / hub report | `42501` / `42501` |
| Rider adds the same mobile | `23505` "এই মোবাইল নম্বর আগেই জমা আছে" (no holder named) |
| Rider reads the staff's referral | 0 rows |
| Manager sees own hub's referral | 1 |
| Manager approves own demand | `42501` |
| Zonal approves, pools, assigns; Manager prefill | reference `DEMO-4`, mobile `01900426001` |
| Manager opens New ID / retry | ok / same draft |
| Vacancy before joining | open 2 |
| Manager records OM handoff | `42501` |
| Zonal hands off another zone's request | `42501` |
| Handoff retry (client key) / second live handoff | same id / `23505` |
| 3 days with no answer | stage `om_overdue` |
| Reminders run twice | 3, then 0 |
| Return → resubmit | attempt 2 |
| Delayed completion (sent 2 days ago, completed 1 h ago) | `DEMO-C-426`, `company_id_differs: true` vs system `DEMO-426` |
| Complete with another ID | `23505` |
| Manager records joining (twice) | vacancy needed 2, joined 1, open 1 |
| Manager tracking | only own requests, stage `joined`, no proof path |
| Manager reads handoff table directly | `42501` |
| Manager report | DEMO Hub only |
| Staff sees own referral status | `joined` |
| Zonal report DEMO Hub | handoffs 2, confirmed IDs 1, referrals 1, overdue 0 |
| Zonal report for the other-zone hub | 0 rows |
| Zonal gives a role | `42501` |

## 3. Not covered here

Browser/Android screens (Codex, PR #427 follow-up), Storage upload of proof/evidence files (paths only are stored; upload goes
through the existing private HR storage rules), real push delivery of the in-app reminder.
