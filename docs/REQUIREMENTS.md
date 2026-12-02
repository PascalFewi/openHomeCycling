# Requirements

Last reviewed: 2026-12-01

Scope: **1.0** means required for the first release. **Later** means planned but not scheduled. The milestone column refers to [ROADMAP.md](ROADMAP.md).

## Trainer and sensors

| ID    | Requirement                                                                                                | Scope | Milestone |
| ----- | ---------------------------------------------------------------------------------------------------------- | ----- | --------- |
| TRN-1 | Pair a smart trainer over Bluetooth FTMS from the browser and read power, cadence and speed.               | 1.0   | M2        |
| TRN-2 | Send the current road gradient to the trainer (simulation mode), so climbs are harder and descents easier. | 1.0   | M2, M3    |
| TRN-3 | ERG mode: the trainer holds a target power set by the workout.                                             | 1.0   | M2, M4    |
| TRN-4 | Heart-rate straps and standalone power meters over their standard Bluetooth services.                      | 1.0   | M2        |
| TRN-5 | Trainer difficulty (share of real gradient applied), gradient smoothing, and a maximum-grade cap.          | 1.0   | M3        |
| TRN-6 | Simulated trainer for development, automated tests and trying the app without hardware.                    | 1.0   | M1        |
| TRN-7 | Recover from a dropped connection: auto-pause, retry, resume.                                              | 1.0   | M2        |
| TRN-8 | FE-C over Bluetooth, Wahoo legacy protocol, ANT+.                                                          | Later |           |

## Engine

| ID    | Requirement                                                                                            | Scope | Milestone  |
| ----- | ------------------------------------------------------------------------------------------------------ | ----- | ---------- |
| ENG-1 | Speed from power using gravity, rolling resistance, air drag, drivetrain loss, total mass and inertia. | 1.0   | M1         |
| ENG-2 | Position is distance along a road, independent of any renderer.                                        | 1.0   | M1, M6     |
| ENG-3 | Fixed time step, deterministic, runs without a browser.                                                | 1.0   | M1         |
| ENG-4 | Ride lifecycle: start, pause, auto-pause, resume, finish.                                              | 1.0   | M1         |
| ENG-5 | Record every ride and export FIT (GPX as fallback).                                                    | 1.0   | M1, M3     |
| ENG-6 | Ride modes: route, free ride, structured workout.                                                      | 1.0   | M3, M4, M6 |
| ENG-7 | Drafting, wind, bike selection.                                                                        | Later |            |

## Map and elevation

| ID     | Requirement                                                                                      | Scope | Milestone |
| ------ | ------------------------------------------------------------------------------------------------ | ----- | --------- |
| MAP-1  | Show the swisstopo map with the rider's live position, the route ahead and an elevation profile. | 1.0   | M3        |
| MAP-2  | Roads from OpenStreetMap, filtered to what a bicycle may use.                                    | 1.0   | M6        |
| MAP-3  | Elevation from swisstopo swissALTI3D.                                                            | 1.0   | M3, M6    |
| MAP-4  | Smoothed gradients with no spikes from terrain noise.                                            | 1.0   | M3, M6    |
| MAP-5  | Correct elevation on bridges and in tunnels.                                                     | 1.0   | M6        |
| MAP-6  | Free ride on any included road, choosing a direction at each junction.                           | 1.0   | M6        |
| MAP-7  | GPX import and A-to-B route planning.                                                            | 1.0   | M3, M6    |
| MAP-8  | Pseudo-3D view: terrain and aerial imagery with a following camera.                              | 1.0   | M7        |
| MAP-9  | Attribution for OpenStreetMap, swisstopo and Mapterhorn always visible on the map.               | 1.0   | M3        |
| MAP-10 | Photorealistic segments from Gaussian splats.                                                    | Later |           |

## Workouts

| ID    | Requirement                                                                                                    | Scope | Milestone |
| ----- | -------------------------------------------------------------------------------------------------------------- | ----- | --------- |
| WKT-1 | Workouts made of steps: steady, ramp, repeats, free ride; targets relative to FTP; cadence targets; text cues. | 1.0   | M4        |
| WKT-2 | Visual workout builder.                                                                                        | 1.0   | M4        |
| WKT-3 | Visibility per workout: private, unlisted, public.                                                             | 1.0   | M5        |
| WKT-4 | Library with search and filters.                                                                               | 1.0   | M5        |
| WKT-5 | ❤ to save a workout; clone a workout to edit a copy.                                                           | 1.0   | M5        |
| WKT-6 | Import and export ZWO files.                                                                                   | 1.0   | M4        |
| WKT-7 | Built-in starter workouts, including an FTP test.                                                              | 1.0   | M4        |
| WKT-8 | Training plans across multiple days.                                                                           | Later |           |

