# EM-358 — Release 01: New ID (7-step wizard) + Employees Files

Issue #358 · PR #359 · branch `claude/em-358-new-id-files-release-01` · 2026-12-09 (Asia/Dhaka)
State: **REVIEW — staging complete, production NOT changed.** Part 2 (§7, "Final Backend Completion", Owner's brief of 2026-12-09 16:53) added one
row-only migration, applied to STAGING after the isolated database run. Production waits for the Final Integration Audit.

## 1. What was built

Employment Management → **Employee ID & Files Management** (`/app/employee/id-files`), one nested section.

| Page | Address | Who |
|---|---|---|
| Section home | `/app/employee/id-files` | `hr.application.create` or `hr.request.approve` or `hr.company_format.view` |
| New ID Creation (7 steps) | `/app/employee/id-files/new`, `/new/:employeeId` | preparer: `can.request_new`; anyone else in scope: read-only status |
| Employees Files | `/app/employee/id-files/files` | as the section; the company Excel only with `can.company_format` (zonal) |

Existing pages are linked, not copied: request inbox (`/app/zonal/requests`), Active / Inactive / Transfer (`/app/staff/list`,
`/app/employee/records`), Format Studio (`/app/employee/formats`), Company Format Download (`/app/employee/formats/download`).

## 2. Existing backend that is reused (no migration, no new RPC, no new table or bucket)

| Step | Existing call | Notes |
|---|---|---|
| open the draft (after step 2) | `hr_start_application` | applicant + draft application; row security: the preparer's open draft |
| save a step | `employees` update, `employee_sensitive` upsert, `employee_custom_field_values` | the same writes the old application form made |
| photos | bucket `employee-docs` (private) + `employee_documents` | path `employee/<id>/…`; links are signed for 120 s |
| salary | `hr_propose_compensation` | once, at submit (a pending proposal cannot be edited) |
| send | `hr_request_submit` (ID CREATE) then `hr_submit_application` | the database checks completeness (`hr_application_missing_fields`) |
| approve / reject | `hr_request_decide` in the existing zonal inbox | two-person rule; sets the official ID; writes the joining file (`hr_record_files`) |
| company Excel | `company_sheets` (Format Studio, action `add_new`) + `hr_sheet_people` through `CompanyFormatDialog downloadOnly` | read only; zonal only |
| reference | `hr_lookup_employee`, `hr_reference_request` | the referrer is asked through the existing approval, never set directly |

Application number (request no.), internal record (employee row) and the company's official ID (`employee_code`, set on approval)
stay three separate things. Approval creates no login; the role and the account follow the existing flows.

## 3. The 25 columns → steps

| Step | Columns |
|---|---|
| 1 | Hub Name · Designation (+ Admin / Rider from the post's category; joining date, reporting manager and department only because the database asks) |
| 2 | Name · Phone Number · Alternative Phone Number · Gmail Only for Admin · Blood Group · Date Of Birth · Permament Address |
| 3 | Raferance Name & ID · NID/ Birth Certificate Number |
| 4 | Employee Picture · NID Front Picture · NID Back Picture (or the birth certificate) |
| 5 | Basic · Phn bill · Conveyance · Commission · Pick & Drop · Return · Weight Bonus · Entry Com. |
| 6 | Reason · Remarks · summary · submit |
| 7 | approval status (read only) |

SL is written by the Excel. The Excel layout itself is not in the code: it is the Format Studio sheet.

## 4. Findings that need the Owner's decision (nothing below was changed)

1. **Format Studio sheet has 26 columns, not 25** (production and staging): the original 25 + "Birth Certificate Picture".
   Seven columns are mapped to "blank": Phn bill, Pick & Drop, Return, Weight Bonus, Entry Com., Reason, Remarks. The wizard keeps
   these values with the request (`hr_requests.data`) and, where a profile box exists, in the box — but the Excel shows them only
   after they are mapped in Format Studio (profile boxes for the five pay columns; a typed input or a source for Reason / Remarks).
2. **Production roles lack the employee permissions** this flow needs. `role_permissions` on production holds 18 rows: `manager`
   and `zonal_manager` have no `hr.application.create`, `hr.request.create`, `hr.request.approve`, `hr.employee.view`,
   `hr.company_format.view` (the EM-02A grants are not there). Today only Super Admin could use the flow on production.
   An add-only grant is needed before release.
3. **Zonal Manager cannot see NID photos or NID / birth date / address in the Excel** (no `hr.employee_sensitive.view`, by the
   EM-02A design). Verification of identity papers and a fully filled company Excel need that permission for the zonal role.
4. **Staging DEMO posts have no department** and staging has no department at all, so `hr_submit_application` refuses every
   application there ("department"). A DEMO department on the four DEMO posts is needed before a signed-in staging run.
5. **The Cloudflare preview of every branch is built with `web/.env.production`**, so the preview link talks to the
   PRODUCTION database. It must not be used for test applications.
6. The joining file written on approval uses the zone's staff export layout (`employee_formats`), as before. The company-format
   workbook is made on demand from Format Studio and is not frozen at approval time (kept apart from system records per #354).

## 5. Evidence

- Unit rules: `npm run test:newid` — 13 tests. Menu rules: `npm run test:nav` — 19 tests.
- Browser at 390 px with a faked database: `npm run test:newid-ui` — home; all seven steps (draft opened once after step 2,
  each step saved, three photos to the private bucket, sent once); private fields absent from device storage; resume of a returned
  draft; a dropped network while sending finished by a retry with one proposal and one request; Employees Files per role.
  Screenshots: CI artifact `em358-screens` of the Website workflow.
- Staging database as the DEMO roles, inside one transaction that was rolled back (0 rows left): 30 checks —
  Staff refused; Manager refused for another zone's hub; draft, auto save, resume; upload rule for own draft only; the database's
  gap list; incomplete submit refused (23514); Basic 0 accepted; submitted + in the zonal inbox; no edit after sending; duplicate
  phone and duplicate NID refused (23505); Manager cannot approve (42501); Manager reads no company format and no joining file;
  Zonal approves, official ID set, no login created, joining file written, salary approved; company-format read changes nothing;
  second approval refused.

Not done / not claimed: a signed-in run on the staging site (needs finding 4 and the DEMO password, which only CI holds); a real
Android device (the same React pages run in the app's web view; file picking and the share-sheet fallback are not device-tested);
the Excel checked against the company's original workbook file (only its Format Studio copy was read).

## 6. Rollback

Frontend only: revert the PR. No data shape changed; drafts made with the wizard are ordinary draft applications and stay usable
from the employee profile page.

## 7. Final Backend Completion (Owner's brief, 2026-12-09 16:53 Asia/Dhaka)

Sequence kept: isolated database (CI `database` job) → staging migration → signed-in DEMO run on staging. Production: nothing.

| # | Asked | Done | Where |
|---|---|---|---|
| 1 | DEMO Hub department, test joining file | Staging only: department `DEMO-OPS` on the four DEMO posts (data, no migration). Each staging run of the new release test writes one joining file through the real approval (so far `REC-00007` … `REC-00009`); the made-up person is then taken out with `hr_remove_wrong_entry`, the file stays. | staging data · `scripts/role-demo/em358_staging_web.mjs` |
| 2 | Role permissions for Manager and Zonal Manager | Add-only grants: the EM-02A set again (missing on production) + Manager `hr.application.view`, `hr.document.view`; Zonal Manager `hr.document.view`, `hr.employee_sensitive.view`, `hr.compensation.view`. | migration `20261209120000` §1 |
| 3 | The company's 25 columns; seven blank mappings | Seven optional profile boxes; the sheet loses the 26th column added on 25 Nov and its seven "blank" columns read the boxes; a birth certificate answers "NID Front Picture". Headings and order asserted letter for letter. The sheet's previous version stays in Format Studio. The wizard saves Reason / Remarks in their boxes. | migration §2–3 · `newIdApi.ts` |
| 4 | Limited, duty-based access to NID and private data | Zonal Manager: read only, own zone only (verification + the company Excel; every such Excel is written to the audit log by `hr_sheet_people`). Hub Manager: only the open draft he prepared; after sending, no NID, no private boxes, and the company-sheet reader refuses him (42501). Staff / Rider: nothing. No role got an edit or export right. | migration §1 · SQL test §1, 4, 5, 8 |
| 5 | Duplicate ID, phone, NID; approval safety | Proven in the isolated database and on staging: same phone 23505; same NID 23505 (applicant or employee); official ID already used 23505; sender cannot approve 42501; other hub / Staff 42501; request before its application is sent P0001; second approval P0001; rejection keeps its reason and writes no file; approval makes no login. | SQL test §6–9 · staging run |
| 6 | Cloudflare test preview on the staging database | The Worker's non-production build trigger now has `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` of STAGING as build variables (they win over `web/.env.production`); the production trigger is untouched. The build log prints which database the build talks to. Staging `auth-login` v7 (staging project only) lets the Worker's preview addresses sign in; source kept in `docs/EM358_staging_auth_login_v7.ts`. | Cloudflare · staging edge function · `vite.config.ts` |
| 7 | Automatic Employees Files, Excel download | Staging, signed in: the joining file appears by itself after approval; the company Excel opens with 25 columns, is downloaded, and the file carries the person's row; reading it changes nothing. | staging run |
| 8 | Through PR #359: fixes, migration, CI, proof | this PR | — |

### Changed expectations in older SQL tests
Four older tests stated the previous rule ("a Zonal Manager cannot read NID / birth certificate", "the sheet has 26 columns"). They now state
the Owner's rule above: `70_zonal_management`, `99e_formats_zonal`, `…_company_sheets`, `…_em04_company_format_actions`. The Hub Manager's
"no NID" checks are unchanged or stricter.

### Still open
- The "Raferance Name & ID" column reads the approved referrer (`referred_by_employee_id`). A reference typed by hand, or one still waiting for
  the existing reference approval, shows empty in the Excel until it is approved.
- Android: the same pages run in the app's web view; no device run was made. File picking and the share-sheet fallback are not device-tested.
- The Excel was checked against the Format Studio copy of the company's sheet (its headings as first read from the company's file on 21 Nov),
  not against the original workbook file itself.
- Production: migration `20261209120000` not applied; frontend not merged. Order for release: merge PR → apply the migration → check
  `role_permissions` and the sheet (25 columns, no blank) → one real application by a Manager, approved by the Zonal Manager.

### Rollback of part 2
Migration: the three statements at the bottom of the file (sheet → restore the previous version; boxes → archive; grants → delete the EM-358 rows).
Cloudflare: delete the two build variables of the non-production trigger. Staging `auth-login`: redeploy v6 (the same file without the v7 line).

## 8. Final Production Release preparation (Owner's brief, 2026-12-09 18:02 Asia/Dhaka)

Production: **nothing changed** (two read-only pre-flight queries, see 8.5). PR #359 stays unmerged until the Final Integration Audit.

### 8.1 CI on `fbf3553` (before this section's commit)
`website` ✅ (New ID rules 13/13, 390px browser run) · `database` ✅ (4160 assertions, 0 failing files; EM-358 file 56) ·
`Web E2E (Playwright, staging)` ✅ (EM-358 staging run **55 passed, 0 failed**: request `EM-00013`, joining file `REC-00011`) ·
`Release Gate` ✅ · Cloudflare `Workers Builds` ✅. Netlify checks are neutral (credits ended 27 Nov; not a gate).

### 8.2 Staging database, checked as it stands (project `mbpjvqeizwjjsvnbjerb`)
- Migration `em358_new_id_release` is in the migration list; its three effects are present: the grants of §1 on `hub_manager` and
  `zonal_manager`, the seven boxes, the sheet at 25 columns with no `blank` source (headings letter for letter as in SQL test §2).
- Department `DEMO-OPS` exists; the DEMO post `Rider` belongs to it.
- **Test joining files in two different zones** — DEMO Zone / DEMO Hub: `REC-00007`, `REC-00008`, `REC-00009`, `REC-00011` (one per CI run, real approval by the
  Zonal Manager). DEMO Security Zone / DEMO Other Zone Hub: **`REC-00010`**, made on 2026-12-09 through the same RPC path
  (`hr_start_application` → profile, private boxes, papers, `hr_propose_compensation` → `hr_request_submit` → `hr_submit_application`
  → `hr_request_decide`) as the Super Admin, because that zone has no DEMO Zonal Manager and only the Super Admin is outside the
  two-person rule. Limits of this one: it was driven through the database API, not the screen, and its three paper rows have no
  picture behind them. The made-up person was taken out with `hr_remove_wrong_entry`; the file stays.
  PR #360's archive gate was red only for these two missing fixtures ("Existing joining-file fixture in DEMO-HUB / DEMO-HUB-3"); both exist now.

### 8.3 Duplicates and approval safety (staging, same session)
| Try | Answer |
|---|---|
| same phone `01790000358` again | refused 23505 |
| the same phone written `+8801790000358`, `8801790000358`, `01790-000358`, with spaces | refused 23514 (only the canonical 11-digit form is accepted, so a second spelling cannot slip past the unique index) |
| same NID / birth-certificate number on a second applicant | refused 23505 |
| approval with an official ID that is in use (`990701`) | refused 23505 |
| second approval of the same request | refused P0001 |
| after approval | active, official ID set, no login created, joining file linked to its request |

### 8.4 Cross Hub, Cross Zone, NID privacy (staging, row security as each DEMO account)
| Account | own-zone joining file | other-zone joining file | other-zone employees | private rows of the other zone | identity papers | company sheets | company-sheet reader on an other-zone person |
|---|---|---|---|---|---|---|---|
| 2@ Zonal Manager (DEMO Zone) | reads | **0** | **0** | **0** | own zone only | 4 | answers `{}` (no row) |
| 3@ Hub Manager | 0 | 0 | 0 | 0 | 0 | 0 | refused 42501 |
| 4@ Staff | 0 | 0 | 0 | 0 | 0 | 0 | refused 42501 |
| 5@ Rider | 0 | 0 | 0 | 0 | 0 | 0 | refused 42501 |
| not signed in | refused 42501 | | | | | | |

Each company-sheet read by the Zonal Manager wrote its audit row. Five roles on the pages: rows added to `web/tests/e2e/matrix.mjs`
(`/app/employee/id-files`, `/files`, `/new`: Staff and Rider closed; Hub Manager, Zonal Manager, Super Admin open, other hubs not shown).

### 8.5 Cloudflare preview → staging database
Worker `xzm-team`, trigger "Deploy non-production branches" (every branch except `main`): build variables `VITE_SUPABASE_URL` =
staging, `VITE_SUPABASE_ANON_KEY` = staging publishable key. The `main` trigger has no build variable (unchanged). Build log of
`fbf3553` (build `08d8aea1`): `[xzm] this build talks to the database at mbpjvqeizwjjsvnbjerb.supabase.co`.
Preview: https://claude-em-358-new-id-files-release-01-xzm-team.mizanurnatore-sfc.workers.dev

### 8.6 Integration with PR #360 (`chatgpt/em358-archive-ui-safety`, head `3d499cb`)
No file in common (#360: `HrRecords.tsx`, its own workflow and script). `main` + #359 + #360 merge without a conflict.
#360 reads `lifecycle.record` / `downloadRecord`; #359 only adds `recordBlob` to `lib/lifecycle.ts`. Nothing of #360 was copied or changed.
Its `archive` check should be run again now that the fixtures of 8.2 exist.

### 8.7 Production pre-flight (read only, project `ndgnhvbpmtxrpplgsslz`)
- Roles there are `manager` (11 holders) and `zonal_manager` (1); there is no `hub_manager` role — the migration's `hub_manager`
  lines simply match nothing. All 16 permission codes the migration names exist. `manager` and `zonal_manager` hold only attendance
  permissions today, so the flow is usable by nobody but the Super Admin until the migration runs.
- The sheet has 26 columns and 7 `blank`; applying the migration's rule to it gives 25 columns and 0 `blank`. No profile box
  collides with the seven headings. Sections `personal`, `job` exist. One `ID CREATE` request format. Three unique indexes
  (phone, NID, official ID) present; no duplicate phone among live rows.
- One Zonal Manager only: a New ID application the Zonal Manager prepares himself can be approved only by the Super Admin.
- No zone has its own staff export layout: the joining file is written with the built-in columns.

### 8.8 Release order (after the Final Integration Audit and the Owner's word)
1. Merge #359 (and #360 if the audit passes it) → Cloudflare Pages builds `xzmteam.com`.
2. Apply `supabase/migrations/20261209120000_em358_new_id_release.sql` to production (rows only; idempotent; ~1 s).
3. Check: `manager` holds the six permissions of SQL test §1, `zonal_manager` its six; the sheet has 25 columns and no `blank`; seven boxes.
4. One real application by a Manager, approved by the Zonal Manager; the joining file appears; the company Excel downloads with 25 columns.
Until step 2 the new pages are open to the Super Admin only (the menu row follows the permission), so the order merge → migration leaves no broken page.

### 8.9 Rollback
- Frontend: revert the merge commit of #359 on `main` (Cloudflare redeploys the previous build). Drafts and approved people are ordinary records and stay.
- Migration, in this order, each independent: (3) Format Studio → the sheet → restore the version before the "EM-358" note
  (`select public.company_sheet_restore('<sheet id>', <version>, 'undo EM-358');`); (2) archive the seven boxes (values are kept);
  (1) delete the five EM-358 grant kinds. The exact statements are at the bottom of the migration file.
- Nothing in either direction deletes a person, an application, a paper or a joining file.

### 8.10 Android
`web/tests/maestro/07_em358_id_files.yaml`: Hub Manager signs in to the staging APK built from this branch, opens Employee ID & Files
Management from the menu, sees no company-format download, opens step 1 of the wizard. View only. Result: see the Release Candidate run on the PR.
Still not device-tested: the file picker for the three photos and the share sheet.

---

## Final 7-step order (owner request, 2026-12-09) — branch `claude/new-id-creation-final-elspez`

Built on #359 (`claude/em-358-new-id-files-release-01` @ d3438dd) + #362 (`chatgpt/em358-nid-text-parser` @ 844a152, merged with its history; parser not copied or rewritten) + `main` @ c52df3b.
**No new table, function, policy, bucket or migration.** The only database change of the release stays `20261209120000` (already on staging, not on production).

| # | Step | What changed |
|---|------|--------------|
| 1 | NID front & back (or birth certificate) | Camera (`capture=environment`, Android back camera) + Gallery per side. OCR on the phone with the existing Tesseract helper (`lib/ocr.ts`, `ben+eng`); text goes only to `extractNidText` (#362). NID number filled; editable. |
| 2 | Employee photo | Camera + Gallery. |
| 3 | Personal information | Name (English), Name (Bangla → `full_name_bn`), DOB, address come from OCR marked "from the card"; a person must tick "checked against the card" when OCR filled anything. OCR never overwrites a typed or server value. |
| 4 | Employment information | Hub, Designation, Admin/Rider badge, Gmail (Admin only), department, joining date, reporting manager, Reference. **The server draft is opened here** (the hub is needed) and the pictures held in memory go to the private `employee-docs` bucket. |
| 5 | Salary & commission | Unchanged: Basic, Phn bill, Conveyance, Commission, Pick & Drop, Return, Weight Bonus, Entry Com. |
| 6 | Preview, download & submit | Full summary with Edit per block; Reason/Remarks; **company 25-column Excel before submit** via the existing Format Studio dialog (`CompanyFormatDialog`, action `add_new`, download-only) for users with `company_format` only. Pay not yet saved is laid into the file only (`fill`). Downloading calls no submit/proposal/request. |
| 7 | Approval & official ID | Unchanged: zonal inbox, `hr_request_decide`, official ID, joining file written to Employees Files on approval. |

Security: until step 4 nothing leaves the phone; card text lives only in a ref (never state, storage, logs); NID number, DOB, address, pay never in browser storage; duplicate NID (23505 unique), mobile (`employees_mobile_uniq` + pre-check) and official ID (23505) are enforced by the database (SQL test `…em358_new_id_release.sql` §6).

Evidence (local, this branch): `npm run typecheck` clean; `npm run test:newid` 27/27 (incl. #362 parser 12/12) + `test:nav`; `npm run test:newid-ui` 6/6 at 390px (OCR fill + manual correction, draft at step 4, three uploads, sent once; resume; retry; files; **zonal pre-submit 25-column Excel, nothing submitted**). Staging script and Maestro flow updated to the new order (run in CI with secrets).
