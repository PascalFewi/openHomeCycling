# Roadmap

Last reviewed: 2026-12-02

This is the build order for openHomeCycling. Each milestone ends in something a person can ride or use, and has explicit exit criteria. Requirement IDs (for example `TRN-2`) refer to [REQUIREMENTS.md](REQUIREMENTS.md). Facts we checked against live services or current documentation are listed in [the verification log](REQUIREMENTS.md#verification-log).

## Principles

1. **Ride early.** The riskiest parts are hardware (trainers behave differently) and geodata (elevation is noisy). Both are reached by milestone 3, before any account or library work.
2. **The engine is a pure library.** No DOM, no network, no clock of its own. It is given time steps and inputs and returns state. That makes it testable, deterministic, and usable later by a server (parties) or a different renderer (splats).
3. **Local-first.** The app must be fully usable as a static site with no server: pair a trainer, ride, do workouts, export a file. The server adds accounts, sharing and the public library. This keeps the zero-install path alive and makes the server optional.
4. **Position is not pixels.** A rider's position is `(edge id, metres along edge)` on a road graph. The map is one view of that. Splats can become another without touching the engine.
5. **Standards before vendors.** Bluetooth FTMS first. Vendor protocols only when a real user with real hardware needs them.
6. **No copied code from AGPL projects.** Auuki/Flux and others are useful references for behaviour, but this repository is MIT. Protocol knowledge comes from the Bluetooth specifications.

## Architecture

```
apps/
  web/         Vite + React PWA. UI, map view, Web Bluetooth transport.
  server/      Node + Hono + node:sqlite. Accounts, workout library, ride history. Serves the web build.
packages/
  core/        Engine: physics, ride state machine, workout player, route following. Pure TypeScript.
  trainer/     Device layer: FTMS codec (pure), Web Bluetooth transport, simulated trainer.
  geo/         LV95/WGS84 conversion, road graph format and reader, elevation smoothing.
  formats/     ZWO, GPX, FIT import and export.
tools/
  swiss-data/  Offline pipeline: OSM extract + swissALTI3D -> road graph dataset.
```

Stack decisions and why:

| Choice                               | Reason                                                                                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript 6 everywhere, strict mode | One language for engine, client and server. Pinned to 6 until the lint tooling supports 7.                                                                                                              |
| pnpm workspaces                      | Simple monorepo, no build orchestrator until we need one.                                                                                                                                               |
| Vite + React                         | Largest contributor pool. The ride HUD is not framework-sensitive.                                                                                                                                      |
| MapLibre GL JS                       | Open source, renders swisstopo vector tiles and 3D terrain natively.                                                                                                                                    |
| Hono on Node 26 LTS                  | Small, standard `Request`/`Response` API, easy to test.                                                                                                                                                 |
| SQLite via `node:sqlite`, plain SQL  | One file, no database server, no native add-on to compile, so one image builds for x86-64 and ARM64. Release candidate since Node 25.7; the schema is small enough that an ORM adds more than it saves. |
| Argon2id via `node:crypto`           | Built into Node since 24.7, so password hashing also needs no native add-on.                                                                                                                            |
| Vitest, Playwright                   | Unit tests for the engine and codecs, browser tests with the simulated trainer.                                                                                                                         |
| Docker image for the server          | One-command self-hosting on PC, NAS or Raspberry Pi.                                                                                                                                                    |

## Milestones

### M0. Foundation

Goal: a contributor can clone, install and get a green build in under five minutes.

1. Install Node (active LTS) and pnpm in WSL; pin versions in `.nvmrc` and `packageManager`.
2. Create the workspace layout above with empty packages that build and test.
3. Lint, format and type-check config shared from the root (ESLint, Prettier, `tsc --noEmit`).
4. GitHub Actions: install, lint, type-check, test on every push and pull request.
5. `CONTRIBUTING.md`, issue templates, and a short architecture note.

Done when: CI is green on `main` and `pnpm dev` serves an empty app shell.

### M1. Engine core, headless

Goal: a simulated rider completes a synthetic course in a test, with believable speeds.

1. Define the core types: `RiderProfile`, `Course` (distance to elevation), `RideInput` (power, cadence, heart rate), `RideState`.
2. Physics step (`ENG-1`): solve speed from power using gravity, rolling resistance, air drag, drivetrain loss and inertia. Fixed time step, second-order integration (forces and pedal power split symmetrically), speed clamped at zero.
3. Ride state machine (`ENG-4`): ready, riding, paused (by the rider or automatically), finished. Auto-pause on zero power and zero speed.
4. Course follower: distance to elevation and gradient, with look-ahead for the profile display.
5. Recorder (`ENG-5`): one sample per second in memory, with lap and pause markers.
6. Simulated trainer (`TRN-6`): scripted power profiles and a simple "rider" that responds to gradient, behind the same interface the real trainer will use.
7. Tests: flat, steady climb, descent, stop-start. Compare against published reference numbers (for example 250 W, 75 kg rider, flat road, about 35 km/h) within a tolerance. Determinism test: same inputs, identical outputs.

Done when: the test suite covers the cases above and a CLI script prints a ride summary for a scripted power file.

Risk: over-modelling. Drafting, wind and bike choice are out of scope until parties.

### M2. Trainer connection

Goal: a real smart trainer is paired in the browser, shows live power, and changes resistance on command.

1. FTMS codec as pure functions with byte-level tests: Indoor Bike Data parsing (flag-dependent fields), Fitness Machine Feature, Control Point commands and response parsing, Machine Status.
2. Web Bluetooth transport: device chooser filtered on the Fitness Machine service, connect, subscribe, disconnect handling.
3. Control sequence: Request Control, Start, then either Set Indoor Bike Simulation Parameters (gradient) or Set Target Power (ERG). Wait for the indication after each write; queue commands; never send faster than the trainer confirms.
4. Cycling Power and Heart Rate services for standalone sensors (`TRN-4`).
5. Reconnect logic (`TRN-7`): automatic retry on drop, ride auto-pauses, clear banner. A fresh page load needs one click to re-pair, because browsers do not allow silent reconnection.
6. Pairing screen and a diagnostics page: raw values, supported features and ranges, manual gradient and target-power sliders.
7. Hardware test protocol in `docs/`, a checklist anyone can run and report: pair, read power, gradient -5/0/+5/+10 %, ERG 100/200 W, disconnect and recover.

Done when: the checklist passes on at least one physical trainer and the same UI runs against the simulated trainer in Playwright.

Risks:

- Trainer quirks. Older Wahoo units use a proprietary protocol and some older Tacx units use FE-C over Bluetooth. Mitigation: the device layer is an interface; add drivers when a tester has the hardware.
- A trainer accepts one Bluetooth connection at a time. Other cycling apps must be closed. The pairing screen says so.
- Browser support is Chrome and Edge on Windows, macOS, Android and ChromeOS. Linux needs a browser flag. Safari and Firefox do not support Web Bluetooth. This is shown as a plain message, not a broken screen.

### M3. First ride on the Swiss map

Goal: load a GPX route in Switzerland, ride it on the swisstopo map, feel the climbs, and export the ride.

1. Map view (`MAP-1`): MapLibre with the swisstopo Light Base Map vector style, rider marker, route line, follow mode. Attribution shown.
2. GPX import (`MAP-7`): parse track, convert WGS84 to LV95, resample to even spacing.
3. Elevation (`MAP-3`): fetch the profile from the swisstopo profile service for the resampled line, cache it in IndexedDB keyed by route hash. Requests are batched and throttled to stay inside fair-use limits.
4. Gradient pipeline (`MAP-4`, `TRN-5`): smooth elevation over a distance window, compute gradient, apply trainer difficulty and the grade cap, send to the trainer only when it changes by 0.1 % or more and at most about once per second.
5. Ride HUD (`UI-3`): power, speed, cadence, heart rate, gradient, distance, time, elevation profile with position marker. Keeps the screen awake.
6. Ride end: summary screen, FIT export with GPX as the fallback (`ENG-5`).
7. A handful of bundled demo routes (classic Swiss passes) so a new user can ride without finding a GPX file.
8. Publish the static build to GitHub Pages. HTTPS there makes Bluetooth work with no install.
9. Brought forward from M6: bridge and tunnel correction (`MAP-5`) for routes, using OpenStreetMap structures from the Overpass API. Without it the bundled Klausenpass had a fake 23 % wall at a tunnel.

Done when: a full ride of a bundled route on a real trainer produces a FIT file that uploads cleanly to a third-party platform, and elevation gain is within 5 % of the net rise for the bundled pass climbs.

Status (2026-12-02): all steps built and tested against the simulated trainer. Bundled climbs: Furkapass 671 m climbed for 671 m net rise (1758 → 2429 m), Klausenpass 1295 m for 1289 m (659 → 1948 m). Still open: the real-trainer ride and an upload of the FIT file.

Risks:

- Elevation noise makes resistance twitchy. Mitigation: smoothing window and hysteresis are tunable and covered by tests with recorded profiles.
- ~~The JavaScript FIT encoder is recent.~~ Resolved differently: Garmin's SDK licence does not allow redistribution, so the project has its own encoder, checked against an independent parser in CI and against Garmin's decoder once by hand.
- Overpass is a shared public service. Mitigation: one query per imported route, and the route still loads without it.

### M4. Structured workouts

Goal: build a workout, ride it in ERG mode, and exchange files with other platforms.

1. Workout model (`WKT-1`): steps with duration and target (percentage of FTP, absolute watts, ramp, free ride), repeats, cadence targets, text cues. JSON schema with a version field.
2. Workout player in the engine: current step, target power, time remaining, skip, extend, intensity bias (plus or minus a percentage).
3. ERG control: target power to the trainer; free-ride steps and "ERG off" switch back to the road gradient. Revised after checking current practice: no ramp between steps in the app, because trainers already ease into a new target and an extra ramp would shorten short intervals. Targets are clamped and rounded to the range the trainer reports.
4. Workout HUD: target versus actual power, step list, interval countdown, cues.
5. Builder UI (`WKT-2`): add, reorder and edit steps, live graph, duration and load estimate.
6. ZWO import and export (`WKT-6`) for the commonly used elements; unknown elements are reported, not silently dropped.
7. Local storage for workouts and ride history in IndexedDB, behind a repository interface the server will implement later.
8. A starter set of built-in workouts, including an FTP ramp test.
9. Added while building: a workout is ridden on a route, which starts over if the workout outlasts it, or on a flat road without a map. The engine got a looping option for this.

Done when: an imported ZWO file rides correctly end to end on a real trainer, and a round trip (import, export, import) is lossless for the supported elements.

Status (2026-12-02): all steps built and tested against the simulated trainer. Round trips are lossless in unit tests for a Zwift-style file, a workout in watts and every starter workout. The ramp test computes FTP as 75 % of the best minute and can set it. Still open: an imported ZWO file ridden on a real trainer. Laps are recorded at each workout step, but the FIT file still has a single lap; writing one lap per step is a small follow-up.

### M5. Server, accounts and the library

Goal: someone runs one Docker command at home and gets accounts, a shared workout library and ride history.

1. Server skeleton: Hono, `node:sqlite` in WAL mode, numbered SQL migrations tracked in `user_version`, config from environment, health endpoint, serves the web build with a single-page fallback. The web app finds out whether a server is there by asking `GET /api/v1/instance`; on GitHub Pages it is not, and everything stays local.
2. Accounts (`ACC-1`): username and password. Argon2id at the OWASP minimum (19 MiB, 2 passes, 1 lane), stored as a PHC string so parameters can be raised later. Passwords 8 to 256 characters, no composition rules (NIST SP 800-63B). Sessions are random 256-bit tokens in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` over HTTPS); the database keeps only their SHA-256, so a leaked database does not leak sessions. 30 days, extended on use, all others ended on a password change. The first account becomes admin; the admin sets sign-up to open or invite-only and creates single-use invite links. A command-line reset for a forgotten admin password.
3. Profile sync (`ACC-2`): weight, bike weight, FTP, maximum heart rate. Only the owner can read them. Revised: display units move to M7 with the translations, since both touch every number on screen.
4. Workout API (`WKT-3`): create, read, update, delete; visibility private, unlisted (anyone signed in to the instance with the link) or public (also listed). Workouts are validated with the same code as the browser.
5. Library (`WKT-4`, `WKT-5`): public workouts, searched by name, description, tags and author; filtered by duration and focus; sorted by saves or date. Focus is computed, not typed: the power band that contributes most of the workout's load. ❤ saves a workout to your list; copy makes an editable one. Everything on an instance is visible only to its signed-in users.
6. Ride history: upload on finish, list, download again as FIT or GPX.
7. Client storage switch: signed in means the server is the source of truth; signed out means browser storage. On sign-in, workouts and rides already in the browser can be copied to the account once; the browser copies are kept.
8. Docker image (`HST-1`): the server is bundled into one JavaScript file, so the image is the official `node:26-slim` plus two folders and runs as a non-root user. Built for x86-64 and ARM64 in CI, smoke-tested there, published to GitHub's container registry. Data in a `/data` volume; online backup with `node:sqlite`'s backup API.
9. Self-hosting guide (`HST-2`): on the riding PC (`localhost` counts as secure, so Bluetooth works), and from other devices, which need HTTPS: Tailscale Serve (private to your devices), Tailscale Funnel or Cloudflare Tunnel (public).
10. Security: rate limiting on sign-in and sign-up per address and per username, validation at every API boundary, request size limits, Hono's CSRF check (`Sec-Fetch-Site`, then `Origin`; version 4.13.16 or later), security headers with a content security policy, and `pnpm audit` in CI.

Done when: a fresh machine goes from `docker run` to two users sharing a public workout, following only the guide. Docker is not installed on the development machine, so the image is proved in CI and the same steps are covered by a browser test against the bundled server.

Status (2026-12-02): all steps built. The acceptance path (first account becomes admin, invite, public workout, ❤, ride, the same data from a second browser) runs as a browser test against the real server; the Docker image is built for both architectures, started and checked in CI on every change. Maximum heart rate is shown as a share of maximum during rides. Still open: following the guide on a fresh machine by hand, including one of the HTTPS options with a real trainer.

### M6. Every road in Switzerland

Goal: free ride. Start anywhere in Switzerland, choose turns at junctions, with correct gradients everywhere.

1. Spike first: the pipeline was run on Uri and Glarus (6,600 km of road, Furka and Klausen, many tunnels and galleries) before the national build. Result: 2.3 MB in 94 tiles, two minutes to build, both bundled climbs within 0.1 % of their swisstopo profiles. The spike also found the two problems fixed in steps 3 and 5.
2. Road filter (`MAP-2`): OSM ways a bicycle may legally and sensibly use. Motorways, trunk roads and bicycle-prohibited roads are excluded, footways need a bicycle permission, and one-way rules keep their bicycle exceptions. Unpaved surfaces are kept and flagged. Added: driveways and parking aisles are left out, so free riding does not offer a turn at every house. The tag rules come from the author's isobike pipeline.
3. Graph build: ways are cut at junctions and merged until each edge is a road between two junctions; changes of class, surface, structure or name stay as nodes. Revised: OpenStreetMap is read with pyosmium, streaming, because pyrosm needed more than 23 GB for the country. Revised: turn restrictions are not modelled; in Switzerland they are almost all for motor traffic, and a rider can always walk a turn.
4. Elevation (`MAP-3`): swissALTI3D at 2 m, sampled every 10 m along each road in LV95.
5. Bridges and tunnels (`MAP-5`): straight lines between their ends, run over the whole graph. Added after the spike: at a portal or abutment the terrain model still gives the hillside (on the Klausenpass a portal read 6 m high), so a structure's end takes the height of the road outside it, fitted over 150 m and ignoring cuttings and walls. A junction inside a run of bridges is interpolated along it.
6. Smoothing and validation: 30 m within each road in the dataset, then the app's 60 m and 25 % grade limit over the ridden path. Each build checks the bundled climbs against their swisstopo profiles and lists the steepest paved roads.
7. Dataset format (`HST-3`): one PMTiles archive of zoom-12 tiles in the project's own compact format ([DATASET.md](DATASET.md)). Each road is in the tile of both its junctions, so loading a junction's tile shows every way out.
8. Client: tile reader and road graph (`packages/geo`), free-ride mode (`MAP-6`) with the roads at the next junction and arrow-key choice, "straight on" as the default, a choice that locks 5 m before the junction, after which the following junction can be decided (revised from 50 m after riding it: with junctions in quick succession the second could never be chosen; the trainer now eases into a changed gradient instead), and a start picker with map clicks and suggested places. The engine got open-ended rides whose course grows ahead of the rider.
9. Routing (`MAP-7`): shortest and least-climbing A-to-B on the same graph, preferring paved roads, saved as a route. Revised: it runs in the page, loading the tiles along the way in parallel and yielding regularly so the page stays responsive, instead of in a worker that would need its own copy of the loaded roads.
10. Publish: the dataset is a GitHub release (`roads-YYYY-MM-DD`) with its attribution, pinned by hash in `tools/swiss-data/dataset.json`. GitHub Pages and the Docker image serve it next to the app, so no third party sees where anyone rides.

Done when: a free ride over a pass with a tunnel and a bridge shows no gradient spikes, and the route planner returns a cross-country route in a few seconds.

Status (2026-12-02): all steps built. The national dataset has 190,000 km of road in 58 MB, built in half an hour. Furka and Klausen climb within 0.1 % of their swisstopo profiles, and the Klausen tunnel no longer makes a step. The flat Lake Zurich route climbs 4.6 % less, from small differences in its 110 m of rises. 0.4 % of paved roads are steeper than 20 % over 100 m; checked samples are real farm and forest roads, apart from a tunnel with a side road inside it, which led to treating junctions inside structures separately. Route planning, measured without the network: Bern to Zürich (115 km) in 2 s, Geneva to Romanshorn (336 km) in 6 s, Basel to Lugano (290 km) in 6 to 8 s; in the browser, Bern to Zürich took 2.1 s. Free riding and route planning run in browser tests on a small dataset around Linthal, and against the national dataset with the real map by hand. Still open: a free ride on a real trainer.

Risks:

- ~~Dataset size.~~ Resolved: see the status above. Per-canton archives remain possible with `pmtiles extract`.
- ~~Licensing.~~ Resolved: the dataset is under ODbL, separate from the MIT code; swisstopo's terms allow distributing derived elevations with the source named (verification log).

### M7. Version 1.0

Goal: something a stranger can install and enjoy.

1. Pseudo-3D ride view (`MAP-8`): pitched camera following the rider over 3D terrain with aerial imagery, as an alternative to the flat map. Status: built. The camera aims at the road height from the app's own data, so it stays level on bridges; in a tunnel it follows on the mountain above. Known limits: buildings and trees are flat, and the drawn road dips into the gorge under a bridge, because the terrain has no bridges. Still to test on a mid-range laptop and a tablet (step 6).
2. Translations: English, German, French, Italian (`UI-4`), and imperial units as a setting (moved here from M5, `ACC-2`). Status: built. Each language is one typed file in `apps/web/src/i18n`, so a missing text is a compile error; no library. The browser's language is used until the rider picks another. Messages from the server and the import packages are recognised by their English text and translated in the app. The diagnostics log stays English because it goes into bug reports. The translations have not been read by native speakers of French and Italian yet.
3. Installable PWA with offline support for the app shell and cached routes.
4. Onboarding: profile, pairing, first ride in three screens.
5. Accessibility and keyboard control for every ride action.
6. Performance budget on a mid-range laptop and an Android tablet.
7. Documentation site, hardware compatibility table fed by the M2 checklist reports, and a 1.0 release.

## After 1.0

Ordered by current intent, not committed:

1. **Parties.** Invite link, lobby, synchronised start, live positions, keep-together mode, group workouts. The server runs the same engine package and relays state over WebSocket. Drafting comes with this.
2. **Splat integration.** A renderer that plays georeferenced Gaussian splats for road segments that have them and falls back to the map elsewhere. Requires the splat pipeline to output poses in LV95.
3. **More hardware.** FE-C over Bluetooth, Wahoo legacy protocol, ANT+ through a USB stick.
4. **iOS.** A native wrapper, since Safari has no Web Bluetooth.
5. **Integrations.** Automatic upload to training platforms.
6. **Community workout repository** shared between instances.

## How we work

- Trunk-based: short branches, pull requests, CI must pass.
- Every milestone step becomes a GitHub issue; the milestone's "done when" is its acceptance test.
- Each milestone starts by re-checking its external dependencies (browser support, service terms, library versions) and updating the verification log.
- Engine and codecs are test-first. UI is tested through Playwright with the simulated trainer.
