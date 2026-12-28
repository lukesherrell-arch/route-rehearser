# Route Rehearser

A personal web app for rehearsing A→B driving routes in Google Street View before driving them.
See `route-rehearser-HANDOVER.md` for the full plan.

**Live site:** https://lukesherrell-arch.github.io/route-rehearser/

## Round 1 (this version)
- Route builder: From / To, plus tap-to-add via points (drag the numbered pins to move them).
- Rehearse: steps along the route in Street View, locked to the route and facing the way you drive. Grey on the slider = no imagery.
- Controls: step back / forward, play at 1×–8×, slider, Recentre.
- Usage counter (this device, this month) and saved routes.

## Round 2
- Sat-nav banner: next manoeuvre, distance countdown, lane hint (Highway Code roundabout guidance).
- Mini-map that follows you (tap to enlarge). North-up, or heading-up if `mapId` in `js/config.js` is a vector Map ID.
- Checkpoints: auto-made at each junction with a UK tip; add your own with "Pin here"; edit, hide or delete any.
- Routes library: open, rename, copy, delete; export/import a backup file to move routes between devices.

## Round 3
- Route line drawn over the Street View picture (toggle with **Line**). Drawn in the lane Google's camera car used, not on the road's centre line. Assumes flat ground.
- Previous / next checkpoint buttons (⏮ ⏭, or up/down arrow keys).
- Play speeds 1×–4×: faster speeds take bigger jumps, not shorter looks, and slow to every picture near a checkpoint.
- Roundabout lane advice measured from where the exit road straightens out.

## Round 4 (sat-nav)
- On a wide screen the sat-nav is a panel beside the picture: banner, heading-up tilted map with a navigation arrow, speed limit sign, distance to go. ⤡ shrinks it.
- Lane arrows (with the lanes to use lit up), speed limits, traffic lights, crossings, give-way/stop signs and speed cameras from OpenStreetMap (Overpass API, free, no key). Fetched once per route and saved with it.
- Address suggestions while typing (Places API (New), `AutocompleteSuggestion`). Turns itself off quietly if the API isn't enabled.
- Miles and yards by default (setting in Help), carries on where you stopped, old-picture warning, "Refresh tips and road details" button, slimmer layout for a phone held sideways.

## Round 5 (cloud saving, random routes)
- **Cloud saving:** saved routes go to `routes.json` in a private GitHub repository, so PC and phone share them. Set up once per device in Routes → Cloud saving (repository name + fine-grained token with Contents read/write on that repo only). Syncs on start, a few seconds after any change, when the app comes back into view, and with "Sync now". Newest copy of each route wins; deleted routes stay deleted.
- **🎲 Random route:** start (typed or picked on the map), "up to N miles away" and/or "about N minutes", loop back to start or not, avoid motorways (on by default). Random spots are snapped to roads with Street View (free look-ups), then up to 4 tries adjust the size to hit the time. **🎲 Another** makes a fresh one with the same settings.

## Round 5.1–5.4 (road details)
- Lighter OpenStreetMap requests (small boxes along the route), more servers, and the real reason shown when it fails.
- Green bars on the slider where lane arrows show, with jump buttons in Checkpoints.
- Lane arrows follow Google's instruction at gentle forks ("Slight left").
- Road details are fetched as soon as a route is shown, with a status line under it. If OpenStreetMap is busy it tries again by itself after 2, 5 and 10 minutes, then stops and offers "Try again".

