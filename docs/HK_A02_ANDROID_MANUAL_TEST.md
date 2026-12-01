# HK-A02 — Android manual test (Staging app)

## 1. Install (Staging app; the real XZM TEAM app is not touched)

- Download (GitHub login): <https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46565539342/artifacts/15448005982>
  → `XZM-STAGING-apk.zip` → open it → `XZM-STAGING-1.apk`. Available until **2026-12-15**.
  SHA-256 `9c6e63db68e88da612321794120411ef68323a18a640a039f65f654db5050d32`.
- App **"XZM Staging"** (`com.xzmteam.erp.staging`, debug build). It installs **next to** XZM TEAM. Android asks to allow
  "install unknown apps" for the browser or file manager once.
- It opens `https://staging.xzmteam.com` (Staging database). Push notifications are switched off in this app.
- A new APK: Actions → **Android staging APK** → Run workflow.

## 2. Logins

Staging DEMO accounts: `2@xzm.com` Zonal · `3@xzm.com` Hub Manager · `4@xzm.com` Staff · `5@xzm.com` Rider (their usual Staging
passwords). Use one phone, sign out between roles, or two phones.

Today's (2026-12-01) DEMO Hub entries were already written and approved by the automated test. Test on a later day, or let the
Hub Manager press **ফেরত** on an entry first so it can be written again.

## 3. Test (about 15 minutes) — mark ✅ / ❌, take a screenshot of each ❌

| # | Who | Steps | Expected |
|---|---|---|---|
| 1 | Rider | Menu → খাতা লেখা → পিকআপ ও মার্চেন্ট রিটার্ন খাতা. Type 4 numbers with the phone keyboard → জমা দিন | Keyboard does not cover the boxes; "অনুমোদনের অপেক্ষায়" |
| 2 | Staff | Same page | Writing boxes visible (not "কোনো হাব নেই"); send works |
| 3 | Hub Manager | Same page → the rider's card → অনুমোদন; the staff card → ফেরত, write a reason → ফেরত পাঠান | Approved / sent back with the reason |
| 4 | Staff | Open the page again | Sees the reason; correct → আবার জমা দিন |
| 5 | Hub Manager | Write the own entry in "আমার" panel | Own card has **no** অনুমোদন button |
| 6 | Zonal | Same page, DEMO Hub → the manager's card → অনুমোদন | Approved |
| 7 | Hub Manager | Menu → মূল খাতা → পিকআপ → today; then the month | Only approved numbers; the day is not "চূড়ান্ত" while open |
| 8 | Hub Manager | খাতা লেখা → হাজিরা খাতা, scroll to the bottom | Save / Submit buttons fully visible above the bottom menu, tappable |
| 9 | Any | Phone **Back** button inside a register page | Goes back one page; the app does not close unexpectedly |
| 10 | Any | Turn mobile data off, open a register page, turn it on again | A clear "no connection" message, then the page loads again |
| 11 | Any | Rotate the phone / large font (Settings → Display) | Nothing cut off; no sideways scrolling |

## 4. Note

`staging.xzmteam.com` serves the `main` branch. PR #300's page changes (the attendance Save/Submit bar fix, the archive
labels) are therefore **not** in this app yet; step 8 checks the current `main`. The HK-A02 database rules (switch guard,
approved-only totals, incomplete day, no self-approval) **are** on Staging and are tested by steps 1–7.
To test #300's pages on a phone before merge, the Staging sign-in has to accept the branch preview address
(`ALLOWED_ORIGINS` of the Staging `auth-login` function) — an Owner decision.