## Accounts and interface

| ID    | Requirement                                                                               | Scope | Milestone |
| ----- | ----------------------------------------------------------------------------------------- | ----- | --------- |
| ACC-1 | Local accounts on each instance; the first user is the admin; sign-up open or by invite.  | 1.0   | M5        |
| ACC-2 | Rider profile: weight, FTP, bike weight, maximum heart rate, units. Weight stays private. | 1.0   | M3, M5    |
| ACC-3 | The app works without an account, storing data in the browser.                            | 1.0   | M4        |
| UI-1  | Home, pairing, ride setup, ride HUD, summary, library, builder, history, settings.        | 1.0   | M2 to M5  |
| UI-2  | Clear message on unsupported browsers.                                                    | 1.0   | M2        |
| UI-3  | HUD readable from a bike at two metres; screen stays awake; every ride action has a key.  | 1.0   | M3        |
| UI-4  | English, German, French, Italian.                                                         | 1.0   | M7        |

## Hosting and project

| ID    | Requirement                                                                         | Scope | Milestone |
| ----- | ----------------------------------------------------------------------------------- | ----- | --------- |
| HST-1 | Self-host with one Docker command on x86-64 or ARM64.                               | 1.0   | M5        |
| HST-2 | Documented HTTPS setup for access beyond `localhost`.                               | 1.0   | M5        |
| HST-3 | Prebuilt Swiss road and elevation dataset as a download, with a reproducible build. | 1.0   | M6        |
| HST-4 | Static build that runs with no server at all.                                       | 1.0   | M3        |
| HST-5 | MIT licence for code; data licences documented separately.                          | 1.0   | M0, M6    |
| HST-6 | CI with lint, type-check and tests on every change.                                 | 1.0   | M0        |
| PTY-1 | Parties: invite friends, ride together, keep-together mode, group workouts.         | Later |           |

## Verification log

What was checked on 2026-12-01, and how. Items marked **open** must be resolved in the milestone named.

