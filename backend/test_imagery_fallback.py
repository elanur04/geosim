import io
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image

import api


def _jpeg():
    buffer = io.BytesIO()
    Image.new('RGB', (32, 32), 'gray').save(buffer, 'JPEG')
    return buffer.getvalue()


class ImageryFallbackTests(unittest.TestCase):
    def analyze(self, mapbox_status, esri=None):
        calls, archived = [], {}

        def handler(request):
            calls.append(request)
            if request.url.host == 'api.mapbox.com':
                return httpx.Response(mapbox_status, content=_jpeg(), headers={'content-type': 'image/jpeg'})
            return esri or httpx.Response(200, content=_jpeg(), headers={'content-type': 'image/jpeg'})

        def vectors(*args, **kwargs):
            return [], [], {'complete': True, 'tiles': 1, 'failed_tiles': 0}

        def archive(**kwargs):
            archived.update(kwargs['payload']['meta'])
            return {'id': 'x', 'status': 'complete'}

        source = {'buildings': [], 'roads': [], 'error': None, 'timestamp': None}
        scan = {'predictions': [], 'raw_predictions': [], 'tiles': 1, 'failed_tiles': 0}
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch.object(api, 'MAPBOX_ACCESS_TOKEN', 'test'), patch.object(api, '_ANALYZE_CACHE', {}), \
                patch.object(api, '_SAT_IMAGE_CACHE', {}), patch.object(api, '_get_async_client', return_value=client), \
                patch.object(api, 'model_info', return_value={'ready': True, 'model_id': 'test'}), \
                patch.object(api, 'fetch_mapbox_osm_vectors', side_effect=vectors) as mvt, \
                patch.object(api, 'fetch_osm_source', return_value=source), \
                patch.object(api, 'archive_analysis', side_effect=archive), \
                patch.object(api, 'scan_buildings', return_value=scan) as scanner, TestClient(api.app) as web:
            mvt.__name__, scanner.__name__ = 'vectors', 'scan_buildings'
            body = web.post('/analyze', json={'latitude': 40.97995, 'longitude': 28.8624, 'zoom': 17}).json()
        return body['meta'], calls, scanner, archived

    def test_refused_mapbox_uses_esri_with_same_bounds(self):
        for status in (402, 403, 429):
            meta, calls, scanner, archived = self.analyze(status)
            self.assertEqual([c.url.host for c in calls], ['api.mapbox.com', 'services.arcgisonline.com'])
            self.assertEqual(meta['imagery_source'], 'esri')
            self.assertEqual(archived['imagery_source'], 'esri')
            self.assertIsNone(meta['roboflow_error'])
            scanner.assert_called_once()
            west, south, east, north = map(float, calls[1].url.params['bbox'].split(','))
            self.assertAlmostEqual(east - west, north - south, delta=.1)  # kare: görüntü esnemez
            self.assertAlmostEqual(west, api._mercator(meta['bounds']['south'], meta['bounds']['west'])[0], places=3)
            self.assertEqual(calls[1].url.params['size'], '2560,2560')
            self.assertNotIn('access_token', calls[1].url.params)

    def test_working_mapbox_never_calls_esri(self):
        meta, calls, _, _ = self.analyze(200)
        self.assertEqual(len(calls), 1)
        self.assertEqual(meta['imagery_source'], 'mapbox')

    def test_esri_json_error_is_reported(self):
        meta, _, scanner, _ = self.analyze(429, httpx.Response(200, json={'error': {'code': 500}}))
        scanner.assert_not_called()
        self.assertIsNone(meta['imagery_source'])
        self.assertIn('Esri', meta['roboflow_error'])


if __name__ == '__main__':
    unittest.main()
