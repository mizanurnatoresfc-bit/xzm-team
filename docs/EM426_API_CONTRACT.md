# EM-426 — Employee Management API contract (backend for Issue #426)

Migration `supabase/migrations/20261214120000_em426_employee_management_final.sql` · Tests `supabase/tests/99zzz…_em426_employee_management_final.sql`
· Rollback `docs/EM426_ROLLBACK.sql`. Applied on **staging only** (`mbpjvqeizwjjsvnbjerb`). Production untouched.

No new module, role or permission code. Everything sits on the existing tables: `referral_prospects`, `manpower_requests`,
`manpower_pool`, `hr_requests`, `employees`, `employee_status_history`, `workflow_nudges`, `notifications`.
All functions are `security definer`, `search_path = ''`, callable by `authenticated` only (not `anon`), via `supabase.rpc(name, args)`.
Times: every `*_dhaka` field is `YYYY-MM-DD HH24:MI` in Asia/Dhaka; raw `timestamptz` is also returned where useful.

## Errors (SQLSTATE → meaning)

| code | meaning | UI |
|---|---|---|
| `42501` | not signed in / out of scope (other hub, other zone, wrong role) | "অনুমতি নেই" |
| `22023` | bad input (name, mobile, position, channel, impossible date) | show message |
| `23505` | duplicate (mobile already registered, second live handoff, different company ID) | show message — never names the holder |
| `55000` | wrong stage (not approved yet, not open, already completed) | refresh the row |
| `P0002` | not found | refresh |

Messages are bilingual `English — বাংলা`.

## 1. Referral — "আমার লোক আছে"

| RPC | args | returns | who |
|---|---|---|---|
| `ref_my_person_add` | `p_full_name text, p_mobile text, p_position uuid` | `{id, status:'available', created_at, created_at_dhaka, repeat:boolean}` | any **active** employee with a hub (Staff included) |
| `ref_my_people` | — | `setof {id, full_name, mobile, position_name, status, created_at, created_at_dhaka}` | own submissions only |
| `ref_people_scope` | `p_hub uuid = null, p_status text = null` | `setof {id, full_name, mobile, position_id, position_name, status, hub_id, hub_name, zone_id, referrer_code, referrer_name, in_pool, created_at, created_at_dhaka}` | `hr.referral.view`: Manager own hub, Zonal own zone |

- Referrer, hub, zone, time and availability are set by the server from the caller's employee record. The client sends only the three inputs.
- Mobile is normalised (`+88 01812-426100` → `01812426100`). Same referrer retrying → same row, `repeat:true`.
  Another open referral or a live employee with that mobile → `23505` "এই মোবাইল নম্বর আগেই জমা আছে" (no name, hub or referrer disclosed).
- Status values: `available` → `contacted` (New ID opened) → `joined` (actual join recorded) · `not_interested`.
- The old direct insert on `referral_prospects` still works (RLS unchanged) but now also refuses a duplicate open mobile.

## 2. Manpower demand → candidate → New ID

Existing, unchanged: `mp_submit`, `mp_decide` (zonal approval + scoped notice), `mp_close`, `mp_pool_list/add/assign/release/withdraw`.

| RPC | args | returns | who |
|---|---|---|---|
| `mp_new_id_prefill` | `p_entry uuid` (assigned pool entry from a referral) | `{entry_id, request_id, request_no, hub_id, zone_id, full_name, mobile, position_id, reference:{employee_id, employee_code, full_name}, reference_text, hired_employee_id}` | `hr.application.create` or `hr.request.approve` at the assigned hub |
| `mp_start_new_id` | `p_entry uuid, p_department uuid = null` | `uuid` applicant employee id (draft for the existing New ID screens) | `hr.application.create` at the hub. Retry → same id. Mobile already a staff record → `23505` |
| `mp_vacancies` | `p_zone uuid = null, p_hub uuid = null` | `setof {request_id, request_no, status, zone_id, hub_id, hub_name, position_id, position_name, needed, assigned, new_ids, joined, open, replaces_employee_id, created_at}` | `hr.request.view` in scope, or own submission. **`open = needed − actual joins`** |
| `mp_replacement_draft` | `p_employee uuid, p_reason text = null` | `uuid` manpower request (`status='draft'`) | `hr.request.create` at the person's hub; person must be inactive/resigned/terminated. Retry → same draft |
| `mp_draft_submit` | `p_id uuid, p_needed int = null, p_reason text = null` | void (draft → submitted, approvers told) | submitter / `hr.request.create`. Retry safe |
| `mp_draft_cancel` | `p_id uuid, p_reason text` | void (draft → cancelled, kept) | same |

`manpower_requests.status` gains `draft`. New columns: `manpower_requests.replaces_employee_id`, `manpower_pool.hired_employee_id`, `manpower_pool.joined_on`.

## 3. Operation Manager (OM) tracking

### Stage mapping (`om_tracking.rows[].stage`)

