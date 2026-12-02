from swissdata.osm import (
    Highway,
    Structure,
    Surface,
    classify_structure,
    classify_surface,
    edge_directions,
    highway_class,
    is_bike_allowed,
    road_name,
    split_ways,
    way_attributes,
)


def test_motorways_and_trunk_roads_are_excluded():
    for tags in ({"highway": "motorway"}, {"highway": "trunk_link"}, {"highway": "steps"}):
        assert highway_class(tags) is None


def test_links_share_their_roads_class():
    assert highway_class({"highway": "secondary_link"}) == Highway.SECONDARY


def test_driveways_and_parking_aisles_are_excluded():
    assert highway_class({"highway": "service", "service": "driveway"}) is None
    assert highway_class({"highway": "service", "service": "parking_aisle"}) is None
    assert highway_class({"highway": "service"}) == Highway.SERVICE
    assert highway_class({"highway": "service", "service": "alley"}) == Highway.SERVICE


def test_areas_are_excluded():
    assert highway_class({"highway": "pedestrian", "area": "yes"}) is None


def test_footways_need_an_explicit_bicycle_permission():
    assert not is_bike_allowed({"highway": "footway"})
    assert is_bike_allowed({"highway": "footway", "bicycle": "yes"})
    assert is_bike_allowed({"highway": "path", "bicycle": "designated"})


def test_bicycle_tags_beat_general_access():
    assert not is_bike_allowed({"highway": "residential", "access": "private"})
    assert is_bike_allowed({"highway": "residential", "access": "no", "bicycle": "yes"})
    assert not is_bike_allowed({"highway": "residential", "bicycle": "no"})
    assert not is_bike_allowed({"highway": "track", "vehicle": "no"})


def test_one_ways_with_bicycle_exceptions():
    assert edge_directions({}) == (True, True)
    assert edge_directions({"oneway": "yes"}) == (True, False)
    assert edge_directions({"oneway": "-1"}) == (False, True)
    assert edge_directions({"junction": "roundabout"}) == (True, False)
    assert edge_directions({"oneway": "yes", "oneway:bicycle": "no"}) == (True, True)
    assert edge_directions({"oneway": "yes", "cycleway": "opposite_lane"}) == (True, True)
    assert edge_directions({"oneway:bicycle": "yes"}) == (True, False)


def test_surface_from_tag_tracktype_or_class():
    assert classify_surface({"surface": "asphalt"}, Highway.TRACK) == Surface.PAVED
    assert classify_surface({"surface": "fine_gravel"}, Highway.PRIMARY) == Surface.GRAVEL
    assert classify_surface({"surface": "something new"}, Highway.PRIMARY) == Surface.UNPAVED
    assert classify_surface({"tracktype": "grade1"}, Highway.TRACK) == Surface.PAVED
    assert classify_surface({}, Highway.TRACK) == Surface.UNPAVED
    assert classify_surface({}, Highway.RESIDENTIAL) == Surface.PAVED


def test_structures():
    assert classify_structure({"bridge": "viaduct"}) == Structure.BRIDGE
    assert classify_structure({"tunnel": "avalanche_protector"}) == Structure.TUNNEL
    assert classify_structure({"tunnel": "building_passage"}) == Structure.GROUND
    assert classify_structure({"bridge": "no", "tunnel": "no"}) == Structure.GROUND
    assert classify_structure({"layer": "-1"}) == Structure.GROUND


def _attrs(name="A"):
    return way_attributes({"highway": "residential", "name": name})


def test_ways_are_cut_where_they_share_a_node():
    import numpy as np

    # Way 0: 1-2-3-4, way 1: 3-5. Node 3 is shared, so way 0 becomes 1..3 and 3..4.
    refs = np.array([1, 2, 3, 4, 3, 5])
    e = np.array([0.0, 1, 2, 3, 2, 2])
    n = np.array([0.0, 0, 0, 0, 0, 1])
    net = split_ways(refs, e, n, np.array([0, 4, 6]), [_attrs("A"), _attrs("B")])
    pieces = sorted((x.u, x.v, len(x.geometry), x.name) for x in net.edges)
    assert pieces == [(1, 3, 3, "A"), (3, 4, 2, "A"), (3, 5, 2, "B")]
    assert sorted(net.node_e) == [1, 3, 4, 5]


def test_a_closed_way_and_repeated_nodes():
    import numpy as np

    # A ring 1-2-3-1 with a repeated node 2, and nothing else.
    refs = np.array([1, 2, 2, 3, 1])
    e = np.array([0.0, 1, 1, 1, 0])
    n = np.array([0.0, 0, 0, 1, 0])
    net = split_ways(refs, e, n, np.array([0, 5]), [_attrs()])
    assert len(net.edges) == 1
    ring = net.edges[0]
    assert ring.u == ring.v == 1
    assert len(ring.geometry) == 4


def test_way_attributes_combine_the_rules():
    assert way_attributes({"highway": "motorway"}) is None
    assert way_attributes({"highway": "footway"}) is None
    a = way_attributes({"highway": "track", "oneway": "yes", "bridge": "yes", "name": "X"})
    assert (a.highway, a.surface, a.structure, a.forward, a.backward, a.name) == (
        Highway.TRACK, Surface.UNPAVED, Structure.BRIDGE, True, False, "X"
    )


def test_name_falls_back_to_road_number():
    assert road_name({"name": "Klausenstrasse", "ref": "17"}) == "Klausenstrasse"
    assert road_name({"ref": "17"}) == "17"
    assert road_name({}) == ""
