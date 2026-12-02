# REF-01b — Pre-assigned zone-wise manpower (জোনের লোকের তালিকা)

Date 2026-12-03 (Asia/Dhaka). Status **REVIEW** (backend + SQL tests only; local isolated Postgres 16). **Nothing applied to staging or production.**

Requirement: TASK_TRACKER REF-FINAL-01 item (a) — "each zone's eligible manpower pool pre-listed; hub requests pull from the owning zone's pool only." Gap from TEST_REPORT REF-FINAL-01 round 1, item 6: per-referrer `referral_prospects` existed; a zone-wide pool that hub requests can only pull from did not.

- Migration: `supabase/migrations/20261203000300_ref_01b_zone_manpower_pool.sql` (add-only; rollback in its header)
- Test: `supabase/tests/99zzzzzzzzzzz3_ref_01b_zone_pool.sql`

## 1. Design

Built on the existing "লোক লাগবে" module (`manpower_requests`, `mp_submit` / `mp_decide` / `mp_close`) and on আমার লোক (`referral_prospects`). No new role, no new permission, no new department, no Auth change, no existing function changed.

| Object | What it holds |
|---|---|
| `public.manpower_pool` | One row per person listed for a zone: an **existing employee of that zone** (status active / inactive / applicant) **or** a **referral prospect** whose target hub (or, if none, referrer) is in that zone. State `available` → `assigned` (to one approved request of a hub of the same zone) → `available` again via release; `available` → `withdrawn` (final, row kept). A person may be open (available/assigned) in only **one** pool row anywhere (partial unique indexes). No deletes (`private.prevent_delete`), stamped and audited (`private.audit_row('hr')`). |
| `public.manpower_pool_events` | Append-only history (`private.append_only`): `added`, `assigned`, `released`, `withdrawn`, with request, hub, note, actor, time. |

Fulfilment (`mp_pool_assign`) locks the request row, then the pool row (`FOR UPDATE`, same order in `mp_pool_release`), then checks: same zone as the request **and** as the hub's current zone (else 42501, even for Super Admin), request `approved` (55000), person `available` (55000), request not already full (`filled < needed`, 55000), post matches when both are set (22023). It then marks the person assigned and adds one to `manpower_requests.filled`. Closing the request stays with the existing `mp_close`.

Writes go only through the functions (tables: `select` for `authenticated`, nothing for `anon`).

## 2. Permissions (existing Employee Management model)

| Action | Check | Zonal Manager (own zone) | Manager / Hub Manager (own hub) | Staff | Rider | Employee Management Admin / Super (global) | anon |
|---|---|---|---|---|---|---|---|
| Read zone pool (`mp_pool_list`, RLS) | `hr.request.view` at zone level | ✔ whole zone | only people **assigned to his hub** | ✖ 42501 | ✖ 42501 | ✔ | ✖ 42501 |
| Add / withdraw | `hr.request.approve` at zone level | ✔ | ✖ 42501 | ✖ | ✖ | ✔ | ✖ |
| Assign / release (fill a hub request) | `hr.request.approve` at the request's hub (zone or global grant) — same right as `mp_decide` / `mp_close` | ✔ own zone's hubs, own zone's pool only | ✖ 42501 | ✖ | ✖ | ✔ but still **same zone only** | ✖ |
| Other zone's pool / request | — | ✖ 42501 | ✖ 42501 | — | — | cross-zone pick ✖ 42501 | — |

## 3. RPC contract

All `security definer`, `set search_path = ''`, revoked from `public`/`anon`, granted to `authenticated`. Messages are "English — Bangla".

