# openHomeCycling

Open-source indoor cycling on real Swiss roads.

Pair a smart trainer with your browser and ride any road in Switzerland on the official swisstopo map. The trainer gets harder when the road climbs. Build structured workouts, share them, and host the whole thing yourself.

**Status: every road in Switzerland (milestone 6).** Free-ride anywhere in Switzerland, choosing the way at every junction, or plan a route from A to B, shortest or with the least climbing. Or pick a bundled Swiss climb or import a GPX file, ride it on the swisstopo map with the trainer following the gradient, and download the ride as a FIT file. Ride a structured workout in ERG mode on a route or a flat road, build your own, exchange them with Zwift as ZWO files, and find your FTP with a ramp test. Host it yourself with one Docker command to get accounts, ride history in one place, and a workout library to share with your household or club. Everything is tested against a simulated trainer; **real trainers are not yet confirmed**. If you have one, the [hardware test checklist](docs/HARDWARE_TEST.md) takes ten minutes.

Try it at **https://pascalfewi.github.io/openHomeCycling/** in Chrome or Edge, or [host it yourself](docs/SELF_HOSTING.md). See the roadmap for what is being built and in what order, and [CONTRIBUTING.md](CONTRIBUTING.md) to run it locally.

## What it will do

- Connect to smart trainers over standard Bluetooth (FTMS), straight from Chrome or Edge.
- Ride GPX routes or free-ride every cyclable road in Switzerland, with elevation from swisstopo.
- Structured workouts with ERG mode, a visual builder, and ZWO import and export.
- A workout library: publish your workouts, save other people's.
- Run as a static site with no server, or self-host with one Docker command for accounts and sharing.

Group rides and photorealistic road segments are planned after 1.0.

## Documents

- [Roadmap](docs/ROADMAP.md): architecture, milestones and exit criteria.
- [Requirements](docs/REQUIREMENTS.md): the full list, with a log of what was verified and how.
- [Self-hosting](docs/SELF_HOSTING.md): run the server at home, with HTTPS for riding from other devices.
- [Road dataset](docs/DATASET.md): what is in it, its format and licences; [tools/swiss-data](tools/swiss-data/README.md) builds it.
- [Hardware test](docs/HARDWARE_TEST.md): the checklist for a real trainer.

## Data sources

- Maps and elevation: © swisstopo.
- Roads, bridges and tunnels: © OpenStreetMap contributors, ODbL. Demo routes are routed with [BRouter](https://brouter.de).
- Terrain in the 3D view: © Mapterhorn. Aerial images: © swisstopo (SWISSIMAGE).

The app calls swisstopo's map and elevation services and the OpenStreetMap Overpass API directly from the browser. The road dataset for free riding is served next to the app.

## Licence

Code is [MIT](LICENSE). The road dataset, derived from OpenStreetMap, is published separately under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), with elevation from swisstopo's swissALTI3D.
