"""Gradient quality checks on a built dataset (step 5).

* Known climbs: follow a reference route along the graph, apply the app's smoothing
  (the same rule as ``buildProfile`` in packages/geo) and compare length, end heights,
  climbing and the steepest 100 m with the reference.
* Outliers: paved roads whose steepest 100 m exceeds :data:`SUSPECT_GRADE`. Few Swiss
  roads are that steep, so most hits are untagged bridges, tunnels or galleries.
"""

from __future__ import annotations

import heapq
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Final

import numpy as np

from swissdata.measure import Dataset

APP_SMOOTHING_M: Final = 60.0
APP_MAX_GRADE: Final = 0.25
SUSPECT_GRADE: Final = 0.20
_PAVED: Final = 1


def app_profile(d: np.ndarray, z: np.ndarray) -> np.ndarray:
    """``buildProfile`` from packages/geo: centred moving average, then a grade limit."""
    half = APP_SMOOTHING_M / 2
    reach = np.minimum(half, np.minimum(d - d[0], d[-1] - d))
    lo = np.searchsorted(d, d - reach - 1e-9, side="left")
    hi = np.searchsorted(d, d + reach + 1e-9, side="right")
    sums = np.concatenate(([0.0], np.cumsum(z)))
    smooth = (sums[hi] - sums[lo]) / (hi - lo)
    out = smooth.copy()
    for i in range(1, len(out)):
        run = d[i] - d[i - 1]
        rise = smooth[i] - smooth[i - 1]
        out[i] = out[i - 1] + max(-APP_MAX_GRADE * run, min(APP_MAX_GRADE * run, rise))
    return out


def steepest(d: np.ndarray, z: np.ndarray, window_m: float = 100.0) -> float:
    """Steepest uphill grade over any stretch of at least ``window_m``."""
    j = np.searchsorted(d, d + window_m, side="left")
    ok = j < len(d)
    if not ok.any():
        return float((z[-1] - z[0]) / max(d[-1] - d[0], window_m))
    i = np.flatnonzero(ok)
    return float(np.max((z[j[i]] - z[i]) / (d[j[i]] - d[i])))


def resample_even(d: np.ndarray, z: np.ndarray, step: float = 10.0):
    grid = np.arange(0.0, d[-1], step)
    grid = np.append(grid, d[-1])
    return grid, np.interp(grid, d, z)


@dataclass
class ClimbResult:
    name: str
    length_m: float
    ref_length_m: float
    start_z: float
    ref_start_z: float
    end_z: float
    ref_end_z: float
    ascent_m: float
    ref_ascent_m: float
    steepest: float
    ref_steepest: float

    def line(self) -> str:
        return (
            f"{self.name}: {self.length_m / 1000:.2f} km (ref {self.ref_length_m / 1000:.2f}), "
            f"{self.start_z:.0f} -> {self.end_z:.0f} m (ref {self.ref_start_z:.0f} -> "
            f"{self.ref_end_z:.0f}), climbed {self.ascent_m:.0f} m (ref {self.ref_ascent_m:.0f}, "
            f"{(self.ascent_m / self.ref_ascent_m - 1) * 100:+.1f} %), steepest 100 m "
            f"{self.steepest * 100:.1f} % (ref {self.ref_steepest * 100:.1f} %)"
        )


def _ascent(z: np.ndarray) -> float:
    return float(np.sum(np.maximum(np.diff(z), 0.0)))


def follow(ds: Dataset, ref_e: np.ndarray, ref_n: np.ndarray) -> list[tuple[int, bool]]:
    """Directed edges from the junction nearest the route's start to the one nearest its
    end, preferring edges that stay within a few tens of metres of the route."""
    import shapely

    line = shapely.linestrings(np.stack([ref_e, ref_n], 1))
    box = (ref_e.min() - 500, ref_n.min() - 500, ref_e.max() + 500, ref_n.max() + 500)
    in_box = (
        (ds.node_e[ds.edge_u] > box[0]) & (ds.node_e[ds.edge_u] < box[2])
        & (ds.node_n[ds.edge_u] > box[1]) & (ds.node_n[ds.edge_u] < box[3])
    )
    cand = np.flatnonzero(in_box)
    length = ds.edge_length()
    adj: dict[int, list[tuple[int, int, bool, float]]] = {}
    for j in cand.tolist():
        a, b = int(ds.geom_start[j]), int(ds.geom_start[j + 1])
        pts = shapely.points(np.stack([ds.geom_e[a:b], ds.geom_n[a:b]], 1))
        off = float(np.max(shapely.distance(pts, line)))
        cost = float(length[j]) * (1.0 if off < 30 else 50.0)
        f = int(ds.edge_flags[j])
        u, v = int(ds.edge_u[j]), int(ds.edge_v[j])
        if f & 1:
            adj.setdefault(u, []).append((v, j, True, cost))
        if f & 2:
            adj.setdefault(v, []).append((u, j, False, cost))
    nodes = np.array(sorted(adj), dtype=np.int64)
    if len(nodes) == 0:
        raise RuntimeError("the route is outside the dataset")

    def nearest(e: float, n: float) -> int:
        k = np.argmin(np.hypot(ds.node_e[nodes] - e, ds.node_n[nodes] - n))
        return int(nodes[k])

    src, dst = nearest(ref_e[0], ref_n[0]), nearest(ref_e[-1], ref_n[-1])
    dist = {src: 0.0}
    prev: dict[int, tuple[int, int, bool]] = {}
    heap = [(0.0, src)]
    while heap:
        c, x = heapq.heappop(heap)
        if x == dst:
            break
        if c > dist.get(x, float("inf")):
            continue
        for y, j, fwd, w in adj.get(x, []):
            if c + w < dist.get(y, float("inf")):
                dist[y] = c + w
                prev[y] = (x, j, fwd)
                heapq.heappush(heap, (c + w, y))
    if dst not in prev:
        raise RuntimeError("no path found along the reference route")
    path = []
    x = dst
    while x != src:
        x, j, fwd = prev[x]
        path.append((j, fwd))
    return path[::-1]


