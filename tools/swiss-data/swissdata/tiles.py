"""Cut the dataset into tiles and write one PMTiles archive (step 4).

Tiles are the standard web map tiles at one zoom level, so the app finds the tile for
a position with the usual formula and any PMTiles tool can inspect or cut the archive
(for example ``pmtiles extract --bbox`` for one canton). The tile contents are this
project's own road format, described in docs/DATASET.md and decoded by
``packages/geo/src/road-tile.ts``.

An edge is written into the tile of each of its two junctions. Whichever tile holds a
junction therefore holds every road leaving it, which is all free riding and routing
need: arrive at a junction, load its tile, see the choices.
"""

from __future__ import annotations

import gzip
import math
from typing import Final

import numpy as np

from swissdata.measure import Dataset

MAGIC: Final = b"OHCR"
FORMAT_VERSION: Final = 1
DEFAULT_ZOOM: Final = 12


def lv95_to_wgs84(e: np.ndarray, n: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    from pyproj import Transformer

    lon, lat = Transformer.from_crs("EPSG:2056", "EPSG:4326", always_xy=True).transform(e, n)
    return np.asarray(lat), np.asarray(lon)


def tile_xy(lat: np.ndarray, lon: np.ndarray, zoom: int) -> tuple[np.ndarray, np.ndarray]:
    """Web Mercator tile column and row at ``zoom``."""
    scale = 2**zoom
    x = np.floor((lon + 180.0) / 360.0 * scale).astype(np.int64)
    rad = np.radians(lat)
    y = np.floor((1.0 - np.log(np.tan(rad) + 1.0 / np.cos(rad)) / math.pi) / 2.0 * scale)
    return x, y.astype(np.int64)


def tile_key_fn(zoom: int):
    """``(e, n) -> x * 2**zoom + y`` for LV95 points; used to order node ids by tile."""

    def tile_of(e: np.ndarray, n: np.ndarray) -> np.ndarray:
        lat, lon = lv95_to_wgs84(e, n)
        x, y = tile_xy(lat, lon, zoom)
        return x * (2**zoom) + y

    return tile_of


def _uvarint(value: int, out: bytearray) -> None:
    if value < 0:
        raise ValueError(f"negative varint {value}")
    while value >= 0x80:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)


def _zigzag(value: int) -> int:
    return value * 2 if value >= 0 else -value * 2 - 1


def encode_tile(ds: Dataset, edges: np.ndarray) -> bytes:
    """Encode the given edge ids (ascending) as one tile. See docs/DATASET.md.

    Coordinates are LV95 in decimetres, distances along an edge in decimetres, heights
    in centimetres. Every sequence is delta-encoded so most numbers fit in one byte.
    """
    out = bytearray(MAGIC)
    out.append(FORMAT_VERSION)

    names_used = sorted({int(ds.edge_name[j]) for j in edges.tolist() if ds.edge_name[j] >= 0})
    local_name = {g: i for i, g in enumerate(names_used)}
    _uvarint(len(names_used), out)
    for g in names_used:
        data = ds.names[g].encode("utf-8")
        _uvarint(len(data), out)
        out += data

    _uvarint(len(edges), out)
    prev_id = 0
    prev_node = 0
    prev_e = prev_n = 0
    for j in edges.tolist():
        _uvarint(j - prev_id, out)
        prev_id = j
        u, v = int(ds.edge_u[j]), int(ds.edge_v[j])
        _uvarint(_zigzag(u - prev_node), out)
        _uvarint(_zigzag(v - u), out)
        prev_node = u
        _uvarint(int(ds.edge_flags[j]), out)
        _uvarint(local_name[int(ds.edge_name[j])] + 1 if ds.edge_name[j] >= 0 else 0, out)

        a, b = int(ds.geom_start[j]), int(ds.geom_start[j + 1])
        _uvarint(b - a, out)
        es = np.rint(ds.geom_e[a:b] * 10).astype(np.int64).tolist()
        ns = np.rint(ds.geom_n[a:b] * 10).astype(np.int64).tolist()
        for ee, nn in zip(es, ns):
            _uvarint(_zigzag(ee - prev_e), out)
            _uvarint(_zigzag(nn - prev_n), out)
            prev_e, prev_n = ee, nn

        a, b = int(ds.prof_start[j]), int(ds.prof_start[j + 1])
        _uvarint(b - a, out)
        ds_dm = np.rint(ds.prof_d[a:b] * 10).astype(np.int64).tolist()
        zs_cm = np.rint(ds.prof_z[a:b] * 100).astype(np.int64).tolist()
        # Distances only grow along an edge, and rounding keeps their order.
        prev_d = 0
        prev_z = 0
        for d, z in zip(ds_dm, zs_cm):
            _uvarint(d - prev_d, out)
            _uvarint(_zigzag(z - prev_z), out)
            prev_d, prev_z = d, z
    return bytes(out)


def assign_tiles(ds: Dataset, zoom: int) -> dict[tuple[int, int], np.ndarray]:
    """``(x, y) -> ascending edge ids`` written into that tile."""
    lat, lon = lv95_to_wgs84(ds.node_e, ds.node_n)
    x, y = tile_xy(lat, lon, zoom)
    key = x * (2**zoom) + y
    ku, kv = key[ds.edge_u], key[ds.edge_v]
    ids = np.arange(ds.edge_count)
    pairs = np.concatenate([np.stack([ku, ids], 1), np.stack([kv[kv != ku], ids[kv != ku]], 1)])
    pairs = pairs[np.lexsort((pairs[:, 1], pairs[:, 0]))]
    keys, first = np.unique(pairs[:, 0], return_index=True)
    bounds = np.append(first, len(pairs))
    size = 2**zoom
    return {
        (int(k // size), int(k % size)): pairs[bounds[i] : bounds[i + 1], 1]
        for i, k in enumerate(keys.tolist())
    }


def write_archive(
    ds: Dataset, path: str, zoom: int, metadata: dict
) -> dict[tuple[int, int], int]:
    """Write the PMTiles archive; returns the compressed size of every tile."""
    from pmtiles.tile import Compression, TileType, zxy_to_tileid
    from pmtiles.writer import write

    tiles = assign_tiles(ds, zoom)
    order = sorted(tiles, key=lambda xy: zxy_to_tileid(zoom, xy[0], xy[1]))
    sizes: dict[tuple[int, int], int] = {}
    lat, lon = lv95_to_wgs84(ds.node_e, ds.node_n)
    with write(path) as writer:
        for xy in order:
            data = gzip.compress(encode_tile(ds, tiles[xy]), compresslevel=9, mtime=0)
            sizes[xy] = len(data)
            writer.write_tile(zxy_to_tileid(zoom, xy[0], xy[1]), data)
        writer.finalize(
            {
                "tile_type": TileType.UNKNOWN,
                "tile_compression": Compression.GZIP,
                "min_lon_e7": int(lon.min() * 1e7),
                "min_lat_e7": int(lat.min() * 1e7),
                "max_lon_e7": int(lon.max() * 1e7),
                "max_lat_e7": int(lat.max() * 1e7),
                "center_zoom": zoom,
                "center_lon_e7": int((lon.min() + lon.max()) / 2 * 1e7),
                "center_lat_e7": int((lat.min() + lat.max()) / 2 * 1e7),
            },
            metadata,
        )
    return sizes
