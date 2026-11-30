# RPC Contracts — Data Entry V2

> Published for coordination between Claude (backend owner, per owner-approved split 2026-11-28) and ChatGPT (frontend owner, separate branch). Contracts here are the source of truth for request/response shapes; the frontend branch should treat these as the integration spec rather than inferring from PostgREST at runtime.
>
> Update rule: every backend PR that changes a public RPC's signature or return shape **must** update this file in the same PR, and call out the change in `AI_HANDOVER.md` so the frontend branch picks it up on next read.

---

## Scope

This file lists the `public.*` RPCs that the frontend may call via Supabase's `supabase.rpc(...)` client. Private-schema RPCs (`private.data_entry_*`) are internal to the engine and are **not** callable from the client.

All RPCs listed here are `security definer` with `set search_path = ''`, and every one enforces `private.has_permission('data_entry.team.edit', p_zone, null)` unless explicitly stated. Direct table access for `data_entry_*` tables is revoked from `public`, `anon`, and `authenticated` — these RPCs are the only path.

## Team management (Phase 1, PR #207)

### `data_entry_team_zones()`
Returns the zones the caller may manage.
- Args: none
- Returns: `table (id uuid, name text)`

### `data_entry_team_snapshot(p_zone uuid)`
Returns the zone's hubs + members with rank fields (added in R1).
- Args: `p_zone uuid`
- Returns: `jsonb` of shape:
  ```json
  {
    "hubs":    [ { "id": "uuid", "name": "text", "available": bool } ],
    "members": [ {
      "id": "uuid", "employee_id": "uuid", "name": "text",
      "code": "text|null", "is_active": bool,
      "primary_hub_id": "uuid", "additional_hubs": ["uuid"],
      "eligible": bool, "revision": integer,
      "rank_id": "uuid|null", "rank_number": integer|null
    } ]
  }
  ```

### `data_entry_team_candidates(p_zone uuid, p_search text)`
Searches active employees in the zone not already on the team.
- Args: `p_zone uuid`, `p_search text` (2–100 chars)
- Returns: `table (id uuid, name text, code text, hub_id uuid)` (up to 50 rows)

### `data_entry_team_save(p_zone uuid, p_employee uuid, p_primary_hub uuid, p_additional_hubs uuid[], p_is_active boolean, p_version integer)`
Adds, updates, or deactivates a team membership. Revision guarded.
- Returns: `uuid` (member id)

## Senior Rank system (Data Entry V2 · R1 PR #228 + R1.5 PR #230 + R1.1 PR #TBD)

### `data_entry_rank_list(p_zone uuid)`
- Returns: `table (id uuid, rank_number smallint, name_bn text, name text, target_multiplier_pct numeric, is_active boolean, revision integer)`

### `data_entry_rank_seed_defaults(p_zone uuid)`
Idempotent: inserts the 8 default ranks for the zone if missing. Defaults: `সিনিয়র ১..৮` at 110/108/106/104/102/100/98/96 %.
- Returns: `integer` (count of ranks newly inserted)

### `data_entry_rank_save(p_zone uuid, p_rank_id uuid, p_name_bn text, p_name text|null, p_multiplier numeric, p_is_active boolean, p_version integer)`
Revision guarded. Multiplier range 0–300. Name 1–60 chars.
- Returns: `uuid` (rank id)

### `data_entry_rank_assign(p_zone uuid, p_member uuid, p_rank_id uuid)` *(legacy, 3-arg)*
Assigns or clears a rank for a team member. **Keeps working** — the current UI uses this.
- Returns: `uuid` (member id)
- Null-safe zone check (R1.1).

### `data_entry_rank_assign(p_zone uuid, p_member uuid, p_rank_id uuid, p_version integer)` *(recommended, 4-arg)*
Same as above with optimistic concurrency. **Frontend should migrate to this overload** when convenient; pass the member's current `revision` as `p_version`. The RPC will raise SQLSTATE `40001` on stale version so the UI can prompt a refresh.
- Returns: `uuid` (member id)

### Downstream effect — target-split engine (R1.5)
Every ranked member's effective capacity in `private.data_entry_target_snapshot` is multiplied by `rank_multiplier_pct / 100`. Unranked members and inactive ranks fall back to `1.0` — Phase 1 behavior preserved. The snapshot's per-worker output includes `rank_multiplier_pct` and `effective_forecast_capacity` for the UI to display. Snapshot `rule` is `smart_auto_v1_rank`.

## Staff self-view (Phase 1 + R2.A)

### `data_entry_target_mine(p_day date default null)` *(Phase 1)*
Latest snapshot for the signed-in member across every hub they're on. For each hub returns `{hub, hub_id, date, enabled, summary, worker, history[20]}`. `worker` is the per-worker object the snapshot built; `history` is the last 20 run rows for that (hub, date) with `recorded_at`, `reason`, `forecast_target`, `actual_remaining`.

