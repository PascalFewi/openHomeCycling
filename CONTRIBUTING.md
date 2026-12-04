# Contributing

Thanks for helping. The project is at an early stage, so the most useful things right now are feedback on the [roadmap](docs/ROADMAP.md) and, from milestone 2 on, test reports from real trainers.

## Setup

You need Node 26 (see `.nvmrc`) and pnpm 12.

```bash
git clone https://github.com/PascalFewi/openHomeCycling.git
cd openHomeCycling
pnpm install
pnpm dev          # web app on http://localhost:5173, everything kept in the browser
pnpm dev:full     # the same with the server behind it: accounts, library, ride history
pnpm dev:server   # only the server, on http://localhost:3000 (data in apps/server/data)
pnpm roads:fetch  # the road dataset for free riding, into apps/web/public/roads

# run a scripted ride through the engine and print a summary
pnpm simulate tools/ride-sim/examples/synthetic-pass.json

# browser tests, once: install the test browser
pnpm --filter @ohc/web exec playwright install chromium
pnpm test:e2e
```

To test with a real trainer, follow [docs/HARDWARE_TEST.md](docs/HARDWARE_TEST.md).

The bundled demo routes in `apps/web/public/routes` are generated, not hand-written. To add or change one, edit `tools/demo-routes/src/routes.ts` and run `pnpm --filter @ohc/demo-routes start`. It calls BRouter, swisstopo and Overpass, so run it only when routes change, and check the printed climb and steepest gradient against published figures for the climb.

The road dataset is built by a Python pipeline in `tools/swiss-data`; its [README](tools/swiss-data/README.md) explains building, testing and publishing it. Without `pnpm roads:fetch` the app simply offers no free riding.

On Windows, work inside WSL and keep the repository on the Linux filesystem.

## Before you open a pull request

```bash
pnpm check        # lint, format check, type-check, tests
```

CI runs the same commands plus a production build of the web app.

## Layout

| Path               | Contents                           | Rule                                                            |
| ------------------ | ---------------------------------- | --------------------------------------------------------------- |
| `packages/core`    | Engine                             | Pure TypeScript. No DOM, no Node APIs, no network, no clock.    |
| `packages/trainer` | Trainer and sensor drivers         | Codecs are pure functions; only transports touch Web Bluetooth. |
| `packages/geo`     | Coordinates, road graph, elevation | No DOM.                                                         |
| `packages/formats` | ZWO, GPX, FIT                      | No DOM.                                                         |
| `apps/web`         | Browser app                        | The only place for UI code.                                     |
| `apps/server`      | Optional self-hosted server        | The web app must keep working without it.                       |
| `tools/swiss-data` | Road dataset pipeline (Python)     | Pure logic is unit-tested; only loaders touch real data.        |

Packages export their TypeScript source directly; there is no build step between them.

## Ground rules

- Keep pull requests small and tied to one roadmap step or issue.
- Engine and codec changes come with tests.
- TypeScript is pinned to 6.x until the lint tooling supports 7.
- Do not copy code from AGPL or GPL projects. This repository is MIT. Use the Bluetooth specifications and other primary sources for protocol details.
- Never commit geodata. Datasets are downloaded or generated. The one exception is the 47 KB test dataset in `apps/web/e2e/fixtures`.

## Texts and translations

Every text in the app is in `apps/web/src/i18n`, one file per language. `en.ts` decides which texts there are; the compiler reports any that are missing in the others.

- Change or add a text in all four files. If you do not speak a language, write your best attempt and say so in the pull request.
- German uses Swiss spelling ("ss", never "ß") and "du"; French uses "vous"; Italian uses "tu".
- Messages thrown by the server and the packages are in English. To have one translated, add it to `errors.ts`; a test checks that its wording still matches the source.
- To add a language, copy `en.ts`, translate it, and add it to `LANGUAGES`, `SWISS` and `loadMessages` in `index.tsx`.
