# Sorting dispatch: reset the route when switching centers

- Scope: existing Sorting Center parcel handovers and dispatch. No new module, permission changes, staging writes, or Production changes.
- Reproduced in a desktop browser: after switching centers, the previous route remained selected in state and the dispatch action stayed enabled.
- Fixed: initialize the parcel page per center. It starts with no selected route and does not retain another center's open handover state. Browser checks now require a fresh choice and assert the dispatch request names the newly selected center's route.
- Evidence: TypeScript/Vite build and targeted desktop (1366 px) and phone-width (390 px) Chromium passed with intercepted APIs.
- Staging read-only snapshot (2026-12-06): DEMO Hub has no linked Sorting Center; no active sorting center in the DEMO zone and no sorter/loader assignment for that hub. Those are test prerequisites; this is not authenticated Web, native Android, or proof of per-role grants.
- Next: provision dedicated staging-only fixture center and staff via approved account tools, then exercise send and receive as distinct identities. No production deploy or merge without owner approval.
