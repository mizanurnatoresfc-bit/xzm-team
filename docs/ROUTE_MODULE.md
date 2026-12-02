# রুট মডিউল / Route module

*24 Nov 2026 — owner: "রুটের যত কাজ যত মেনুতে আছে সব এক জায়গায় করো; রুটে লোকেশন যোগ করার ফিচার আরও উন্নত করো; ফিউচারে হাইলি আপগ্রেড হবে — মডিউল।"*

All route work is **one page, `/app/routes`**, with one menu group "রুট". It used to be four pages in four menus:

| Before | Now |
|---|---|
| জোনাল প্যানেল → রুট ম্যাপ (জোন) `/app/zonal/routes` | `/app/routes` (parts: ম্যাপ, রুট তালিকা, লোকেশন যোগ, এলাকা ও সাজেশন, কাভারেজ, পার্সেল ও পরামর্শ, চেক-ইন, সতর্কতা, জোনের নিয়ম) |
| ম্যানেজার প্যানেল → রাইডার রুট (হাব) `/app/hub/routes` | `/app/routes?tab=hub` |
| ম্যানেজার প্যানেল → আজকের পার্সেল পরিকল্পনা `/app/routes/plan` | `/app/routes?tab=plan` |
| সর্টিং সেন্টার → সর্টিং টু হাব রুট `/app/sorting/routes` | `/app/routes?tab=sorting` |

The four old addresses still work: they redirect (keeping `?zone= ?hub= ?route=`), so bookmarks and notification links are safe.
No database change: the module uses the same tables and functions as before (`route_save`, `route_zone_overview`, `route_place_save` …).

## How the page is built

```
web/src/lib/routeAccess.ts     constants: the page, the permission lists, the old addresses        (pure, no imports)
web/src/lib/routeModule.ts     THE LIST OF PARTS ("panes"), who sees which, old-address redirects    (pure)
web/src/lib/routeChecks.ts     THE LIST OF WARNING RULES ("what needs fixing")                       (pure)
web/src/lib/routeLocation.ts   THE LOCATION ENGINE: sources, search, assess, bulk                     (pure + 2 network calls)
web/src/lib/routeGeo.ts        points, distance, order, reading a pasted location                    (pure)
web/src/lib/routes.ts          the database calls (routeApi, placesApi …) + re-exports routeGeo.ts
web/src/pages/routes/
  RouteModule.tsx              the page: zone / hub pickers, stats, tab bar, route editor, rider picker
  panes.tsx                    PaneCtx (what every part receives) + PANE_VIEWS (part id → view)
  views.tsx                    one small view per part
  RouteEditor.tsx              the route editor + the "many at once" panel
  LocationUI.tsx               LocationAdder, LocationPicker, GpsButton, NoteList (shared by every screen that places something)
  LocationsPane.tsx            the "লোকেশন যোগ" part
web/src/pages/zonal/Route*.tsx the older parts, now plain components the views use (map, table, rules, coverage, places, load, plan)
```

The page address is `/app/routes?tab=<part>&zone=<id>&hub=<id>&route=<id>`. Everything is read from the address, so a refresh or a shared link lands on the same thing.

### Who sees what
Each part lists the permissions it needs (any one). The page opens for anyone holding any of them (`pagePermissions` in `navAccess.ts`).
A role with a saved page list ("শুধু এই কয়টা পাতা") that names an **old** route page keeps exactly the parts that page had (`legacy` in each pane).
Check-ins show only when the zone overview says the person may read them; the hub part (area-name routes for a hub manager) shows only to someone with no zone parts.
The database still decides what can be read or changed; the page only hides what would be refused.

## Adding to the module (the point of this layout)

### A new part (a new tab)
1. **`lib/routeModule.ts` → `ROUTE_PANES`**: add `{ id, icon, bn, en, group, needs, perms, legacy }`. `needs`: `zone` (zone data loaded first), `hub`, `center`, `none`.
   `menu: true` adds a sidebar shortcut (the menu builds its rows from this list). `id` is the `?tab=` value — keep it stable.