### `data_entry_staff_week(p_days integer default 7)` *(R2.A — new, for ChatGPT charts)*
Day-by-day target vs assigned vs submitted vs verified for the signed-in employee, for the trailing `p_days` days (1–90, default 7).
- Returns: `jsonb` of shape:
  ```json
  {
    "member_id": "uuid|null",
    "days": 7, "from": "date", "to": "date",
    "rows": [ {
      "work_date": "date", "hub_id": "uuid", "hub_name": "text",
      "target":    integer|null,   // snapshot forecast.parcels
      "assigned":  integer|null,   // snapshot actual_remaining.parcels
      "submitted": integer|null,   // shift_reports.attempted at the latest slot
      "verified":  integer|null    // target_observations.correct
    } ]
  }
  ```
- Null `member_id` means the caller is not an active Data Entry team member (empty `rows` returned). Days with no engine run, no submitted report and no observation are **omitted** so the chart can draw a sparse series rather than misleading zeros.

### `data_entry_shift_mine()` *(Phase 1)*
Per-hub shift pop-up status for the signed-in member: which of the three slot checkpoints is due right now, what the last submitted value was, and the schedule configured for the hub.

## Three-slot shift pop-up reports (Phase 1 evening workflow)

The popup schedule lives in `private.data_entry_shift_settings` per hub (`start_time` default 18:00 Dhaka, `open_minutes` default 480, `first_minute` 0, `second_minute` 90, `third_minute` 180). A member submits each slot via `data_entry_shift_action(..., 'report', {slot, attempted, merchants, entry_minutes, note})`. The RPC enforces:
- the slot must be currently due (`data_entry_report_due` returns true for this hub/date/slot);
- the member must be rostered (`attendance in ('present','late','half_day')` on the latest run);
- cumulative monotonicity: attempted and entry_minutes cannot regress from an earlier slot or exceed a later one;
- the final slot (3) must include `entry_minutes` whenever `attempted > 0`.

Zonal Manager or designated Head verifies with `data_entry_shift_action(..., 'review', {member_id, slot, correct})` — SQL enforces cumulative `correct`, and the slot-3 verification writes a `data_entry_target_observations` row so later targets use real rates.

Pop-up schedule itself is editable via `data_entry_shift_action(..., 'schedule', {start_time, open_minutes, first_minute, second_minute, third_minute, pickup_only})` (Zonal Manager only).

## Post-target extra-work assignment (Phase 1, confirmed for R2)

When a member's `actual_remaining.parcels` is 0, the Zonal Manager or designated Head may assign additional work via `data_entry_shift_action(..., 'assign_duty', {member_id, kind, entry_minutes, note, override?})`. Kinds map to the owner-requested categories:

| Owner's category | `kind` value |
|---|---|
| অতিরিক্ত এন্ট্রি (extra entry) | `extra_entry` |
| বিগ পার্সেল (big parcel) | `big_parcel` |
| গাড়ি লোড (vehicle load) | `loading` |
| সহযোগিতার দায়িত্ব (help a colleague) | `assist` |

Plus `training`, `senior`, `other` for shift preparation / senior-support / anything else. `data_entry_shift_action(..., 'assign_duty', {override: true})` is a zone-manager-only explicit exception that assigns duty before the member hits zero remaining; the default path refuses to pile work on someone who still has quota.

The worker closes the duty with `data_entry_shift_action(..., 'complete_duty', {id})` (self). The verifier approves with `data_entry_shift_action(..., 'approve_duty', {id})` so the duty counts toward performance.

## Zonal Manager daily overrides (Phase 1)

| Action | Purpose |
|---|---|
| `shift_action('limit', {member_id, maximum})` | **Per-member daily cap** — manual override for today's parcels for one member. |
| `shift_action('availability', {member_id, state, note})` | Set attendance reason for today (present/late/absent/half_day). |
| `shift_action('seed_pickups', {parcels, merchants})` | Opening-history entry for a previous day (D-7 to D-1). |
| `shift_action('appoint_head' / 'revoke_head', …)` | Named Head per hub with report-review/duty-assign flags. |
| `shift_action('schedule', …)` | Edit shift start, open minutes, three popup offsets. |

**Equal distribution (R2.B — shipped):** `data_entry_distribution_mode_set(p_hub uuid, p_mode text)` flips a hub between `'smart'` (rank-weighted capacity split, the default) and `'equal'` (every eligible member with positive capacity gets an equal slice of the forecast, rank ignored). Mode is stored on `private.data_entry_target_hubs.distribution_mode` and applied by the engine on the next refresh (the RPC also triggers one). The snapshot's root and every worker carry `distribution_mode` so the UI can label the current state. Per-member `shift_action('limit')` still works on top — it caps individuals inside whichever mode is active.

### R2.B protection flags (in `data_entry_target_snapshot` per-worker output)

