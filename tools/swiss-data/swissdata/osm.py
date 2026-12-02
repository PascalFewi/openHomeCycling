"""OpenStreetMap ways -> the roads a bicycle may use (pipeline step 1).

Two layers:

* Pure logic: ``tags -> decision`` functions and the splitting of ways at junctions,
  with no I/O. Every consequence of a mis-tagged way traces back to here, so it is
  unit-tested with hand-built data.
* The loader: streams the PBF once with pyosmium (libosmium), which caches node
  positions compactly, so a country fits in a few GB.

The tag logic is adapted from the isobike pipeline (same author, MIT). Differences:
street names are kept for turn prompts, driveways and parking aisles are dropped so that
free riding does not offer a turn at every house, and each road keeps its class.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum
from typing import Final, Mapping

WayTags = Mapping[str, str]


class Surface(IntEnum):
    UNKNOWN = 0
    PAVED = 1
    GRAVEL = 2
    UNPAVED = 3


class Structure(IntEnum):
    """Whether a way runs on the ground, over it (bridge) or under it (tunnel).

    A terrain model gives the valley floor on a bridge and the mountain above in a
    tunnel. The measuring step replaces both with a straight line between the ends.
    """

    GROUND = 0
    BRIDGE = 1
    TUNNEL = 2


class Highway(IntEnum):
    """Road class, stored per edge. Order is fixed by the dataset format."""

    OTHER = 0
    PRIMARY = 1
    SECONDARY = 2
    TERTIARY = 3
    UNCLASSIFIED = 4
    RESIDENTIAL = 5
    LIVING_STREET = 6
    SERVICE = 7
    TRACK = 8
    CYCLEWAY = 9
    PATH = 10
    FOOTWAY = 11  # also pedestrian and bridleway: shared with people walking or riding horses


_HIGHWAY_CLASS: Final[dict[str, Highway]] = {
    "primary": Highway.PRIMARY,
    "secondary": Highway.SECONDARY,
    "tertiary": Highway.TERTIARY,
    "unclassified": Highway.UNCLASSIFIED,
    "road": Highway.UNCLASSIFIED,
    "residential": Highway.RESIDENTIAL,
    "living_street": Highway.LIVING_STREET,
    "service": Highway.SERVICE,
    "track": Highway.TRACK,
    "cycleway": Highway.CYCLEWAY,
    "path": Highway.PATH,
    "footway": Highway.FOOTWAY,
    "pedestrian": Highway.FOOTWAY,
    "bridleway": Highway.FOOTWAY,
}

#: Motorways and trunk roads are closed to bicycles in Switzerland (Autobahn and
#: Autostrasse); steps cannot be ridden; the rest are not roads.
EXCLUDED_HIGHWAYS: Final[frozenset[str]] = frozenset(
    {
        "motorway", "trunk", "steps", "construction", "proposed", "raceway",
        "bus_guideway", "escape", "corridor", "elevator", "platform", "services",
        "rest_area", "busway",
    }
)

#: ``service=*`` values that are not through roads: riding into every driveway or
#: parking aisle would add a junction at every house.
_MINOR_SERVICE: Final[frozenset[str]] = frozenset(
    {"driveway", "parking_aisle", "drive-through", "emergency_access", "parking"}
)


def _base_highway(value: str) -> str:
    """``primary_link`` -> ``primary``: ramps share their road's rules."""
    return value[:-5] if value.endswith("_link") else value


def highway_class(tags: WayTags) -> Highway | None:
    """The class of a way bicycles may be routed on, or None if it is not a candidate."""
    highway = tags.get("highway")
    if highway is None:
        return None
    base = _base_highway(highway)
    if highway in EXCLUDED_HIGHWAYS or base in EXCLUDED_HIGHWAYS:
        return None
    if base == "service" and tags.get("service") in _MINOR_SERVICE:
        return None
    if tags.get("area") == "yes":
        return None  # a square drawn as a closed way, not a line to ride along
    return _HIGHWAY_CLASS.get(base)