2. **`pages/routes/views.tsx`**: `export function MyView({ c }: { c: PaneCtx })`. `c` has the zone overview `c.o`, the picked hub / route, `c.routes` (filtered to the hub),
   `c.canEdit(hub)`, `c.edit(route)`, `c.reload()`, `c.toast()`, `c.go(tab, { hub, route })`.
3. **`pages/routes/panes.tsx`**: `myid: view('MyView')`.
That is all: the tab bar, group heading, permission check, page-list rule, menu shortcut, role-builder row and URL handling already read the list.
`tests/routeModule.test.mjs` fails if a part has no view or a view has no part.

### A new way to find a location
`lib/routeLocation.ts` → `LOCATION_SOURCES`: add `{ id, bn, en, icon, remote, search(q, env) }` returning `Candidate[]`.
`remote: false` runs on every keystroke (keep it instant); `remote: true` runs only when the person presses Enter / "অনলাইনেও খুঁজুন".
Today: `coords` (link / numbers / DMS / Plus Code), `library` (the district's villages, paras, markets), `stops` (stops of other routes), `hubs`, `online` (OpenStreetMap).
Ideas that fit as one entry each: merchant addresses from the database, a company-owned geocoder, a paid places API.
Every screen that puts something on the map — the route editor, the "লোকেশন যোগ" part, a new place in the library — uses the same `LocationAdder` / `LocationPicker`, so a new source reaches all of them.

### A new warning rule
`lib/routeChecks.ts` → `ROUTE_CHECKS`: add `{ id, bn, en, run(overview, { L, n }) → Finding[] }`. The warnings tab, its count and the "লোকেশন দিন" shortcut use it.
`runChecks(o, t, skip)` can leave rules out (a future zone setting can switch rules off).

### A new "is this sensible?" note after a stop is placed
`assess()` in `lib/routeLocation.ts` returns `{ tone, code, bn, en }[]`: today same place twice (this route / another route of the hub, within 60 m),
far from the hub (> 50 km), rough phone GPS (> 100 m), outside Bangladesh, no location. Notes never block saving.

## What the location feature does now (before: tap the map, one name search, "lat, lng" box)

* **One search box over every source.** Type a village → the library answers at once (no network); a pasted Google / OpenStreetMap link, `24.37, 88.60`, Bangla digits,
  `24°22'N 88°36'E`, a geo: link or a full Plus Code → a point; Enter → OpenStreetMap too (leaning towards the hub). A short `maps.app.goo.gl` link is explained, not silently refused.
  Empty box → the places nearest the hub and the last searches.
* **Names come with the tap.** A tap on the map names the stop after the nearest library place (350 m) — else asks OpenStreetMap — instead of "স্টপ ৩" (only while the name is still the editor's own).
* **Checked at once, never blocking.** After a stop is added: duplicate nearby (same route / other route of the hub), far from the hub, rough GPS — with **Undo**.
* **Many at once.** Paste lines or choose an Excel / CSV file (headings নাম / lat / lng / লোকেশন recognised); names without a location are matched from the library, then OpenStreetMap
  (1 per second, can be stopped); every line is shown for checking before anything is added.
* **লোকেশন যোগ part.** Every stop of the zone with no location, route by route: set it on a map picker, or fix many from the library / a file (nothing is saved before the preview is confirmed);
  library places with no location; "নতুন জায়গা".
* **Save to library.** A stop placed by hand can be kept in the place library (`ops.route_setting.edit`) so other routes find it.
* **Phone GPS** shows its accuracy and warns when it is rough.

## Two people editing one route, and the road lines (26 Nov 2026)
* **Save lock.** The editor sends `expected_updated_at` (the route's `updated_at` when it was opened) to `route_save`. If someone saved the route meanwhile the database refuses (SQLSTATE `40001`)
  and the editor shows "changed by someone else — reload". Not sending it keeps the old behaviour. Any write to the route row (even the typed parcel average) changes `updated_at`, so a refusal can be a false alarm: reopen and edit again.
* **Light zone data.** `route_zone_overview` no longer carries `road_path` (only `has_road`). `routeApi.roadPaths(zone)` → `route_road_paths` returns the lines; `RouteModule` fetches them only while the map tab or the editor is open
  and merges them into `o.routes[].road_path`, so every part keeps reading `route.road_path` as before. A new part that draws road lines should be placed in the "needs roads" rule in `RouteModule.tsx` (`needRoads`).
* **Plan arithmetic** lives in `lib/routePlanCore.ts` (pure, tested by `npm run test:plan`); `lib/routePlan.ts` keeps the database calls and re-exports it.

## Offline check-in (27 Nov 2026)
The rider's "এখানে পৌঁছেছি" works with no internet. The Android app is the live site in a WebView (`capacitor.config.json` → `server.url`), so the site itself must open offline.
* **The app opens offline.** `public/sw.js` (registered in `main.tsx`, built site only) keeps the page shell and every `/assets/*` file (`precache.json`, written by the build, lists them; fetched quietly after an update, only the new ones).
  A page load asks the network first (6 s), so an online person always gets the newest app. The service worker never touches database / login calls (another site), `/version.json`, `/download/*`, `/offline.html` or any non-GET.
  **Switching it off** and **changing its rules** are described at the top of `sw.js` (bump `CACHE_VERSION`). The ordinary smoke test blocks service workers; `tests/offline.mjs` needs them.
* **A signed-in person is not thrown out.** `AuthProvider` keeps the permissions, page list and password flag after each load (`lib/authOffline.ts`) and uses them when the load fails for lack of internet. With an expired access token and no internet the stored login names the person
  (the library would retry the renewal for minutes); the library renews it by itself when the internet is back. Waiting is limited (4 s for the session, 8 s for permissions) so a weak signal does not freeze the app.
* **The route is kept.** `MyRouteCard` saves `my_route_today` each time it loads; with no internet it shows the saved copy with a notice. `StaffPanel` shows the card when a saved route exists.
* **The check-in is kept.** No internet (or no answer in 12 s): `lib/routeOffline.ts` keeps the GPS reading with the time it was taken, per login, on the phone. It is sent oldest first when the page opens, when the phone goes online, when the app comes to the front and every minute while something waits
  ("এখনই পাঠান" does it by hand). The next stop moves on and the stop shows "ফোনে সেভ — পাঠানো বাকি". A refusal (not on your route, check-in switched off, a stop without a location …) is shown once with its reason and dropped; "no internet" and "login expired" keep everything and never use up a try.
* **The database** (`20261127040000_route_checkin_offline.sql`): `route_checkin` takes `p_at`, the time of the reading — not in the future (5 min slack), not older than 48 h, counted for the Bangladesh day of that time; an older reading never replaces a later one; "near stays near" holds.
  Published before the migration, the site still checks in online as before; late check-ins wait on the phone (function-not-found is treated as "not now") until the migration is applied.
* **Not covered:** map tiles are not kept (offline the map is blank, the pins and the list still work); a person who never opened the site online on that phone has nothing saved; pages that need the database (other than the route card) show their normal error offline.

## Tests
```
npm run test:routes   # lib/routeGeo, routeModule, routeChecks, routeLocation + wiring (App.tsx, AppShell, panes ↔ views)   — 22 tests
npm run test:plan     # lib/routePlanCore: capacity, sharing whole parcels, the suggestion, the spread over routes — 16 tests
npm run test:checkin  # lib/routeOffline + lib/authOffline: the check-in queue, what is dropped and what waits, the saved login — 19 tests
npm run build && CHROME=<chromium> npm run test:offline   # a real browser with the internet switched off (service worker, saved route, queued check-in sent with its time)
npm run test:nav      # the one navigation rule (also covers /app/routes and the old addresses)
npm run build && CHROME=<chromium> npm run test:smoke   # the route scenario of the smoke test now runs on /app/routes
```
`test:nav` has two failures that were there before this change (the phone-tab test for `/app/hr/leave` and the "old addresses keep their query" test for a bare `<Navigate to="/app/staff/list">`); they are unrelated.

## Not done / next
* The editor cannot drag a pin; moving a stop is "choose it, then tap the map".
* Place search and the road line use the free public OpenStreetMap / OSRM services from the browser; a busy service is reported and the rest keeps working. A paid or self-hosted geocoder would be one more source.
* Short Google links cannot be opened from a browser app (the redirect is blocked); an Edge Function could resolve them.
* The hub part still saves area names only (no GPS): giving a hub manager the zone-level `ops.route_setting.*` permissions gives them the full map editor for their hub.
* Sorting-centre → hub routes are still drawn as a diagram, not on the real map (their stops are hubs, so they could be drawn from the hubs' GPS).

## ROUTE-FINAL-01 — Smart Route Planning final completion (2 Dec 2026)
Audit of the whole Route Centre against the owner's workflow (attendance → plan → zonal approval → publish → rider → GPS). Already there and verified:
attendance-based presence (`route_presence`, morning input first), parcel distribution and backup cover (`suggestPlan`: same route → riders without a route → near routes → helpers → overload),
zonal approve / send back / reopen, publication as numbered versions with rider notifications (`route_plan_decide` → `route_plan_notify`), resend (`route_plan_resend`), offline GPS check-in.
Gaps found and closed (migration `20261202130000_route_final01_lock_automation.sql`, rollback `docs/ROUTE_FINAL_01_ROLLBACK.sql`):

| Gap | Fix |
|---|---|
| **Manager submit lock** missing: after "send for approval" the hub manager could still change the plan (UI and `route_plan_save`) | A sent plan is locked for everyone without `ops.route_plan.approve` — trigger on `route_day_plans` and `route_day_riders` (SQLSTATE `55000`), so every writer (save, PDF numbers) obeys it. The UI disables the form and shows a lock banner. |
| No way back for the manager | `route_plan_recall(plan, note)` — "ফেরত নিন" while nobody has decided (needs `ops.route_plan.edit`). |
| Sending / sending back / reopening were silent | Every status change writes `route_plan_events` (`submitted`, `auto_submitted`, `recalled`, `sent_back`, `reopened`) and notifies the next person (zonal managers on submit/recall, hub managers on send-back/reopen). `route_plan_timeline(hub, date)` gives the page the history and the clock. |
| No time-based automation for the plan | Zone rules `due` (HH:MM), `auto_send` (off by default), `approve_min` (5–240). Job `route-plan-tick` (pg_cron, every 5 min, `private.route_plan_tick`): reminder to hub managers after the due time, auto-send of a finished draft when the zone wants it, alert to zonal managers when a plan is missing or waits for approval longer than `approve_min`. Each alert once per hub and day (`private.route_plan_alerts`). |
| **Backup rider could not GPS check in** on the route they cover (check-in only knew `rider_routes`) and did not see that route on the staff panel | `private.route_rider_routes`: own routes + routes today's *published* plan gives the person. `route_checkin` and `my_route_today` use it (`regular`, `today_parcels`); the staff panel shows the card and marks "আজ ব্যাকআপ". |
| **Crash**: plan page threw when a person's presence came from the morning input (source `morning` unknown to the label map) — i.e. for every hub after its morning input | label added and guarded. |

UI (mobile first): steps strip (খসড়া → জমা → অনুমোদন ও প্রকাশ) with the due-time chip (red when overdue), lock banner, collapsible history, the action bar sticks to the bottom of a phone screen (44 px buttons), the zone figures are hidden on the day panes and become one sideways strip on phones.

**Owner decisions (not changed here):** rider GPS check-in still needs `ops.route_visit.create`, which no role holds (Super Admin grants it per role or person; the zone switch `checkin_open` stays). `auto_send` is off by default. On staging the push sender (`push-send` cron) is off, so notifications are stored but not pushed to phones.

Tests: `supabase/tests/…_route_final01.sql`, `npm run test:routeplan` (real browser, faked answers, 320/390/430 px), release-test module `route` (`MODULES=route`, real DEMO logins on staging).
