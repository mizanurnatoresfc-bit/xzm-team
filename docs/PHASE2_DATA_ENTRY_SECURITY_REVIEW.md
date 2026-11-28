# XZM-TEAM Phase 2 — Read-only Data Entry security review

Checked against Production project metadata and catalog on 29 Nov 2026. Read-only queries only; no SQL writes were run.

## Confirmed observations
- Data Entry application RPCs in public are SECURITY DEFINER, use an empty search_path, and are executable by authenticated but not anon. This is a safer baseline than an implicit search_path, provided all object references remain schema-qualified.
- The current target settings and distribution-mode RPCs call private.data_entry_target_require_zone(), which checks data_entry.team.edit for the hub's zone.
- Both overloads of data_entry_rank_assign() and data_entry_rank_save() also check data_entry.team.edit.
- Current role_permissions data shows data_entry.team.edit is assigned to the Data Entry role. This is broader than a Zonal-Manager-only approval boundary if Data Entry role holders are not intended to administer allocation rules.
- Private Data Entry tables have RLS disabled, but the prior direct privilege audit found no direct SELECT/INSERT/UPDATE grants to anon or authenticated. This is not proof of an exploitable direct-table path; SECURITY DEFINER RPCs remain the primary authorization boundary.
- Private trigger/helper functions include SECURITY DEFINER routines whose catalog EXECUTE privilege appears true for anon through PUBLIC inheritance, while anon lacks USAGE on private schema. Trigger-only functions should still have explicit least-privilege EXECUTE grants reviewed.

## Required security changes before UI integration
1. Define a separate permission such as data_entry.allocation.manage for Basic %, Batch %, member %, and final approval. Do not reuse data_entry.team.edit without an explicit role decision.
2. Grant that permission only to the approved Zonal Manager/admin roles; verify user overrides and zone scope.
3. Add server-side checks to every write RPC; UI hiding is not authorization.
4. Revoke EXECUTE from PUBLIC/anon on trigger-only private functions where direct invocation is unnecessary, preserving trigger execution and testing it.
5. Keep private tables inaccessible directly; do not blindly enable RLS without designing policies and verifying SECURITY DEFINER access paths.
6. Persist immutable allocation snapshots and append-only audit events; include actor, zone, hub, date, input total, all percentages, previous allocation, suggested allocation, approval and revision.
7. Add tests for cross-zone IDs, unauthorized roles, stale revisions, duplicate batch membership, missing percentages, absent staff, and exact parcel reconciliation.

## Release gate
Production and Staging migration histories have known divergence, including later Data Entry migrations. Do not run db push or apply a new migration until every live migration is mapped to repository files and a clean staging replay passes. No production changes were made during this review.