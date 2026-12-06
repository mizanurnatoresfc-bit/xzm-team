# Staff work-count reminder

- Scope: Staff panel only. No permission, migration, backend, or production change.
- Failure reproduced in Chromium at 1366 px and 390 px: the work data arrived before the role layout, so `/app/staff#wf-ops` did not scroll to the form after it mounted.
- Fix: wait for the work section to be rendered before scrolling. The same tests confirm a job layout that hides the section stays hidden for workers who do not owe a report.
- Evidence: TypeScript + Vite build and 6/6 focused browser assertions passed. Mock responses; no authenticated DEMO Hub or Android checks yet.
- Overlap: leave Fleet #337, SCC #323, and the legacy Staff removal draft #156 separate.
- Next: verify the current commit's Website CI and preview, then smoke-test the reminder for assigned DEMO Hub staff on Web and Android. Not approved for production.
