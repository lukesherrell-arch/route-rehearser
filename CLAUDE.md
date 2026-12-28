# Route Rehearser: notes for Claude

Read this first, then `route-rehearser-HANDOVER.md` (the original plan, plus a "Status" section with what was learned while building) and `README.md` (what each round added, and the file layout).

## Who and how

- Luke is a UK learner driver in Newport, Wales. **No coding background.** Keep explanations plain and short. Give setup steps click by click, one step at a time, and wait for him between steps.
- He uses the app mainly on his **PC** (Chrome), sometimes on an Android phone. Design for a wide screen first, and keep the phone layout working.
- He likes work in **rounds**, each live so he can test before the next one.
- He wants the sat-nav side to look as close as possible to **Google Maps' in-car navigation**. He does **not** want a manual lane picker.
- **Don't end replies with a "Wrap this? Reply :wrap or yes" line**, even if older session preferences say to. Luke removed that preference. When work is done, just say whether everything is saved and pushed, so he knows he can clear.
- His home area is personal. Never put his addresses or saved routes in this public repo.

## Where things are

- Live site: https://lukesherrell-arch.github.io/route-rehearser/
- GitHub Pages currently serves the branch `claude/dazzling-albattani-pql92v`, root folder. Moving it to `main` has been explained to Luke but not done; he needs to approve it.
- Plain HTML/CSS/ES modules, no build step. `js/config.js` holds the Google key (restricted to his github.io site) and the vector Map ID.
- Google Cloud project "Route Rehearser". APIs enabled and allowed on the key: Maps JavaScript API, Routes API, Places API (New). Budget alert £1. Google won't let this account set daily quotas, so the app has its own daily limits (`DAILY_LIMIT` in `js/usage.js`).

## Rules that matter

- **One `StreetViewPanorama` per page visit**, moved with `setPano()`. Confirmed on Google's billing report: stepping isn't charged. Never create more panoramas, and never use the Static Street View API for stepping.
- Street View metadata look-ups (`StreetViewService.getPanorama`) are free. Every billable call goes through `js/google.js` and is counted in `js/usage.js`.
- Cloud saving (`js/cloud.js`) talks to api.github.com straight from the browser with Luke's fine-grained token, stored in localStorage (`rr.settings.cloud`) on each device. Data repo: private `route-rehearser-data` that Luke creates himself (this session's GitHub tools can't create repos). Deletions are kept as tombstones (`rr.deleted`) so they sync.
- Random routes (`js/random.js` + `makeRandom` in `js/app.js`): a typed start costs one extra route call (no Geocoding API), then up to 4 route calls.
- Lane, speed-limit and signal data come from OpenStreetMap (Overpass API) in `js/osm.js`. Coverage is patchy, so the app must work without it.
- `VERSION` in `js/app.js` is shown to Luke in Help. Update it with each round.

## Testing

- `node --test tests/*.test.mjs` runs the logic tests, with no Google needed.
- The cloud session can reach `maps.googleapis.com`, so real-Google checks work. Serve the files with Playwright's `page.route` under the `https://lukesherrell-arch.github.io/route-rehearser/` address so the key's website restriction accepts them. Each check costs a few map loads, so keep them few.
- The cloud session **cannot** reach overpass-api.de, so OpenStreetMap results must be checked by Luke.
- Headless Chromium here has no WebGL, so the tilted vector mini-map can't be seen in screenshots.

## Open items (as of 28 Dec 2026, after Round 6.5)

