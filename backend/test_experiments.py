import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

import experiments


def body(**changes):
    payload = {"target": "S3", "settings": {"rate": 0.8}, "area": {"roads": [{"id": "r1"}], "buildings": []},
               "scenario": {"closure": {"name": "Çınar Sokak"}}, "result": {"perDensity": {}, "seeds": 10}}
    return {"name": " Balat denemesi ", "summary": {"region": "Balat"}, "payload": {**payload, **changes}}


class ExperimentTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db_patch = patch.object(experiments, "DB_PATH", Path(self.temp.name) / "experiments.sqlite3")
        self.db_patch.start()
        app = FastAPI()
        app.include_router(experiments.router)
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.db_patch.stop()
        self.temp.cleanup()

    def test_save_list_open_rename_delete(self):
        saved = self.client.post("/api/experiments", json=body())
        self.assertEqual(saved.status_code, 201)
        url = f"/api/experiments/{saved.json()['id']}"
        listed = self.client.get("/api/experiments").json()["experiments"]
        self.assertEqual([(x["name"], x["summary"]["region"]) for x in listed], [("Balat denemesi", "Balat")])
        self.assertNotIn("payload", listed[0])
        self.assertEqual(self.client.get(url).json()["payload"], body()["payload"])
        self.assertEqual(self.client.patch(f"{url}/name", json={"name": "Yeni ad"}).status_code, 200)
        self.assertEqual(self.client.get(url).json()["name"], "Yeni ad")
        self.assertEqual(self.client.delete(url).status_code, 200)
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_incomplete_or_invalid_records_are_rejected(self):
        self.assertEqual(self.client.post("/api/experiments", json=body(result=None)).status_code, 422)
        self.assertEqual(self.client.post("/api/experiments", json=body(area={"roads": []})).status_code, 422)
        self.assertEqual(self.client.post("/api/experiments", json={**body(), "name": "   "}).status_code, 422)
        self.assertEqual(self.client.get("/api/experiments/..%2Fx").status_code, 404)
        self.assertEqual(self.client.get("/api/experiments/kotu").status_code, 422)
        self.assertEqual(self.client.delete(f"/api/experiments/{'a' * 32}").status_code, 404)


if __name__ == "__main__":
    unittest.main()
