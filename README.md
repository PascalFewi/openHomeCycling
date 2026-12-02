# openHomeCycling

Open-source indoor cycling on real Swiss roads.

Pair a smart trainer with your browser and ride any road in Switzerland on the official swisstopo map. The trainer gets harder when the road climbs. Build structured workouts, share them, and host the whole thing yourself.

**Status: structured workouts (milestone 4).** Pick a bundled Swiss climb or import a GPX file, ride it on the swisstopo map with the trainer following the gradient, and download the ride as a FIT file. Ride a structured workout in ERG mode on a route or a flat road, build your own, exchange them with Zwift as ZWO files, and find your FTP with a ramp test. Everything is tested against a simulated trainer; **real trainers are not yet confirmed**. If you have one, the [hardware test checklist](docs/HARDWARE_TEST.md) takes ten minutes.

Try it at **https://pascalfewi.github.io/openHomeCycling/** in Chrome or Edge. See the roadmap for what is being built and in what order, and [CONTRIBUTING.md](CONTRIBUTING.md) to run it locally.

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

## Data sources

- Maps and elevation: © swisstopo.
- Roads, bridges and tunnels: © OpenStreetMap contributors, ODbL. Demo routes are routed with [BRouter](https://brouter.de).
- Terrain tiles (planned): © Mapterhorn.

The app calls swisstopo's map and elevation services and the OpenStreetMap Overpass API directly from the browser.

## Licence

Code is [MIT](LICENSE). Datasets derived from OpenStreetMap are licensed separately under ODbL.
