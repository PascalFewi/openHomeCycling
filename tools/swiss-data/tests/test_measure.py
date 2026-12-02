import numpy as np
import pytest

from swissdata.measure import (
    anchor_structure_ends,
    blend_into_nodes,
    inside_structures,
    resample,
    simplify_runs,
    smooth_along,
    straighten,
    structure_node_heights,
)


def test_resample_keeps_vertices_and_limits_gaps():
    e = np.array([0.0, 25.0, 25.0, 0.0, 3.0])
    n = np.zeros(5)
    start = np.array([0, 3, 5])  # edge 0: 0 -> 25 (with a repeated vertex), edge 1: 0 -> 3
    pe, pn, cum, head = resample(e, n, start, step_m=10.0)
    assert head.tolist() == [0, 4, 6]
    assert pe[:4].tolist() == pytest.approx([0, 25 / 3, 50 / 3, 25])
    assert cum[:4].tolist() == pytest.approx([0, 25 / 3, 50 / 3, 25])
    assert pe[4:].tolist() == [0.0, 3.0]
    assert cum[4:].tolist() == pytest.approx([0.0, 3.0])


def test_smoothing_keeps_ends_and_averages_inside():
    cum = np.arange(0.0, 101.0, 10.0)
    z = np.zeros_like(cum)
    z[5] = 3.0  # a 3 m spike in the middle
    head = np.array([0, len(cum)])
    out = smooth_along(cum, z, head, window_m=30.0)
    assert out[0] == 0 and out[-1] == 0
    assert out[5] == pytest.approx(1.0)  # averaged over 40..60 m
    assert out[4] == pytest.approx(1.0)


def test_smoothing_does_not_mix_edges():
    cum = np.array([0.0, 10.0, 20.0, 0.0, 10.0, 20.0])
    z = np.array([0.0, 0.0, 0.0, 9.0, 9.0, 9.0])
    head = np.array([0, 3, 6])
    out = smooth_along(cum, z, head, window_m=60.0)
    assert out.tolist() == pytest.approx(z.tolist())


def test_straighten_replaces_the_profile_by_a_line():
    cum = np.array([0.0, 10.0, 20.0, 40.0])
    z = np.array([100.0, 60.0, 55.0, 104.0])  # a bridge over a 45 m deep valley
    head = np.array([0, 4])
    straighten(z, cum, head, np.array([True]))
    assert z.tolist() == pytest.approx([100.0, 101.0, 102.0, 104.0])


def test_a_junction_on_a_viaduct_is_interpolated_along_it():
    # ground 5 -- 0 -- bridge 100 m -- 1 -- bridge 300 m -- 2 -- ground 4
    #                                  \-- bridge 50 m -- 3 (a dead end on the bridge)
    node_z = np.array([500.0, 420.0, 540.0, 400.0, 600.0, 480.0])
    u = np.array([0, 1, 1, 2, 5])
    v = np.array([1, 2, 3, 4, 0])
    length = np.array([100.0, 300.0, 50.0, 10.0, 40.0])
    structure = np.array([True, True, True, False, False])
    z = structure_node_heights(node_z, u, v, length, structure)
    assert z[0] == 500 and z[2] == 540 and z[4] == 600  # ground junctions keep their height
    assert z[1] == pytest.approx(510.0, abs=0.01)  # 1/4 of the way from 500 to 540
    assert z[3] == pytest.approx(510.0, abs=0.01)  # a dead end on the bridge follows its node


def test_a_tunnel_portal_takes_the_height_of_the_road_outside():
    # A road climbs at 5 % for 100 m to a tunnel portal; the terrain model gives the
    # hillside above the mouth there, 10 m too high.
    cum = np.concatenate([np.arange(0.0, 101.0, 10.0), [0.0, 300.0]])
    z = np.concatenate([0.05 * np.arange(0.0, 101.0, 10.0), [15.0, 30.0]])
    z[10] = 15.0
    head = np.array([0, 11, 13])
    node_z = np.array([0.0, 15.0, 30.0])
    u, v = np.array([0, 1]), np.array([1, 2])
    structure = np.array([False, True])
    new_z, short = anchor_structure_ends(z, cum, head, u, v, node_z, structure)
    assert new_z[1] == pytest.approx(5.0)  # the 5 % grade carried on to the portal
    assert new_z[0] == 0 and new_z[2] == 30  # other junctions untouched
    assert z[:11].tolist() == pytest.approx((0.05 * np.arange(0.0, 101.0, 10.0)).tolist())
    assert not short.any()


def test_terrain_that_is_not_the_road_is_ignored_outside_a_portal():
    # Leaving a tunnel the road climbs at 8 %, but for the first 50 m the terrain model
    # dips up to 9 m below it (a cutting), and the portal itself reads as hillside.
    d = np.arange(0.0, 201.0, 10.0)
    road = 100.0 + 0.08 * d
    terrain = road.copy()
    terrain[0] = 115.0
    terrain[1:6] -= np.array([6.0, 8.0, 9.0, 7.0, 3.0])
    cum = np.concatenate([[0.0, 300.0], d])
    z = np.concatenate([[60.0, 115.0], terrain])
    head = np.array([0, 2, 2 + len(d)])
    node_z = np.array([60.0, 115.0, road[-1]])
    u, v = np.array([0, 1]), np.array([1, 2])
    structure = np.array([True, False])
    new_z, _ = anchor_structure_ends(z, cum, head, u, v, node_z, structure)
    assert new_z[1] == pytest.approx(100.0, abs=0.01)
    assert z[2:].tolist() == pytest.approx(road.tolist(), abs=0.01)


