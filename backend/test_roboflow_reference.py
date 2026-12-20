import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

import analysis_archive
import references
import roboflow_reference as rr
from vectorize import pixel_to_geo_bbox

BOUNDS = {'south': 40.97, 'west': 28.72, 'north': 40.9738, 'east': 28.7244}


class RoboflowReferenceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [patch.object(analysis_archive, 'ROOT', root / 'runs'),
                        patch.object(references, 'DB_PATH', root / 'references.sqlite3'),
                        patch.object(rr, 'IMPORT_LOG_DIR', root / 'imports')]
        for p in self.patches:
            p.start()
        dummy = {'type': 'Feature', 'id': 'b', 'properties': {'type': 'building', 'source': 'osm'},
                 'geometry': {'type': 'Polygon', 'coordinates': [[[28.721, 40.971], [28.722, 40.971], [28.722, 40.972], [28.721, 40.972], [28.721, 40.971]]]}}
        payload = {'type': 'FeatureCollection', 'features': [dummy], 'meta': {'bounds': BOUNDS, 'model_id': 'test/1', 'tiles': 1, 'osm_input_complete': True}}
        self.manifest = analysis_archive.archive_analysis(request={'confidence': .4}, payload=payload, image=Image.new('RGB', (32, 32), (90, 120, 80)),
                                                           osm_features=[dummy], ai_features=[dummy], model_output={})
        self.run_id = self.manifest['id']
        self.coco_path = root / 'export.json'

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.temp.cleanup()

    def write_coco(self, annotations, size=(64, 64), name=None, images=None):
        coco = {'images': images or [{'id': 1, 'file_name': name or f'{self.run_id}_png.rf.abc123.jpg', 'width': size[0], 'height': size[1]}],
                'categories': [{'id': 1, 'name': 'building'}], 'annotations': annotations}
        self.coco_path.write_text(json.dumps(coco), encoding='utf-8')

    @staticmethod
    def square(aid, x, y, s=16):
        return {'id': aid, 'image_id': 1, 'category_id': 1, 'segmentation': [[x, y, x + s, y, x + s, y + s, x, y + s]]}

    def convert(self, **kw):
        return rr.import_reference(self.run_id, self.coco_path, **kw)

    def test_pixels_become_map_coordinates_even_when_roboflow_resized_the_image(self):
        # Roboflow görüntüyü 32'den 64 piksele büyütmüş: (8,8)–(24,24) asıl uzayda (4,4)–(12,12)
        self.write_coco([self.square(7, 8, 8)])
        report = self.convert()
        self.assertEqual((report['buildings'], report['revision']), (1, 1))
        saved = references.get_reference(self.run_id)['collection']
        ring = saved['features'][0]['geometry']['coordinates'][0]
        expected = [pixel_to_geo_bbox(x, y, BOUNDS, 32, 32) for x, y in [(4, 4), (12, 4), (12, 12), (4, 12)]]
        self.assertEqual(ring[:4], expected)
        self.assertEqual(ring[0], ring[-1])
        self.assertEqual(saved['features'][0]['properties']['source'], 'manual')
        self.assertEqual(saved['meta']['annotation_tool'], 'roboflow_annotate')
        self.assertEqual(saved['meta']['image_sha256'], self.manifest['artifacts']['image.png']['sha256'])
        self.assertEqual(saved['meta']['bounds'], self.manifest['bounds'])

    def test_complete_import_can_be_measured_and_roundtrips_in_the_editor_format(self):
        self.write_coco([self.square(1, 8, 8), self.square(2, 36, 36)])
        self.convert(complete=True, dataset_role='development', window_id='D1')
        result = references.evaluate_saved_reference(self.run_id)
        self.assertEqual(result['reference_revision'], 1)
        meta = references.get_reference(self.run_id)['collection']['meta']
        self.assertEqual((meta['dataset_role'], meta['window_id'], meta['reference_complete']), ('development', 'D1', True))
        self.assertEqual(len(list((Path(self.temp.name) / 'imports').glob('*.json'))), 1)

    def test_dry_run_saves_nothing(self):
        self.write_coco([self.square(1, 8, 8)])
        self.assertTrue(self.convert(dry_run=True)['dry_run'])
        with references._connect() as db:
            self.assertIsNone(references._load(db, self.run_id))

    def test_wrong_window_or_shape_is_refused(self):
        self.write_coco([self.square(1, 8, 8)], name='baska_pencere.jpg')
        with self.assertRaisesRegex(ValueError, 'başlamıyor'):
            self.convert()
        self.assertEqual(self.convert(force_name=True)['buildings'], 1)
        self.write_coco([self.square(1, 8, 8)], size=(64, 48))
        with self.assertRaisesRegex(ValueError, 'oranı'):
            self.convert(replace=True)
        two = [{'id': 1, 'file_name': f'{self.run_id}.jpg', 'width': 64, 'height': 64}, {'id': 2, 'file_name': 'x.jpg', 'width': 64, 'height': 64}]
        self.write_coco([], images=two)
        with self.assertRaisesRegex(ValueError, 'tek görüntü'):
            self.convert()

    def test_nothing_is_dropped_silently(self):
        box_only = {'id': 2, 'image_id': 1, 'category_id': 1, 'segmentation': [], 'bbox': [4, 4, 10, 10]}
        sliver = {'id': 3, 'image_id': 1, 'category_id': 1, 'segmentation': [[10, 10, 11, 10, 12, 10]]}
        bowtie = {'id': 4, 'image_id': 1, 'category_id': 1, 'segmentation': [[30, 30, 50, 50, 50, 30, 30, 50]]}
        self.write_coco([self.square(1, 8, 8), box_only, sliver, bowtie])
        with self.assertRaisesRegex(ValueError, 'aktarılamadı'):
            self.convert()
        report = self.convert(allow_skip=True)
        self.assertEqual(report['buildings'], 1)
        self.assertEqual({s['id'] for s in report['skipped']}, {'2', '3', '4'})  # kutu, çizgiye dönük, kendini kesen

    def test_existing_or_locked_references_are_protected(self):
        self.write_coco([self.square(1, 8, 8)])
        self.convert()
        with self.assertRaisesRegex(ValueError, '--replace'):
            self.convert()
        self.assertEqual(self.convert(replace=True)['revision'], 2)
        # 1. tur kilitlenmişse --replace bile yetmez
        with references._connect() as db:
            old = references._load(db, self.run_id)
        locked = json.loads(json.dumps(old['collection']))
        locked['meta']['first_pass_locked_at'] = '2026-12-04T10:00:00+00:00'
        references.save_reference(self.run_id, references.ReferenceSave(revision=old['revision'], collection=locked))
        with self.assertRaisesRegex(ValueError, 'kilitli'):
            self.convert(replace=True)

    def test_prepare_copies_the_verified_raw_image(self):
        target = rr.prepare(self.run_id, Path(self.temp.name) / 'upload')
        self.assertEqual(target.name, f'{self.run_id}.png')
        self.assertEqual(hashlib.sha256(target.read_bytes()).hexdigest(), self.manifest['artifacts']['image.png']['sha256'])
        georef = json.loads((target.parent / f'{self.run_id}.georef.json').read_text(encoding='utf-8'))
        self.assertEqual(georef['bounds'], self.manifest['bounds'])

    def test_masks_become_polygons_and_are_reported_as_ai_assisted(self):
        # 32×32 görüntüde (4,4)–(12,12) karesi: COCO maskeleri sütun sırasıyla saklanır; metin biçimi pycocotools ile aynı kodlanır
        h = w = 32
        mask = np.zeros((h, w), dtype=np.uint8)
        mask[4:12, 4:12] = 1
        flat = mask.T.reshape(-1)
        counts, last, run = [], 0, 0
        for v in flat:
            if v == last:
                run += 1
            else:
                counts.append(run); last, run = int(v), 1
        counts.append(run)
        text = ''
        for i, x in enumerate(counts):
            if i > 2:
                x -= counts[i - 2]
            more = True
            while more:
                c = x & 0x1F
                x >>= 5
                more = (x != -1) if (c & 0x10) else (x != 0)
                text += chr((c | 0x20 if more else c) + 48)
        self.assertEqual(rr._rle_counts(text), counts)
        for encoded in (text, counts):
            parts = rr.mask_to_parts({'size': [h, w], 'counts': encoded})
            self.assertEqual(len(parts), 1)
            xs, ys = parts[0][0::2], parts[0][1::2]
            self.assertEqual((min(xs), min(ys), max(xs), max(ys)), (4.0, 4.0, 11.0, 11.0))  # sınır pikselleri
        ann = {'id': 5, 'image_id': 1, 'category_id': 1, 'segmentation': {'size': [h, w], 'counts': text}}
        self.write_coco([ann], size=(32, 32))
        report = self.convert(dry_run=True)
        self.assertEqual((report['buildings'], report['mask_annotations']), (1, 1))
        self.assertEqual(self.convert()['buildings'], 1)
        meta = references.get_reference(self.run_id)['collection']['meta']
        self.assertEqual(meta['import']['labeling_assist'], 'roboflow_text_prompt_sam3_human_reviewed')
        self.assertEqual(meta['annotation_method'], 'manual_from_image')

    def test_duplicates_and_specks_are_dropped_only_on_request_and_always_listed(self):
        twin = self.square(2, 8, 8)
        speck = self.square(3, 40, 40, s=2)  # 2×2 piksel
        self.write_coco([self.square(1, 8, 8), twin, speck])
        self.assertEqual(self.convert(dry_run=True, allow_skip=True)['buildings'], 2)  # temizlik istenmedikçe kopya korunur
        report = self.convert(dry_run=True, dedupe=True, min_area_m2=15)
        self.assertEqual(report['buildings'], 1)
        self.assertEqual({d['id'] for d in report['dropped']}, {'2', '3'})
        self.assertEqual(report['skipped'], [])


if __name__ == '__main__':
    unittest.main()