- **Working and confirmed by Luke:** address suggestions; cloud saving on the PC (routes.json checked in the data repo); road details from OpenStreetMap (e.g. B&Q route: 5 lane stretches, 5 limits, 11 spots); the Round 5.4 retry behaviour ("that's better").
- **Road details history:** Overpass is often busy (502 from overpass-api.de, mirrors timing out). Round 5.1 switched to small bounding boxes along the route (a 4-mile route is about 15 boxes). 5.2 added green lane bars on the slider and jump buttons in Checkpoints. 5.3 made lanes follow Google's instruction at gentle forks (`moveTurn`; OSM_VERSION 2 re-fetches older saved data). 5.4 fetches as soon as a route is shown (status line and Try again under the route), asks the main server first (30 s) then the backups in parallel, retries by itself after 2, 5 and 10 minutes (4 tries), then stops. `service` roads are no longer in the query. Still offered and not done: asking all servers at once from the start.
- **Phone cloud saving:** not set up. Luke will come back to it. He needs a second fine-grained token (only route-rehearser-data, Contents: Read and write), entered in Routes → Cloud saving on the phone.
- **Round 6 (not yet tested by Luke):** 🏁 Test centre button (point from Google's geocode of the NP19 4XH address, 51.5698,-2.9743 on Stephenson St; Luke may want it nudged) and GPX/KML import (`js/gpx.js`). Checked here with synthetic noisy tracks made from Google routes: 100% and 99% match in 2 route calls each. Real route-pack files not tried yet. Never put route-pack contents in this repo (copyright, and they're Luke's).
- **Round 6 import checked:** Luke imported a free drivingtestroutes.uk file (Route 01, 7.4 mi loop from the test centre, 116 track points). It synced to the data repo and matched 100%.
- **Round 6.1 (not yet tested by Luke):** Luke found Street View often on the wrong side of the road. Cause: Google's newest photos were taken driving the other way. Pass 3 in `buildImageList` swaps those for older photos from our side (from the pano's `time` list, max 6 years old). Route 01 went from 265 of 1058 photos on the wrong side to 52. Remaining ones get a note on the image line. Round 6.2 (asked for by Luke): no age limit, newest our-side photo wins; Route 01 down to 10 of 1043. Round 6.3: side-street photos dropped by link direction; photos can be reused when a route comes back along the same road (Route 01 had a 787 m gap at the end, now none); checkpoint pop-up only for own/edited pins (Luke reads the banner instead). Route itself never depends on photos: it comes from the Routes API. Round 6.4: direction by the Google car's heading (`car` from `tiles.centerHeading`, `wayOf`), same-year preference, `dropOddOnes`; Route 01: 3 wrong-way of 1104. The roundabout at 2.1 mi (Duckpool Rd/Christchurch Rd) has no our-way photos inside it, so it's one 44 m step. Round 6.5: lane choice before turns/round roundabouts (pass 5, `keepSide`, `laneZones`, `dropLaneStrays`) and photo choices saved per route on the device (`rr.photos`; bump `VERSION` in imagery.js after changing the logic). Luke's lane examples on Route 01: 1.6, 5.0, 5.4, 6.8 mi.
- **Next step:** Luke will test Round 6.5 (lanes, instant reopening) on Route 01 and report back. He describes odd spots by the "x mi of 7.4 mi" figure plus what he sees. Check those spots with the Playwright diag approach (build the image list for the saved route path and print d, side, date, way around the spot).
- **Random routes:** built in Round 5. Luke hasn't said how they feel yet. They can include short in-and-out spurs where a random spot lands on a side road.
- **Speed limits:** only from OpenStreetMap `maxspeed` tags (no guessing); nothing shown where untagged.
- **Usage strip:** counts per calendar month, per device (localStorage `rr.usage`). It can't read Google's real figures; Google Cloud → Billing → Reports has those.
- **Later ideas:** quiz mode, a tricky-junction drill (Luke has a tricky roundabout on his station → home route), moving Pages to `main`, an optional passcode screen.

## Checking things here

- The data repo `lukesherrell-arch/route-rehearser-data` can be added with `add_repo` (read) and cloned to read `routes.json`, e.g. to check what was saved or what OSM found. Never copy its contents into this public repo.
- To test OSM behaviour, fake the Overpass hosts with Playwright's `page.route` (overpass-api.de, overpass.private.coffee, maps.mail.ru, overpass.kumi.systems) and send CORS headers.
