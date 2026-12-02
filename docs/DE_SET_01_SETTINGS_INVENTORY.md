# DE-SET-01 — Data Entry Settings / RPC inventory and new page map

Bangladesh time (Asia/Dhaka) everywhere. **No RPC, table, migration or engine was added, changed or removed.** Every control below calls the
same function it called on `main` (PR #319); only where it is shown changed.

## 1. Pages and routes

| Route | Title (bn / en) | Permission | Notes |
|---|---|---|---|
| `/app/data-entry/live` | আজকের কার্যক্রম / Today's activity | `data_entry.team.edit` | live control + the day's reports, checks and updates (folded "by date" part) |
| `/app/data-entry/team` | আমার টিম / My team | `data_entry.team.edit` | one row per person, tap to open |
| `/app/data-entry/performance` | পারফরম্যান্স / Performance | `data_entry.team.edit` | unchanged |
| `/app/data-entry/settings` | সেটিং ও মোড / Settings and modes | `data_entry.team.edit` (new nav + `navAccess` + `accessCatalog` entry) | standing hub + zone settings |
| `/app/data-entry/work`, `/reports`, `/updates` | → `/live` | redirect keeps `?query#hash` | backward compatible |
| `/app/data-entry/targets` | → `/settings` | redirect | backward compatible |

Staff (`/app/staff`, `MyDataEntryShift`) and the delegated Head view are unchanged in route and permission.

## 2. Settings inventory (where each one lives now)

| Setting | Scope | Call(s) | Who may change (server) | Before (main) | Now |
|---|---|---|---|---|---|
| Hub / zone picker | — | `saveWorkHub` (header working hub) | — | header only | top of Settings (same working hub) |
| Hub Smart Pickup mode | hub | `data_entry_smart_mode_set`, state from `data_entry_forecast_get.smart` | Zonal Manager | Live page (SmartSwitch) | Settings ① |
| Zone Smart Performance mode | zone | `data_entry_perf_settings_save` (all rules re-sent unchanged, only `enabled` flips) | Zonal Manager | inside the rules form | Settings ② (rules form keeps the mode as it is) |
| Attendance source | hub | `data_entry_shift_action('attendance_mode')` | Zonal Manager | Live → AttendanceDesk | Settings ③ (Live still shows the state) |
| Office start | hub | `data_entry_shift_office_start` | Zonal Manager | Live → details | Settings ④ |
| Shift start, length, late grace, pickup-only | hub | `data_entry_shift_action('schedule')` | Zonal Manager | Live → "Evening shift and three check-ins" | Settings ⑤ (check-in minutes sent back unchanged) |
| Vehicle departure (this / next shift) | hub/day | `data_entry_shift_departure` | Zonal Manager | Live → details | Settings ⑤ |
| Three standard check-in minutes | hub | `data_entry_shift_action('schedule')` | Zonal Manager | Live (Schedule) | Settings ⑥ — **only while no hub report plan exists** |
| Dynamic report plan (times, loading time, extra rounds, triggers, reminders) | hub | `data_entry_report_plan_get / _save` (`reset` = back to the three) | Zonal Manager | Live → ReportPlanPanel | Settings ⑥ |
| Today's report count / loading time, extra report request | hub/day | `data_entry_report_plan_day`, `data_entry_report_request` | Zonal Manager / Head | Live | Live (daily, unchanged) |
| First forecast estimate, verified days for the average | hub | `data_entry_forecast_set('first' / 'min_days')` | Zonal Manager | Live → PickupPanel | Settings ⑦ |
| Day forecast override, real total, verify total | hub/day | `data_entry_forecast_set('override')`, `data_entry_pickup_update/verify` | ZM / Head | Live | Live (daily, unchanged) |
| Basic Target per level | zone | `data_entry_basic_target_save(scope=level)` | Zonal Manager | Team page | Settings ⑦ |
| Hub engine on/off, distribution mode, per-worker capacity, complexity, history | hub | `data_entry_target_admin / _save`, `data_entry_distribution_mode_set` | Zonal Manager | Team page | Settings ⑦ |
| Performance rules (weights, range, duty rule) | zone | `data_entry_perf_settings_get / _save` | Zonal Manager | Team page | Settings ⑧ |
| Senior ranks 1–8 | zone | `data_entry_rank_list / _seed_defaults / _save` | Zonal Manager | Team page | Settings ⑨ Advanced |
| Hub Heads list (incl. Hub Managers) | hub | `data_entry_shift_action('appoint_head' / 'revoke_head')` | Zonal Manager | Team page | Settings ⑨ Advanced (+ per person on My team) |
| Today's maximum quota, opening 7-day pickups | hub/day | `data_entry_shift_action('limit' / 'seed_pickups')` | Zonal Manager | Team page ("targets" section) | Settings ⑨ Advanced |

### Old three check-ins vs. the Dynamic Report Plan (verified in `20261130180000_data_entry_s02_smart_duty_parcel_report.sql`)

`private.data_entry_plan_offsets`: **no row in `data_entry_report_plans`** → the hub's `first/second/third_minute` from
`data_entry_shift_settings` are the report times; **a plan row** → its `offsets` are used and the three minutes are ignored (kept).
`data_entry_report_plan_save({reset:true})` copies the three minutes back as offsets. Both are live, so Settings ⑥ shows the one in force
(`data_entry_report_plan_get.is_default`): the three check-in fields in normal mode, the plan form in dynamic mode, and a button to move
between them. Nothing is deleted either way.

## 3. My team — per person (person fixed, never picked again)

| Part | Component reused | Call(s) |
|---|---|---|
| Primary / additional hub | `MemberForm` | `data_entry_team_save` |
| Team, level, personal Basic Target | `MemberLevelTarget` | `data_entry_member_level_set`, `data_entry_basic_target_save(person / person_clear)` |
| Rank (existing metadata, engine unchanged) | `RankAssign` | `data_entry_rank_assign` |
| Basic / Planned / Live target + allocation history | `TargetBoxes`, `HistoryModal` (LedgerPanel) → `MemberTargets` | `data_entry_alloc_view`, `data_entry_alloc_history(p_member)` |
| Personal duties add / edit / remove | `DutyEditor` (person fixed) → `PersonalDuties` | `data_entry_duty_list`, `data_entry_duty_save` (remove: shared → `member_ids` without the person; personal-only → `active:false`, resumable) |
| Data Entry Head + permissions | `HeadsPanel` (`fixed`) | `appoint_head`, `revoke_head` |
| Extra duty of today's shift | assign-duty form (`ExtraDutyForm`, person fixed), `DutyList` | `assign_duty`, `approve_duty` |
| Performance history | `PerformanceHistory` (`member`) | `data_entry_perf_overview` |
| Remove / re-add | `RemoveDialog`, re-add | `data_entry_team_save(p_is_active)` |

Hub and zone settings are not offered inside a person (checked by the browser test).

## 4. Report entry points (Task 03)

All worker report entry points use one `ReportForm` inside one `ReportPopup`: the automatic due round, the "Submit" buttons under the hero,
"Submit / Correct" in "Report status and history" (`OwnRounds onOpen`). The manager side (`ReportList`) is review only, unchanged.
Kept: `reportPayload` validation (required totals, cumulative not lower, merchants ≤ entries, Smart hub merchants required), correction
of returned / unverified reports, server-side verification, one report per round, and a synchronous lock against double taps.
Removed from the form: the minutes box (a minutes figure already on the report is sent back unchanged). Proof belongs to duties
(`DutySubmit`), unchanged.
