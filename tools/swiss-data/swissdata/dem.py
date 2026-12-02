"""Terrain heights from swissALTI3D (step 3, the input side).

swissALTI3D is swisstopo's bare-earth terrain model at 2 m, in 1 km x 1 km tiles in
LV95. Tiles are listed through swisstopo's STAC API, downloaded once in parallel and
cached; the newest survey year of each tile wins. Points outside its coverage (the
border strips of the OSM extract) fall back to Copernicus GLO-30, a 30 m surface model.

Adapted from the isobike pipeline (same author, MIT). Points come in LV95 here, so the
2 m model is sampled without a coordinate transform.
"""

from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Final, Protocol

import numpy as np


class Sampler(Protocol):
    """Heights in metres at LV95 points."""

    def sample(self, e: np.ndarray, n: np.ndarray) -> np.ndarray: ...


def bilinear_sample(array: np.ndarray, row: np.ndarray, col: np.ndarray) -> np.ndarray:
    """Bilinear interpolation at fractional pixel-centre coordinates, clamped to the
    array. NaN cells propagate, which is how callers detect missing data."""
    height, width = array.shape
    row = np.clip(row, 0.0, height - 1.0)
    col = np.clip(col, 0.0, width - 1.0)
    r0 = np.minimum(np.floor(row).astype(np.int64), height - 1)
    c0 = np.minimum(np.floor(col).astype(np.int64), width - 1)
    r1 = np.minimum(r0 + 1, height - 1)
    c1 = np.minimum(c0 + 1, width - 1)
    fr = row - r0
    fc = col - c0
    top = array[r0, c0] + (array[r0, c1] - array[r0, c0]) * fc
    bottom = array[r1, c0] + (array[r1, c1] - array[r1, c0]) * fc
    return top + (bottom - top) * fr


def _read_tile(path: Path):
    import rasterio

    with rasterio.open(path) as ds:
        array = ds.read(1).astype(np.float64)
        if ds.nodata is not None:
            array[array == ds.nodata] = np.nan
        return array, ~ds.transform


