# openHomeCycling

Open-source indoor cycling on real Swiss roads.

Pair a smart trainer with your browser and ride any road in Switzerland on the official swisstopo map. The trainer gets harder when the road climbs. Build structured workouts, share them, and host the whole thing yourself.

**Status: trainer connection (milestone 2).** The app pairs with a Bluetooth smart trainer, shows live power and cadence, and controls resistance by gradient or target power. It has passed automated tests against a simulated trainer but **has not yet been confirmed on real hardware**; if you have a trainer, the [hardware test checklist](docs/HARDWARE_TEST.md) takes ten minutes. There is no map or ride screen yet. See the roadmap for what is being built and in what order, and [CONTRIBUTING.md](CONTRIBUTING.md) to run it locally.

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

- Roads: © OpenStreetMap contributors, ODbL.
- Maps and elevation: © swisstopo.
- Terrain tiles: © Mapterhorn.

## Licence

Code is [MIT](LICENSE). Datasets derived from OpenStreetMap are licensed separately under ODbL.
