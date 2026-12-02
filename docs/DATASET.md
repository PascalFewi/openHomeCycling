# Road dataset

Free riding and route planning use a dataset of every road in Switzerland that a bicycle may use, with an elevation profile for each. It is built by [`tools/swiss-data`](../tools/swiss-data/README.md) from OpenStreetMap and swisstopo's swissALTI3D, and read by `packages/geo/src/road-tile.ts`.

## Licences

The dataset is a derived database of OpenStreetMap and is published under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/), separately from the MIT-licensed code. Elevation comes from swissALTI3D, free geodata from swisstopo whose terms require the source to be named. Every copy of the dataset carries an `ATTRIBUTION.txt`, and the app shows both credits on the map while it uses the dataset:

- Roads © OpenStreetMap contributors, ODbL
- Elevation © swisstopo (swissALTI3D)

## Size

The first national build (OpenStreetMap of 2026-10-20) has 190,000 km of road: 1.2 million nodes and 1.44 million edges, 58 MB in 993 tiles. A tile is 52 KB in the median and at most 231 KB, so riding loads a few hundred kilobytes per hour; planning a route across the country loads 15 to 20 MB. Building it takes about half an hour once the elevation tiles are downloaded, with 7 GB of memory.

## Container

One [PMTiles v3](https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md) archive. A browser reads it with HTTP range requests from any static host, fetching only the tiles around the rider.

- Tiles are standard web map tiles (Web Mercator, XYZ) at one zoom level, given in the metadata as `zoom` (12: tiles about 6.7 km across in Switzerland).
- Tile type is `unknown` (0); tiles are gzip-compressed. The metadata JSON holds `format: "ohc-roads"`, `format_version`, `zoom`, `built`, `osm_date`, `attribution`, and node, edge and length totals.
- Standard tools work: `pmtiles show` describes the archive and `pmtiles extract --bbox` cuts out a region.

## Graph

Nodes are junctions, dead ends, and the places where a road's class, surface, name or structure changes. Edges are the roads between them. Node and edge ids are numbers from 0, stable within one build only.

**An edge is stored in the tile of each of its two nodes.** So the tile that contains a node holds every edge that touches it: arrive at a node, load its tile, see the choices. An edge between two tiles is in both, with identical contents.

## Tile contents

Little-endian. `uvarint` is an unsigned LEB128 varint; `svarint` is a zigzag-encoded signed varint (`0, -1, 1, -2` → `0, 1, 2, 3`).

```
magic        4 bytes  "OHCR"
version      u8       1
nameCount    uvarint
names        nameCount × (byteLength uvarint, UTF-8 bytes)
edgeCount    uvarint
edges        edgeCount × edge, in ascending id order
```

Each edge:

| Field        | Encoding                          | Meaning                                                                                                                                                                         |
| ------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id           | uvarint, delta from previous      | Edge id (first edge: delta from 0).                                                                                                                                             |
| u            | svarint, delta from previous      | Start node id (first edge: delta from 0; then from the previous edge's `u`).                                                                                                    |
| v            | svarint, delta from `u`           | End node id.                                                                                                                                                                    |
| flags        | uvarint                           | See below.                                                                                                                                                                      |
| name         | uvarint                           | 1-based index into this tile's names; 0 for none.                                                                                                                               |
| pointCount   | uvarint                           | Map points, at least 2, from `u` to `v`.                                                                                                                                        |
| points       | pointCount × (svarint, svarint)   | LV95 east and north in decimetres, each a delta from the previous point in the tile (the first point of the tile: from 0).                                                      |
| profileCount | uvarint                           | Profile points, at least 2, from `u` to `v`.                                                                                                                                    |
| profile      | profileCount × (uvarint, svarint) | Distance from `u` in decimetres, delta from the previous profile point of this edge; height in centimetres, delta from the previous profile point of this edge (first: from 0). |

The last profile distance is the edge's length, measured along the road before its map points were simplified. To place a rider who is `d` metres along an edge on the map, go the fraction `d / length` along the map points.

Flags:

| Bits | Meaning                                                                                                                                                                           |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | May be ridden from `u` to `v`.                                                                                                                                                    |
| 1    | May be ridden from `v` to `u`.                                                                                                                                                    |
| 2–3  | Surface: 0 unknown, 1 paved, 2 gravel, 3 unpaved.                                                                                                                                 |
| 4–5  | Structure: 0 ground, 1 bridge, 2 tunnel.                                                                                                                                          |
| 6–9  | Class: 0 other, 1 primary, 2 secondary, 3 tertiary, 4 unclassified, 5 residential, 6 living street, 7 service, 8 track, 9 cycleway, 10 path, 11 footway, pedestrian or bridleway. |

## Elevation

- Sampled from swissALTI3D (2 m) at least every 10 m along each road.
- Bridges and tunnels are straight lines between their ends. A node inside a run of bridges or tunnels takes a height interpolated along the structure.
- Smoothed over 30 m within each edge, keeping both ends at the node's height so edges join without steps.
- Simplified to stay within 0.2 m of the smoothed profile.

The app smooths again over the whole path it rides (60 m) and limits grades to 25 %, the same as for routes.
