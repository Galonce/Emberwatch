#!/usr/bin/env python3
"""Builds the static map data in public/locations/ from open datasets.

The app itself never calls a map service: everything it needs is baked into small
files here, so the site stays a static page with no API keys.

Sources (all public, no account needed):
  Imagery     Sentinel-2 L2A true color, 10 m
  Land cover  ESA WorldCover 2021 v200, 10 m
  Elevation   Copernicus DEM GLO-30 (a surface model, so it includes tree canopy)
  Roads/names Overture Maps (OpenStreetMap and others)
  Wind        NOAA Integrated Surface Database (ISD-Lite), hourly station records

Usage:
  pip install rasterio pyarrow numpy pillow shapely
  python scripts/build_locations.py [location-id ...]
"""
import gzip
import json
import sys
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as pads
import pyarrow.fs as pafs
import rasterio
import shapely
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform as warp_points
from rasterio.warp import transform_bounds

OUT = Path(__file__).resolve().parent.parent / "public" / "locations"

WIDTH, HEIGHT, CELL = 320, 200, 30  # simulation grid: 9.6 x 6 km in 30 m cells
SUB = 3  # 10 m source pixels per cell side
OVERTURE = "overturemaps-us-west-2/release/2026-12-16.0"
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs"

# ESA WorldCover classes that carry fire in the model. Everything else
# (built-up, bare, water, snow) does not.
BURNABLE = [10, 20, 30, 40, 90, 95, 100]

ROAD_CLASSES = {"motorway": 2, "trunk": 2, "primary": 2, "secondary": 1, "tertiary": 1}

LOCATIONS = {
    "carmel": {
        "epsg": 32636,
        "center": (35.022, 32.733),
        "ignition": (35.0497, 32.7331),
        "worldcover": "N30E033",
        "scene": "36/S/XB/2021/7/S2A_36SXB_20210719_0_L2A",
        "station": ("401550-99999", 2010),
        "start_utc": "2010-12-02T09:00",
        "hours": 12,
        "names": ["Isfiya", "Daliyat al-Karmel", "Beit Oren", "Ein Hod", "Nir Etzion", "Megadim", "Tirat HaCarmel", "University of Haifa", "Yagur"],
    },
    "jerusalem-hills": {
        "epsg": 32636,
        "center": (35.075, 31.785),
        "ignition": (35.037, 31.797),
        "worldcover": "N30E033",
        "scene": "36/S/XA/2021/7/S2A_36SXA_20210719_0_L2A",
        "station": ("401830-99999", 2021),
        "start_utc": "2021-08-15T12:00",
        "hours": 12,
        "names": ["Beit Meir", "Shoresh", "Shoeva", "Kesalon", "Ramat Raziel", "Givat Yearim", "Abu Gosh", "Zova", "Neve Ilan"],
    },
    "concow": {
        "epsg": 32610,
        "center": (-121.483, 39.795),
        "ignition": (-121.4347, 39.8134),
        "worldcover": "N39W123",
        "scene": None,
        "scene_prefix": "10/T/FK/2018/10",
        "station": None,  # nearest airports sit in the valley and miss the canyon wind
        "names": None,
    },
}


def dataset(url):
    return rasterio.open(url)


def read_grid(url, epsg, transform, width, height, resampling):
    with dataset(url) as src, WarpedVRT(
        src, crs=f"EPSG:{epsg}", transform=transform, width=width, height=height, resampling=resampling
    ) as vrt:
        return vrt.read()


def pick_scene(prefix):
    """Least cloudy full-coverage scene for a tile and month."""
    base = "https://sentinel-cogs.s3.us-west-2.amazonaws.com"
    xml = urllib.request.urlopen(f"{base}/?list-type=2&prefix=sentinel-s2-l2a-cogs/{prefix}/&delimiter=/").read().decode()
    names = [p.split("</Prefix>")[0].rstrip("/").split("/")[-1] for p in xml.split("<Prefix>")[2:]]
    best = None
    for name in names:
        props = json.load(urllib.request.urlopen(f"{S2}/{prefix}/{name}/{name}.json"))["properties"]
        score = props.get("eo:cloud_cover", 100) + props.get("s2:nodata_pixel_percentage", 100 - props.get("sentinel:data_coverage", 100))
        if best is None or score < best[0]:
            best = (score, name)
    return f"{prefix}/{best[1]}"


