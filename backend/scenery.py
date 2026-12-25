"""3B sahnenin çevre öğeleri (yalnız görünüm): OSM'den ağaç, yeşil alan, su, yaya geçidi ve sokak lambası.

Simülasyona, talebe ve ölçümlere girmez. Overpass yanıt vermezse boş liste döner; harita bunlarsız çalışır.
Yanıt backend/data/scenery altında saklanır, aynı alan için sunucuya ikinci kez sorulmaz.
"""
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout, as_completed
from pathlib import Path

import requests
from fastapi import APIRouter, HTTPException, Query

from osm_source import ENDPOINTS

router = APIRouter()
CACHE_DIR = Path(__file__).resolve().parent / "data" / "scenery"
MAX_SPAN_DEG = 0.06  # ~5–6 km; daha büyük alan sorulmaz
GREEN = {"landuse": {"grass", "forest", "cemetery", "recreation_ground", "village_green", "meadow"},
         "leisure": {"park", "garden"}, "natural": {"wood", "scrub", "grassland"}}
WOODED = {"forest", "cemetery", "park", "garden", "wood", "recreation_ground", "village_green"}


def build_query(south, west, north, east):
    b = f"({south},{west},{north},{east})"
    return ('[out:json][timeout:20];('
            f'node["natural"="tree"]{b};way["natural"="tree_row"]{b};'
            f'node["highway"="street_lamp"]{b};node["highway"="crossing"]{b};'
            + "".join(f'way["{k}"~"^({"|".join(sorted(v))})$"]{b};' for k, v in GREEN.items())
            + f'way["natural"="water"]{b};);out body geom;')


def parse_scenery(data):
    out = {"trees": [], "tree_rows": [], "lamps": [], "crossings": [], "green": [], "water": []}
    for el in data.get("elements", []):
        tags = el.get("tags") or {}
        if el.get("type") == "node":
            point = [el.get("lon"), el.get("lat")]
            if None in point:
                continue
            if tags.get("natural") == "tree":
                out["trees"].append(point)
            elif tags.get("highway") == "street_lamp":
                out["lamps"].append(point)
            elif tags.get("highway") == "crossing" and tags.get("crossing") != "no":
                out["crossings"].append({"p": point, "node": el.get("id")})
            continue
        line = [[p["lon"], p["lat"]] for p in el.get("geometry") or [] if p and "lon" in p and "lat" in p]
        if len(line) < 2:
            continue
        if tags.get("natural") == "tree_row":
            out["tree_rows"].append(line)
        elif len(line) >= 4 and line[0] == line[-1]:
            if tags.get("natural") == "water":
                out["water"].append(line)
            else:
                kind = next((tags[k] for k, v in GREEN.items() if tags.get(k) in v), None)
                if kind:
                    out["green"].append({"ring": line, "kind": kind, "wooded": kind in WOODED})
    return out


def _ask(url, query):
    response = requests.post(url, data={"data": query}, timeout=(3, 22), headers={"User-Agent": "GeoSim/3.0"})
    response.raise_for_status()
    data = response.json()
    if data.get("remark") or "elements" not in data:
        raise ValueError("eksik yanıt")
    return data


def fetch_scenery(south, west, north, east):
    """(sonuç, hata) döndürür; başarılı yanıt diske yazılır."""
    query = build_query(*(round(v, 5) for v in (south, west, north, east)))
    path = CACHE_DIR / f"{hashlib.sha256(query.encode()).hexdigest()[:24]}.json"
    if path.exists():
        try:
            return json.loads(path.read_text("utf-8")), None
        except (OSError, ValueError):
            pass
    pool = ThreadPoolExecutor(max_workers=len(ENDPOINTS))
    futures = [pool.submit(_ask, url, query) for url in ENDPOINTS]
    try:
        for future in as_completed(futures, timeout=24):
            try:
                result = parse_scenery(future.result())
            except (requests.RequestException, ValueError, KeyError):
                continue
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(result), "utf-8")
            return result, None
    except FuturesTimeout:
        pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return parse_scenery({}), "OSM sunucusu yanıt vermedi"


@router.get("/api/scenery")
def scenery(south: float = Query(ge=-85, le=85), west: float = Query(ge=-180, le=180),
            north: float = Query(ge=-85, le=85), east: float = Query(ge=-180, le=180)):
    if not (0 < north - south <= MAX_SPAN_DEG and 0 < east - west <= MAX_SPAN_DEG):
        raise HTTPException(422, "Alan geçersiz ya da çok büyük")
    result, error = fetch_scenery(south, west, north, east)
    return {**result, "error": error}