_BICYCLE_NO: Final[frozenset[str]] = frozenset({"no", "private", "dismount", "use_sidepath"})
_BICYCLE_YES: Final[frozenset[str]] = frozenset(
    {"yes", "designated", "permissive", "destination", "official"}
)
_ACCESS_NO: Final[frozenset[str]] = frozenset({"no", "private"})
_FOOT_HIGHWAYS: Final[frozenset[str]] = frozenset({"footway", "pedestrian", "path", "bridleway"})


def is_bike_allowed(tags: WayTags) -> bool:
    """Whether a candidate way may be cycled. Bicycle-specific tags beat general ones.

    1. ``bicycle`` no, private, dismount or use_sidepath: excluded.
    2. ``bicycle`` yes, designated and similar: allowed, even if ``access=no``.
    3. Footways, paths, pedestrian areas and bridleways need that explicit yes.
    4. A general ``access`` of no or private closes the way.
    """
    bicycle = tags.get("bicycle")
    if bicycle in _BICYCLE_NO:
        return False
    if bicycle in _BICYCLE_YES:
        return True
    if _base_highway(tags.get("highway", "")) in _FOOT_HIGHWAYS:
        return False
    if tags.get("access") in _ACCESS_NO or tags.get("vehicle") in _ACCESS_NO:
        return False
    return True


_ONEWAY_FORWARD: Final[frozenset[str]] = frozenset({"yes", "true", "1"})
_ONEWAY_REVERSE: Final[frozenset[str]] = frozenset({"-1", "reverse"})
_ONEWAY_NO: Final[frozenset[str]] = frozenset({"no", "false", "0"})


def edge_directions(tags: WayTags) -> tuple[bool, bool]:
    """``(forward, backward)``: may a bicycle ride along and against the way's node order.

    ``oneway`` and roundabouts are respected; ``oneway:bicycle=no`` and contraflow
    cycle lanes (``cycleway=opposite*``) reopen the other direction for bicycles.
    """
    oneway = tags.get("oneway", "")
    junction = tags.get("junction", "")
    if oneway in _ONEWAY_REVERSE:
        forward, backward = False, True
    elif oneway in _ONEWAY_FORWARD or (
        oneway not in _ONEWAY_NO and junction in {"roundabout", "circular"}
    ):
        forward, backward = True, False
    else:
        forward, backward = True, True

    oneway_bike = tags.get("oneway:bicycle")
    if oneway_bike in _ONEWAY_NO:
        forward, backward = True, True
    elif oneway_bike in _ONEWAY_FORWARD:
        forward, backward = True, False
    elif oneway_bike in _ONEWAY_REVERSE:
        forward, backward = False, True
    elif not backward and any(
        tags.get(k, "").startswith("opposite")
        for k in ("cycleway", "cycleway:left", "cycleway:right", "cycleway:both")
    ):
        backward = True
    return forward, backward


_SURFACE_MAP: Final[dict[str, Surface]] = {
    "paved": Surface.PAVED, "asphalt": Surface.PAVED, "chipseal": Surface.PAVED,
    "concrete": Surface.PAVED, "concrete:lanes": Surface.PAVED,
    "concrete:plates": Surface.PAVED, "paving_stones": Surface.PAVED, "sett": Surface.PAVED,
    "metal": Surface.PAVED, "wood": Surface.PAVED, "rubber": Surface.PAVED,
    "compacted": Surface.GRAVEL, "fine_gravel": Surface.GRAVEL, "gravel": Surface.GRAVEL,
    "pebblestone": Surface.GRAVEL, "cobblestone": Surface.GRAVEL,
    "unhewn_cobblestone": Surface.GRAVEL,
    "unpaved": Surface.UNPAVED, "ground": Surface.UNPAVED, "dirt": Surface.UNPAVED,
    "earth": Surface.UNPAVED, "grass": Surface.UNPAVED, "sand": Surface.UNPAVED,
    "mud": Surface.UNPAVED, "grass_paver": Surface.UNPAVED, "woodchips": Surface.UNPAVED,
}
_TRACKTYPE_MAP: Final[dict[str, Surface]] = {
    "grade1": Surface.PAVED, "grade2": Surface.GRAVEL, "grade3": Surface.GRAVEL,
    "grade4": Surface.UNPAVED, "grade5": Surface.UNPAVED,
}
_UNPAVED_BY_DEFAULT: Final[frozenset[Highway]] = frozenset(
    {Highway.TRACK, Highway.PATH}
)