- `fair_equal_share_parcels` (snapshot root, numeric) — `forecast_pickups / count(eligible active members)`. A member whose `forecast.parcels` falls below this baseline was, by definition, under-assigned by the current mode.
- `under_assigned` (worker, boolean) — true when the member's forecast parcels are strictly below `fair_equal_share_parcels`. Owner's rule: a member who received less work because colleagues absorbed more should not be scored negatively — the UI can render a "Protected · কম বরাদ্দ" badge.
- `protected_from_negative_eval` (worker, boolean) — true when `under_assigned` OR when the member completed every parcel they were actually given today. Performance dashboards should honour this flag and cap the negative half of the score at zero for such a member.

## Database-level invariants (R1.1)

- `data_entry_team_members_rank_zone` trigger (BEFORE INSERT OR UPDATE of `rank_id`, `zone_id` on `data_entry_team_members`): rejects any row where a non-null `rank_id` points to a rank in a different zone, even if the write bypasses the RPC layer.

## Errors the UI should handle

| SQLSTATE | Meaning | Suggested UI behavior |
|---|---|---|
| `42501` | Permission denied (zone not managed by caller) | Show "No permission for this zone" |
| `22023` | Invalid argument (wrong zone, inactive rank, bad range) | Show the raised message |
| `40001` | Revision mismatch (another session changed this row) | Reload the snapshot and prompt the user to retry |

## Pending integration work (frontend side, ChatGPT branch)

- `data_entry_rank_assign` call in `DataEntryTeam.tsx > RankAssign` currently sends 3 args. Non-breaking: the 3-arg overload still exists. Optional upgrade: pass the member's `revision` as a 4th argument to get optimistic concurrency.

## DE-S01 — Smart Data Entry 2.0 · Part 01 (Independent Smart Operations)

Migration `20261130120000_data_entry_s01_independent_operations.sql`; rollback `docs/DE_S01_ROLLBACK.sql`. All times Asia/Dhaka. Every call below is `security definer`, signed-in only, and refuses a caller outside the hub or zone with `42501`. Part 02 and Part 03 must treat this section as the stable contract.

### Own attendance (per hub, switched by the Zonal Manager)
- Mode: `private.data_entry_shift_settings.independent_attendance` (default `false` = the old register behaviour, unchanged) and `independent_since` (date). In own mode the target engine and the report gate **do not read** `attendance_records`, `wf_morning_*`, `attendance_self_marks` or the HR leave tables. Days before `independent_since` keep their old sources, so history never changes. Switching on carries the switch day over as source `legacy`.
- States: `present`, `late`, `half_day`, `absent`, `leave`, `off`. Sources: `self`, `head`, `zonal`, `legacy`. Row key `(hub_id, work_date, member_id)`; table `private.data_entry_attendance` (no direct API access).
- `data_entry_shift_action(p_hub, p_day, 'attendance_mode', {independent: bool})` — Zonal Manager only.
- `data_entry_shift_action(p_hub, p_day, 'attend', {})` — the worker; `p_day` must be the current shift day. Open from the hub office start (or the shift start when no office start is set) until the shift ends. `present` when given up to `late_grace` minutes after the shift start, `late` after it. Idempotent for `self`; refused `22023` when a Head or the Zonal Manager already decided; a `legacy` row is replaced.
- `data_entry_shift_action(p_hub, p_day, 'mark_attendance', {member_id, state, note?})` — Zonal Manager (source `zonal`) or a Head of that hub (source `head`). A Head cannot decide their own attendance and cannot override a Zonal Manager decision (`42501`).
- `data_entry_shift_action(p_hub, p_day, 'schedule', {…, late_grace})` — `late_grace` minutes, default 15.
- A worker with own-mode `leave` is refused a due report (`42501`); `off` is a non-working day; both leave the forecast.

### Automatic shift opening
- `private.data_entry_shifts(hub_id, work_date, opened_at, opened_by, start_time, open_minutes)`. The existing one-minute `data_entry_target_tick()` opens the shift at the hub's start time (`opened_by='auto'`); the worker's first action is a fallback (`first_action`) where `pg_cron` is absent. Exactly one row per hub and day.
- Read: `data_entry_shift_control` → `independent`, `shift_opened_at`, `shift_opened_by`, `schedule.late_grace`, team rows `attendance`, `attendance_source`, `attendance_at`, `level`; `data_entry_shift_mine` → per hub `independent`, `can_attend`, `attendance_source`, `attendance_at`, `shift_opened_at`, `level`; `data_entry_shift_timing` → `independent`, `late_grace`, `opened_at`.

### One or two responsible workers (Heads) per hub
- `appoint_head {employee_id, verify_reports, assign_duties}` adds or updates one Head (table key `(hub_id, employee_id)`); a third active Head is refused `22023`. `revoke_head {employee_id?}` removes that Head, or all when `employee_id` is omitted (old behaviour). `data_entry_shift_control` returns `heads: [{employee_id, name, verify_reports, assign_duties}]` and the old single `head` (the first one) for compatibility.

