"""Merge chains of pass-through nodes into one edge per road between junctions (step 2).

OSM splits roads into segments of about 10 m. Merging them before measuring elevation
lets smoothing run along whole roads instead of stopping at every OSM node, and makes
the graph small: a junction is a place where the rider can choose.

A node of degree 2 is merged away only when both of its edges go to two distinct
neighbours and share class, surface, structure and name, and when the merged edge can
still be ridden in at least one direction. Everything else stays a node: junctions,
the start and end of bridges and tunnels, surface changes and name changes.

Adapted from the isobike pipeline (same author, MIT); name changes are new boundaries.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import replace
from typing import Final

from swissdata.osm import RawEdge, RawNetwork


def _orient(edge: RawEdge, from_node: int) -> tuple[int, bool, bool, list[tuple[float, float]]]:
    """``(to_node, forward, backward, geometry)`` walking the edge from ``from_node``."""
    if from_node == edge.u:
        return edge.v, edge.forward, edge.backward, edge.geometry
    if from_node == edge.v:
        return edge.u, edge.backward, edge.forward, edge.geometry[::-1]
    raise ValueError(f"node {from_node} is not an end of edge {edge.u}-{edge.v}")


def _adjacency(net: RawNetwork) -> dict[int, list[int]]:
    adj: dict[int, list[int]] = defaultdict(list)
    for i, e in enumerate(net.edges):
        adj[e.u].append(i)
        adj[e.v].append(i)
    return adj


def _is_removable(net: RawNetwork, node: int, adj: dict[int, list[int]]) -> bool:
    idxs = adj[node]
    if len(idxs) != 2:
        return False
    e1, e2 = net.edges[idxs[0]], net.edges[idxs[1]]
    if len({e1.u, e1.v, e2.u, e2.v} - {node}) != 2:
        return False  # parallel edges or a loop
    if (e1.surface, e1.highway, e1.structure, e1.name) != (
        e2.surface, e2.highway, e2.structure, e2.name
    ):
        return False
    _, f1, b1, _ = _orient(e1, node)  # node -> A
    _, f2, b2, _ = _orient(e2, node)  # node -> B
    return (b1 and f2) or (b2 and f1)  # A -> B or B -> A still possible


def collapse_degree2(net: RawNetwork) -> RawNetwork:
    """A new network with mergeable chains merged; junction coordinates are unchanged."""
    adj = _adjacency(net)
    removable = {n for n in adj if _is_removable(net, n, adj)}
    visited = [False] * len(net.edges)
    merged: list[RawEdge] = []

    for anchor in (n for n in adj if n not in removable):
        for start in adj[anchor]:
            edge = _walk(net, anchor, start, removable, adj, visited)
            if edge is not None:
                merged.append(edge)
    # Rings made only of removable nodes have no anchor: break each at one node.
    for i, e in enumerate(net.edges):
        if not visited[i]:
            edge = _walk(net, e.u, i, removable - {e.u}, adj, visited)
            if edge is not None:
                merged.append(edge)

    kept = {n for e in merged for n in (e.u, e.v)}
    return RawNetwork(
        node_e={n: net.node_e[n] for n in kept},
        node_n={n: net.node_n[n] for n in kept},
        edges=merged,
    )


def _walk(
    net: RawNetwork,
    anchor: int,
    start: int,
    removable: set[int],
    adj: dict[int, list[int]],
    visited: list[bool],
) -> RawEdge | None:
    if visited[start]:
        return None
    template = net.edges[start]
    current, forward, backward, geometry = _orient(template, anchor)
    geometry = list(geometry)
    visited[start] = True
    previous = start
    while current in removable:
        nxt = [i for i in adj[current] if i != previous]
        if len(nxt) != 1 or visited[nxt[0]]:
            break
        step_to, f, b, g = _orient(net.edges[nxt[0]], current)
        visited[nxt[0]] = True
        forward = forward and f
        backward = backward and b
        geometry.extend(g[1:])
        previous = nxt[0]
        current = step_to
    return replace(
        template, u=anchor, v=current, forward=forward, backward=backward, geometry=geometry
    )


#: Components with fewer nodes are dropped: clipped fragments and mapping errors a
#: rider could never reach. The largest component is always kept.
DEFAULT_MIN_COMPONENT_NODES: Final = 25


def prune_small_components(
    net: RawNetwork, min_nodes: int = DEFAULT_MIN_COMPONENT_NODES
) -> RawNetwork:
    """Drop edges in connected components (ignoring direction) below ``min_nodes``."""
    if not net.edges:
        return net
    parent: dict[int, int] = {}

    def find(x: int) -> int:
        root = x
        while parent[root] != root:
            root = parent[root]
        while parent[x] != root:
            parent[x], x = root, parent[x]
        return root

    for e in net.edges:
        parent.setdefault(e.u, e.u)
        parent.setdefault(e.v, e.v)
        ra, rb = find(e.u), find(e.v)
        if ra != rb:
            parent[ra] = rb
    sizes = Counter(find(n) for n in parent)
    keep = {r for r, s in sizes.items() if s >= min_nodes}
    keep.add(max(sizes, key=lambda r: sizes[r]))
    edges = [e for e in net.edges if find(e.u) in keep]
    nodes = {n for e in edges for n in (e.u, e.v)}
    return RawNetwork(
        node_e={n: net.node_e[n] for n in nodes},
        node_n={n: net.node_n[n] for n in nodes},
        edges=edges,
    )
