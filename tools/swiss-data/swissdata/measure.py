"""Elevation profiles for every road (step 3).

Runs on the merged network, so each edge is a whole road between junctions:

1. Resample every edge to at most :data:`SAMPLE_STEP_M` between points, keeping the
   original vertices.
2. Sample the terrain model at every point and at every junction.
3. Bridges and tunnels. Where one meets the ground, the junction takes the height of the
   road just outside it (:func:`anchor_structure_ends`), because at a portal or
   abutment the terrain model still gives the hillside. A junction touched only by
   bridges and tunnels (one in the middle of a viaduct, say) is interpolated along the
   structure. Then every bridge and tunnel edge becomes a straight line between its
   two ends.
4. Light smoothing along each edge, :data:`PRE_SMOOTH_M` wide, to remove the noise of a
   2 m terrain model next to walls, kerbs and cuttings. The window shrinks towards the
   ends, so both ends keep the junction's height and edges join without steps. The app
   smooths again over the whole ridden path, as it does for routes.
5. Keep only the profile points needed to stay within :data:`PROFILE_TOLERANCE_M` of the
   smoothed profile, and the map points needed to stay within
   :data:`GEOMETRY_TOLERANCE_M` of the road.

Everything is vectorised over all edges at once; a country is a few tens of millions
of points.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

import numpy as np

from swissdata.dem import Sampler
from swissdata.osm import RawNetwork, Structure

SAMPLE_STEP_M: Final = 10.0
PRE_SMOOTH_M: Final = 30.0
PROFILE_TOLERANCE_M: Final = 0.2
GEOMETRY_TOLERANCE_M: Final = 1.0


@dataclass
class Dataset:
    """The measured network with contiguous ids, ready to cut into tiles.

    Node ``i`` is at ``node_e[i], node_n[i]`` (LV95 metres). Edge ``j`` runs from
    ``edge_u[j]`` to ``edge_v[j]``; its map points are
    ``geom_e/geom_n[geom_start[j]:geom_start[j+1]]`` from u to v, and its profile is
    ``prof_d/prof_z[prof_start[j]:prof_start[j+1]]``, distance from u and height, both
    ends included. ``prof_d`` of the last point is the edge's length.
    """

    node_e: np.ndarray
    node_n: np.ndarray
    node_z: np.ndarray
    edge_u: np.ndarray
    edge_v: np.ndarray
    edge_flags: np.ndarray
    edge_name: np.ndarray  # index into names, -1 for none
    names: list[str]
    geom_start: np.ndarray
    geom_e: np.ndarray
    geom_n: np.ndarray
    prof_start: np.ndarray
    prof_d: np.ndarray
    prof_z: np.ndarray

    @property
    def node_count(self) -> int:
        return len(self.node_e)

    @property
    def edge_count(self) -> int:
        return len(self.edge_u)

    def edge_length(self) -> np.ndarray:
        return self.prof_d[self.prof_start[1:] - 1]


def edge_flags(forward: bool, backward: bool, surface: int, structure: int, highway: int) -> int:
    """Bit layout of an edge's flags, fixed by the dataset format (docs/DATASET.md)."""
    return int(forward) | int(backward) << 1 | surface << 2 | structure << 4 | highway << 6