def test_the_approach_carries_on_through_a_junction_along_the_same_road():
    # Klausenpass above Linthal: a tunnel, then 55 m of road whose terrain dips into a
    # cutting, then a junction where a side road leaves and the pass road carries on.
    def piece(d, e, n, z):
        return np.asarray(d, float), np.asarray(e, float), np.asarray(n, float), np.asarray(z, float)

    d1 = np.array([0, 10, 20, 30, 40, 50, 55.0])
    t1 = 100 + 0.08 * d1 + np.array([15 - 0.0, -6, -8, -9, -7, -3, 0])
    d2 = np.arange(0, 201, 10.0)
    d3 = np.arange(0, 101, 10.0)
    pieces = [
        piece([0, 300], [0, 0], [-300, 0], [60, 115]),  # tunnel, node 0 -> 1
        piece(d1, 0 * d1, d1, t1),  # node 1 -> 2
        piece(d2, 0 * d2, 55 + d2, 100 + 0.08 * (55 + d2)),  # node 2 -> 3, same road
        piece(d3, d3, 55 + 0 * d3, 104.4 + 0 * d3),  # node 2 -> 4, side road
    ]
    cum = np.concatenate([p[0] for p in pieces])
    pe = np.concatenate([p[1] for p in pieces])
    pn = np.concatenate([p[2] for p in pieces])
    z = np.concatenate([p[3] for p in pieces])
    head = np.concatenate(([0], np.cumsum([len(p[0]) for p in pieces])))
    u, v = np.array([0, 1, 2, 2]), np.array([1, 2, 3, 4])
    node_z = np.array([60.0, 115.0, 104.4, 120.4, 104.4])
    new_z, _ = anchor_structure_ends(
        z, cum, head, u, v, node_z, np.array([True, False, False, False]),
        pe=pe, pn=pn, edge_name=np.array([0, 0, 0, 1]),
    )
    assert new_z[1] == pytest.approx(100.0, abs=0.05)
    assert z[head[1] : head[2]].tolist() == pytest.approx((100 + 0.08 * d1).tolist(), abs=0.05)


def test_short_ground_pieces_between_structures_are_straightened():
    cum = np.array([0.0, 100.0, 0.0, 15.0, 0.0, 100.0])
    z = np.array([10.0, 50.0, 50.0, 0.0, 0.0, 30.0])
    head = np.array([0, 2, 4, 6])
    node_z = np.array([10.0, 50.0, 0.0, 30.0])
    u, v = np.array([0, 1, 2]), np.array([1, 2, 3])
    structure = np.array([True, False, True])
    _, short = anchor_structure_ends(z, cum, head, u, v, node_z, structure)
    assert short.tolist() == [False, True, False]


def test_a_side_road_inside_a_tunnel_does_not_make_a_portal():
    # Aclatobeltunnel: two pieces of the same named tunnel meet at node 1, where a track
    # joins. Node 1 is inside the tunnel and is interpolated; the track's hillside height
    # (1257 m) is ignored.
    u = np.array([0, 1, 1, 4, 2])
    v = np.array([1, 2, 3, 0, 5])
    kind = np.array([2, 2, 0, 0, 0])  # tunnel, tunnel, track, approach, approach
    key = np.array([7, 7, 3, 7, 7])
    inside = inside_structures(6, u, v, kind, key)
    assert inside.tolist() == [False, True, False, False, False, False]
    node_z = np.array([1150.0, 1257.0, 1185.0, 1120.0, 1140.0, 1190.0])
    length = np.array([245.0, 1475.0, 1235.0, 100.0, 100.0])
    z = structure_node_heights(node_z, u, v, length, kind > 0, inside)
    assert z[1] == pytest.approx(1150 + 35 * 245 / 1720, abs=0.01)
    assert z[3] == 1120.0  # the track's far end is untouched


def test_blend_into_nodes_removes_the_step():
    cum = np.arange(0.0, 201.0, 10.0)
    z = np.full_like(cum, 1200.0)
    head = np.array([0, len(cum)])
    blend_into_nodes(z, cum, head, np.array([0]), np.array([], int), np.array([1160.0]), np.array([]), 100.0)
    assert z[0] == pytest.approx(1160.0)
    assert z[5] == pytest.approx(1180.0)
    assert z[10:].tolist() == pytest.approx([1200.0] * 11)


def test_simplify_keeps_ends_and_corners():
    x = np.array([0.0, 10, 20, 30, 40, 0, 1])
    y = np.array([0.0, 0.05, 0, 5, 10, 0, 0])
    start = np.array([0, 5, 7])
    sx, sy, s = simplify_runs(x, y, start, 0.2)
    assert s.tolist() == [0, 3, 5]
    assert sx[:3].tolist() == [0, 20, 40]
    assert sx[3:].tolist() == [0, 1]
