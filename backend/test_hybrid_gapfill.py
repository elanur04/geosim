"""Hibrit birleştirmede yeni YZ binası süzgeçleri (alan ve bitki örtüsü) testleri."""
import copy
import unittest

import numpy as np
from PIL import Image
from shapely.geometry import LineString, box, mapping

from vectorize import merge_hybrid_buildings, polygon_vegetation_fraction

# Yaklaşık 84 m x 83 m'lik pencere (enlem 41°)
BOUNDS = {"west": 32.0, "east": 32.001, "south": 41.0, "north": 41.00075}


def feature(geom, source="roboflow", conf=0.8):
    props = {"type": "building", "source": source}
    if source != "osm":
        props["ai_confidence"] = conf
    else:
        props["geometry_source"] = "overpass"
    return {"type": "Feature", "id": f"{source}_{id(geom)}", "geometry": mapping(geom), "properties": props}


def image_left_red_right_green(size=200):
    arr = np.zeros((size, size, 3), dtype=np.uint8)
    arr[:, : size // 2] = (190, 80, 60)    # kiremit çatı
    arr[:, size // 2:] = (60, 140, 50)     # ağaç
    return Image.fromarray(arr)


class GapfillFilterTests(unittest.TestCase):
    def setUp(self):
        self.osm = [feature(box(32.0001, 41.0001, 32.0002, 41.0002), source="osm")]
        # ~25 m x 22 m adaylar: biri çatı (sol yarı), biri ağaç (sağ yarı) üzerinde
        self.roof = feature(box(32.0001, 41.0004, 32.0004, 41.0006))
        self.tree = feature(box(32.0006, 41.0004, 32.0009, 41.0006))
        # ~3 m x 3 m: araç/büfe boyutu
        self.tiny = feature(box(32.0003, 41.00002, 32.00034, 41.00005))

    def test_vegetation_fraction(self):
        image = image_left_red_right_green()
        self.assertLess(polygon_vegetation_fraction(box(32.0001, 41.0004, 32.0004, 41.0006), image, BOUNDS), 0.05)
        self.assertGreater(polygon_vegetation_fraction(box(32.0006, 41.0004, 32.0009, 41.0006), image, BOUNDS), 0.95)

    def test_small_and_vegetated_candidates_are_rejected(self):
        stats = {}
        merged = merge_hybrid_buildings(copy.deepcopy(self.osm), [self.roof, self.tree, self.tiny],
                                        min_gapfill_conf=0.4, bounds=BOUNDS,
                                        image=image_left_red_right_green(), stats=stats)
        added = [f for f in merged if f["properties"]["source"] != "osm"]
        self.assertEqual(len(added), 1)
        self.assertEqual(stats["added"], 1)
        self.assertEqual(stats["rejected_small"], 1)
        self.assertEqual(stats["rejected_vegetation"], 1)

    def test_without_image_only_area_filter_applies(self):
        stats = {}
        merged = merge_hybrid_buildings(copy.deepcopy(self.osm), [self.roof, self.tree, self.tiny],
                                        min_gapfill_conf=0.4, bounds=BOUNDS, stats=stats)
        self.assertEqual(sum(f["properties"]["source"] != "osm" for f in merged), 2)
        self.assertFalse(stats["vegetation_checked"])

    def test_filters_also_apply_when_osm_is_empty(self):
        merged = merge_hybrid_buildings([], [self.roof, self.tree, self.tiny], min_gapfill_conf=0.4,
                                        bounds=BOUNDS, image=image_left_red_right_green())
        self.assertEqual(len(merged), 1)


def road(coords, **props):
    return {"type": "Feature", "id": f"r_{id(coords)}", "geometry": mapping(LineString(coords)),
            "properties": {"type": "road", "highway": "service", "width": 3, **props}}


class RoadCrossingTests(unittest.TestCase):
    """İçinden yol geçen YZ binası eklenmez (Metrobüs koridorundaki yanlış tespit). Kenara değen yol, kısa giriş
    yolu ve tünel engel değildir."""

    def setUp(self):
        self.osm = [feature(box(32.0001, 41.0001, 32.0002, 41.0002), source="osm")]
        self.roof = feature(box(32.0001, 41.0004, 32.0004, 41.0006))  # ~25 m x 22 m

    def merged(self, roads):
        stats = {}
        out = merge_hybrid_buildings(copy.deepcopy(self.osm), [copy.deepcopy(self.roof)], min_gapfill_conf=0.4,
                                     osm_roads=roads, bounds=BOUNDS, stats=stats)
        return sum(f["properties"]["source"] != "osm" for f in out), stats

    def test_road_through_building_is_rejected(self):
        added, stats = self.merged([road([(32.0000, 41.0005), (32.0005, 41.0005)])])
        self.assertEqual(added, 0)
        self.assertEqual(stats["rejected_road"], 1)

    def test_several_parallel_lanes_are_rejected_even_if_each_is_short_overall(self):
        lanes = [road([(32.00025 + k * 0.00004, 41.0003), (32.00025 + k * 0.00004, 41.0007)]) for k in range(3)]
        added, stats = self.merged(lanes)
        self.assertEqual(added, 0)
        self.assertEqual(stats["rejected_road"], 1)

    def test_road_along_wall_short_driveway_and_tunnel_are_kept(self):
        along_wall = road([(32.0000, 41.0006), (32.0005, 41.0006)])                 # duvarın üstünden
        driveway = road([(32.0002, 41.0003), (32.0002, 41.000445)])                  # ~5 m içeri giren giriş yolu
        tunnel = road([(32.0000, 41.0005), (32.0005, 41.0005)], tunnel="yes")        # binanın altından
        for roads in ([along_wall], [driveway], [tunnel]):
            added, stats = self.merged(roads)
            self.assertEqual(added, 1, roads[0]["properties"])
            self.assertEqual(stats["rejected_road"], 0)

    def test_rule_also_applies_when_osm_is_empty(self):
        out = merge_hybrid_buildings([], [copy.deepcopy(self.roof)], min_gapfill_conf=0.4, bounds=BOUNDS,
                                     osm_roads=[road([(32.0000, 41.0005), (32.0005, 41.0005)])])
        self.assertEqual(out, [])


if __name__ == "__main__":
    unittest.main()
