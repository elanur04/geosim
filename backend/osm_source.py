"""Overpass üzerinden özgün OSM bina ve yol geometrilerini çeker (Mapbox genelleştirmesinden bağımsız)."""
import copy
import hashlib
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed, TimeoutError as FuturesTimeout
from pathlib import Path

import requests
from shapely.geometry import LineString, Polygon, box, mapping, shape
from shapely.ops import polygonize, unary_union
from shapely.strtree import STRtree

# Kullanılan Overpass API sunucuları. Biri yoğunken diğeri yanıt verebildiği için
# istek hepsine aynı anda gönderilir, ilk geçerli yanıt kullanılır.
ENDPOINTS = ("https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter",
             "https://maps.mail.ru/osm/tools/overpass/api/interpreter")
_CACHE = {}

# Motorlu taşıt yolu olmayan çizgiler: yaya/bisiklet yolları, raylı sistemler, teleferik ve feribot.
# Hem OSM 'highway' değerlerini hem Mapbox Streets v8 'class' değerlerini kapsar. Bunlar haritada
# yol ağı gibi görünüp kalabalık yaratır ve simülasyonda araç rotasına girmemelidir.
NON_VEHICLE_ROAD_CLASSES = frozenset({
    "footway", "path", "pedestrian", "steps", "cycleway", "bridleway", "corridor", "track",
    "construction", "proposed", "abandoned", "razed", "raceway", "bus_guideway", "busway",
    "elevator", "platform", "escape", "via_ferrata",
    "major_rail", "minor_rail", "service_rail", "aerialway", "ferry", "golf",
})


def is_vehicle_road(highway):
    """Yol sınıfı motorlu taşıt trafiğine açık bir yol türüyse True döndürür."""
    return bool(highway) and str(highway) not in NON_VEHICLE_ROAD_CLASSES


_NON_VEHICLE_REGEX = "^(" + "|".join(sorted(NON_VEHICLE_ROAD_CLASSES)) + ")$"
# Overpass sorgusunda yaya/raylı yollar sunucu tarafında elenir; yanıt küçülür.
OVERPASS_ROAD_FILTER = f'["highway"]["highway"!~"{_NON_VEHICLE_REGEX}"]["area"!="yes"]'
SOURCE_ROOT = Path(__file__).resolve().parent / "data" / "osm_sources"
SEED_SOURCE = Path(__file__).resolve().parent / "verification" / "bartin-source.geojson"


def _snapshot(bounds):
    """Sabit OSM kayıtlarını yeniden kullanır; kullanıcının düzenlediği çalışma alanlarını kullanmaz."""
    from shapely.geometry import shape
    candidates = ([SEED_SOURCE] if SEED_SOURCE.exists() else [])
    if SOURCE_ROOT.exists():
        candidates += list(SOURCE_ROOT.glob('*.geojson'))
    extent = box(bounds['west'], bounds['south'], bounds['east'], bounds['north'])
    for path in candidates:
        try:
            raw = path.read_bytes()
            data = json.loads(raw)
            meta = data['meta']
            b = meta['bounds']
            if not (b['west'] <= bounds['west'] < bounds['east'] <= b['east'] and
                    b['south'] <= bounds['south'] < bounds['north'] <= b['north']):
                continue
            features = [f for f in data['features'] if shape(f['geometry']).intersects(extent)]
            # Eski kayıtlarda yaya yolları da bulunabilir; kayıt dosyası (ve SHA-256 özeti)
            # değiştirilmeden okuma sırasında elenir.
            return {'buildings': [f for f in features if f['properties']['type'] == 'building'],
                    'roads': [f for f in features if f['properties']['type'] == 'road'
                              and is_vehicle_road(f['properties'].get('highway'))],
                    'error': None, 'timestamp': meta.get('osm_timestamp'), 'from_snapshot': True,
                    'snapshot_sha256': hashlib.sha256(raw).hexdigest()}
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return None


def _save_source(bounds, result):
    SOURCE_ROOT.mkdir(parents=True, exist_ok=True)
    raw = json.dumps({'type': 'FeatureCollection', 'features': result['buildings'] + result['roads'],
                      'meta': {'bounds': bounds, 'osm_timestamp': result['timestamp']}}, ensure_ascii=False).encode('utf-8')
    path = SOURCE_ROOT / f"{hashlib.sha256(raw).hexdigest()}.geojson"
    # İçerik özetiyle adlandırılan dosyalar değişmez; çevrimdışı tekrar kullanılabilir.
    with path.open('xb') as output:
        output.write(raw)


