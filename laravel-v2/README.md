# XZM TEAM 2.0 — Laravel foundation (isolated prototype)

Status: source prototype, not production-ready. No connection to existing Supabase, no credentials, no employee records and no live writes. Existing React/Capacitor app remains unchanged.

## Run locally
Requires PHP 8.3+, Composer, PHP SQLite/PDO and normal Laravel extensions.
From repository root, run:
```sh
bash laravel-v2/setup.sh
cd laravel-v2/local-app
php artisan test
php artisan serve --host=127.0.0.1
```
Open http://127.0.0.1:8000. The demo is a read-only module inventory, not an authenticated employee portal. Do not expose it to the public.

## Migration source of truth
- README.md and web/package.json: React/TypeScript/Vite, Supabase, Capacitor Android.
- docs/GO_LIVE_ROADMAP.md and docs/PROGRESS.md: historical baseline, not current production snapshot.
- supabase/migrations and supabase/tests: authoritative legacy constraints, RPCs, scoped RBAC, audit and workflow behavior.
- web/tests and release tests: UI and workflow parity evidence.
- The November 22 audit recorded 153 RLS-protected tables; current inventory must be refreshed before migration.
- Do not discard Supabase Auth, RLS, storage policies or RPCs until replacement parity is demonstrated.

## Build phases
1. Inventory every legacy route, table, permission, RPC, storage bucket and scheduled task; make a parity matrix.
2. Native Laravel authentication and scoped organization/zone/hub authorization; default-deny; explicit account migration plan (no plaintext passwords), immutable audit, least privilege.
3. Employee & files: 7-step NID front/back, OCR, photo, form, preview, submission, authorized company Excel export. Private file storage; separate submit/download permission.
4. Attendance and hub registers; manager approval, return reason, staff self-service. Accounts category requests -> approval -> ledger -> daily sheet, decimal BDT, transaction locks and idempotency.
5. Data entry, route/rider assignment, sorting, driver/helper, operations, reports, notifications.
6. Versioned authenticated API and Capacitor Android migration; avoid changing signing identity; device/offline tests.
7. Rehearse migration on a disposable DB; reconcile row counts, money totals, file checksums and permissions; test five DEMO roles; backup/rollback and owner-approved cutover.

## Decisions
Laravel 13, PHP >=8.3, modular monolith, Blade prototype (Livewire/Filament evaluation later), PostgreSQL production target, Asia/Dhaka business dates, existing production untouched. SQLite local scaffolding only. No duplicate live writes. Actual data migration and production deployment require separately verified access and approval.