| `hr_requests.status` | latest handoff | stage |
|---|---|---|
| submitted | — | `awaiting_zonal` |
| processing | — | `zonal_processing` |
| rejected | — | `zonal_rejected` |
| cancelled | — | `cancelled` |
| done (= zonal approved, system record changed — existing meaning, unchanged) | none | `approved_not_handed` |
| done | with_om, last action < last reminder hour | `with_om` |
| done | with_om, ≥ last reminder hour (default 72 h) | `om_overdue` |
| done | returned | `returned_by_om` |
| done | cancelled | `handoff_cancelled` |
| done | completed, no joining | `company_done` |
| done | completed + `joined_on` | `joined` (New ID only) |

Kinds tracked: `id_create` (New ID), `id_active`, `id_inactive`, `id_transfer`, `custom` (corrections).

### RPCs

| RPC | args | returns | who |
|---|---|---|---|
| `om_handoff` | `p_request uuid, p_recipient_name text, p_channel text, p_sent_at timestamptz = now(), p_proof_path text = null, p_note text = null, p_recipient_profile uuid = null, p_client_key text = null` | `uuid` handoff | `hr.request.approve` (zonal). Request must be `done`. After a return/cancel it creates attempt N+1 (`resubmitted`). Same `p_client_key` → same id |
| `om_follow_up` | `p_handoff uuid, p_note text, p_channel text = null` | void; restarts the reminder clock | zonal |
| `om_return` | `p_handoff uuid, p_reason text` | void | zonal, or the internal OM named as `recipient_profile` |
| `om_complete` | `p_handoff uuid, p_company_id text, p_evidence_path text = null, p_note text = null, p_completed_at timestamptz = now()` | `{handoff_id, company_id, repeat, system_code, company_id_differs}` | zonal or recipient. Delayed completion allowed (any time ≥ handoff). Same ID again → `repeat:true`; other ID → `23505` |
| `om_cancel` | `p_handoff uuid, p_reason text` | void (open or returned only) | zonal |
| `om_record_joining` | `p_request uuid, p_joined_on date` | void; also fills the pool entry and marks the referral `joined` | zonal or the hub's Manager; New ID only; company ID must be confirmed first |
| `om_tracking` | `p_zone uuid = null, p_hub uuid = null, p_stage text = null` | `{rows:[…], reminder_hours:[24,48,72], now_dhaka}` | Zonal: whole zone, with `proof_path`/`evidence_path`. Manager: **only requests he/she submitted**, paths always `null` (`has_proof`/`has_evidence` booleans only) |
| `om_reminders_run` | — | number of reminders created | cron (hourly, `em426-om-reminders`, minute 17) or a zonal approver |

`rows[]`: `request_id, request_no, kind, request_status, stage, hub_id, hub_name, zone_id, employee_id, employee_name, system_code,
submitted_at_dhaka, approved_at_dhaka, own, attempts, handoff:{id, attempt_no, state, recipient_name, channel, sent_at, sent_at_dhaka,
follow_ups, last_action_at_dhaka, hours_waiting, overdue, returned_at_dhaka, return_reason, completed_at_dhaka, company_id, joined_on,
cancelled_at_dhaka, cancel_reason, proof_path, evidence_path, has_proof, has_evidence} | null`.

Channels: `whatsapp, email, phone, in_person, paper, system, other`. Proof/evidence are storage **paths** (upload to the existing
private `hr` paths); the tables have no direct `select` for anyone — read only through `om_tracking`.

Reminders: hours in `system_settings['em426.om_reminder_hours']` (default `[24,48,72]`). Each threshold fires once per attempt
clock (a follow-up starts a new clock) — key in `workflow_nudges` (`em426_om`, handoff, step). In-app `notifications`
(kind `om_reminder`) to the person who recorded the handoff, the request's submitter and the zone's approvers. **Nothing is sent to the OM or outside.**

## 4. Hub-wise report

`em_hub_report(p_from date, p_to date, p_zone uuid = null, p_hub uuid = null, p_position uuid = null)` → one row per hub × position:

`hub_id, hub_name, zone_id, position_id, position_name, manpower_requests, manpower_needed, manpower_pending, open_vacancies,
hr_requests, hr_pending, handoffs, om_open, om_overdue, om_returned, confirmed_ids, joins, exits, inactive_now, active_now,
available_candidates, referrals`

- Range ≤ 366 days, Dhaka calendar days. Totals are SQL aggregates — not counted from a limited list.
- Scope: hubs where the caller holds `hr.request.view` (Manager own hub, Zonal own zone, global roles all). Staff → `42501`.
- Range-bound: `manpower_requests, manpower_needed, hr_requests, handoffs, confirmed_ids, joins, exits, referrals`. Point-in-time: the rest.

## 5. Privacy and export (unchanged, verified)

NID / documents stay behind `hr.employee_sensitive.view` / `hr.document.view` (zonal); the company Excel stays zonal-only
(`hr.company_format.view`, `hr_sheet_people` audit). Only Super Admin can give roles to Managers/Zonal (`private.can_assign_role`);
the global `admin` role also holds `system.user_role.create` — owner decision, not changed here.
