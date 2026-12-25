"""3B sahne öğeleri: OSM yanıtının ayrıştırılması, önbellek ve sunucu hatasında boş dönüş."""
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import scenery

RING = [{"lon": 28.0, "lat": 41.0}, {"lon": 28.1, "lat": 41.0}, {"lon": 28.1, "lat": 41.1}, {"lon": 28.0, "lat": 41.0}]
SAMPLE = {"elements": [
    {"type": "node", "id": 1, "lon": 28.0, "lat": 41.0, "tags": {"natural": "tree"}},
    {"type": "node", "id": 2, "lon": 28.0, "lat": 41.0, "tags": {"highway": "street_lamp"}},
    {"type": "node", "id": 3, "lon": 28.0, "lat": 41.0, "tags": {"highway": "crossing", "crossing": "marked"}},
    {"type": "node", "id": 4, "lon": 28.0, "lat": 41.0, "tags": {"highway": "crossing", "crossing": "no"}},
    {"type": "way", "id": 5, "geometry": RING, "tags": {"leisure": "park"}},
    {"type": "way", "id": 6, "geometry": RING, "tags": {"landuse": "grass"}},
    {"type": "way", "id": 7, "geometry": RING, "tags": {"natural": "water"}},
    {"type": "way", "id": 8, "geometry": RING[:2], "tags": {"natural": "tree_row"}},
    {"type": "way", "id": 9, "geometry": RING[:2], "tags": {"leisure": "park"}},  # kapalı değil: atlanır
]}


class SceneryTest(unittest.TestCase):
    def test_parse(self):
        r = scenery.parse_scenery(SAMPLE)
        self.assertEqual([len(r[k]) for k in ("trees", "lamps", "crossings", "green", "water", "tree_rows")], [1, 1, 1, 2, 1, 1])
        self.assertEqual([g["wooded"] for g in r["green"]], [True, False])
        self.assertEqual(r["crossings"][0]["node"], 3)

    def test_cache_and_failure(self):
        with TemporaryDirectory() as tmp, patch.object(scenery, "CACHE_DIR", Path(tmp)):
            with patch.object(scenery, "_ask", side_effect=ValueError):
                result, error = scenery.fetch_scenery(41, 28, 41.01, 28.01)
            self.assertEqual(result["trees"], [])
            self.assertTrue(error)
            self.assertEqual(list(Path(tmp).iterdir()), [])  # hata saklanmaz
            with patch.object(scenery, "_ask", return_value=SAMPLE):
                first, error = scenery.fetch_scenery(41, 28, 41.01, 28.01)
            self.assertIsNone(error)
            with patch.object(scenery, "_ask", side_effect=AssertionError("önbellek kullanılmalı")):
                again, _ = scenery.fetch_scenery(41, 28, 41.01, 28.01)
            self.assertEqual(json.dumps(first), json.dumps(again))


if __name__ == "__main__":
    unittest.main()