def elevation(epsg, transform, bounds):
    """Mosaic of the Copernicus tiles that cover the area."""
    w, s, e, n = bounds
    out = np.full((HEIGHT, WIDTH), np.nan, np.float32)
    for lat in range(int(np.floor(s)), int(np.floor(n)) + 1):
        for lon in range(int(np.floor(w)), int(np.floor(e)) + 1):
            ns, ew = ("N" if lat >= 0 else "S"), ("E" if lon >= 0 else "W")
            name = f"Copernicus_DSM_COG_10_{ns}{abs(lat):02d}_00_{ew}{abs(lon):03d}_00_DEM"
            url = f"https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com/{name}/{name}.tif"
            with dataset(url) as src, WarpedVRT(
                src, crs=f"EPSG:{epsg}", transform=transform, width=WIDTH, height=HEIGHT,
                resampling=Resampling.bilinear, nodata=-9999,
            ) as vrt:
                band = vrt.read(1)
            out = np.where((band > -9000) & np.isnan(out), band, out)
    # Sea and tile seams have no data; treat them as sea level.
    return np.nan_to_num(out, nan=0.0)


def land_cover(tile, epsg, transform):
    url = f"https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{tile}_Map.tif"
    fine = read_grid(url, epsg, transform, WIDTH * SUB, HEIGHT * SUB, Resampling.nearest)[0]
    blocks = fine.reshape(HEIGHT, SUB, WIDTH, SUB).swapaxes(1, 2).reshape(HEIGHT, WIDTH, SUB * SUB)
    classes = np.array([10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100], np.uint8)
    counts = np.stack([(blocks == c).sum(-1) for c in classes], -1)
    share = np.isin(blocks, BURNABLE).mean(-1)
    # Main vegetation where anything can burn, otherwise the main surface.
    burnable = np.isin(classes, BURNABLE)
    veg = classes[np.where(burnable, counts, -1).argmax(-1)]
    surface = classes[counts.argmax(-1)]
    return np.where(share > 0, veg, surface).astype(np.uint8), np.round(share * 255).astype(np.uint8)


def imagery(scene, epsg, transform):
    name = scene.split("/")[-1]
    rgb = read_grid(f"{S2}/{scene}/TCI.tif", epsg, transform, WIDTH * SUB, HEIGHT * SUB, Resampling.cubic)[:3]
    if (rgb.max(axis=0) == 0).mean() > 0.02:
        raise SystemExit(f"{name} does not cover the whole area: pick another tile")
    # Lift dark scenes to a similar mid-tone so every location reads the same under the overlay.
    gamma = np.clip(np.log(0.36) / np.log(max(rgb.mean() / 255, 0.01)), 0.55, 1)
    rgb = 255 * (rgb / 255.0) ** gamma
    return Image.fromarray(np.moveaxis(rgb, 0, -1).astype(np.uint8)), name


def overture(theme, kind, bounds, columns):
    w, s, e, n = bounds
    fs = pafs.S3FileSystem(anonymous=True, region="us-west-2")
    ds = pads.dataset(f"{OVERTURE}/theme={theme}/type={kind}/", filesystem=fs)
    box = (
        (pc.field("bbox", "xmin") < e) & (pc.field("bbox", "xmax") > w)
        & (pc.field("bbox", "ymin") < n) & (pc.field("bbox", "ymax") > s)
    )
    return ds.to_table(columns=columns, filter=box).to_pylist()


def wind_records(station, start, hours):
    code, year = station
    raw = urllib.request.urlopen(f"https://noaa-isd-pds.s3.amazonaws.com/isd-lite/data/{year}/{code}-{year}.gz").read()
    out = []
    for line in gzip.decompress(raw).decode().splitlines():
        v = [int(x) for x in line.split()]
        t = datetime(*v[:4])
        if start <= t <= start + timedelta(hours=hours) and v[7] != -9999 and v[8] != -9999:
            out.append({"t": int((t - start).total_seconds()), "fromDeg": v[7], "speed": v[8] / 10})
    return out