def resample(
    e: np.ndarray, n: np.ndarray, start: np.ndarray, step_m: float = SAMPLE_STEP_M
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Insert points so no gap along an edge exceeds ``step_m``; vertices are kept.

    ``start[j]..start[j+1]`` are edge j's vertices. Returns ``(e, n, cum, head)``: the
    points, their distance from their edge's first point, and each edge's first index
    (with a final entry for the total, like ``start``). Repeated vertices are dropped.
    """
    n_edges = len(start) - 1
    n_vert = len(e)
    is_last = np.zeros(n_vert, dtype=bool)
    is_last[start[1:] - 1] = True
    seg = np.flatnonzero(~is_last)
    seg_len = np.hypot(e[seg + 1] - e[seg], n[seg + 1] - n[seg])
    n_sub = np.where(seg_len > 1e-6, np.maximum(1, np.ceil(seg_len / step_m)), 0).astype(np.int64)

    count = np.zeros(n_vert, dtype=np.int64)
    count[seg] = n_sub
    is_first = np.zeros(n_vert, dtype=bool)
    is_first[start[:-1]] = True
    count += is_first

    vert = np.repeat(np.arange(n_vert), count)
    offset = np.cumsum(count) - count
    rank = np.arange(len(vert)) - offset[vert]
    sub_k = rank + 1 - is_first[vert]
    nxt = np.minimum(vert + 1, n_vert - 1)
    n_sub_v = np.zeros(n_vert, dtype=np.int64)
    n_sub_v[seg] = n_sub
    t = sub_k / np.maximum(n_sub_v[vert], 1)
    out_e = e[vert] + (e[nxt] - e[vert]) * t
    out_n = n[vert] + (n[nxt] - n[vert]) * t

    seg_len_v = np.zeros(n_vert)
    seg_len_v[seg] = seg_len
    step = np.where(sub_k > 0, seg_len_v[vert] / np.maximum(n_sub_v[vert], 1), 0.0)
    total = np.cumsum(step)
    per_edge = np.add.reduceat(count, start[:-1]) if n_edges else np.zeros(0, np.int64)
    head = np.concatenate(([0], np.cumsum(per_edge)))
    edge_of = np.repeat(np.arange(n_edges), per_edge)
    cum = total - total[head[:-1]][edge_of]
    return out_e, out_n, cum, head


def smooth_along(cum: np.ndarray, z: np.ndarray, head: np.ndarray, window_m: float) -> np.ndarray:
    """Centred moving average over ``window_m`` of distance within each edge.

    Same rule as ``smoothByDistance`` in packages/geo: the half-window shrinks to the
    distance from the nearer end, so the end points keep their values.
    """
    if window_m <= 0 or len(z) == 0:
        return z.copy()
    per_edge = np.diff(head)
    edge_of = np.repeat(np.arange(len(per_edge)), per_edge)
    length = cum[head[1:] - 1]
    gap = 2.0 * window_m
    base = np.concatenate(([0.0], np.cumsum(length + gap)[:-1]))
    axis = cum + base[edge_of]
    reach = np.minimum(window_m / 2.0, np.minimum(cum, length[edge_of] - cum))
    lo = np.searchsorted(axis, axis - reach - 1e-9, side="left")
    hi = np.searchsorted(axis, axis + reach + 1e-9, side="right")
    sums = np.concatenate(([0.0], np.cumsum(z)))
    return (sums[hi] - sums[lo]) / (hi - lo)


def inside_structures(
    n_nodes: int,
    edge_u: np.ndarray,
    edge_v: np.ndarray,
    structure: np.ndarray,
    edge_key: np.ndarray,
) -> np.ndarray:
    """Nodes a bridge or tunnel runs straight through: two of its edges of the same kind
    and the same road (``edge_key``, for example name and class) meet there. A side road
    joining inside a tunnel does not make such a node a portal."""
    s = np.flatnonzero(structure > 0)
    if s.size == 0:
        return np.zeros(n_nodes, dtype=bool)
    rows = np.stack(
        [
            np.concatenate([edge_u[s], edge_v[s]]),
            np.concatenate([structure[s], structure[s]]),
            np.concatenate([edge_key[s], edge_key[s]]),
        ],
        axis=1,
    )
    unique, counts = np.unique(rows, axis=0, return_counts=True)
    inside = np.zeros(n_nodes, dtype=bool)
    inside[unique[counts >= 2, 0]] = True
    return inside


def blend_into_nodes(
    z: np.ndarray,
    cum: np.ndarray,
    head: np.ndarray,
    edges_at_u: np.ndarray,
    edges_at_v: np.ndarray,
    node_z_u: np.ndarray,
    node_z_v: np.ndarray,
    span_m: float,
) -> None:
    """In place: the given edges move linearly from their node's height onto their own
    profile over ``span_m`` (at most half the edge), instead of starting with a step."""
    length = cum[head[1:] - 1]
    for edges, at_u, target in ((edges_at_u, True, node_z_u), (edges_at_v, False, node_z_v)):
        for j, h in zip(edges.tolist(), target.tolist()):
            a, b = int(head[j]), int(head[j + 1])
            span = min(span_m, float(length[j]) / 2)
            if span <= 0:
                continue
            d = cum[a:b] if at_u else length[j] - cum[a:b]
            inner = d < span
            if not inner.any():
                continue
            k = int(np.argmin(np.abs(d - span)))
            far = z[a + k]
            z[a:b][inner] = h + (far - h) * d[inner] / max(d[k], 1e-6)


def structure_node_heights(
    node_z: np.ndarray,
    edge_u: np.ndarray,
    edge_v: np.ndarray,
    length: np.ndarray,
    is_structure: np.ndarray,
    inside: np.ndarray | None = None,
) -> np.ndarray:
    """Heights for junctions inside bridges and tunnels.

    A junction touched only by bridges and tunnels, or one a structure runs through
    (``inside``), takes the length-weighted average of its structure neighbours,
    repeated until it settles: along a chain this is linear interpolation by distance
    between the ends. Other junctions keep their height.
    """
    z = node_z.astype(np.float64).copy()
    touches_ground = np.zeros(len(z), dtype=bool)
    ground = ~is_structure
    touches_ground[edge_u[ground]] = True
    touches_ground[edge_v[ground]] = True
    touches_structure = np.zeros(len(z), dtype=bool)
    touches_structure[edge_u[is_structure]] = True
    touches_structure[edge_v[is_structure]] = True
    free = touches_structure & ~touches_ground
    if inside is not None:
        free |= inside
    if not free.any():
        return z
    su, sv = edge_u[is_structure], edge_v[is_structure]
    w = 1.0 / np.maximum(length[is_structure], 1.0)
    weight = np.zeros(len(z))
    np.add.at(weight, su, w)
    np.add.at(weight, sv, w)
    for _ in range(20_000):
        acc = np.zeros(len(z))
        np.add.at(acc, su, w * z[sv])
        np.add.at(acc, sv, w * z[su])
        new = np.where(free, acc / np.where(weight > 0, weight, 1.0), z)
        change = np.max(np.abs(new - z))
        z = new
        if change < 1e-4:
            break
    return z


#: How far from a bridge or tunnel end the terrain model is trusted again. At a tunnel
#: portal the model gives the hillside above the mouth, and at a bridge the slope of the
#: abutment; a little further out it gives the road.
PORTAL_MARGIN_M: Final = 20.0


#: How far along the road outside a bridge or tunnel its approach is fitted.
APPROACH_M: Final = 150.0
#: Terrain heights further than this from the fitted approach are not the road (a
#: cutting, an embankment, an untagged gallery) and are dropped from the fit...
FIT_OUTLIER_M: Final = 1.5
#: ...and replaced by the fitted line when further than this from it.
REPLACE_M: Final = 1.0


def _robust_line(d: np.ndarray, h: np.ndarray) -> tuple[float, float] | None:
    """Least-squares line through (d, h). While some point is further than
    :data:`FIT_OUTLIER_M` from it, the worst one is dropped and the line refitted.
    Returns ``(height at 0, grade)``, or None if too few points over too short a span
    remain."""
    keep = np.ones(len(d), dtype=bool)
    while keep.sum() >= 6 and np.ptp(d[keep]) >= 60.0:
        grade, intercept = np.polyfit(d[keep], h[keep], 1)
        residual = np.where(keep, np.abs(h - (intercept + grade * d)), 0.0)
        worst = int(np.argmax(residual))
        if residual[worst] <= FIT_OUTLIER_M:
            return float(intercept), float(grade)
        keep[worst] = False
    return None


#: At a junction, an approach follows the road with the same name if it turns less than
#: this, else the straightest road if it turns less than :data:`STRAIGHT_DEG`.
SAME_NAME_DEG: Final = 60.0
STRAIGHT_DEG: Final = 30.0


def _bearings(pe: np.ndarray, pn: np.ndarray, head: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Direction (radians, clockwise from north) in which each edge leaves u and
    arrives at v."""
    first, last = head[:-1], head[1:] - 1
    second = np.minimum(first + 1, last)
    before = np.maximum(last - 1, first)
    leave = np.arctan2(pe[second] - pe[first], pn[second] - pn[first])
    arrive = np.arctan2(pe[last] - pe[before], pn[last] - pn[before])
    return leave, arrive


def _turn(a: float, b: float) -> float:
    """Absolute angle between two directions, in degrees."""
    return abs((np.degrees(b - a) + 180.0) % 360.0 - 180.0)


def anchor_structure_ends(
    z: np.ndarray,
    cum: np.ndarray,
    head: np.ndarray,
    edge_u: np.ndarray,
    edge_v: np.ndarray,
    node_z: np.ndarray,
    is_structure: np.ndarray,
    margin: float = PORTAL_MARGIN_M,
    pe: np.ndarray | None = None,
    pn: np.ndarray | None = None,
    edge_name: np.ndarray | None = None,
    inside: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Heights where bridges and tunnels meet the ground, taken from the road outside.

    For each such node and each ground road leaving it, walk outward along the road
    for :data:`APPROACH_M`, carrying on through junctions where the road continues (same
    name, or nearly straight on; needs ``pe``, ``pn`` and ``edge_name``). Fit a straight
    line through the terrain heights from :data:`PORTAL_MARGIN_M` on, ignoring outliers,
    and extend it to the node; without a reliable fit, take the road's height one margin
    out. The node takes the average over its roads. Along each approach, heights within
    the margin, and heights far off the line, are replaced by the line, blended into the
    node's height. Ground edges shorter than two margins are returned in a mask, to be
    straightened like a structure.

    Returns the new node heights and that mask. ``z`` is changed in place.
    """
    if pe is not None and pn is not None:
        leave, arrive = _bearings(pe, pn, head)
    else:
        leave = arrive = None
    node_z = node_z.copy()
    n_nodes = len(node_z)
    touches_structure = np.zeros(n_nodes, dtype=bool)
    touches_structure[edge_u[is_structure]] = True
    touches_structure[edge_v[is_structure]] = True
    length = cum[head[1:] - 1]
    straighten_too = np.zeros(len(edge_u), dtype=bool)

    ground = np.flatnonzero(~is_structure)
    portal_edges = ground[touches_structure[edge_u[ground]] | touches_structure[edge_v[ground]]]
    if portal_edges.size == 0:
        return node_z, straighten_too
    straighten_too[portal_edges[length[portal_edges] < 2 * margin]] = True

    # Edges at each node, as a compressed list: node k's edges are by_node[first[k]:first[k+1]].
    ends = np.concatenate([edge_u, edge_v])
    by_node = np.argsort(ends, kind="stable") % len(edge_u)
    degree = np.bincount(ends, minlength=n_nodes)
    first = np.concatenate(([0], np.cumsum(degree)))

    def edges_at(node: int) -> list[int]:
        return by_node[first[node] : first[node + 1]].tolist()

    def _continuation(j: int, forward: bool, at: int) -> tuple[int, bool] | None:
        """The ground edge that continues edge j (ridden ``forward``) past node ``at``."""
        others = [k for k in edges_at(at) if k != j and not is_structure[k]]
        if degree[at] == 2:
            return (others[0], int(edge_u[others[0]]) == at) if others else None
        if leave is None or arrive is None:
            return None
        heading = arrive[j] if forward else leave[j] + np.pi
        best: tuple[float, int, bool] | None = None
        same_name: tuple[float, int, bool] | None = None
        for k in others:
            k_forward = int(edge_u[k]) == at
            out = leave[k] if k_forward else arrive[k] + np.pi
            turn = _turn(heading, out)
            if best is None or turn < best[0]:
                best = (turn, k, k_forward)
            if (
                edge_name is not None
                and edge_name[k] >= 0
                and edge_name[k] == edge_name[j]
                and (same_name is None or turn < same_name[0])
            ):
                same_name = (turn, k, k_forward)
        if same_name is not None and same_name[0] <= SAME_NAME_DEG:
            return same_name[1], same_name[2]
        if best is not None and best[0] <= STRAIGHT_DEG:
            return best[1], best[2]
        return None

    approaches: list[tuple[int, np.ndarray, np.ndarray]] = []  # node, sample indices, distances
    for j0 in portal_edges.tolist():
        if straighten_too[j0]:
            continue
        for from_u in (True, False):
            node = int(edge_u[j0] if from_u else edge_v[j0])
            # Not a portal: no structure here, or one that runs straight through.
            if not touches_structure[node] or (inside is not None and inside[node]):
                continue
            idx_parts, d_parts = [], []
            j, forward, offset, at = j0, from_u, 0.0, node
            while True:
                a, b = int(head[j]), int(head[j + 1])
                idx = np.arange(a, b) if forward else np.arange(b - 1, a - 1, -1)
                d = cum[a:b] if forward else length[j] - cum[a:b][::-1]
                idx_parts.append(idx)
                d_parts.append(d + offset)
                offset += float(length[j])
                at = int(edge_v[j] if forward else edge_u[j])
                if offset >= APPROACH_M or touches_structure[at]:
                    break
                nxt = _continuation(j, forward, at)
                if nxt is None:
                    break
                j, forward = nxt
            idx = np.concatenate(idx_parts)
            d = np.concatenate(d_parts)
            within = d <= APPROACH_M
            approaches.append((node, idx[within], d[within]))

    lines: list[tuple[float, float] | None] = []
    estimates: dict[int, list[float]] = {}
    for node, idx, d in approaches:
        sel = d >= margin
        fit = _robust_line(d[sel], z[idx[sel]])
        lines.append(fit)
        if fit is not None:
            estimates.setdefault(node, []).append(fit[0])
        elif sel.any():
            # No reliable line: the road's own height one margin out, not the hillside.
            estimates.setdefault(node, []).append(float(z[idx[sel][0]]))
    for node, values in estimates.items():
        node_z[node] = float(np.mean(values))

    for (node, idx, d), fit in zip(approaches, lines):
        if fit is None:
            out = d >= margin
            if not out.any():
                continue
            # Blend straight from the node onto the road one margin out.
            k = int(np.argmax(out))
            inside = d < d[k]
            z[idx[inside]] = node_z[node] + (z[idx[k]] - node_z[node]) * d[inside] / d[k]
            continue
        line = fit[0] + fit[1] * d
        # Within the margin, move from the node's height (the average over its roads)
        # onto this road's line.
        t = np.clip(d / margin, 0.0, 1.0)
        target = line + (node_z[node] - fit[0]) * (1.0 - t)
        replace = (d < margin) | (np.abs(z[idx] - line) > REPLACE_M)
        z[idx[replace]] = target[replace]
    return node_z, straighten_too


def straighten(z: np.ndarray, cum: np.ndarray, head: np.ndarray, mask: np.ndarray) -> None:
    """In place: each masked edge's profile becomes the line between its end heights."""
    edges = np.flatnonzero(mask)
    if edges.size == 0:
        return
    first = head[edges]
    last = head[edges + 1] - 1
    per = last - first + 1
    idx = np.repeat(first, per) + (np.arange(per.sum()) - np.repeat(np.cumsum(per) - per, per))
    h = np.repeat(first, per)
    t = np.repeat(last, per)
    span = cum[t]
    frac = np.where(span > 0, cum[idx] / np.where(span > 0, span, 1.0), 0.0)
    z[idx] = z[h] + (z[t] - z[h]) * frac


def simplify_runs(
    x: np.ndarray, y: np.ndarray, start: np.ndarray, tolerance: float
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Douglas-Peucker on each run ``start[j]..start[j+1]`` of the polyline (x, y).

    Both ends of every run are kept. Returns the kept points and new run starts.
    """
    import shapely

    counts = np.diff(start)
    owner = np.repeat(np.arange(len(counts)), counts)
    lines = shapely.linestrings(np.stack([x, y], axis=1), indices=owner)
    simple = shapely.simplify(lines, tolerance, preserve_topology=False)
    coords, kept_owner = shapely.get_coordinates(simple, return_index=True)
    new_counts = np.bincount(kept_owner, minlength=len(counts))
    return coords[:, 0], coords[:, 1], np.concatenate(([0], np.cumsum(new_counts)))


def node_order(node_e: np.ndarray, node_n: np.ndarray, tile_of) -> np.ndarray:
    """Order nodes by tile, then west to east, so ids within a tile are close together
    and encode in few bytes. ``tile_of(e, n)`` returns an integer tile id per node."""
    tiles = tile_of(node_e, node_n)
    return np.lexsort((node_n, node_e, tiles))


def measure(net: RawNetwork, sampler: Sampler, tile_of) -> Dataset:
    """Turn a merged network into a :class:`Dataset`."""
    osm_ids = np.fromiter(net.node_e.keys(), np.int64, net.node_count)
    node_e = np.fromiter((net.node_e[i] for i in osm_ids.tolist()), np.float64, len(osm_ids))
    node_n = np.fromiter((net.node_n[i] for i in osm_ids.tolist()), np.float64, len(osm_ids))
    order = node_order(node_e, node_n, tile_of)
    osm_ids, node_e, node_n = osm_ids[order], node_e[order], node_n[order]
    new_id = {int(osm): i for i, osm in enumerate(osm_ids.tolist())}

    edges = net.edges
    edge_u = np.fromiter((new_id[x.u] for x in edges), np.int64, len(edges))
    edge_v = np.fromiter((new_id[x.v] for x in edges), np.int64, len(edges))
    # Edges in the order of their first node, so a tile's edges are mostly consecutive.
    edge_order = np.lexsort((edge_v, edge_u))
    edges = [edges[i] for i in edge_order.tolist()]
    edge_u, edge_v = edge_u[edge_order], edge_v[edge_order]

    sizes = np.fromiter((len(x.geometry) for x in edges), np.int64, len(edges))
    start = np.concatenate(([0], np.cumsum(sizes)))
    ge = np.fromiter((p[0] for x in edges for p in x.geometry), np.float64, int(start[-1]))
    gn = np.fromiter((p[1] for x in edges for p in x.geometry), np.float64, int(start[-1]))
    # Ends exactly on their junctions.
    ge[start[:-1]], gn[start[:-1]] = node_e[edge_u], node_n[edge_u]
    ge[start[1:] - 1], gn[start[1:] - 1] = node_e[edge_v], node_n[edge_v]

    pe, pn, cum, head = resample(ge, gn, start)
    node_z = sampler.sample(node_e, node_n)
    z = sampler.sample(pe, pn)

    length = cum[head[1:] - 1]
    is_structure = np.fromiter(
        (x.structure != Structure.GROUND for x in edges), bool, len(edges)
    )
    names: list[str] = []
    name_index: dict[str, int] = {}
    edge_name = np.full(len(edges), -1, dtype=np.int64)
    for j, x in enumerate(edges):
        if x.name:
            if x.name not in name_index:
                name_index[x.name] = len(names)
                names.append(x.name)
            edge_name[j] = name_index[x.name]

    kind = np.fromiter((int(x.structure) for x in edges), np.int64, len(edges))
    road_key = edge_name * 16 + np.fromiter((int(x.highway) for x in edges), np.int64, len(edges))
    inside = inside_structures(len(node_e), edge_u, edge_v, kind, road_key)

    z[head[:-1]] = node_z[edge_u]
    z[head[1:] - 1] = node_z[edge_v]
    node_z, short_between = anchor_structure_ends(
        z, cum, head, edge_u, edge_v, node_z, is_structure,
        pe=pe, pn=pn, edge_name=edge_name, inside=inside,
    )
    straight = is_structure | short_between
    node_z = structure_node_heights(node_z, edge_u, edge_v, length, straight, inside)
    # Side roads joining inside a structure move onto its height over 100 m.
    side = ~straight
    side_u = np.flatnonzero(side & inside[edge_u])
    side_v = np.flatnonzero(side & inside[edge_v])
    blend_into_nodes(
        z, cum, head, side_u, side_v, node_z[edge_u[side_u]], node_z[edge_v[side_v]], 100.0
    )
    # Every profile starts and ends at its junction's height.
    z[head[:-1]] = node_z[edge_u]
    z[head[1:] - 1] = node_z[edge_v]
    straighten(z, cum, head, straight)
    z = smooth_along(cum, z, head, PRE_SMOOTH_M)

    prof_d, prof_z, prof_start = simplify_runs(cum, z, head, PROFILE_TOLERANCE_M)
    geom_e, geom_n, geom_start = simplify_runs(ge, gn, start, GEOMETRY_TOLERANCE_M)

    flags = np.fromiter(
        (
            edge_flags(x.forward, x.backward, int(x.surface), int(x.structure), int(x.highway))
            for x in edges
        ),
        np.int64,
        len(edges),
    )
    return Dataset(
        node_e=node_e, node_n=node_n, node_z=node_z, edge_u=edge_u, edge_v=edge_v,
        edge_flags=flags, edge_name=edge_name, names=names, geom_start=geom_start,
        geom_e=geom_e, geom_n=geom_n, prof_start=prof_start, prof_d=prof_d, prof_z=prof_z,
    )
