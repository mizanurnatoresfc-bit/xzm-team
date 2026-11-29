# XZM-TEAM Phase 2 — Data Entry allocation design

Status: isolated feature-branch prototype with a local-only UI preview. No production data, schema, live RPC, or deployment is changed.

## Agreed operating rules
1. The Zonal Manager enters today's actual parcel input. Today's allocation must never exceed it.
2. The Basic pool is attendance-based and shared equally among everyone present.
3. The remaining performance pool is distributed by configured Batch percentages.
4. Inside each Batch, configured member percentages decide each member's share.
5. Yesterday's verified work and rolling seven-day average create a learning signal for suggested percentages. They never create extra parcels or override today's actual input.
6. Report-driven per-person suggestions are shown beside the previous allocation and limited to a ±20 parcel adjustment for review.
7. Largest-remainder integer rounding with stable ID tie-breaking ensures no parcel is lost or invented.
8. Report-driven suggestions are normalized as a zero-sum redistribution: each employee stays within ±20 parcels, no suggested allocation becomes negative, and the previous total is preserved exactly. Residual balancing is deterministic by employee ID.
9. Missing/invalid percentages, duplicate membership, or a present member without a Batch fail closed.
10. Prototype assumption: one active Batch per employee per allocation. Multiple-Batch membership has not been confirmed.

## Calculation
- Basic pool = floor(actual input × Basic pool %). Split equally among present employees.
- Performance pool = actual input − Basic pool. Split by Batch %, then by member % within each Batch.
- The seven-day average is a prediction/learning input only; it cannot increase today's actual parcel input. The preview suggests member percentages from yesterday + seven-day average within each Batch; its default 50/50 weighting is illustrative and awaits confirmation.

## Example
Actual input 500; Basic pool 20%; three present staff.
- Basic pool 100, shared 34 / 33 / 33.
- Performance pool 400.
- Senior Batch 60% = 240; A 60% / B 40% = 144 / 96.
- Second Batch 40% = 160; C 100% = 160.
- Final: A 178, B 129, C 193; total exactly 500.

## Security and release gates
- Do not apply SQL or alter live data from this branch.
- Inspect RPC authorization and table grants before designing persistence.
- Reconcile repository migrations against both Supabase ledgers before any migration.
- Add immutable approved allocation snapshots and audit history before production use.
- Only Zonal Manager / explicitly authorized allocation administrators may edit percentages.
- Preserve existing rank data as historical metadata; rank multipliers must not silently modify this allocation.
- Run unit tests, typecheck, full build, and clean staging replay before production approval.

## Implementation boundary
The backend schema/RPC design and authorization contract is documented in [PHASE2_ALLOCATION_BACKEND_CONTRACT.md](./PHASE2_ALLOCATION_BACKEND_CONTRACT.md). It is a design only, not executable migration SQL.

The pure helper web/src/lib/dataEntryAllocation.ts is used by web/src/pages/data-entry/DataEntryAllocation.tsx in a local-only preview page. The preview uses sample workers and in-memory inputs only; it does not read live staff data, call Supabase, or save anything. The page is gated by data_entry.allocation.manage and linked from the Targets page only when that permission is present. This client-side gate is for navigation only: every future server RPC must enforce the same permission independently. New Basic/Batch configuration and approval RPCs must require data_entry.allocation.manage, granted only to the zonal_manager role (plus the existing Super Admin override). The existing data_entry.team.edit permission is retained for current team workflows pending a separate business-rule review.