| RPC | Returns | Errors |
|---|---|---|
| `mp_pool_list(p_zone uuid, p_state text default null)` | rows: `id, zone_id, source ('employee'/'prospect'), employee_id, prospect_id, employee_code, full_name, mobile, position_id, position_name, current_hub_name, state, note, assigned_request_id, assigned_request_no, assigned_hub_id, assigned_hub_name, assigned_at, created_at` (available first) | 42501 no view right in that zone; 22023 zone missing / bad state |
| `mp_pool_add(p_zone uuid, p_employee uuid default null, p_prospect uuid default null, p_position uuid default null, p_note text default null)` | pool entry `uuid` | 42501 not zone manager / person of another zone; 22023 neither-or-both person, person left/rejected, prospect joined/not interested, note > 500; P0002 zone/employee/prospect/position not found; **23505** person already open in a pool |
| `mp_pool_withdraw(p_entry uuid, p_reason text)` | void | P0002; 42501; 22023 reason < 3 chars; **55000** not `available` (assigned → release first; already withdrawn) |
| `mp_pool_assign(p_request uuid, p_entry uuid, p_note text default null)` | void | P0002; 42501 no approve right at the hub / **cross-zone pick**; 55000 request not approved, person not available, request full; 22023 post mismatch |
| `mp_pool_release(p_entry uuid, p_reason text)` | void | P0002; 42501; 22023 reason; 55000 not assigned / request already closed (its people stay as recorded) |

## 4. Test evidence (local, isolated Postgres 16, `TEST_DB=tref01b bash scripts/test-db.sh`)

- `99zzzzzzzzzzz3_ref_01b_zone_pool.sql`: **73 assertions, all pass** — zone scoping (list + RLS), employee/prospect of another zone refused, other-zone manager refused (list, add, withdraw, assign), cross-zone pull refused (zone B request ← zone A person; hub A1 request ← zone B person even as Super Admin), hub manager read-only to his hub's assigned people and cannot add/assign/release, staff and rider refused (RPCs, RLS, direct insert), double listing 23505, double assignment 55000, withdraw rules (reason, only available, not twice, re-list after withdraw keeps old row), post mismatch, over-fill refused, release while open / refused after `mp_close`, history content (request, hub, note, actor), history and pool rows cannot be changed/deleted even by the owner, audit log rows, lock order in function source, anon refused, no grants to PUBLIC/anon. `99n_performance_cleanup.sql` (auth.uid() in policies, FK indexes) and `99r_manpower_register.sql` still pass.
- Full suite `TEST_DB=tref01b bash scripts/test-db.sh` (all migrations incl. this one, 126 test files): **`assertions passed: 4060   failing files: 0`**.
- **Real concurrency check** (two psql sessions on committed data, outside the suite): session 1 assigned the person to request MP-00001 and held its transaction 4 s; session 2, started 1 s later for MP-00002, **waited on the row lock** and, after session 1 committed, failed with `This person is not available (already assigned or withdrawn) — এই লোক খালি নেই` (55000). End state: one `assigned` event, MP-00001 filled 1, MP-00002 filled 0.

## 5. Left for the frontend (not in this PR)

- Zonal Requests (`/app/zonal/requests`) / manpower view: a "জোনের লোকের তালিকা" tab — `mp_pool_list(zone)`, add from Staff list / আমার লোক (`mp_pool_add`), withdraw with reason.
- On an approved "লোক লাগবে" request: "তালিকা থেকে দিন" picker showing only `mp_pool_list(request.zone_id, 'available')`; call `mp_pool_assign`; show `filled / needed`; release action.
- Manager view: people assigned to his hub (`mp_pool_list(own zone)` returns only those).
- Map the error codes above to toasts (the Bangla half of each message can be shown as is).

## 6. Open questions for the owner

1. Assigning a pooled person does **not** transfer the employee / create an ID — the zonal manager still uses the existing transfer / ID-create requests. Should assignment later trigger `hr_transfer_employee` automatically?
2. Who is "eligible": currently active, inactive and applicant employees of the zone and open প্রস্পেক্ট (available/contacted). Should active staff already working in a hub be excluded?
3. Should a Manager see the whole zone pool (names, mobiles) read-only, or — as now — only the people given to his hub?
4. When the last person is assigned, should the request auto-close as `filled` (now it stays `approved` until `mp_close`)?
