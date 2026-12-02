from swissdata.collapse import collapse_degree2, prune_small_components
from swissdata.osm import Highway, RawEdge, RawNetwork, Structure, Surface


def edge(u, v, *, name="A", structure=Structure.GROUND, forward=True, backward=True,
         highway=Highway.RESIDENTIAL):
    return RawEdge(
        u=u, v=v, highway=highway, surface=Surface.PAVED, structure=structure,
        forward=forward, backward=backward, name=name,
        geometry=[(float(u), 0.0), (float(v), 0.0)],
    )


def network(edges):
    nodes = {n for e in edges for n in (e.u, e.v)}
    return RawNetwork(
        node_e={n: float(n) for n in nodes}, node_n={n: 0.0 for n in nodes}, edges=edges
    )


def test_a_chain_becomes_one_edge_with_joined_geometry():
    merged = collapse_degree2(network([edge(1, 2), edge(2, 3), edge(3, 4)]))
    assert len(merged.edges) == 1
    e = merged.edges[0]
    assert {e.u, e.v} == {1, 4}
    assert len(e.geometry) == 4
    assert merged.node_count == 2


def test_junctions_stay():
    merged = collapse_degree2(network([edge(1, 2), edge(2, 3), edge(2, 4)]))
    assert len(merged.edges) == 3


def test_name_and_structure_changes_stay_nodes():
    merged = collapse_degree2(network([edge(1, 2), edge(2, 3, name="B")]))
    assert len(merged.edges) == 2
    merged = collapse_degree2(network([edge(1, 2), edge(2, 3, structure=Structure.BRIDGE)]))
    assert len(merged.edges) == 2


def test_one_way_chains_merge_but_opposing_one_ways_do_not():
    merged = collapse_degree2(
        network([edge(1, 2, backward=False), edge(2, 3, backward=False)])
    )
    assert len(merged.edges) == 1
    assert merged.edges[0].forward and not merged.edges[0].backward
    # 1 -> 2 <- 3: nobody can ride through 2.
    merged = collapse_degree2(
        network([edge(1, 2, backward=False), edge(3, 2, backward=False)])
    )
    assert len(merged.edges) == 2


def test_reversed_pieces_are_oriented_along_the_chain():
    merged = collapse_degree2(network([edge(1, 2), edge(3, 2), edge(3, 4)]))
    assert len(merged.edges) == 1
    xs = [p[0] for p in merged.edges[0].geometry]
    assert xs == sorted(xs) or xs == sorted(xs, reverse=True)


def test_a_ring_without_junctions_survives():
    merged = collapse_degree2(network([edge(1, 2), edge(2, 3), edge(3, 1)]))
    assert len(merged.edges) >= 1
    assert sum(len(e.geometry) - 1 for e in merged.edges) == 3


def test_small_fragments_are_dropped_but_the_largest_kept():
    big = [edge(i, i + 1, name=str(i)) for i in range(30)]
    small = [edge(100, 101), edge(101, 102)]
    pruned = prune_small_components(network(big + small))
    assert len(pruned.edges) == 30
    only_small = prune_small_components(network(small))
    assert len(only_small.edges) == 2
