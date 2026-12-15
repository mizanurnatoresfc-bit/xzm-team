# XZM login V3 rollout

Only new.xzmteam.com. Do not overwrite the existing app with the test overlay. Its Laravel 12 fixture uses company_id/mobile and differs from the current mobile/email site and the unrelated laravel-v2 admin prototype.

Run bash laravel-login-v3/verify.sh on an isolated Ubuntu runner with PHP 8.3, Composer, SQLite, Node and Chrome. It creates a disposable project. Check GitHub Actions results at the exact candidate SHA before promotion.

## One-time hosting integration

1. Identify the authoritative deployed source and PHP version. Confirm SSH, Python 3, public root and dedicated release account support. Back up current files and database. If SSH is unavailable, leave deployment disabled.
2. Integrate the login controller in the actual source and preserve existing account access, session and password recovery behavior. Verify CSRF, form field names, route('login'), company IDs, phone normalization, existing email login and scoped dashboard access on a test copy. The receiver expects an existing resources/views/xzm-login.blade.php and public/ at the Laravel root. Verify template recompilation and asset delivery. No production migrations or authentication changes are performed by this release job.
3. Install receiver.py outside the document root with a dedicated restricted SSH key forced to run python3 /absolute/path/receiver.py /absolute/laravel/root. Disable forwarding and PTY for that key. Treat it as app-level deployment access. Allow writes only to required view, asset and private backup locations. Verify host key independently.
4. Protect laravel/v2-foundation and restrict GitHub environment new.xzmteam.com to that branch. Configure environment secrets XZM_DEPLOY_KEY and XZM_KNOWN_HOSTS and variable XZM_SSH_TARGET (user@host, port 22). Do not store credentials in Git. Set repository variable XZM_V3_DEPLOY to enabled only after the compatibility check and successful isolated tests. Merge the reviewed changes into that branch to trigger the job. Never merge this prototype into old site main.
5. Release check covers login HTML revision only. Test actual login separately. On failed marker check the job requests xzm-rollback with that release SHA. Backups are private under storage/app/xzm-login-releases. Set XZM_V3_DEPLOY to disabled to suspend further pushes.
