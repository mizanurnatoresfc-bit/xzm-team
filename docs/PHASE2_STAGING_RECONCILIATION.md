# XZM-TEAM — Staging / Production migration reconciliation

**Read-only snapshot:** 29 Nov 2026  
**Status:** Blocked — no database changes made.

## Ledger counts

| Source | Migration rows / files |
|---|---:|
| Production `supabase_migrations.schema_migrations` | 168 |
| Staging `supabase_migrations.schema_migrations` | 166 |
| Repository `supabase/migrations/` | 151 |

A fresh filename comparison (strip the repository's leading 14-digit timestamp, then compare names) found:
- Production: 135 exact normalized filename matches, 33 ledger names without a repository filename match, and 16 repository files without a Production ledger name match.
- Staging: 145 exact normalized filename matches, 21 ledger names without a repository filename match, and 7 repository files without a Staging ledger name match.

**Correction:** this supersedes the earlier 128-match / 38-unmatched estimate. The exact lists and candidate consolidation groups are documented in [PHASE2_EXACT_MIGRATION_LEDGER_MAPPING.md](./PHASE2_EXACT_MIGRATION_LEDGER_MAPPING.md). Filename similarity is not proof of SQL equivalence; unmatched names are not automatically missing migrations.

## Data Entry schema delta

| Object | Production | Staging |
|---|---|---|
| `public.data_entry_ranks` | Present | Missing |
| `public.data_entry_team_members.rank_id` | Present | Missing |
| `public.data_entry_rank_save` | Present | Missing |
| `public.data_entry_rank_assign` | Present | Missing |
| `public.data_entry_distribution_mode_set` | Present | Missing |
| `public.data_entry_staff_week` | Present | Missing |
| `private.data_entry_target_snapshot` | Newer rank/equal-mode/attendance-evidence version | Earlier smart-target version |
| `public.data_entry_shift_control` | Computes live snapshot | Reads latest cached snapshot |

Read-only function fingerprints confirm that `private.data_entry_target_require_zone(uuid)` is identical in both environments, but `private.data_entry_target_snapshot(uuid,date)` and `public.data_entry_shift_control(uuid,date)` differ. Production's snapshot includes current-day self-mark and submitted-report attendance evidence plus rank/equal-mode behavior. Staging's snapshot is older. Production shift-control calculates a fresh snapshot; Staging reads the most recent cached run.

Production's later Data Entry migration sequence in the repository is:
1. `20261128190000_data_entry_senior_ranks.sql`
2. `20261128200000_data_entry_rank_wire_split.sql`
3. `20261128210000_data_entry_rank_hotfix.sql`
4. `20261128220000_data_entry_staff_week.sql`
5. `20261128230000_data_entry_r2b_equal_mode_protection.sql`
6. `20261128240000_data_entry_attendance_sync_fix.sql`
7. `20261128250000_data_entry_shift_control_live_snapshot.sql`

Staging also contains `de_report_presence_gate_fix` and module-release / EM02 / EM04 migrations that do not appear in Production's ledger or repository filenames. The seven-file Production sequence cannot be assumed safe to replay over those Staging-specific changes. The exact Staging-only report-presence gate SQL is not available from the migration ledger; preserve its behavior until independently reviewed.

## Required safe reconciliation

1. Map every unmatched ledger row to a repository migration, verified consolidated/split group, or documented live-only patch.
2. For each affected object, compare table columns/constraints/indexes, function definitions, triggers, grants, RLS and policies between both projects.
3. Inspect the Staging-only report-presence guard and EM02/EM04 changes as independent Staging deltas; preserve them until reviewed.
4. Replay the complete repository history on a disposable Postgres 16 database using `scripts/test-db.sh`.
5. Reconcile Staging with reviewed additive migrations only, then verify function hashes, permission mappings, trigger behavior and authenticated workflows.
6. Only after Staging passes should Production rollout be considered separately with explicit approval.

## Explicit non-actions

- No `db push`, `apply_migration`, SQL write, role grant, permission change, merge or deployment was run.
- Do not treat unmatched names as missing SQL files without object-level evidence.
- Do not copy Production's migration ledger into Staging or edit migration history to make counts match.
