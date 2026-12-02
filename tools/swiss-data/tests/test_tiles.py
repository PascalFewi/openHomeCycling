"""The tile encoder, checked against a fixture the TypeScript decoder also reads.

Run ``UPDATE_FIXTURES=1 pytest`` after an intended format change; the fixture lives in
packages/geo/src/fixtures and is decoded by road-tile.test.ts.
"""

import json
import os
from pathlib import Path

import numpy as np
import pytest

from swissdata.measure import Dataset, edge_flags
from swissdata.osm import Highway, Structure, Surface
from swissdata.tiles import assign_tiles, encode_tile, tile_xy

FIXTURES = Path(__file__).resolve().parents[3] / "packages/geo/src/fixtures"


def sample_dataset() -> Dataset:
    # Three nodes near Linthal; edge 0 a two-way paved road with a name, edge 1 a
    # one-way bridge without a name, edge 2 a gravel track ridden only against its
    # node order.
    return Dataset(
        node_e=np.array([2717000.0, 2717100.0, 2717100.0]),
        node_n=np.array([1197000.0, 1197000.0, 1197250.0]),
        node_z=np.array([660.0, 662.5, 640.0]),
        edge_u=np.array([0, 1, 2]),
        edge_v=np.array([1, 2, 0]),
        edge_flags=np.array([
            edge_flags(True, True, Surface.PAVED, Structure.GROUND, Highway.SECONDARY),
            edge_flags(True, False, Surface.PAVED, Structure.BRIDGE, Highway.RESIDENTIAL),
            edge_flags(False, True, Surface.GRAVEL, Structure.GROUND, Highway.TRACK),
        ]),
        edge_name=np.array([0, -1, 1]),
        names=["Klausenstrasse", "Weg über die Linth"],
        geom_start=np.array([0, 3, 5, 7]),
        geom_e=np.array([2717000.0, 2717050.04, 2717100.0, 2717100.0, 2717100.0,
                         2717100.0, 2717000.0]),
        geom_n=np.array([1197000.0, 1197001.26, 1197000.0, 1197000.0, 1197250.0,
                         1197250.0, 1197000.0]),
        prof_start=np.array([0, 3, 5, 8]),
        prof_d=np.array([0.0, 50.0, 100.03, 0.0, 250.0, 0.0, 120.5, 269.26]),
        prof_z=np.array([660.0, 663.21, 662.5, 662.5, 640.0, 640.0, 651.0, 660.0]),
    )


def test_tile_matches_the_shared_fixture():
    data = encode_tile(sample_dataset(), np.array([0, 1, 2]))
    path = FIXTURES / "road-tile.bin"
    if os.environ.get("UPDATE_FIXTURES"):
        FIXTURES.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    assert data == path.read_bytes(), "tile format changed: run UPDATE_FIXTURES=1 pytest"


def test_fixture_expectations_match_the_dataset():
    ds = sample_dataset()
    expected = json.loads((FIXTURES / "road-tile.json").read_text(encoding="utf-8"))
    assert [e["id"] for e in expected] == [0, 1, 2]
    for j, e in enumerate(expected):
        a, b = ds.prof_start[j], ds.prof_start[j + 1]
        assert e["lengthM"] == pytest.approx(round(ds.prof_d[b - 1] * 10) / 10)
        assert e["profileZ"] == pytest.approx(np.round(ds.prof_z[a:b] * 100) / 100)


def test_an_edge_is_in_the_tiles_of_both_its_nodes():
    ds = sample_dataset()
    ds.node_e = np.array([2717000.0, 2740000.0, 2717100.0])  # node 1 far east, another tile
    tiles = assign_tiles(ds, 12)
    assert len(tiles) == 2
    sets = sorted(sorted(v.tolist()) for v in tiles.values())
    assert sets == [[0, 1], [0, 1, 2]]


def test_tile_numbers():
    # Zurich main station is in z12 tile 2145/1434.
    x, y = tile_xy(np.array([47.3779]), np.array([8.5403]), 12)
    assert (int(x[0]), int(y[0])) == (2145, 1434)
