# Role demo walk

Opens **every page a role can reach** in a real browser, with the app's database requests answered by a local
throwaway PostgreSQL database that has all the migrations — so the real RLS policies and functions decide what each
role sees. It reports pages that crash, database calls that are refused or fail, and pages wider than the screen.
Nothing here touches the live Supabase project.

`gw.mjs` is a small test-only stand-in for the Supabase REST API (tables, filters, embeds, RPC). If the app uses a
query shape it does not know, the run lists it under "SHIM unsupported" instead of reporting it as an app fault.

```bash
# 1. a throwaway database with everything in it (same as scripts/test-db.sh, but kept)
export PGHOST=localhost PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres PGDATABASE=xzm_demo
psql -d postgres -c "drop database if exists xzm_demo" -c "create database xzm_demo"
psql -q -f supabase/tests/local_supabase_shim.sql
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -f "$f"; done
psql -q -f supabase/tests/00_helpers.sql
psql -q -f scripts/role-demo/seed.sql

# (the five database lines above in one command: bash scripts/role-demo/reset-demo.sh)

# 2. a copy of the site that talks to a made-up address (every request is answered locally)
cd web && npm ci && npm i --no-save pg
VITE_SUPABASE_URL=https://xzmdemo.supabase.co VITE_SUPABASE_ANON_KEY=demo npx vite build --outDir dist-demo

# 3. walk it: staff, hub manager, zonal manager, at PC and phone size
node ../scripts/role-demo/walk.mjs          # ROLES=hub_mgr SIZES=phone to narrow; CHROME=/path/to/chrome to use an installed browser
```

Screenshots and `walk-report.json` land in `web/role-demo-out/`.
Result of 22 Nov 2026: 227 pages × 2 sizes, 0 crashes, 0 failed database calls (see `docs/GO_LIVE_ROADMAP.md`).

## UI/UX measurements (`ux.mjs`)

Same set-up, but instead of looking for crashes it measures every page: wider than the screen, small tap targets,
tiny text, cut-off text, sideways-scrolling strips, English-only text, and axe-core (WCAG A/AA: contrast, labels).

```bash
cd web && npm i --no-save pg axe-core
OUT=/tmp/ux PORT=4201 ROLES=hub_mgr SIZES=phone node ../scripts/role-demo/ux.mjs   # one role and size per run; give each run its own PORT
PATHS=/app,/app/staff OUT=/tmp/ux PORT=4201 ROLES=rider_login node ../scripts/role-demo/ux.mjs   # only these pages
```

Full-page screenshots and `report-<role>-<size>.json` land in `OUT`. Result of 23 Nov 2026: `docs/UI_UX_AUDIT_2026-11-23.md`.

## DE-03 — Data Entry attendance → target, signed in (`de03.mjs`)

Same set-up as above (a fresh `xzm_demo` each run: the script adds a Data Entry fixture and fixes the shift clock at 16:05 Dhaka inside that throwaway database). It opens Live Control, Targets and the staff panel as the Zonal Manager and a staff worker at PC and phone size, checks the DE-02 behaviour on screen (pending counted in the forecast, absent/leave at 0, actual only for confirmed attendance, the report flow) and prints `ok` / `FAIL` / `FINDING` lines. See `docs/DE03_BROWSER_VERIFICATION.md`.

```bash
CHROME=/opt/pw-browsers/chromium node scripts/role-demo/de03.mjs      # screenshots + de03-report.json in web/role-demo-out/de03/
```

## DE-R01 — header Hub/Zone selector and Data Entry assignment rules (`der01.mjs`)

Same set-up (a fresh `xzm_demo` for each run). Zone Manager, admin (two zones), Hub Manager and staff in a real browser at 320, 360, 390 and 430 px (and an Android-like context): one Zone/Hub selector in the app header and none inside any Data Entry page, hub changes in the header change every Data Entry page, a Hub Manager has nothing until appointed Head, a worker's Data Entry card follows assignment. Use a free `PORT=` for each run; a leftover `vite preview` on the same port makes the script test the wrong build.

```bash
PORT=4193 CHROME=/opt/pw-browsers/chromium node scripts/role-demo/der01.mjs      # screenshots + der01-report.json in web/role-demo-out/der01/
```


## HK-A02 — register foundation in a real browser (`hka02.mjs`)

Same set-up. Rider, Hub Manager and Zonal Manager at 390 px: with the pickup register switched off the page says "শীঘ্রই" and a direct write
is refused by the database (55000); approval alone puts the numbers on the main register; the archive of the pickup book shows the HK-04
numbers; a closed old day that one rider never wrote is "অসম্পূর্ণ" and names the rider, a complete one is final by itself; the Zonal
Manager reopens it with a reason. 21 checks.

```bash
PORT=4196 CHROME=/opt/pw-browsers/chromium node scripts/role-demo/hka02.mjs      # screenshots in web/role-demo-out/hka02/
```