def _number(value):
    try:
        result = float(str(value).removesuffix(" m").replace(",", "."))
        return result if math.isfinite(result) and result > 0 else None
    except (ValueError, TypeError):
        return None


def parse_osm(data, bounds):
    """Tam halkaları, avluları, OSM kimliklerini ve yol düğüm bağlantılarını korur."""
    extent = box(bounds["west"], bounds["south"], bounds["east"], bounds["north"])
    scale = 111320 ** 2 * math.cos(math.radians((bounds["north"] + bounds["south"]) / 2))
    buildings, roads = [], []
    elements = data.get("elements", [])
    member_ids = set()
    # Trafik ışığı düğümleri (highway=traffic_signals): yol özelliğine düğüm kimliği listesi olarak eklenir;
    # simülasyon bunları kavşak sinyali olarak kullanır.
    # Sinyalli yaya geçidi (crossing=traffic_signals) ışıklı kavşakların önemli bir kısmında tek işarettir.
    def _is_signal(tags):
        return tags.get("highway") == "traffic_signals" or tags.get("crossing") == "traffic_signals" \
            or tags.get("crossing:signals") == "yes"
    signal_ids = {el["id"] for el in elements
                  if el.get("type") == "node" and _is_signal(el.get("tags") or {})}
    # Dönüş yasakları (type=restriction): from yolu → via düğümü → to yolu. Yalnız düğüm üzerinden olanlar alınır;
    # 'from' yolunun özelliğine eklenir, simülasyon rotası bu hareketleri yapmaz (no_*) ya da yalnız bunu yapar (only_*).
    restrictions = {}
    for el in elements:
        tags = el.get("tags") or {}
        kind = tags.get("restriction:motorcar") or tags.get("restriction")
        if el.get("type") != "relation" or tags.get("type") != "restriction" or not kind:
            continue
        roles = {}
        for m in el.get("members", []):
            roles.setdefault(m.get("role"), []).append(m)
        frm, via, to = roles.get("from", []), roles.get("via", []), roles.get("to", [])
        if len(frm) != 1 or len(via) != 1 or len(to) != 1 or via[0].get("type") != "node" \
                or frm[0].get("type") != "way" or to[0].get("type") != "way":
            continue
        restrictions.setdefault(frm[0]["ref"], []).append({"via": via[0]["ref"], "to": to[0]["ref"], "kind": kind})

    def coords(geometry):
        return [(p["lon"], p["lat"]) for p in geometry or [] if "lon" in p and "lat" in p]

    for el in sorted(elements, key=lambda e: e.get("type") != "relation"):
        tags = el.get("tags") or {}
        points = coords(el.get("geometry"))
        key = f"osm_{el['type']}_{el['id']}"
        if is_vehicle_road(tags.get("highway")) and tags.get("area") != "yes" and len(points) >= 2:
            road = LineString(points)
            if road.intersects(extent):
                roads.append({"type": "Feature", "id": key, "geometry": mapping(road), "properties": {
                    "type": "road", "source": "osm", "geometry_source": "overpass", "osm_id": el["id"],
                    "osm_nodes": el.get("nodes", []), "class": tags["highway"], "highway": tags["highway"],
                    "signal_nodes": [n for n in el.get("nodes", []) if n in signal_ids],
                    "name": tags.get("name"), "oneway": tags.get("oneway", "no"),
                    "bridge": tags.get("bridge", "no"), "tunnel": tags.get("tunnel", "no"),
                    "layer": tags.get("layer", "0"), "access": tags.get("access"),
                    "lanes": tags.get("lanes"), "lanes:forward": tags.get("lanes:forward"),
                    "lanes:backward": tags.get("lanes:backward"), "maxspeed": tags.get("maxspeed"),
                    "junction": tags.get("junction"),  # rotari = tek yön (trafik simülasyonu için)
                    "turn_restrictions": restrictions.get(el["id"], []) if el["type"] == "way" else [],
                    "width": _number(tags.get("width")) or 3, "color": [255, 140, 0],
                }})
        if (not tags.get("building") or tags["building"] == "no"
                or (el["type"] == "way" and el["id"] in member_ids)):
            continue
        geom = None
        if el["type"] == "relation":
            members = el.get("members", [])
            outer, inner = [], []
            for member in members:
                pts = coords(member.get("geometry"))
                if len(pts) >= 2:
                    (inner if member.get("role") == "inner" else outer).append(LineString(pts))
            shells = list(polygonize(unary_union(outer))) if outer else []
            holes = list(polygonize(unary_union(inner))) if inner else []
            if shells:
                geom = unary_union(shells)
                if holes:
                    geom = geom.difference(unary_union(holes))
        elif len(points) >= 4 and points[0] == points[-1]:
            geom = Polygon(points)
        if geom is None or geom.is_empty or not geom.is_valid or not geom.intersects(extent):
            continue
        if el["type"] == "relation":
            member_ids.update(m["ref"] for m in el.get("members", []) if m.get("type") == "way")
        height = _number(tags.get("height"))
        levels = _number(tags.get("building:levels"))
        buildings.append({"type": "Feature", "id": key, "geometry": mapping(geom), "properties": {
            "type": "building", "class": "Building", "source": "osm", "geometry_source": "overpass",
            "osm_id": el["id"], "osm_type": el["type"], "name": tags.get("name") or "Bina",
            "building": tags["building"], "height": height or (levels * 3 if levels else 9),
            "height_source": "osm" if height else ("levels_estimate" if levels else "display_default"),
            "floors": levels, "area_m2": round(geom.area * scale, 1), "elevation": 0,
            "color": [0, 255, 157], "review_status": "unreviewed",
        }})
    return buildings, roads


