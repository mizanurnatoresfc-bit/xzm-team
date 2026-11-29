# XZM-TEAM Phase 2 — Basic + Batch backend contract

**Status:** Design contract only. No migration has been applied and no Supabase objects have been created.

## 1. Current branch behavior

- `web/src/lib/dataEntryAllocation.ts` contains the pure calculation and validation helpers.
- `web/src/pages/data-entry/DataEntryAllocation.tsx` is a local-only preview. It uses four sample workers, sample Batch percentages, and in-memory inputs only.
- The preview is gated by `data_entry.allocation.manage`; the Targets page only shows its link when the permission is present.
- The preview demonstrates the yesterday + seven-day-average learning suggestion inside each Batch, with an adjustable yesterday weight (50/50 is only a sample default). It does not read employee, attendance, report, or hub data from Supabase. It does not call an RPC and has no save or approval action.
- The sample defaults (500 parcels, 30% Basic, Batch A 60%, Batch B 40%) are illustrative only. They are not approved business settings.

## 2. Proposed persistence model

The following is a design proposal, not executable migration SQL.

| Object | Purpose | Required controls |
|---|---|---|
| `private.data_entry_allocation_batches` | Zone/hub-scoped Batch definitions and Batch percentage | Active hub + zone scope, revision, unique Batch name/code per hub |
| `private.data_entry_allocation_batch_members` | One active Batch per team member and member percentage within that Batch | Same-zone membership, unique active membership, revision |
| `private.data_entry_allocation_settings` | Basic pool percentage and configuration revision per hub | Basic percentage 0–100, optimistic concurrency |
| `private.data_entry_allocation_runs` | Immutable daily allocation snapshot and approval state | Actual input, date, attendance evidence, all configured percentages, previous/suggested values, actor, approver, revisions |
| `private.data_entry_allocation_audit` | Append-only configuration, preview, and approval audit events | Actor, action, zone, hub, date, old/new JSON, timestamp |

Use a dedicated allocation run/snapshot rather than overloading `private.data_entry_target_runs`: that table represents forecast/target calculations and has a different lifecycle. Approved allocation snapshots must be immutable; corrections should create a superseding revision rather than overwrite an approved record.

## 3. Proposed RPC contract

Every function must be `SECURITY DEFINER`, use `SET search_path = ''`, fully qualify objects, revoke execution from `PUBLIC` and `anon`, and grant only `authenticated` where required. Each function must resolve the active hub's zone and call:

```sql
private.has_permission('data_entry.allocation.manage', zone_id, null)
```

Suggested operations:

1. `data_entry_allocation_admin(p_hub, p_day)` — read configuration, active team, current attendance evidence, previous approved allocation, and seven-day verified work history.
2. `data_entry_allocation_config_save(p_hub, p_expected_revision, p_basic_percent, p_batches)` — validate and save Basic/Batch/member percentages with a revision check and audit event.
3. `data_entry_allocation_preview(p_hub, p_day, p_actual_input, p_expected_revision)` — calculate a non-approved preview from server-trusted attendance and verified report evidence. Client-supplied employee IDs or attendance states must never be trusted.
4. `data_entry_allocation_approve(p_hub, p_day, p_preview_revision)` — lock the relevant config and source rows, re-check actual input and attendance, reject stale previews, and write an immutable approved snapshot.
5. `data_entry_allocation_history(p_hub, p_day)` — return the prior and approved snapshots for authorized users.

The final RPC names and signatures should be frozen only after reviewing the full migration replay and actual schema dependencies.

## 4. Calculation invariants

- Today's approved actual parcel input is the hard cap. The allocation must never create additional parcels.
- Basic pool = `floor(actual_input × Basic_percent / 100)`; distribute equally among present staff using deterministic largest-remainder rounding.
- Performance pool = actual input minus Basic pool; split by Batch percentages, then member percentages within each Batch.
- Active Batch percentages must total 100%; present member percentages within each active Batch must total 100%.
- A present employee must belong to exactly one active Batch for this prototype. Multiple-Batch membership is not confirmed.
- Absent, leave, and unconfirmed-attendance staff receive no allocation. If no one is present, the full actual input remains unassigned.
- Seven-day average and yesterday's verified work are prediction inputs only. They cannot raise the actual input cap.
- Report suggestions are derived from server-verified reports, limited to ±20 per employee, non-negative, zero-sum, and deterministic. The suggested total must equal the previous approved total.
- Do not apply Senior Rank multipliers to Basic/Batch allocation. Rank data remains metadata/history unless the owner explicitly changes this rule.

## 5. Authorization and audit requirements

- Grant `data_entry.allocation.manage` only to the approved Zonal Manager role and the existing Super Admin override. Do not grant it to the `Data Entry` role by default. Current read-only checks show this permission does not yet exist in either project; Production grants `data_entry.team.edit` to the `data_entry` role, while Staging currently has no role mapping for that permission. The active Production `zonal_manager` role does not currently receive `data_entry.team.edit`.
- Do not reuse `data_entry.team.edit` for allocation writes; it is currently assigned to the Data Entry role and is used by existing team/rank/target RPCs.
- UI visibility is not authorization. Every read and write RPC must check permission and hub/zone scope.
- Validate that every member, Batch, and hub belongs to the same active zone.
- Use optimistic revision checks for configuration and preview approval. Reject stale approvals rather than silently overwriting.
- Store source evidence and the exact formula/version in the immutable snapshot so later disputes can be reconstructed.
- Add negative tests for anon, unauthorized Data Entry role, cross-zone IDs, absent/leave/pending staff, stale revision, duplicate membership, missing Batch percentages, non-100% totals, and attempted parcel inflation.

## 6. Blocking release conditions

1. Finish object-level Production/Staging migration mapping and a clean disposable PostgreSQL 16 replay.
2. Reconcile the Staging leave-exclusion guard with Production's latest-snapshot attendance-evidence guard; the final report submission path must enforce both.
3. Apply only reviewed additive migrations to Staging, then run authenticated end-to-end tests with a dedicated staging test account.
4. Confirm the Basic pool percentage interpretation, the learning weights (the preview's 50/50 default is illustrative only), and whether one-Batch-per-employee is the intended business rule.
5. Verify permission mapping, audit immutability, concurrency, and mobile/browser UI behavior.
6. Treat Production migration and deployment as separate release approvals.

