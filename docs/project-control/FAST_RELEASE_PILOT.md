# Fast Release pilot — 2026-12-14

This is an intentionally narrow, fail-closed exception to the existing staging requirement, not a staging bypass for arbitrary changes.

## Fast UI
Only the exact two before/after Git blobs reviewed in PR #398 qualify: AppDownloadCard.tsx and its footer-only smoke test updates. Both paths must be regular modified files, with no additional files or altered blob, mode, rename or deletion. The actual GitHub PR merge checkout must have the event's base and head commits as parents, and the PR must originate in this repository. Missing or mismatching evidence falls back to normal staging requirements. Manual dispatch and release-candidate branches/labels never qualify.

Required Release Gate stays in force. Fast UI must pass a real production bundle build (TypeScript included), full mocked-browser smoke (including auth-grants, rider and sorting) and offline regression. A skipped, failed or cancelled Fast UI job cannot pass. No production or staging credentials are supplied to this job. The normal Website workflow also remains unchanged; this pilot repeats some offline checks to keep the blocking gate self-contained. Build reuse is a later optimization, not implemented here.

## Standard and critical
All other PRs retain the existing module-selection, staging and Android rules; existing backup/migration gates remain untouched. This pilot does not introduce an exception for any account/financial logic, login, roles, permissions, database, storage, dependency, global CSS, APK signing, CI configuration or other changed files. It does not grant approval for future logo or CSS changes. New Fast UI entries require a separately reviewed policy change.

## Rollout
This policy PR itself must satisfy the ordinary Release Gate and receive independent review and owner approval before merging. It cannot qualify for its own Fast UI exception. After merging, sync PR #398 with main, confirm exact match, run required gate, then verify the Cloudflare Pages production deployment and footer. Keep normal gate required; do not change repository protection. If the pilot fails, revert the policy PR through the normal gate, or use the normal staging path. No new production deployment or APK publication is performed here.
