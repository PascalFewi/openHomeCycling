"""Build the Swiss road dataset: OSM + swissALTI3D -> one PMTiles archive.

    python -m swissdata.build --region switzerland --pbf switzerland-latest.osm.pbf

Stages: read OSM, merge chains, drop unreachable fragments, measure elevation, cut
tiles, check gradients. Reading OSM and measuring are slow, so their results are
cached under ``--cache/<region>/`` and reused unless ``--force``.
"""

from __future__ import annotations

import argparse
import json
import pickle
import sys
import time
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Callable, Final

import numpy as np

from swissdata import collapse, measure, osm, tiles, validate
from swissdata.dem import make_sampler

ROOT: Final = Path(__file__).resolve().parents[1]
#: Bump when a change to the code means cached stage results are wrong.
STAGE_VERSION: Final = 6


@dataclass(frozen=True)
class Region:
    name: str
    #: (min_lon, min_lat, max_lon, max_lat), or None for the whole extract.
    bbox: tuple[float, float, float, float] | None


REGIONS: Final = {
    "switzerland": Region("switzerland", None),
    # Uri, Glarus and the Goms: Furka, Klausen, Gotthard, many tunnels and galleries.
    "uri-glarus": Region("uri-glarus", (8.30, 46.50, 9.10, 47.05)),
    # Linthal and the Klausenpass road up to Urnerboden: the browser tests' dataset.
    "test-linthal": Region("test-linthal", (8.890, 46.880, 9.020, 46.935)),
}

ATTRIBUTION: Final = [
    "Roads © OpenStreetMap contributors, ODbL",
    "Elevation © swisstopo (swissALTI3D)",
]


def log(message: str) -> None:
    print(f"[swiss-data] {message}", file=sys.stderr, flush=True)


def cached(path: Path, force: bool, produce: Callable[[], object], label: str) -> object:
    if path.exists() and not force:
        log(f"{label}: using {path}")
        with path.open("rb") as fh:
            return pickle.load(fh)
    log(f"{label}: running")
    started = time.perf_counter()
    result = produce()
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(".part")
    with part.open("wb") as fh:
        pickle.dump(result, fh, protocol=pickle.HIGHEST_PROTOCOL)
    part.replace(path)
    log(f"{label}: done in {time.perf_counter() - started:.0f} s")
    return result


def drop_zero_length(net: osm.RawNetwork) -> osm.RawNetwork:
    def length(g: list[tuple[float, float]]) -> float:
        a = np.asarray(g)
        return float(np.hypot(*np.diff(a, axis=0).T).sum())

    net.edges = [x for x in net.edges if length(x.geometry) > 0.05]
    return net


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--region", required=True, choices=sorted(REGIONS))
    parser.add_argument("--pbf", required=True, help="Geofabrik switzerland-latest.osm.pbf")
    parser.add_argument("--cache", type=Path, default=ROOT / "cache")
    parser.add_argument("--dem-cache", type=Path, help="defaults to <cache>/dem")
    parser.add_argument("--out", type=Path, default=ROOT / "out")
    parser.add_argument("--zoom", type=int, default=tiles.DEFAULT_ZOOM)
    parser.add_argument("--force", action="store_true", help="ignore cached stages")
    parser.add_argument("--osm-date", help="date of the OSM extract, for the metadata")
    args = parser.parse_args(argv)

    region = REGIONS[args.region]
    stage_dir = args.cache / region.name
    sampler = make_sampler(args.dem_cache or args.cache / "dem")
    tile_of = tiles.tile_key_fn(args.zoom)
    started = time.perf_counter()

    def network() -> osm.RawNetwork:
        raw = cached(
            stage_dir / f"osm-v{STAGE_VERSION}.pkl", args.force,
            lambda: osm.load_network(args.pbf, region.bbox), "read OSM",
        )
        log(f"read OSM: {raw.node_count} nodes, {raw.edge_count} segments")
        merged = collapse.collapse_degree2(drop_zero_length(raw))
        del raw
        log(f"merge: {merged.edge_count} edges")
        pruned = collapse.prune_small_components(merged)
        log(f"prune: {pruned.node_count} junctions, {pruned.edge_count} edges")
        return pruned

    ds = cached(
        stage_dir / f"measured-z{args.zoom}-v{STAGE_VERSION}.pkl", args.force,
        lambda: measure.measure(network(), sampler, tile_of), "measure",
    )
    assert isinstance(ds, measure.Dataset)

    out_dir = args.out / region.name
    out_dir.mkdir(parents=True, exist_ok=True)
    archive = out_dir / f"roads-{region.name}.pmtiles"
    built = date.today().isoformat()
    metadata = {
        "name": f"openHomeCycling roads ({region.name})",
        "format": "ohc-roads",
        "format_version": tiles.FORMAT_VERSION,
        "zoom": args.zoom,
        "built": built,
        "osm_date": args.osm_date,
        "attribution": ATTRIBUTION,
        "nodes": ds.node_count,
        "edges": ds.edge_count,
        "length_km": round(float(ds.edge_length().sum()) / 1000),
    }
    log("write tiles")
    t = time.perf_counter()
    sizes = tiles.write_archive(ds, str(archive), args.zoom, metadata)
    log(f"write tiles: {len(sizes)} tiles in {time.perf_counter() - t:.0f} s")

    size_values = np.array(list(sizes.values()))
    report = {
        **metadata,
        "archive_bytes": archive.stat().st_size,
        "tiles": len(sizes),
        "tile_bytes_median": int(np.median(size_values)),
        "tile_bytes_p95": int(np.percentile(size_values, 95)),
        "tile_bytes_max": int(size_values.max()),
        "geometry_points": int(len(ds.geom_e)),
        "profile_points": int(len(ds.prof_d)),
        "names": len(ds.names),
        "build_seconds": round(time.perf_counter() - started),
    }
    (out_dir / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    (out_dir / "ATTRIBUTION.txt").write_text(attribution_text(built), encoding="utf-8")

    log("check gradients")
    climbs = []
    for route in sorted((ROOT.parents[1] / "apps/web/public/routes").glob("*.json")):
        if route.name == "index.json":
            continue
        try:
            result = validate.check_climb(ds, route)
        except RuntimeError as error:
            log(f"  {route.stem}: skipped ({error})")
            continue
        log("  " + result.line())
        climbs.append(result.__dict__)
    suspects, count, checked = validate.suspect_edges(ds)
    log(f"  paved edges steeper than {validate.SUSPECT_GRADE:.0%} over 100 m: {count} of {checked}")
    for grade, _, description in suspects:
        log(f"    {grade * 100:.0f} %  {description}")
    report["climbs"] = climbs
    report["steep_paved_edges"] = count
    report["paved_edges_checked"] = checked
    (out_dir / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    log(json.dumps({k: v for k, v in report.items() if k != "climbs"}, indent=2))
    return 0


def attribution_text(built: str) -> str:
    return f"""openHomeCycling road dataset, built {built}

Roads: © OpenStreetMap contributors. This dataset is a derived database of
OpenStreetMap data and is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source and the tool to rebuild it: https://github.com/PascalFewi/openHomeCycling
(tools/swiss-data).

Elevation: swissALTI3D, © swisstopo (Federal Office of Topography), free geodata
under the swisstopo terms of use: https://www.swisstopo.admin.ch/en/terms-and-conditions
"""


if __name__ == "__main__":
    raise SystemExit(main())
