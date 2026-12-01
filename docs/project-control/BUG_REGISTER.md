# BUG_REGISTER

> Open bugs with reproduction, impact, owner, fix status।

Format:
```
### B-###: <title>
- Reported: YYYY-MM-DD
- Severity: critical / high / medium / low
- Area: web / android / db / integration
- Repro: ...
- Expected: ...
- Actual: ...
- Owner: ...
- Status: OPEN / IN_PROGRESS / FIXED / CLOSED
- Fix PR: ...
```

---

## Open

### B-003 — Attendance Save / Submit bar hidden behind the phone bottom menu
- Reported: 2026-12-01 (found by RR-01 in a real browser at 390 px and a Pixel 7 profile; HK-A01 F-10 had it as a guess)
- Severity: critical
- Area: web / android
- Repro: sign in as a hub manager on a phone, open খাতা লেখা → হাজিরা খাতা (or হাজিরা খাতা → হাব → ফাইনাল খাতা). Fill the lines.
- Expected: "খসড়া সংরক্ষণ" and "জমা দিন — চূড়ান্ত" stay visible while filling.
- Actual: the bar is `position: sticky; bottom: 0` and the bottom menu is `position: fixed` with a higher z-index, so the bar sits behind the menu until the page is scrolled to its very end. Production: 48 daily sheets, 0 submitted (read-only query, 2026-12-01).
- Owner: Claude
- Status: FIXED in PR #300 (not released yet)
- Fix PR: #300

### B-004 — Three SQL tests fail by date or hour (CI red on the 1st of a month / before 10:00 Dhaka)
- Reported: 2026-12-01
- Severity: medium (test only; no product fault)
- Area: db tests
- Repro: run `scripts/test-db.sh` on the 1st of a month, or between 00:00 and 10:00 Bangladesh time.
- Actual: `50_hr_pay_leave.sql` updated "yesterday" (previous month, no row, so the lock was never tested); `…de_s01_independent_operations.sql` stamped marks with the real clock while the test clock said 10:30; `…de_s03_smart_performance.sql` compared this month's duty days with all duty days.
- Owner: Claude
- Status: FIXED in PR #300
- Fix PR: #300

### B-001 — Problem Center mobile UI review
- Reported: 2026-11-27
- Severity: low
- Area: web / android
- Follow-up: Review report filters and history drawer layout on real Android WebView after backend rollout. The current browser fixture covers only its tested viewport.
- Owner: Problem Center module
- Status: OPEN
- Reference: [PR #220](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/220)

### B-002 — Problem Center optional reporting and metadata
- Reported: 2026-11-27
- Severity: low
- Area: web / integration
- Follow-up: Review extra report formats and richer category/reference fields in a module-specific update after the basic workflow is verified.
- Owner: Problem Center module
- Status: OPEN
- Reference: [PR #220](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/220)

## Closed

_(none)_