def classify_surface(tags: WayTags, highway: Highway) -> Surface:
    """``surface`` tag, then ``tracktype``, then a default by class.

    Roads are paved by default in Switzerland; tracks and paths are not. An unknown
    surface value is treated as unpaved rather than guessed paved.
    """
    surface = tags.get("surface")
    if surface is not None:
        return _SURFACE_MAP.get(surface, Surface.UNPAVED)
    tracktype = tags.get("tracktype")
    if tracktype in _TRACKTYPE_MAP:
        return _TRACKTYPE_MAP[tracktype]
    return Surface.UNPAVED if highway in _UNPAVED_BY_DEFAULT else Surface.PAVED


_TUNNEL_AT_GROUND: Final[frozenset[str]] = frozenset({"no", "building_passage"})


def classify_structure(tags: WayTags) -> Structure:
    """Any ``bridge`` value but no is a bridge. Any ``tunnel`` value except no and
    building_passage is a tunnel, including avalanche galleries, whose roof is what
    the terrain model sees. ``layer`` alone says nothing reliable and is ignored."""
    if tags.get("bridge", "no") != "no":
        return Structure.BRIDGE
    if tags.get("tunnel", "no") not in _TUNNEL_AT_GROUND:
        return Structure.TUNNEL
    if tags.get("covered") == "yes" and tags.get("layer", "0").startswith("-"):
        return Structure.TUNNEL
    return Structure.GROUND


def road_name(tags: WayTags) -> str:
    """The name shown in turn prompts: the street name, else the road number."""
    name = tags.get("name", "").strip()
    if name:
        return name
    ref = tags.get("ref", "").strip()
    return ref


@dataclass(frozen=True)
class RawEdge:
    """One way segment between two OSM nodes, before elevation.

    ``geometry`` is the polyline in LV95 metres ``(e, n)``, both ends included.
    """

    u: int
    v: int
    highway: Highway
    surface: Surface
    structure: Structure
    forward: bool
    backward: bool
    name: str
    geometry: list[tuple[float, float]]


@dataclass
class RawNetwork:
    """Roads as they come out of OSM: node positions (LV95) and edges."""

    node_e: dict[int, float] = field(default_factory=dict)
    node_n: dict[int, float] = field(default_factory=dict)
    edges: list[RawEdge] = field(default_factory=list)

    @property
    def node_count(self) -> int:
        return len(self.node_e)

    @property
    def edge_count(self) -> int:
        return len(self.edges)


@dataclass(frozen=True)
class WayAttributes:
    """What the tag logic decided about one way."""

    highway: Highway
    surface: Surface
    structure: Structure
    forward: bool
    backward: bool
    name: str


def way_attributes(tags: WayTags) -> WayAttributes | None:
    """The tag logic for one way, or None if bicycles are not routed on it."""
    highway = highway_class(tags)
    if highway is None or not is_bike_allowed(tags):
        return None
    forward, backward = edge_directions(tags)
    return WayAttributes(
        highway=highway, surface=classify_surface(tags, highway),
        structure=classify_structure(tags), forward=forward, backward=backward,
        name=road_name(tags),
    )