### Levels and Basic Target
- `data_entry_team_members.level` ∈ `junior` (default) · `senior` · `team_leader`; `data_entry_team_snapshot` members carry `level`. `data_entry_member_level_set(p_zone, p_member, p_level, p_version)` → uuid (`40001` on a stale revision).
- `data_entry_basic_target_list(p_zone)` → `{levels:[{level, working_minutes, break_minutes, initial_parcels_per_hour, initial_points_per_hour}], people:[{member_id, name, level, revision, custom, rule, source}]}` where `source` is `person` | `level` | `null`.
- `data_entry_basic_target_save(p_zone, p_scope, p_level, p_member, p_values)` — `p_scope` `level` (zone default of a level), `person` (pin a personal target) or `person_clear` (back to the level). Precedence in the engine: personal (`target_rules.custom`) → level default → the stored rule. The existing per-person editor (`data_entry_target_save 'rule'`) keeps working and marks that person as personal.
- Engine output per worker also carries `attendance_source`, `attendance_at`, `level`, `independent`.

### Team-leader rule
- A team leader is a normal team member who does data entry and reports. Nobody verifies their own report or duty (`42501`). A team leader's reports and duties are verified by the Zonal Manager only: a Head's `review` / `approve_duty` on a `team_leader` is refused `42501`. Reports returned by `data_entry_shift_control` carry `level` so a client can hide the button.

### Own volume (so the engine does not need the pickup register)
- `data_entry_shift_action(p_hub, p_day, 'volume', {parcels, merchants})` — Zonal Manager or a Head of the hub, for the operating day or the 7 days before. A volume entered here is used **before** `pickup_consolidations` for the current day; with none entered the register is read exactly as before. (`pickup_consolidations` remains a read-only fallback; Part 02 decides whether to remove it.)

## DE-S02 — Smart Data Entry 2.0 · Part 02 (Smart Duty, Parcel & Report Engine)

Migration `20261130180000_data_entry_s02_smart_duty_parcel_report.sql`; rollback `docs/DE_S02_ROLLBACK.sql`. All times Asia/Dhaka. Every call is `security definer`, signed-in only (revoked from `anon`), and refuses a caller outside the hub or zone with `42501`. Builds on the DE-S01 section above. **Nothing changes for a hub until the Zonal Manager switches it to Smart Pickup** (`data_entry_smart_mode_set`); the snapshot of a hub that is not switched is byte-identical to Part 01 (no new keys). Part 03 reads `data_entry_performance_feed` (contract `data_entry_performance_feed/1`).

Error codes: `42501` no permission / outside scope · `22023` invalid input or rule · `40001` stale revision (reload and retry) · `23514` a duty names nobody.

