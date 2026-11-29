# XZM-TEAM — Staging / Production migration reconciliation

**Read-only snapshot:** 29 Nov 2026  
**Status:** Blocked — no database changes made.

## Ledger counts

| Source | Migration rows / files |
|---|---:|
| Production `supabase_migrations.schema_migrations` | 168 |
| Staging `supabase_migrations.schema_migrations` | 166 |
| Repository `supabase/migrations/` | 151 |

Staging stores many migration names with the repository filename timestamp prefixed. After stripping that 14-digit prefix, 128 names match exactly; 38 Production names and 38 Staging names remain unmatched. This is not a simple 38-migration gap: known history includes consolidated files, one-to-many split migrations, live-only patches, and timestamp/name rewrites.

## Data Entry schema delta

| Object | Production | Staging |
|---|---|---|
| `public.data_entry_ranks` | Present | Missing |
| `public.data_entry_team_members.rank_id` | Present | Missing |
| `public.data_entry_rank_save` | Present | Missing |
| `public.data_entry_rank_assign` | Present | Missing |
| `public.data_entry_distribution_mode_set` | Present | Missing |
| `public.data_entry_staff_week` | Present | Missing |
| `private.data_entry_target_snapshot` | Rank + equal-mode + attendance-sync version | Earlier smart-target version |
| `public.data_entry_shift_control` | Always computes live snapshot | Reads latest cached snapshot |

Production's later Data Entry migration sequence in the repository is:
1. `20261128190000_data_entry_senior_ranks.sql`
2. `20261128200000_data_entry_rank_wire_split.sql`
3. `20261128210000_data_entry_rank_hotfix.sql`
4. `20261128220000_data_entry_staff_week.sql`
5. `20261128230000_data_entry_r2b_equal_mode_protection.sql`
6. `20261128240000_data_entry_attendance_sync_fix.sql`
7. `20261128250000_data_entry_shift_control_live_snapshot.sql`

Staging also contains `de_report_presence_gate_fix` plus newer EM02/EM04 employee/profile/access migrations that do not appear in Production's ledger. The seven-file sequence cannot be assumed safe to replay over those extra Staging changes without checking the exact affected function bodies and dependencies.

## Required safe reconciliation

1. Map every unmatched ledger row to a repository migration, a known consolidated/split group, or a documented live-only patch.
2. For each affected object, compare table columns/constraints/indexes, function definitions, triggers, grants, RLS and policies between both projects.
3. Resolve the Staging-only `de_report_presence_gate_fix` against the latest repository shift-control and attendance-sync functions; preserve any required report-presence guard.
4. Replay the complete repository history on a disposable Postgres/Supabase test database using `scripts/test-db.sh`.
5. Reconcile Staging with reviewed additive migrations only, then verify function hashes, permission mappings, trigger behavior and authenticated workflows.
6. Only after Staging passes should Production rollout be considered separately with explicit approval.

## Explicit non-actions

- No `db push`, `apply_migration`, SQL write, role grant, permission change, merge or deployment was run.
- Do not treat the 38 unmatched names as 38 missing SQL files.
- Do not copy Production's migration ledger into Staging or edit migration history to make counts match.