def split_ways(
    refs: "np.ndarray",
    e: "np.ndarray",
    n: "np.ndarray",
    way_start: "np.ndarray",
    attributes: list[WayAttributes],
) -> RawNetwork:
    """Cut ways into edges at every node they share with another way (or with themselves).

    Way ``w`` has nodes ``refs[way_start[w]:way_start[w+1]]`` at LV95 positions ``e``, ``n``.
    A node used more than once anywhere, and every way's ends, become nodes of the network;
    everything between two of them is one edge. Repeated consecutive nodes are ignored.
    """
    import numpy as np

    network = RawNetwork()
    if len(refs) == 0:
        return network
    # Drop a node repeated straight after itself within a way (a mapping slip).
    first = np.zeros(len(refs), dtype=bool)
    first[way_start[:-1]] = True
    keep = first | np.concatenate(([True], refs[1:] != refs[:-1]))
    way_start = np.concatenate(([0], np.cumsum(np.add.reduceat(keep, way_start[:-1]))))
    refs, e, n = refs[keep], e[keep], n[keep]

    ends = np.zeros(len(refs), dtype=bool)
    ends[way_start[:-1]] = True
    ends[way_start[1:] - 1] = True
    _, inverse, counts = np.unique(refs, return_inverse=True, return_counts=True)
    is_node = ends | (counts[inverse] > 1)

    refs_l = refs.tolist()
    e_l = e.tolist()
    n_l = n.tolist()
    node_idx = np.flatnonzero(is_node).tolist()
    for i in node_idx:
        network.node_e[refs_l[i]] = e_l[i]
        network.node_n[refs_l[i]] = n_l[i]

    starts = way_start.tolist()
    for w, attrs in enumerate(attributes):
        a, b = starts[w], starts[w + 1]
        cut = (a + np.flatnonzero(is_node[a:b])).tolist()
        for p, q in zip(cut, cut[1:]):
            geometry = list(zip(e_l[p : q + 1], n_l[p : q + 1]))
            # A piece needs two distinct points; one that returns to its start, three.
            if len(geometry) < (3 if refs_l[p] == refs_l[q] else 2):
                continue
            network.edges.append(
                RawEdge(
                    u=refs_l[p], v=refs_l[q], highway=attrs.highway, surface=attrs.surface,
                    structure=attrs.structure, forward=attrs.forward,
                    backward=attrs.backward, name=attrs.name, geometry=geometry,
                )
            )
    return network


#: Tags the logic above reads; everything else is dropped when reading the file.
_TAGS_USED: Final = frozenset(
    {
        "highway", "surface", "tracktype", "oneway", "oneway:bicycle", "junction",
        "cycleway", "cycleway:left", "cycleway:right", "cycleway:both", "bicycle",
        "access", "vehicle", "service", "area", "bridge", "tunnel", "covered", "layer",
        "name", "ref",
    }
)


def load_network(pbf_path: str, bbox: tuple[float, float, float, float] | None) -> RawNetwork:
    """Read a PBF in one streaming pass and keep the ways a bicycle may use.

    ``bbox`` is ``(min_lon, min_lat, max_lon, max_lat)``: only ways with a node inside it
    are kept. None reads the whole file. Node positions are cached by libosmium while the
    file is read, so memory stays at a few GB for Switzerland.
    """
    from array import array

    import numpy as np
    import osmium
    from pyproj import Transformer

    refs = array("q")
    lons = array("d")
    lats = array("d")
    way_start = array("q", [0])
    attributes: list[WayAttributes] = []

    processor = (
        osmium.FileProcessor(pbf_path, osmium.osm.NODE | osmium.osm.WAY)
        .with_locations()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        .with_filter(osmium.filter.KeyFilter("highway"))
    )
    for way in processor:
        tags = {t.k: t.v for t in way.tags if t.k in _TAGS_USED}
        attrs = way_attributes(tags)
        if attrs is None:
            continue
        nodes = way.nodes
        if len(nodes) < 2:
            continue
        try:
            coords = [(nd.ref, nd.lon, nd.lat) for nd in nodes]
        except osmium.InvalidLocationError:
            continue  # a node missing from the extract
        if bbox is not None and not any(
            bbox[0] <= lon <= bbox[2] and bbox[1] <= lat <= bbox[3] for _, lon, lat in coords
        ):
            continue
        for ref, lon, lat in coords:
            refs.append(ref)
            lons.append(lon)
            lats.append(lat)
        way_start.append(len(refs))
        attributes.append(attrs)

    to_lv95 = Transformer.from_crs("EPSG:4326", "EPSG:2056", always_xy=True)
    e, n = to_lv95.transform(np.frombuffer(lons, dtype=np.float64), np.frombuffer(lats, dtype=np.float64))
    del lons, lats
    return split_ways(
        np.frombuffer(refs, dtype=np.int64), np.asarray(e), np.asarray(n),
        np.frombuffer(way_start, dtype=np.int64), attributes,
    )