### Smart Pickup switch, forecast, real total
| Call | Who | Purpose |
|---|---|---|
| `data_entry_smart_mode_set(p_hub, p_enabled)` | Zonal Manager | Per hub switch (`shift_settings.smart_pickup`, `smart_pickup_since`). On: own forecast + own real total; the pickup register and opening history are **not read**; allocation ledger and balancing run. Off: Part 01 behaviour. |
| `data_entry_forecast_set(p_hub, p_kind, p_day, p_parcels, p_merchants, p_reason)` | Zonal Manager | `p_kind` `first` (first estimate; `p_parcels`, optional `p_merchants`), `override` (day = shift day or next; `p_reason` ≥ 3 chars), `clear_override`, `min_days` (`p_parcels` 1–7: verified days the average needs, default 3). |
| `data_entry_forecast_get(p_hub, p_day?)` | Zonal Manager, Head | `{day, smart, smart_since, forecast:{parcels, merchants, points, samples, source, reason, days[], min_days}, first_estimate, override, actual, recent[], log[]}`. `source` ∈ `manager_override` · `verified_average` · `first_estimate` · `none`. **`parcels` is `null` (never 0) when `source='none'`**, with `reason` `no_data` / `insufficient_history`. |
| `data_entry_pickup_update(p_hub, p_day, p_parcels, p_merchants, p_revision?, p_reason?)` → `{revision, verified}` | Zonal Manager, Head | The real total. `p_revision` (the last seen) → `40001` if stale; identical figures = no change; never below what is verified completed (`22023`); a Head's figure is unverified, the Zonal Manager's is verified at once; earlier days (≤ 7) only by the Zonal Manager. |
| `data_entry_pickup_verify(p_hub, p_day)` | Zonal Manager, or a Head who did not enter it | Marks the total verified (only verified totals and the Zonal Manager's opening history feed the forecast). |

Forecast rule: override for the day, else average of the last 7 days that have a **verified** Data Entry total (or Zonal Manager opening history) when at least `min_days` exist, else the first estimate, else none. `shift_action 'volume'` in a Smart hub is routed to the same total.

### Snapshot additions (Smart Pickup hubs only; `private.data_entry_target_snapshot`)
Root: `smart:true`, `forecast_source`, `forecast_reason`. Rule change in a Smart hub: a person's rank multiplier applies **only when no person/level Basic Target is set** (the benefit is counted once). Dynamic duty minutes are part of `assigned_duty_minutes` for every hub.

### Allocation ledger (Live Parcel Balancing, Fair Distribution)
Table `private.data_entry_alloc (hub, day, member)`: `entitled` (completed + remaining), `completed` (verified), `remaining`, `reported` (latest cumulative, unverified), `excess`, `approved_extra`, `shortfall_by_others`, `pin`, `pin_kind` (`override`|`transfer`), `rule_break`. Rebuilt by `private.data_entry_balance` after every snapshot change; identity **allocated (Σ entitled) + unassigned = real total** always holds. Completed work is never reduced; a person whose verified completed count exceeds their entitlement by more than max(2, 2 %) is frozen at it and sent to the queue, so nobody else's entitlement is silently taken, and the others get `shortfall_by_others` (protected).
| Call | Who | Result |
|---|---|---|
| `data_entry_alloc_view(p_hub, p_day?)` | Zonal Manager, Head | `{smart, actual, workers:[{member_id, name, level, attendance, basic:{source, working_minutes, break_minutes, parcels_per_hour, points_per_hour, daily_parcels}, planned, entitled, completed, remaining, reported, excess, pin, pin_kind, pin_reason, shortfall_by_others, rule_break, protected}], totals:{allocated, completed, remaining, excess, unassigned}, identity_ok}` — the **three targets are separate**: `basic`, `planned` (Daily Planned Target), `entitled/remaining` (Live Actual Target). |
| `data_entry_alloc_override(p_hub, p_day, p_member, p_remaining, p_reason)` | Zonal Manager | Pins one person's remaining work (`null` releases); reason required; the rest re-split. |
| `data_entry_alloc_history(p_hub, p_day?, p_member?)` | Zonal Manager, Head | Every change: `at, event, before, after, completed, remaining, reason`. |
| `data_entry_transfer_request(p_hub, p_day, p_kind, p_from, p_to, p_parcels, p_reason)` → id | Giver or receiver, Head, Zonal Manager | `p_kind` `handover` · `assist` · `excess_approval` (Zonal Manager only). Same request again returns the same id. |
| `data_entry_transfer_decide(p_id, p_decision, p_note?)` | Zonal Manager; a Head for non-leaders | `approve` / `reject` / `cancel` (requester). Never the requester or a person whose parcels move; a team leader's transfer is the Zonal Manager's. Approve needs the giver's remaining ≥ parcels. |
| `data_entry_transfer_list(p_hub, p_day?)` | manager or involved worker | rows with `can_decide`. |
| `data_entry_queue_list(p_hub, p_status?)` / `data_entry_queue_resolve(p_id, p_resolution, p_note?)` | Zonal Manager | **Zonal Manager Verification Queue.** Kinds `allocation_excess`, `total_below_completed`. `approve` = authorise the extra work (entitlement grows), `reject` = recorded as `rule_break` for Part 03 (no automatic penalty), `dismiss`. Note ≥ 3 chars except `approve`. |

### Dynamic duties
Tables `private.data_entry_duty_defs` / `duty_items`. A definition: title, detail, `recurrence` `daily`|`weekly`(ISO weekdays 1–7)|`once`(date), `due_time`, `minutes` (leave the person's entry capacity), `importance` `low|normal|high|critical`, `impact` `none|low|medium|high` (performance impact), `require_proof`, assignees `all_team` / `hub_ids` / `levels` / `member_ids` (a person is named, or hub + level filters apply). Items are generated per hub, day and person (tick, boards, save).
`data_entry_duty_save(p_zone, p_id?, p jsonb)` → id (Zonal Manager; `p.revision` → `40001`) · `data_entry_duty_list(p_zone)` · `data_entry_duty_board(p_hub, p_day?)` (items with `can_decide`) · `data_entry_duty_mine()` (every hub the person works in) · `data_entry_duty_submit(p_item, p_report, p_proof?)` (assignee only; report or proof; proof required if the duty says so; same text again is harmless) · `data_entry_duty_decide(p_item, 'verify'|'return', p_note?)` · `data_entry_duty_cancel(p_item, p_reason)` (Zonal Manager). **Nobody decides their own duty; a Head cannot decide a team leader's; the Zonal Manager decides the team leader's and a Head's own.** Statuses `open · submitted · verified · returned · cancelled`.

### Dynamic reports
Tables `report_plans` (per hub), `report_day_plans`, `report_rounds`, `report_log`. A hub without a plan keeps its three standing checkpoints. `data_entry_report_plan_get(p_hub)` / `data_entry_report_plan_save(p_hub, p jsonb)` (Zonal Manager: `report_count` 1–8, `offsets` increasing minutes after the shift start, `load_time`, `final_lead_minutes`, `extra_enabled`, `extra_max` 0–4, `extra_min_interval`, `trigger_parcels_abs`, `trigger_parcels_pct`, `trigger_remaining`, `reminder_after`, `reminder_max`, `notify_gap`; `reset:true`) · `data_entry_report_plan_day(p_hub, p_day, p_count, p_load_time, p_reason)` (fewer reports / a loading time for one day) · `data_entry_report_request(p_hub, p_reason)` → slot (Zonal Manager or Head; limit and minimum interval apply) · `data_entry_report_return(p_hub, p_day, p_member, p_slot, p_note)`.
Rounds are numbered in time order when they open (1–12); the last round, once every scheduled round exists, is the **closing round**: verifying it writes the day's observation (minutes optional). `shift_action 'report'`: one report per person and round; identical resend = accepted once; changed figures on an unverified/returned report = correction (logged); a verified report is final (`22023`); entries and merchants cumulative (merchants required in a Smart hub); `entry_minutes` and `note` optional. `data_entry_shift_timing.checkpoints` = `[{slot, kind: scheduled|extra, minute, at, final, reason}]` (also future rounds); `data_entry_shift_mine` `due_slots` may hold any of 1–12 and includes returned reports; reports in `shift_control` carry `returned_at, return_note, correction_count`.
Notices (table `notifications`, `kind='data_entry'`, push through the existing `push-send`): `de_round_due`, `de_round_reminder` (≤ `reminder_max`, spaced `reminder_after`), `de_round_missing` (managers, once per round), `de_duty`, `de_duty_returned`, `de_duty_overdue`, `de_duty_verify`, `de_report_returned`, `de_queue`, `de_transfer`. One per person and reference; none within `notify_gap` minutes of another to the same person; absent / leave / off workers are never asked.

### Smart Live Control and the worker's view
`data_entry_live_overview(p_hub, p_day?)` (Zonal Manager, Head): `{totals:{forecast, actual, allocated, completed, remaining, unassigned, excess, workers, present, not_present, duties_total, duties_done, duties_submitted, duties_pending, duties_overdue, mismatches, reported, not_reported}, lists:{present, not_present, workers, duties, mismatches, reported, not_reported}, round, actual, forecast, identity_ok, smart, is_owner}` — every number has its list (counts equal list lengths). `data_entry_ops_mine()` (any signed-in worker): per hub `{hub_id, hub, day, running, smart, forecast, actual, mine:{ledger row}, totals, rounds:[{slot, kind, opens_at, reason, report:{…}}], transfers[]}`.

### Part 03 feed (read only)
`data_entry_performance_feed(p_zone, p_from, p_to)` (Zonal Manager, ≤ 31 days): `{contract:'data_entry_performance_feed/1', rows:[{member_id, name, level, hub_id, date, attendance, reports:{submitted, verified, returned, entries, verified_entries}, duties:{assigned, verified, returned, not_done, late, impact_verified, impact_missed}, allocation:{entitled, completed, excess, shortfall_by_others, protected, rule_break, approved_extra}, transfers:{in, out}}]}`. Impact weights: high 3, medium 2, low 1, none 0. The Performance Engine adds no data of its own.

## DE-S03 — Smart Data Entry 2.0 · Part 03 (Smart Performance)

Migration `20261130210000_data_entry_s03_performance.sql` (requires DE-S02, `20261130180000`); rollback `docs/DE_S03_ROLLBACK.sql`. All `security definer`, empty search path, signed-in only; the eight new tables are closed to API roles.

- **Switch:** `settings.enabled` (default `false`) and `settings.enabled_since` (date, set when switched on). While off, or for a day before `enabled_since`: nothing is computed, `data_entry_perf_refresh` and `data_entry_duty_check` raise `22023`, the overview returns no rows. `data_entry_perf_settings_save` takes `settings.enabled`.
- `data_entry_perf_settings_get(p_zone)` → `{settings:{min_weight,max_weight,max_daily_step,met_pct,miss_pct,min_reports,need_attendance,need_duties_approved,need_vehicle}, rules:[{factor,enabled,weight,reward,penalty,name_bn,name_en,sort}]}` (nine factors: `attendance, on_time, assigned_done, daily_duties, big_parcel, team_support, vehicle_load, report_accuracy, fair_distribution`). Zone owner only (`42501`).
- `data_entry_perf_settings_save(p_zone, p_values)` — `{settings:{…}, rules:[{factor,enabled?,weight?,reward?,penalty?}]}`; invalid → `22023`. Takes effect on the next calculation; a recompute applies it to earlier days.
- `data_entry_perf_refresh(p_hub, p_day)` — zone owner; last 60 days; recomputes performance, duty day and the target chain → `{hub_id, day, workers}`.
- `data_entry_perf_overview(p_hub, p_days default 7)` — zone owner or a Head (`read`); computes missing days lazily; → `{hub_id, today, from, is_owner, self_member, settings, rules, members:[{member_id,name,code,level,weight_today,duty_days_month}], rows:[{member_id,work_date,status,score,delta,duty_status,duty_why,pending,components}], weights:[…], flags:[{id,work_date,member_id,name,kind,status,detail,note,decided_at,revision}], checks:[…]}`.
- `data_entry_fairness_decide(p_flag, p_decision 'confirmed'|'dismissed', p_note 3–500 chars, p_revision)` — zone owner only, never about oneself; stale revision `40001`; recomputes. One incident (hub, day, worker, kind) is one flag, so it is penalised at most once however often it is decided.
- `data_entry_duty_check(p_hub, p_day, p_member, p_kind 'vehicle_load'|'vehicle_departure', p_done, p_note)` — zone owner or a Head with the duty permission; never one's own; a team leader's only by the zone owner; last 7 days.
- `data_entry_perf_mine(p_days default 7)` — the signed-in worker only → `{member_id, today, weight_today, weight, history, rows, duty_days_month, flags_open}`.
- Engine: the snapshot has a new per-worker key `target_weight_pct` (Daily Weight; 100 when nothing moved). `public.att_month_sheet` people rows carry one extra number `de_duty_days`.
- Statuses: performance `running | incomplete | final | excused`; duty `completed | pending | incomplete | excused`. Only `final` days change a target; only `completed` counts as a duty day.## Change log for this file

- 2026-11-28 — initial publication alongside DE-V2-R1.1 (PR #231) to coordinate with the newly-split frontend ownership.
- 2026-11-28 — R2.A (PR #232): add `data_entry_staff_week(p_days)` for ChatGPT's staff-dashboard charts; document the full Phase 1 shift-popup / extra-duty / zonal-override surface so the frontend branch doesn't rebuild existing RPCs.
- 2026-11-28 — R2.B (PR #TBD): equal-distribution mode shipped — `data_entry_distribution_mode_set(p_hub, p_mode)`, new column `private.data_entry_target_hubs.distribution_mode`, `data_entry_target_snapshot` rewritten to honour mode and to expose `fair_equal_share_parcels`, `under_assigned`, `protected_from_negative_eval`. Snapshot rule key is now `smart_or_equal_v1`.
- 2026-11-28 — Attendance Sync bug fix (Natore Shorting Centre): (A) `private.data_entry_target_snapshot` now treats `public.attendance_self_marks` (any status — no manager approval required) and any submitted `private.data_entry_shift_reports` as attendance evidence; owner-set evening availability still wins. Snapshot `rule` bumped to `smart_or_equal_v1_attsync`, no other field shape change. (B) `public.data_entry_shift_control` falls back to a live snapshot when no cached run exists, so setup hubs (enabled=false) and never-refreshed days still show real attendance. (C) New triggers `de_refresh_on_self_mark` (on `public.attendance_self_marks`) and `de_refresh_on_shift_report` (on `private.data_entry_shift_reports`) auto-refresh cached snapshots for every enabled hub the member belongs to.
- 2026-11-30 — DE-S01 (Smart Data Entry 2.0 · Part 01): own hub attendance (`attend`, `mark_attendance`, `attendance_mode`), automatic shift opening, 1–2 Heads per hub, team levels and Basic Target RPCs, team-leader verification rule, own volume entry. See the DE-S01 section above.
- 2026-11-30 — DE-S02 (Smart Data Entry 2.0 · Part 02): dynamic duties, Smart Pickup forecast and real total, allocation ledger with balancing / transfers / manual override / Verification Queue, dynamic report plan with extra rounds, correction and return, notices, Smart Live Control, Part 03 feed. See the DE-S02 section above.

---

# Employee Management (EM-02) contract

## `public.employee_mgmt_access() → jsonb` (authenticated; 42501 for visitors)

```json
{ "employee_id": "uuid|null", "view": "staff|manager|zonal", "categories": ["staff","official"],
  "pages": { "staff_self": bool, "manager_staff": bool, "manager_official": bool, "zonal_staff": bool, "zonal_official": bool },
  "scope": { "global": bool, "zone_ids": [uuid], "hub_ids": [uuid], "hubs": [{"id","zone_id","code","name"}] },
  "can": { "view_list","see_sensitive","edit_profile","request_new","request_exit","decide_requests","add_new_direct","issue_id",
           "change_status","transfer","delete_wrong_entry","bring_people","company_format","export_list": bool } }
```
Each `can` flag mirrors the gate of the function doing the work (`hr_staff_join_request`, `hr_staff_leave_request`, `hr_request_decide`, `hr_approve_application`, `hr_change_status`, `hr_transfer_employee`, `hr_remove_wrong_entry`, …); the server still enforces per row.

## Other EM-02 surfaces
- `positions.employee_category` `'staff'|'official'` — filter lists with `employees?select=*,positions!inner(employee_category)&positions.employee_category=eq.official`.
- `hr_export_rows`, `hr_sheet_people`, tables `employee_formats`, `company_sheets` → 42501 / 0 rows unless `can.company_format`.
- `referral_prospects.target_hub_id` (nullable; 22023 `Choose an active hub for this person.`).
- New requests are numbered `EM-00001…`; old `HR-…` numbers remain valid.

---

# Company Format & Employee Actions (EM-04)

## `public.hr_join_form(p_hub uuid) → jsonb`
`{ "columns": [ {"field","label","label_bn"} ] }` — the boxes of the new-staff request form for a hub (the zone's staff format). Needs `hr.request.create` or `hr.application.create` at that hub (42501 otherwise; P0002 unknown hub). Shows no layout name or id. Use it instead of reading `employee_formats` (closed to Staff and Manager since EM-02).

## Company Format surfaces (Company Format holders only; Zonal scope)
`hr_sheet_people`, `hr_export_rows`, `hr_change_register` → 42501; `company_sheets`, `employee_formats` (own zone + company-wide), `hr_record_files` → 0 rows. Sensitive columns stay blank without `hr.employee_sensitive.view`; another zonal manager's profile is never returned (profile-privacy rule).

## Format Only (no write) — allowed calls
`company_sheets` / `hr_request_formats` / `hubs` select, `hr_sheet_people`, `hr_export_rows`, `hr_change_register`, `hr_join_form`. Never: `hr_request_submit`, `hr_request_update`, `hr_staff_join_request`, `hr_staff_leave_request`, `hr_start_application`, `hr_change_status`, `hr_transfer_employee`, `hr_remove_wrong_entry`, `hr_request_decide`. Proved by a before/after database comparison in the EM-04 test.

---

# Dynamic Profile & Universal Company Format (EM-04B)

All of this is data + these functions; no code or migration to add a format, a box or a collection.

## Company sheets (`company_sheets`)
Columns added: `zone_id` (null = company-wide), `version`, `action` (`add_new|active|inactive|transfer|employee_list|custom`), `is_default` (one preferred per owner+action). Write: company-wide = `hr.request.configure`; zone-owned = `hr.profile_field.configure` or `hr.request.configure` in that zone. Read: Company Format holders, own zone + company-wide. A sheet cannot change owner.
Column source `input:<key>` = typed when the file is made (any sheet); optional `type` (`text|number|date`), `options`.
`company_sheet_versions(sheet_id, version, snapshot, note)` is read with the sheet's own rule; `company_sheet_restore(p_sheet, p_version, p_note) → new version` (runs as caller).

## Profile boxes
`employee_custom_fields.applies_to text[]` (`staff|official`). `profile_field_match(p_text) → {kind: standard|custom, code, label} | null` for headings. A new box that duplicates a standard field or an existing box is refused (23505). Boxes of a zone are read only inside that zone.
`hr_hub_profile_save(p_employee, p jsonb)` saves any active box by code (number/date/list converted; empty never wipes; mismatch 22023); self, Manager (own hub, `hr.employee_profile.edit`), Zonal (zone).

## Data collection (Pulse)
`pulse_create(p_zone, p_title default null, p_body, p_kind, p_hubs, p_positions, p_closes, p_field uuid, p_employees uuid[], p_required boolean) → id`. With `p_field` the kind becomes `field`, the title defaults to the box name, documents/photos/signatures are refused, a person of another zone is refused. Targets skip people the box does not apply to and people who already have the value.
`pulse_mine()` adds `field {code,label,label_bn,type,options,validation}` and `required`. `pulse_answer(p_id, p_answer)` for a `field` question writes the profile value once (answers keep `note='profile'`). `pulse_list` adds `field_id`, `required`, `employee_ids`.

## Final frontend contract (EM-04B, verified on staging 2026-11-29)
The complete, per-call contract (formats, profile boxes, auto fill, data collection, error codes) is section 8 of `audits/EM-04B_DYNAMIC_PROFILE_UNIVERSAL_FORMAT.md`. Addition to `employee_mgmt_access().can`: `manage_formats`, `manage_fields`, `collect_data` (Zonal true; Manager and Staff false). Own profile is always fillable; `edit_profile` is about other people's profiles.

- 2026-11-28 — Vehicle departure time: add `data_entry_shift_departure(p_hub, p_day, p_time)` (zone owner; null clears) and `data_entry_shift_timing(p_hub)` (owner, Head or hub staff), table `private.data_entry_shift_departures`; `private.data_entry_shift_window` keeps its signature but now starts each day at its departure override, else the hub's standing start.

## HK-01 — Main register archive (read only)
`hk_register_overview(p_hub) → [{kind, can_view, first_date, last_date, days, final_days, last_state, live}]` (five books). `hk_register_months(p_hub, p_kind) → [{month, days, final_days, approved_days, review_days, draft_days}]`. `hk_register_days(p_hub, p_kind, p_month) → [{date, state, entries, figures, closed_at}]`. `hk_register_day(p_hub, p_kind, p_date) → {kind, date, exists, hub_name, state, entries, figures, closed_at, rows, extra}`. `p_kind` ∈ `delivery_cash|pickup_return|pending_return|attendance|hub_expense`; `state` ∈ `final|approved|review|draft`. Permission per book: `hr.attendance.view` / `ops.staff_daily.view` / `da.sheet.view` at the hub. Errors 42501, 22023. Full contract: `audits/HK-01_MAIN_REGISTER_ARCHIVE.md`.
- 2026-11-30 — DE-S03 (Smart Data Entry 2.0 · Part 03): seven performance RPCs, `target_weight_pct` in the engine output, `de_duty_days` in `att_month_sheet`. See the DE-S03 section above.