def path_profile(ds: Dataset, path: list[tuple[int, bool]]) -> tuple[np.ndarray, np.ndarray]:
    """Distance and height along a path of directed edges, junctions not repeated."""
    d_parts, z_parts = [], []
    offset = 0.0
    for i, (j, fwd) in enumerate(path):
        a, b = int(ds.prof_start[j]), int(ds.prof_start[j + 1])
        d, z = ds.prof_d[a:b], ds.prof_z[a:b]
        if not fwd:
            d, z = d[-1] - d[::-1], z[::-1]
        skip = 0 if i == 0 else 1
        d_parts.append(d[skip:] + offset)
        z_parts.append(z[skip:])
        offset += float(d[-1])
    return np.concatenate(d_parts), np.concatenate(z_parts)


def check_climb(ds: Dataset, route_file: Path) -> ClimbResult:
    from pyproj import Transformer

    route = json.loads(route_file.read_text(encoding="utf-8"))
    pts = np.asarray(route["points"], dtype=np.float64)
    e, n = Transformer.from_crs("EPSG:4326", "EPSG:2056", always_xy=True).transform(
        pts[:, 1], pts[:, 0]
    )
    e, n = np.asarray(e), np.asarray(n)
    ref_d = np.concatenate(([0.0], np.cumsum(np.hypot(np.diff(e), np.diff(n)))))
    ref_z = app_profile(ref_d, pts[:, 2])

    d, z = path_profile(ds, follow(ds, e, n))
    d, z = resample_even(d, z)
    z = app_profile(d, z)
    return ClimbResult(
        name=route["name"], length_m=float(d[-1]), ref_length_m=float(ref_d[-1]),
        start_z=float(z[0]), ref_start_z=float(ref_z[0]), end_z=float(z[-1]),
        ref_end_z=float(ref_z[-1]), ascent_m=_ascent(z), ref_ascent_m=_ascent(ref_z),
        steepest=steepest(d, z), ref_steepest=steepest(ref_d, ref_z),
    )


def suspect_edges(ds: Dataset, limit: int = 25) -> tuple[list[tuple[float, int, str]], int, int]:
    """The steepest paved edges at least 100 m long, as ``(grade, edge, description)``,
    plus how many exceed :data:`SUSPECT_GRADE` and how many were checked."""
    from swissdata.tiles import lv95_to_wgs84

    length = ds.edge_length()
    paved = ((ds.edge_flags >> 2) & 3) == _PAVED
    found = []
    for j in np.flatnonzero(paved & (length >= 100)).tolist():
        a, b = int(ds.prof_start[j]), int(ds.prof_start[j + 1])
        d, z = resample_even(ds.prof_d[a:b], ds.prof_z[a:b])
        z = app_profile(d, z)
        g = max(steepest(d, z), steepest(d[-1] - d[::-1], z[::-1]))
        if g > SUSPECT_GRADE:
            found.append((g, j))
    found.sort(reverse=True)
    out = []
    for g, j in found[:limit]:
        lat, lon = lv95_to_wgs84(ds.node_e[[ds.edge_u[j]]], ds.node_n[[ds.edge_u[j]]])
        name = ds.names[ds.edge_name[j]] if ds.edge_name[j] >= 0 else ""
        hw = int(ds.edge_flags[j]) >> 6
        st = (int(ds.edge_flags[j]) >> 4) & 3
        out.append(
            (g, j, f"{name or '(no name)'} class {hw} structure {st} "
             f"len {length[j]:.0f} m at {lat[0]:.5f},{lon[0]:.5f}")
        )
    return out, len(found), int(np.count_nonzero(paved & (length >= 100)))