def build(key):
    loc = LOCATIONS[key]
    epsg = loc["epsg"]
    (cx,), (cy,) = warp_points("EPSG:4326", f"EPSG:{epsg}", [loc["center"][0]], [loc["center"][1]])
    # Snap to the 10 m imagery grid so nothing is resampled more than it has to be.
    left = round((cx - WIDTH * CELL / 2) / 10) * 10
    top = round((cy + HEIGHT * CELL / 2) / 10) * 10
    coarse = from_origin(left, top, CELL, CELL)
    fine = from_origin(left, top, CELL / SUB, CELL / SUB)
    bounds = transform_bounds(f"EPSG:{epsg}", "EPSG:4326", left, top - HEIGHT * CELL, left + WIDTH * CELL, top)

    def to_cells(lons, lats):
        xs, ys = warp_points("EPSG:4326", f"EPSG:{epsg}", lons, lats)
        return [((x - left) / CELL, (top - y) / CELL) for x, y in zip(xs, ys)]

    OUT.mkdir(parents=True, exist_ok=True)
    scene = loc["scene"] or pick_scene(loc["scene_prefix"])
    image, scene_name = imagery(scene, epsg, fine)
    image.save(OUT / f"{key}.jpg", quality=86)

    cover, share = land_cover(loc["worldcover"], epsg, fine)
    elev = elevation(epsg, coarse, bounds)
    # Layout: elevation (int16 LE, meters), land-cover class (uint8), burnable share (uint8).
    (OUT / f"{key}.bin").write_bytes(np.round(elev).astype("<i2").tobytes() + cover.tobytes() + share.tobytes())

    roads = []
    for row in overture("transportation", "segment", bounds, ["class", "geometry", "bbox"]):
        rank = ROAD_CLASSES.get(row["class"])
        if not rank:
            continue
        pts = shapely.from_wkb(row["geometry"]).coords
        line = shapely.LineString(to_cells([p[0] for p in pts], [p[1] for p in pts]))
        clipped = line.intersection(shapely.box(0, 0, WIDTH, HEIGHT)).simplify(0.3)
        for part in getattr(clipped, "geoms", [clipped]):
            if part.geom_type == "LineString" and not part.is_empty:
                roads.append({"rank": rank, "points": [[round(x, 1), round(y, 1)] for x, y in part.coords]})

    places = {}
    for row in overture("divisions", "division", bounds, ["names", "subtype", "geometry", "bbox"]):
        name = dict(row["names"]["common"] or []).get("en") or row["names"]["primary"]
        if not name.isascii() and "'" not in name and "’" not in name:
            continue
        wanted = name in loc["names"] if loc["names"] else row["subtype"] == "locality"
        if not wanted:
            continue
        p = shapely.from_wkb(row["geometry"])
        ((x, y),) = to_cells([p.x], [p.y])
        if 0 <= x < WIDTH and 0 <= y < HEIGHT:
            places[name] = {"name": name, "x": round(x, 1), "y": round(y, 1)}

    ((ix, iy),) = to_cells([loc["ignition"][0]], [loc["ignition"][1]])
    data = {
        "width": WIDTH, "height": HEIGHT, "cellSize": CELL,
        "bounds": [round(b, 5) for b in bounds],
        # UTM origin of the grid: cell (x, y) has its corner at (left + x * CELL, top - y * CELL).
        "grid": {"epsg": epsg, "left": left, "top": top},
        "ignition": {"x": int(ix), "y": int(iy)},
        "imagery": scene_name,
        "roads": roads,
        "places": list(places.values()),
        "wind": wind_records(loc["station"], datetime.fromisoformat(loc["start_utc"]), loc["hours"]) if loc["station"] else None,
    }
    (OUT / f"{key}.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))

    vals, n = np.unique(cover, return_counts=True)
    print(key, scene_name, f"elev {elev.min():.0f}..{elev.max():.0f} m", dict(zip(vals.tolist(), (n * 100 // cover.size).tolist())),
          f"burnable {share.mean() / 255:.0%}", f"{len(roads)} roads", list(places), data["ignition"])


if __name__ == "__main__":
    for key in sys.argv[1:] or LOCATIONS:
        build(key)
