# swiss-data: the road dataset

Builds the dataset that free riding and route planning use: every road in Switzerland a bicycle may use, with an elevation profile, cut into tiles in one [PMTiles](https://github.com/protomaps/PMTiles) archive. The format is described in [docs/DATASET.md](../../docs/DATASET.md).

You do not need to build it to run or develop the app. `pnpm roads:fetch` downloads the published dataset into `apps/web/public/roads/`, where the development server finds it. The Pages deploy and the Docker image get the same file, pinned with its hash in [`dataset.json`](dataset.json).

## Building

Linux or WSL, Python 3.12, about 8 GB of memory, and 40 GB of disk for the elevation tiles.

```bash
python3 -m venv ~/venvs/ohc-swissdata
~/venvs/ohc-swissdata/bin/pip install -r tools/swiss-data/requirements.txt
curl -LO https://download.geofabrik.de/europe/switzerland-latest.osm.pbf

cd tools/swiss-data
~/venvs/ohc-swissdata/bin/python -m swissdata.build --region test-linthal --pbf ../../switzerland-latest.osm.pbf
~/venvs/ohc-swissdata/bin/python -m swissdata.build --region switzerland --pbf ../../switzerland-latest.osm.pbf --osm-date 2026-12-01
```

The first national run downloads about 31,000 swissALTI3D tiles (34 GB) from swisstopo, eight at a time; later runs reuse them. `--dem-cache` points at tiles downloaded elsewhere. The slow stages (reading OpenStreetMap, measuring elevation) are cached under `cache/<region>/`; `--force` runs them again.

Regions: `switzerland`, `uri-glarus` (Furka, Klausen and Gotthard, for trying changes in two minutes) and `test-linthal` (the browser tests' dataset, 47 KB).

Each build writes to `out/<region>/`:

- `roads-<region>.pmtiles`, the dataset.
- `metadata.json`, the same metadata as inside the archive.
- `ATTRIBUTION.txt`, the licences.
- `report.json`, with size, build time and the gradient checks below.

## What it does

| Module        | Step                                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `osm.py`      | Streams the OpenStreetMap extract with pyosmium. Keeps the ways a bicycle may use (no motorways or trunk roads, footways only with a bicycle permission, no driveways or parking aisles), with one-way rules and their bicycle exceptions, surface, bridge or tunnel, and name. |
| `collapse.py` | Cuts ways at junctions and merges pieces until each edge is a road between two junctions. Changes of class, surface, structure or name stay as nodes. Drops fragments of fewer than 25 nodes.                                                                                   |
| `dem.py`      | Samples swissALTI3D (2 m, bare earth) in LV95, with Copernicus GLO-30 for the few points outside it.                                                                                                                                                                            |
| `measure.py`  | Samples every 10 m. Bridges and tunnels: their ends take the height of the road outside them, fitted over 150 m and ignoring cuttings and walls, and they become straight lines. Smooths over 30 m. Simplifies the profile to 0.2 m and the line to 1 m.                        |
| `tiles.py`    | Writes each edge into the tile of both its nodes (zoom 12), in the binary format of docs/DATASET.md, and the PMTiles archive.                                                                                                                                                   |
| `validate.py` | Follows the bundled pass routes along the graph and compares length, end heights, climbing and the steepest 100 m with their swisstopo profiles; lists paved roads steeper than 20 %.                                                                                           |

The tag rules and the elevation code started from the [isobike](https://github.com/PascalFewi/isobike) pipeline (MIT, same author).

## Tests

```bash
cd tools/swiss-data && ~/venvs/ohc-swissdata/bin/python -m pytest
```

`tests/test_tiles.py` writes `packages/geo/src/fixtures/road-tile.bin`, which the TypeScript decoder is tested against. After an intended format change, run the tests with `UPDATE_FIXTURES=1` and update the expected values in `road-tile.json`.

## Publishing a new dataset

1. Build `switzerland` from a fresh Geofabrik extract, and read `report.json`: the climbs within a few percent of their references, and no new kind of outlier in the steep list.
2. Create a GitHub release named `roads-YYYY-MM-DD` with `roads-switzerland.pmtiles`, `ATTRIBUTION.txt`, `metadata.json` and `report.json`.
3. Put the release name, sizes and SHA-256 hashes in `dataset.json` and commit. The next Pages deploy and Docker image use it.

A dataset with a different `format_version` needs the app that reads it, so change both in the same commit.

## Licences

The dataset is a derived database of OpenStreetMap, published under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/); this code is MIT. Elevation is swisstopo's swissALTI3D, free geodata whose terms ask for the source to be named. Both credits are in `ATTRIBUTION.txt`, in the archive's metadata, and shown by the app wherever it uses the data.
