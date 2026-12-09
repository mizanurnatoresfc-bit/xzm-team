# EM-358 — Release 01: New ID (7-step wizard) + Employees Files

Issue #358 · PR #359 · branch `claude/em-358-new-id-files-release-01` · 2026-12-09 (Asia/Dhaka)
State: **REVIEW** — frontend only, nothing applied to any database, nothing released to production.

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