def fetch_osm_source(bounds, refresh=False, network_timeout=35.0):
    key = tuple(float(bounds[k]) for k in ("south", "west", "north", "east"))
    cached = _CACHE.get(key)
    if not refresh and cached and time.monotonic() - cached[0] < 600:
        return copy.deepcopy(cached[1])
    stored = _snapshot(bounds) if not refresh else None
    if stored is not None:
        _CACHE[key] = (time.monotonic(), copy.deepcopy(stored))
        return stored
    south, west, north, east = key
    bbox = f"({south},{west},{north},{east})"
    query_timeout = max(1, min(25, int(network_timeout)))
    query = (f'[out:json][timeout:{query_timeout}];(way["building"]{bbox};'
             f'relation["building"]["type"="multipolygon"]{bbox};way{OVERPASS_ROAD_FILTER}{bbox};'
             f'node["highway"="traffic_signals"]{bbox};node["crossing"="traffic_signals"]{bbox};'
             f'node["crossing:signals"="yes"]{bbox};relation["type"="restriction"]{bbox};);out body geom;')

    def ask(url):
        response = requests.post(url, data={"data": query}, timeout=(min(3, network_timeout), network_timeout),
                                 headers={"User-Agent": "GeoSim/3.0"})
        response.raise_for_status()
        data = response.json()
        if data.get("remark") or "elements" not in data:
            raise ValueError(data.get("remark") or "Missing elements")
        return data

    # network_timeout toplam bekleme süresidir; sunuculara sırayla değil aynı anda sorulur.
    errors, data = [], None
    pool = ThreadPoolExecutor(max_workers=len(ENDPOINTS))
    futures = {pool.submit(ask, url): url for url in ENDPOINTS}
    try:
        for future in as_completed(futures, timeout=network_timeout + 1):
            try:
                data = future.result()
                break
            except (requests.RequestException, ValueError, KeyError) as exc:
                errors.append(f"{futures[future]}: {type(exc).__name__}")
    except FuturesTimeout:
        errors.append("Overpass: total timeout")
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    if data is None:
        return {"buildings": [], "roads": [], "error": "; ".join(errors) or "Overpass unavailable", "timestamp": None}

    buildings, roads = parse_osm(data, bounds)
    result = {"buildings": buildings, "roads": roads, "error": None,
              "timestamp": data.get("osm3s", {}).get("timestamp_osm_base"), "from_snapshot": False}
    try:
        _save_source(bounds, result)
    except OSError:
        pass  # Diske yazılamasa da ağdan alınan veri kullanılmaya devam eder.
    if len(_CACHE) >= 64:
        _CACHE.clear()
    _CACHE[key] = (time.monotonic(), copy.deepcopy(result))
    return result


def supplement_buildings(original, fallback):
    """Özgün OSM geometrisini temel alır; yalnız Mapbox'ta olan ve çakışmayan binaları ekler."""
    result = list(original)
    if not original:
        return list(fallback)
    geoms = [shape(f["geometry"]) for f in original]
    tree = STRtree(geoms)
    for feature in fallback:
        geom = shape(feature["geometry"])
        if not geom.is_valid or geom.is_empty:
            continue
        if any(geom.intersection(geoms[int(i)]).area / max(min(geom.area, geoms[int(i)].area), 1e-15) > 0.3
               for i in tree.query(geom)):
            continue
        # Mapbox eki işaretlenir: "yalnız OSM" deney kolu ve arayüz bunları özgün OSM saymaz (QA-13)
        result.append({**feature, "properties": {**feature.get("properties", {}), "geometry_source": "mapbox_vector"}})
    return result
