# Staff work-count reminder

- Scope: Staff panel only. No permission, migration, backend, or production change.
- Failure reproduced in Chromium at 1366 px and 390 px: the work data arrived before the role layout, so `/app/staff#wf-ops` did not scroll to the form after it mounted.
- Fix: let the mounted work-count section handle the deep link instead of the parent guessing when its children are visible. This handles both delayed layout and the Data Entry shift loading last. Workers with no reporting duty still cannot reveal a hidden form via this link.
- Evidence: TypeScript + Vite build and 10/10 focused Chromium assertions passed at 1366 and 390 px (plus six login/recovery controls). The previous build failed both late-Data-Entry cases. Synthetic responses only; no authenticated DEMO Hub or native Android proof for this fix.
- Overlap: leave Fleet #337, SCC #323, and the legacy Staff removal draft #156 separate.
- Next: verify the current commit's Website CI and preview, then smoke-test the reminder for assigned DEMO Hub staff on Web and Android. Not approved for production.
