# HK-A02 — Old and conflicting hub-register PRs: what to keep

No PR was closed, merged or commented on. This file records exactly where each useful piece lives, so nothing is lost if the Owner closes these PRs.

| PR | Head commit | Verdict | Keep (where it lives) | Why not merge |
|---|---|---|---|---|
| #225 `chatgpt/hub-registers-release` | `26c95b1` | Close as superseded | `supabase/migrations/20261128053216_hub_register_workflow.sql`: snapshot of rows and totals when a day closes (event log), a review cancelled by any later change, a bill claim and its expense counted once (`hub_register_source`), effective-dated rules per position with a deadline (`hub_register_rules`), roster from published route plans | Ten triggers on live tables; a fourth lock system; it writes attendance outside `att_day_lines`; a manager can review and submit their own entry; it does not know HK-04 |
| #197 `ccr-6f73c74a-tsw045` | `8908650` | Close, take two ideas | `supabase/migrations/20261127030000_pending_review_fixes.sql`: `public.wf_pending_own_month(date)` (a staff member's own pending month), the `is_self` / `above_you` row flags; `web/src/pages/hub/MyHubRegisterMonth.tsx` (Pending and Review columns) | Brings back the 7-argument `wf_pending_manager_save` that `main` removed; loses SEV-002, HIGH-005 and the day lock |
| #210 `codex/manager-hub-register` | `afdbfb2` | Close; Production leftovers need a decision (D-11) | `supabase/migrations/20261127140000_manager_hub_registers.sql`: a versioned hub-day total with a source hash (`wf_hub_register_submit`); the manager replacing a returned pending count | A separate final submit (against the Owner rule); any past date with no lower bound and no lock check. **Already applied on Production** as `manager_hub_registers` |
| #282 `claude/no-separate-final-submit-6bkoi7` | `2ae60ef` | Close | — | Says HK-04 is not applied; it is (Production, 2026-11-30, three parts) |
| #287 `claude/hk-landing-fix` | `26d67f1` | Merge after a phone check | the whole PR (icon + clickable secondary links) | — |
| #296 `ccr-ae19bd13-la4w92` | `7316018` | Merge | release log of #288/#290/#294 and its rollback | Add one line: its rollback reopens the #288 fixes |
| #226 `chatgpt/module-release-control` | — | Hold; **already applied on Staging** | module release gating | Wraps `att_*` and `wf_pending_*`; on Production it would change HK-02 functions. HK-A02 kept its Staging wrappers working |

## Taken into HK-A02

| Idea | From | HK-A02 |
|---|---|---|
| A switched-off register refuses writes in the database | #225 (guards on source tables) | One statement-level guard per register table, checking only the switch, not a lock |
| A day closes with an honest word | #225 (closed snapshot), #210 (refuses while unresolved) | Closed by the writing window or the report time; final only when nothing waits and nobody is missing |
| Totals of approved entries only | #225 `hub_register_totals` | Archive totals of HK-04 and pending are approved-only |

## Left for later (HK-A03 or later, not started)

`wf_pending_own_month`, `is_self` flags, the snapshot-on-close table, effective-dated deadlines per position, claim/expense de-duplication, the roster from route plans.