def _sample_tile(array: np.ndarray, inv, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    # The inverse transform gives pixel-edge coordinates; subtract half a pixel for centres.
    col = inv.a * x + inv.b * y + inv.c - 0.5
    row = inv.d * x + inv.e * y + inv.f - 0.5
    return bilinear_sample(array, row, col)


_DOWNLOAD_ATTEMPTS: Final = 6


def _download(url: str, path: Path) -> bool:
    """Download atomically; False on 404. Retries timeouts, 429 and 5xx with backoff."""
    import requests

    for attempt in range(_DOWNLOAD_ATTEMPTS):
        try:
            with requests.get(url, stream=True, timeout=120) as resp:
                if resp.status_code == 404:
                    return False
                resp.raise_for_status()
                part = path.with_suffix(path.suffix + ".part")
                with part.open("wb") as fh:
                    for chunk in resp.iter_content(chunk_size=1 << 20):
                        fh.write(chunk)
                part.replace(path)
            return True
        except requests.RequestException as exc:
            status = exc.response.status_code if exc.response is not None else None
            if (status is not None and status != 429 and status < 500) or (
                attempt == _DOWNLOAD_ATTEMPTS - 1
            ):
                raise RuntimeError(f"could not download {url}: {exc}") from exc
            time.sleep(2.0 ** (attempt + 1))
    return False


GLO30_URL: Final = (
    "https://copernicus-dem-30m.s3.amazonaws.com/"
    "Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM/"
    "Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM.tif"
)


class Glo30Sampler:
    """Copernicus GLO-30, 1 degree tiles in WGS84. A surface model (trees and roofs
    included), so only a fallback for the few points outside swissALTI3D."""

    def __init__(self, cache_dir: Path) -> None:
        self._cache = cache_dir
        self._cache.mkdir(parents=True, exist_ok=True)
        self._tiles: dict[tuple[int, int], object] = {}

    def sample(self, e: np.ndarray, n: np.ndarray) -> np.ndarray:
        from pyproj import Transformer

        lon, lat = Transformer.from_crs("EPSG:2056", "EPSG:4326", always_xy=True).transform(e, n)
        lon, lat = np.asarray(lon), np.asarray(lat)
        out = np.full(len(e), np.nan)
        tile_lat = np.floor(lat).astype(np.int64)
        tile_lon = np.floor(lon).astype(np.int64)
        for t_lat, t_lon in np.unique(np.stack([tile_lat, tile_lon], axis=1), axis=0):
            tile = self._tile(int(t_lat), int(t_lon))
            if tile is None:
                continue
            m = (tile_lat == t_lat) & (tile_lon == t_lon)
            out[m] = _sample_tile(tile[0], tile[1], lon[m], lat[m])
        return out

    def _tile(self, lat: int, lon: int):
        if (lat, lon) not in self._tiles:
            url = GLO30_URL.format(lat=lat, lon=lon)
            path = self._cache / url.rsplit("/", 1)[1]
            if not path.exists():
                _download(url, path)
            self._tiles[(lat, lon)] = _read_tile(path) if path.exists() else None
        return self._tiles[(lat, lon)]


STAC_SEARCH_URL: Final = "https://data.geo.admin.ch/api/stac/v0.9/search"
SWISSALTI3D: Final = "ch.swisstopo.swissalti3d"
_ALTI_2M: Final = "_2_2056_5728.tif"
#: Parallel downloads. 16 drew timeouts from data.geo.admin.ch; 8 is polite and fast.
_WORKERS: Final = 8
#: WGS84 box around Switzerland for the tile index.
_CH_BBOX: Final = (5.9, 45.8, 10.5, 47.9)


class SwissAlti3dSampler:
    """swissALTI3D 2 m. Reads each tile once per call and samples all its points, so
    memory stays at one tile. NaN results (outside coverage) go to the fallback."""

    def __init__(self, cache_dir: Path, fallback: Glo30Sampler) -> None:
        self._cache = cache_dir
        self._cache.mkdir(parents=True, exist_ok=True)
        self._fallback = fallback
        self._index_cache: dict[str, str] | None = None
        self.tiles_used: set[str] = set()

    def sample(self, e: np.ndarray, n: np.ndarray) -> np.ndarray:
        out = np.full(len(e), np.nan)
        if len(e) == 0:
            return out
        index = self._index()
        keys = np.floor(e / 1000.0).astype(np.int64) * 10_000 + np.floor(n / 1000.0).astype(
            np.int64
        )
        order = np.argsort(keys, kind="stable")
        uniq, first = np.unique(keys[order], return_index=True)
        bounds = np.append(first, len(order))
        names = [f"{k // 10_000}-{k % 10_000}" for k in uniq.tolist()]
        self._download_missing([index[name] for name in names if name in index])
        for t, name in enumerate(names):
            url = index.get(name)
            if url is None:
                continue
            path = self._cache / url.rsplit("/", 1)[1]
            if not path.exists():
                continue
            self.tiles_used.add(url.rsplit("/", 1)[1])
            sel = order[bounds[t] : bounds[t + 1]]
            array, inv = _read_tile(path)
            out[sel] = _sample_tile(array, inv, e[sel], n[sel])
        missing = np.isnan(out)
        if missing.any():
            out[missing] = self._fallback.sample(e[missing], n[missing])
        return np.nan_to_num(out, nan=0.0)

    def _index(self) -> dict[str, str]:
        """Tile key (``2600-1199``) -> newest 2 m GeoTIFF URL, cached in index.json."""
        if self._index_cache is not None:
            return self._index_cache
        cached = self._cache / "index.json"
        if cached.exists():
            data = json.loads(cached.read_text(encoding="utf-8"))
            box = data["bbox"]
            if (
                box[0] <= _CH_BBOX[0] + 0.15
                and box[1] <= _CH_BBOX[1] + 0.15
                and box[2] >= _CH_BBOX[2] - 0.15
                and box[3] >= _CH_BBOX[3] - 0.15
            ):
                self._index_cache = data["tiles"]
                return self._index_cache
        import requests

        newest: dict[str, tuple[int, str]] = {}
        url: str | None = STAC_SEARCH_URL
        params: dict[str, str] | None = {
            "collections": SWISSALTI3D,
            "bbox": ",".join(str(v) for v in _CH_BBOX),
            "limit": "100",
        }
        while url is not None:
            resp = requests.get(url, params=params, timeout=60)
            resp.raise_for_status()
            page = resp.json()
            for item in page["features"]:
                _, year, key = item["id"].split("_")
                for asset in item["assets"].values():
                    href = asset["href"]
                    if href.endswith(_ALTI_2M) and (key not in newest or int(year) > newest[key][0]):
                        newest[key] = (int(year), href)
            url = next((link["href"] for link in page["links"] if link["rel"] == "next"), None)
            params = None
        tiles = {k: href for k, (_, href) in newest.items()}
        cached.write_text(json.dumps({"bbox": list(_CH_BBOX), "tiles": tiles}), encoding="utf-8")
        self._index_cache = tiles
        return tiles

    def _download_missing(self, urls: list[str]) -> None:
        todo = [u for u in urls if not (self._cache / u.rsplit("/", 1)[1]).exists()]
        if not todo:
            return
        print(f"[dem] downloading {len(todo)} swissALTI3D tiles", flush=True)
        with ThreadPoolExecutor(_WORKERS) as pool:
            for done, _ in enumerate(
                pool.map(lambda u: _download(u, self._cache / u.rsplit("/", 1)[1]), todo), 1
            ):
                if done % 1000 == 0:
                    print(f"[dem] {done}/{len(todo)} tiles", flush=True)


def make_sampler(cache_dir: Path) -> SwissAlti3dSampler:
    return SwissAlti3dSampler(cache_dir / "swissalti3d", Glo30Sampler(cache_dir))