## Round 6 (test centre, route files)
- **🏁 Test centre:** puts the Newport (Gwent) test centre (Stephenson Street, NP19 4XH) in From, and in To on a second press. Also a start button in 🎲 Random (no extra route call). Typing "test" offers it as a suggestion.
- **📂 Route file / Import…:** reads GPX (tracks, routes or waypoints) and KML (lines, gx:Track or pins); drag-and-drop on the PC too. `js/gpx.js` picks up to 18 via points in the middle of straight-ish stretches (with the track's heading, so dual carriageways go the right way), then up to 2 more route calls add vias where Google's line and the track part (max 25). Saved automatically, with the track kept as grey dashes on the map and a "follows the track for N%" figure. Up to 8 routes per import; re-importing the same file updates rather than duplicates.
- Usage now also counts routes with 11+ via points (Google bills those as "Routes Pro", 5,000 free a month).

## Round 6.1 (Street View from your side of the road)
- Where Google's newest photos were taken driving the other way, the app now uses Google's older photos from the left-hand side, if they're from the last 6 years (`maxAgeYears` in `js/imagery.js`). It also searches from a spot 3 m left of the route line. On the test centre route this cut other-side photos from about 25% to 5%, for about 5 extra seconds of loading (look-ups are free).
- Where there's still only an other-side photo, the image line says "taken from the other side of the road".

## Round 6.2
- No age limit on the older photos any more: the newest photo from our side is used, however old (up to 12 dates checked per spot). Old ones get the usual "old picture" warning. On the test centre route, other-side photos fell from 52 to 10, none in a stretch longer than about 20 m.

## Round 6.3
- A photo is dropped if none of Google's links from it run along the route's direction (`roadAngle` in `js/imagery.js`): those were side streets right by the road (Luke saw "looking at a wall" at 1.6 and 1.9 mi on Route 01).
- Loop routes and in-and-out spurs can use the same photo again further along. Before this, the last half-mile of Route 01 (back down Corporation Road) had no Street View at all; now there are no gaps.
- The checkpoint pop-up over Street View now shows only for Luke's own pins and auto checkpoints he has edited (`edited: true`). The orange marks on the slider are unchanged.

## Round 6.4 (which way the Google car was driving)
- Each photo now carries the Google car's heading (`tiles.centerHeading`, as `car`). `wayOf` compares it with the route: our way (1), the other way (-1), or mid-turn (0). This replaces the side-of-line guess, which was fooled where Google's route line sits off the road's centre (2.1 mi on Route 01: photos on the line were really from the other lane). The side guess is still used if a photo has no heading.
- Older photos are tried newest first, but the same year as the previous swap first, so a stretch stays in one drive. Look-ups are cached per route.
- Pass 4 (`dropOddOnes`) leaves out a single photo that doesn't match the ones either side (years apart, 5 m+ off to one side, or the wrong way), if that leaves a step of 50 m or less, then fills any hole by following links.
- The loading bar now covers the older-photo pass (last 20%).
- The usage strip says which month and that it's this device only.
- Route 01: 3 wrong-way photos of 1104, no gaps, about 55 s to load (1,650 free look-ups). The station → home route: 10 of 599.

## Round 6.5 (lanes)
- `manoeuvres()` now gives each turn a `keepSide` (left/right, from the same Highway Code logic as the lane hints) and roundabouts a `round` length.
- Pass 5 in `buildImageList` (needs `turns`): in each lane zone (`laneZones`: up to 200 m before a turn; round a roundabout, inner lane for the first 60% when going right, else outer), working back from the turn, it looks through the older photos at each spot for one taken driving our way at least a lane (1.8 m+) towards the wanted side, preferring the same drive as the photo after. It stops after 3 spots with nothing better. `dropLaneStrays` then leaves out one or two photos a lane the wrong way from both neighbours.
- Route 01: 1.6 mi now in the left lane up to the left turn (was the right-turn lane), 5.4 mi left lane round the first exit, 6.8 mi left lane for the slight left. 5.0 mi (Hartridge Farm, 3rd exit) moves to the right lane just before the roundabout; Google has nothing further back.
- The chosen photos are saved on the device (`rr.photos`, 30 days, newest 8 routes, about 140 KB each; `VERSION` in imagery.js redoes them when the logic changes). First open of Route 01 about 70 s, then instant.

## Files
- `index.html`, `css/app.css` — the page
- `js/app.js` — screens and buttons
- `js/google.js` — every Google call (and the usage counting)
- `js/imagery.js`, `js/geo.js` — picking the right Street View image for each point
- `js/checkpoints.js` — manoeuvres, banner, checkpoints and tips
- `js/overlay.js` — the maths for the route line over Street View
- `js/osm.js` — lanes, speed limits and signals from OpenStreetMap
- `js/units.js` — yards/miles or metres/km
- `js/cloud.js` — cloud saving to a private GitHub repository (merge rules are tested)
- `js/random.js` — random route maths
- `js/gpx.js` — reading GPX/KML route files and choosing via points to follow them
- `js/config.js` — the Google key (restricted to this site)

Tests (no Google needed): `node --test tests/*.test.mjs`