| Topic                       | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | How checked                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Web Bluetooth support       | Chrome and Edge on Windows, macOS, Android, ChromeOS. Linux only behind a flag. Not in Safari or Firefox, with no announced plans. On iOS only through third-party browsers such as Bluefy.                                                                                                                                                                                                                                                                                                                         | caniuse, MDN, WebBluetoothCG implementation status                                     |
| Silent reconnect            | `getDevices()` is still behind a flag, so each page load needs one user click to pair.                                                                                                                                                                                                                                                                                                                                                                                                                              | WebBluetoothCG implementation status                                                   |
| Secure context              | Web Bluetooth needs HTTPS or `localhost`. Affects self-hosting (HST-2).                                                                                                                                                                                                                                                                                                                                                                                                                                             | MDN                                                                                    |
| FTMS simulation command     | Confirmed against the specification text (2026-12-02). Op code 0x11 carries wind speed (sint16, 0.001 m/s), grade (sint16, 0.01 %), Crr (uint8, 0.0001) and Cw (uint8, 0.01 kg/m). Request Control must precede commands, the trainer runs one command at a time, and each is confirmed by an indication. The protocol carries no rider weight.                                                                                                                                                                     | FTMS specification v1.0.1, tables 4.15, 4.20, 4.24                                     |
| Resistance level field size | The current GATT Specification Supplement defines Resistance Level in Indoor Bike Data as 1 byte; the original 2017 definition, which trainers in the field were built to, used 2 bytes. Power follows this field, so the parser decides by packet length and handles both.                                                                                                                                                                                                                                         | GATT Specification Supplement (Bluetooth SIG repository), FTMS v1.0.1 revision history |
| Trainer protocol coverage   | Current Wahoo and Tacx firmware supports FTMS; older units may need vendor protocols.                                                                                                                                                                                                                                                                                                                                                                                                                               | GoldenCheetah developer thread, Zwift Insider                                          |
| swisstopo base map          | Vector style `ch.swisstopo.lightbasemap.vt` is live and follows the MapLibre style specification. Older style URLs were retired in January 2025.                                                                                                                                                                                                                                                                                                                                                                    | Live request (HTTP 200), swisstopo docs                                                |
| swisstopo elevation profile | `profile.json` takes a POSTed LV95 line of up to 5000 points and, with `nb_points` equal to the point count, returns heights at exactly those points, with coordinates rounded to the centimetre. CORS is open, so the browser can call it directly.                                                                                                                                                                                                                                                                | Live requests                                                                          |
| swisstopo fair use          | The FAQ still states 20 requests per minute on average; the limits were doubled from January 2025, and a third-party copy of the current terms gives 40 per minute. The app stays under the older figure: requests at least 2 s apart, at most 5000 points each (50 km of route), cached in the browser.                                                                                                                                                                                                            | geo.admin.ch FAQ and notice                                                            |
| swissALTI3D download        | STAC collection `ch.swisstopo.swissalti3d` is live, with 0.5 m and 2 m data in LV95. The metadata licence field reads "proprietary" and points to swisstopo's terms. **Open (M6):** confirm the open-data terms allow redistributing derived elevations, and the exact attribution text.                                                                                                                                                                                                                            | Live request                                                                           |
| Terrain for 3D view         | Mapterhorn serves free terrain tiles (terrarium encoding, 512 px) that include swissALTI3D and work with MapLibre.                                                                                                                                                                                                                                                                                                                                                                                                  | Live request, Mapterhorn and Protomaps posts                                           |
| OSM extract                 | Switzerland extract is roughly 525 to 570 MB. Data is ODbL: attribution and share-alike for derived databases.                                                                                                                                                                                                                                                                                                                                                                                                      | Geofabrik, planet.osm.ch                                                               |
| Elevation on roads          | Terrain models put bridges on the valley floor and tunnels on the mountain surface; the established fix is interpolation between structure end points, plus smoothing.                                                                                                                                                                                                                                                                                                                                              | geOps write-up, Freiburg thesis, GraphHopper post                                      |
| Physics model               | Standard power balance: gravity, inertia, rolling resistance, air drag, divided by drivetrain efficiency.                                                                                                                                                                                                                                                                                                                                                                                                           | Danek, Slawinski and Stanoev (arXiv 2005.04229)                                        |
| FIT export                  | `@garmin/fitsdk` has an encoder, but its licence permits only "internal business purposes" and forbids redistribution and combination with licences that allow modification, so it cannot ship in this app. The licence does allow using the FIT protocol in one's own software. The project therefore has its own encoder, using message and field numbers from FIT profile 21.223. It is tested against `fit-file-parser` (MIT), and Garmin's decoder read a sample with no errors and a passing integrity check. | npm registry, Garmin forum                                                             |
| ZWO format                  | No official schema exists. A community reference documents the elements. We support a documented subset.                                                                                                                                                                                                                                                                                                                                                                                                            | Zwift forum, h4l/zwift-workout-file-reference                                          |
| Node runtime                | Node 26 is the active LTS and is pinned in `.nvmrc`. It runs TypeScript files directly, so the server needs no separate runner. `node:sqlite` is release-candidate, not stable. TypeScript is pinned to 6.0 because typescript-eslint does not yet accept TypeScript 7.                                                                                                                                                                                                                                             | nodejs.org release index, npm registry (2026-12-02)                                    |
| Coordinate conversion       | swisstopo's approximate formulas: WGS84 to LV95 within 1 m of the rigorous REFRAME service at six test points; the inverse alone is about 2.5 m off, so it is refined against the forward formula to the same 1 m.                                                                                                                                                                                                                                                                                                  | swisstopo approximate-formulas PDF, REFRAME service (2026-12-02)                       |
| Bridges and tunnels         | swissALTI3D is bare-earth, so tunnels show the mountain above and bridges the gorge below; on the Klausenpass a tunnel produced a 23 % step. Road bridges and tunnels from OpenStreetMap via the Overpass API, matched by distance and direction, fix it. BRouter's route output does not carry these tags.                                                                                                                                                                                                         | Overpass and BRouter queries (2026-12-02)                                              |
| Demo route accuracy         | Climbing matches net rise within 1 % on the bundled passes, and both summits match their official heights (Furka 2429 m, Klausen 1948 m).                                                                                                                                                                                                                                                                                                                                                                           | Built routes compared with summit heights                                              |
| Existing projects           | Auuki/Flux (AGPL-3.0), bfree, workin and dundring are browser-based trainer apps focused on workouts. None offers real-road riding on national map data or a self-hosted shared library.                                                                                                                                                                                                                                                                                                                            | GitHub                                                                                 |

## Changes from the first draft

- **Parties** moved from 1.0 to Later.
- **Licence** set to MIT.
- **No-server mode** (HST-4, ACC-3) added: verification showed a static HTTPS site is enough for Bluetooth, which removes installation as a barrier.
- **One click to re-pair** per page load is a browser constraint, now reflected in TRN-7.
- **Linux desktop** needs a browser flag; noted under UI-2.
- **Data licensing** split from code licensing (HST-5): the road dataset is ODbL regardless of the code licence.
