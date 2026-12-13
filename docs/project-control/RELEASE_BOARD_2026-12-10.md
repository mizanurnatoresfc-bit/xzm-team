# RELEASE BOARD — 10 Dec 2026 "Today Final Usable Release" (target 19:00 Asia/Dhaka)

> Lane: **Claude** = PR triage, RC-1 integration, release checks (this file).
> **ChatGPT Work** = independent audit of RC-1 + its own open drafts (#365, #362, #360).
> Parallel Claude lane already on backup: PR #364 (XZM-006B). Not duplicated here.
> Nothing in this file merges, deploys or changes production. Every merge / production step needs **Owner Approval**.

## 1. Release checks (read 10 Dec 2026, ~06:00 Asia/Dhaka)

| # | Check | Result | Evidence | Status |
|---|---|---|---|---|
| 1 | Web build + unit tests | `tsc -b && vite build` OK; 13 unit suites **194/194 pass** on `main` and on RC-1 | local run, this branch | ✅ |
| 2 | Notification (phone push) | Production: 34 active devices; last 7 days **835 notifications, 835 pushed**; cron `push-send` active, last run *succeeded*; edge fn `push-send` v8 ACTIVE | read-only SQL on production | ✅ |
| 3 | APK signing | Signed build pipeline works (last signed run 25 Nov, run 45619725465 ✅). `main` already refuses to publish an APK whose signer differs from the live download. The Android app loads `https://xzmteam.com` (capacitor `server.url`), so **web fixes reach Android without a new APK**. Open: signing-key backup (XZM-006A), real-phone check | `android-apk.yml`, `capacitor.config.json` | ⚠️ |
| 4 | Login | `auth-login` v11 live. PR #338 has a one-line `auth-login` origin fix whose deploy is still pending. Supabase advisor: **leaked-password protection is OFF** (Dashboard → Auth → toggle, Owner) | advisor, #338 | ⚠️ |
| 5 | Permission (5 DEMO roles) | Release-tests Web E2E (staff, hub_mgr, zonal, super_admin, rider on staging DEMO Hub) green on the latest browser-only PR runs (e.g. 48426465949, 48332794660). Advisor **ERROR**: view `public.v_user_sidebar` is SECURITY DEFINER and readable by every signed-in user (shows all active employees' user id + position + menu). Not in any repo migration (drift), not used by the web app. Low sensitivity, no data-loss risk. Fix = `revoke select on public.v_user_sidebar from authenticated, anon;` (Owner approval, production) | advisor + `pg_get_viewdef` | ⚠️ |
| 6 | Database backup | **No backup has ever been taken.** Both runs of *Supabase backup verification* failed: `SUPABASE_DB_URL` (and all 7 settings) not set. Diagnosis + preflight in PR #364 | runs 47093555640, 48017759699 | ❌ |

**Rule applied (owner brief): data-loss risk → keep that section closed.** Until check 6 is green: no company-wide rollout, no new data-destructive migration (HK-04 kind split on production, role batch sync #346 "apply", invite #333/#334). Pilot hubs already live continue as today.

**Readiness: 3.5 / 6 ≈ 58 %** (✅ = 1, ⚠️ = 0.5, ❌ = 0). Backup alone moves it to 75 %.

## 2. RC-1 — small usable web release (this PR)

Browser-only fixes, **no SQL, no new module**, each already green on its own CI:

| PR | What users get | Own CI | In RC-1 |
|---|---|---|---|
| #341 | Staff: work-count reminder opens when the form is ready | ✅ | merged clean |
| #345 | Rider: daily progress refreshes after send / withdraw | ✅ | merged; conflict in `tests/e2e/roles.mjs` import line only, both sides kept |
| #347 | Data Entry: report form stays on its own work day | ✅ | merged clean |
| #355 | Hub registers: start delivery / expense entry from the register | Release Gate red only because staging E2E was *cancelled* (queue), not a test failure | merged clean |

RC-1 result: build ✅, unit 194/194 ✅, browser smoke (smoke + rider + sorting duty + auth grants) **1073 ok, 0 fail** ✅. Staging 5-role E2E runs on this PR in CI.
Because Android loads the live site, RC-1 reaches Android users at the same moment as web.

## 3. Decision for every open PR (48 open at reading time)

**A. Release now (RC-1):** #341, #345, #347, #355.

**B. Next small release (RC-2), after its own verification:**
- #365 hub register self-review guard (ChatGPT lane; replaces the open parts of #197 / #210)
- #342 sorting: clear route on center switch (needs rebase — conflicts)
- #338 release follow-ups (CI/docs) + `auth-login` origin deploy
- #344 sorting SQL regression test (test only), #362 NID text parser (pure lib + tests, no UI)

**C. Hold — touches database / accounts / security; Owner approval + backup first:**
#343 + #346 role sync, #333 + #334 account invite (account-takeover sensitive), #348 pilot hub seed (conflicts), #356 HK-04 production rollout.

**D. Hold — new module or large, not for today ("নতুন মডিউল বন্ধ"):**
EM-358 New ID cluster #359 / #360 / #361 / #363 (Web E2E + Android E2E failing; handles NID personal data), #330 HK-Expense-01, #323 SCC-FINAL-01 (68 files), #337 fleet driver panel, #339 RT-01A (failing), #350 / #314 / #308 Android test tooling, #175 APK size (touches signing workflow — not on release day).

**E. Closed 10 Dec ~06:20 Asia/Dhaka on the Owner's instruction (22 PRs, branches kept, reopenable):**
- #352 → superseded by #355 (same register entry feature)
- #134 → its signer check is already on `main` (`android-apk.yml` "signer differs" guard)
- #197, #210 → superseded by #365
- Drafts older than 1 Dec with conflicts, no activity: #287, #253, #224, #223, #220, #209, #194, #178, #171, #156, #151, #147, #142, #138, #137, #136, #145, #295 — park or close; none is needed for today's release. (#178 changes which personal rows show in the sidebar: a behaviour decision, not a fix.)

## 4. Owner Approval needed (in order)

1. **Backup:** set the 7 `production-backup` settings (see #364), run *Supabase backup verification* once, keep the run link. ← unblocks company-wide rollout
2. **Merge RC-1** (this PR) after ChatGPT Work audit + staging 5-role E2E green → web + Android update together.
3. Supabase Dashboard → Auth → turn on **leaked-password protection**.
4. Production SQL: `revoke select on public.v_user_sidebar from authenticated, anon;`
5. Close the PRs in section 3E.
6. Real Android phone: install the live APK, sign in as each of the 5 DEMO roles, confirm one push arrives.

## 5. Progress

| Item | % |
|---|---|
| PR triage (48 PRs classified) | 100 % |
| RC-1 integrated + local tests | 100 % |
| RC-1 staging 5-role E2E | runs in CI on this PR |
| Release checks (6) | 58 % |
| Production release | 0 % — waits for Owner Approval |

## 6. CI fix in this PR

`release-tests.yml`: `queue: max` on the `staging-e2e-web` and `staging-e2e-android` job groups (Owner approved 10 Dec). Before it, a group held only one waiting run, so each new PR's run cancelled the one already waiting: #366's staging E2E was cancelled twice with no test step run. `android-apk.yml` already uses `queue: max`.
