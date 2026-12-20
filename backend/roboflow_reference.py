"""Roboflow'da çizilen referansı GeoSim referans kaydına çevirir.

İki adım:
  python roboflow_reference.py prepare ANALIZ_KIMLIGI --out klasor
      Roboflow'a yüklenecek HAM uydu görüntüsünü hazırlar (model çıktısı, OSM çizgisi ya da hibrit harita içermez).
  python roboflow_reference.py convert ANALIZ_KIMLIGI export.json [--complete] [--dataset-role development] [--window-id D1] [--dry-run]
      Roboflow'dan "COCO" biçiminde dışa aktarılan çokgenleri harita koordinatına çevirip referans kaydına yazar.

Koruma kuralları: kilitlenmiş ya da dolu bir referansın üstüne --replace olmadan yazılmaz; çokgen olmayan ya da
bozuk çizimler sessizce atlanmaz (--allow-skip gerekir); görüntü adı analiz kimliğiyle başlamıyorsa durur.
"""
import argparse
import hashlib
import json
import math
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
from fastapi import HTTPException
from shapely.geometry import Polygon

import analysis_archive
import references
from regions import validate_collection
from vectorize import pixel_to_geo_bbox

IMPORT_LOG_DIR = Path(__file__).resolve().parent / 'data' / 'reference_imports'
MIN_AREA_PX = 4.0  # bundan küçük çokgenler tıklama hatası sayılır
DUPLICATE_IOU = 0.9  # bu orandan fazla üst üste binen iki çokgen aynı bina sayılır
MASK_EPSILON_PX = 1.5  # maske sınırı çokgene çevrilirken sadeleştirme (piksel)


def _fail(message):
    raise ValueError(message)


def read_coco(path):
    try:
        coco = json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        _fail(f'COCO dosyası okunamadı: {error}')
    if not isinstance(coco, dict) or not isinstance(coco.get('images'), list) or not isinstance(coco.get('annotations'), list):
        _fail('Dosya COCO biçiminde değil (images ve annotations gerekli). Roboflow dışa aktarımında "COCO" seçin.')
    return coco


def _rle_counts(text):
    """COCO sıkıştırılmış RLE metnini sayı listesine açar (pycocotools'un rleFrString işlemi)."""
    counts, p = [], 0
    while p < len(text):
        x, k, more = 0, 0, True
        while more:
            c = ord(text[p]) - 48
            x |= (c & 0x1F) << (5 * k)
            more = bool(c & 0x20)
            p += 1
            k += 1
            if not more and c & 0x10:
                x |= -1 << (5 * k)
        if len(counts) > 2:
            x += counts[-2]
        counts.append(x)
    return counts


def mask_to_parts(seg):
    """RLE maskesini dış sınır çokgenlerine çevirir (COCO'daki düz [x1, y1, x2, y2, ...] listeleri)."""
    h, w = seg['size']
    counts = seg['counts']
    if isinstance(counts, str):
        counts = _rle_counts(counts)
    if sum(counts) != h * w:
        raise ValueError('maske boyutu uymuyor')
    flat = np.zeros(h * w, dtype=np.uint8)
    pos, value = 0, 0
    for run in counts:
        if value:
            flat[pos:pos + run] = 1
        pos += run
        value ^= 1
    mask = flat.reshape(w, h).T.copy()  # COCO maskeleri sütun sırasıyla saklanır
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    parts = []
    for contour in contours:
        # Sadeleştirme kendini kesen şekil üretirse (dar boğazlı maskeler) daha hassas sadeleştirmeyle yeniden denenir
        for epsilon in (MASK_EPSILON_PX, MASK_EPSILON_PX / 2, 0.0):
            approx = (cv2.approxPolyDP(contour, epsilon, True) if epsilon else contour).reshape(-1, 2)
            if len(approx) >= 3 and Polygon(approx).is_valid:
                parts.append([float(v) for point in approx for v in point])
                break
    return parts


def polygons_from_coco(coco, manifest, force_name=False, category=None):
    """COCO çizimlerini manifest piksel uzayında (y aşağı) halkalara çevirir. Dönüş: (halkalar, atlananlar, bilgi)."""
    images = coco['images']
    if len(images) != 1:
        _fail(f'Dışa aktarım tek görüntü içermeli, {len(images)} görüntü var. Roboflow projesinde yalnız bu pencerenin görüntüsü olsun.')
    image = images[0]
    mw, mh = manifest['image_size']
    w, h = image.get('width'), image.get('height')
    if not (isinstance(w, (int, float)) and isinstance(h, (int, float)) and w > 0 and h > 0):
        _fail('Görüntü boyutu COCO dosyasında yok.')
    if abs(w / h - mw / mh) > 0.002:
        _fail(f'Görüntü oranı uymuyor: Roboflow {w}×{h}, analiz {mw}×{mh}. Görüntüyü kırpmadan yükleyin.')
    name = Path(str(image.get('file_name', ''))).name
    if not name.startswith(manifest['id']) and not force_name:
        _fail(f'Görüntü adı "{name}" analiz kimliğiyle ({manifest["id"]}) başlamıyor; başka pencerenin çizimi olabilir. '
              'Doğruysa --force-name kullanın.')
    sx, sy = mw / w, mh / h  # Roboflow yeniden boyutlandırmışsa asıl piksel uzayına geri ölçekle
    category_ids = None
    if category:
        category_ids = {c['id'] for c in coco.get('categories', []) if c.get('name') == category}
        if not category_ids:
            _fail(f'"{category}" adlı sınıf yok. Sınıflar: {[c.get("name") for c in coco.get("categories", [])]}')
    rings, skipped, from_masks = [], [], 0
    for ann in coco['annotations']:
        if ann.get('image_id') != image.get('id'):
            continue
        if category_ids is not None and ann.get('category_id') not in category_ids:
            continue
        aid = str(ann.get('id'))
        seg = ann.get('segmentation')
        if isinstance(seg, dict):  # Roboflow yapay zekâ ile etiketleyince maske olarak kaydeder
            try:
                seg = mask_to_parts(seg)
            except (ValueError, KeyError, TypeError) as error:
                skipped.append({'id': aid, 'reason': f'maske çokgene çevrilemedi ({error})'}); continue
            from_masks += 1
        parts = [p for p in (seg or []) if isinstance(p, list) and len(p) >= 6]
        if not parts:
            skipped.append({'id': aid, 'reason': 'çokgen değil (yalnız kutu); çokgen aracıyla çizin'}); continue
        for k, flat in enumerate(parts):
            pts = [[min(max(flat[i] * sx, 0.0), mw), min(max(flat[i + 1] * sy, 0.0), mh)] for i in range(0, len(flat) - 1, 2)]
            if pts[0] == pts[-1]:
                pts = pts[:-1]
            label = f'{aid}' if len(parts) == 1 else f'{aid}.{k}'
            poly = Polygon(pts)
            if len(pts) < 3 or poly.area < MIN_AREA_PX:
                skipped.append({'id': label, 'reason': 'çok küçük ya da çizgiye dönük'}); continue
            if not poly.is_valid:  # onarmak çizimin bir kısmını sessizce atabilir; düzeltmek çizene bırakılır
                skipped.append({'id': label, 'reason': 'çizim kendini kesiyor (kelebek biçimi); köşeleri düzeltin'}); continue
            rings.append((label, pts))
    return rings, skipped, {'file_name': name, 'scale': [sx, sy], 'exported_size': [w, h], 'mask_annotations': from_masks}


def meters_per_pixel(manifest):
    b, (mw, _) = manifest['bounds'], manifest['image_size']
    return (b['east'] - b['west']) * 111320 * math.cos(math.radians((b['north'] + b['south']) / 2)) / mw


def drop_duplicates_and_specks(rings, manifest, dedupe=False, min_area_m2=None):
    """İsteğe bağlı temizlik. Elenen her çokgen nedeniyle döner; hiçbiri sessizce kaybolmaz."""
    mpp2 = meters_per_pixel(manifest) ** 2
    kept, dropped = [], []
    for label, pts in rings:
        poly = Polygon(pts)
        if min_area_m2 is not None and poly.area * mpp2 < min_area_m2:
            dropped.append({'id': label, 'reason': f'küçük leke ({poly.area * mpp2:.1f} m²)'}); continue
        twin = next((k for k, q, _ in kept if dedupe and poly.intersection(q).area / poly.union(q).area > DUPLICATE_IOU), None) if dedupe else None
        if twin is not None:
            dropped.append({'id': label, 'reason': f'kopya (#{twin} ile aynı)'}); continue
        kept.append((label, poly, pts))
    return [(label, pts) for label, _, pts in kept], dropped


def to_features(rings, manifest):
    mw, mh = manifest['image_size']
    features, skipped = [], []
    for label, pts in rings:
        coords = [pixel_to_geo_bbox(x, y, manifest['bounds'], mw, mh) for x, y in pts]
        coords.append(coords[0])
        geom = Polygon(coords)
        if not geom.is_valid or geom.is_empty:
            skipped.append({'id': label, 'reason': 'koordinata çevrilince geçersiz oldu'}); continue
        features.append({'type': 'Feature', 'id': f'rf_{label}', 'properties': {'type': 'building', 'source': 'manual', 'review_status': 'reviewed'},
                         'geometry': {'type': 'Polygon', 'coordinates': [coords]}})
    return features, skipped


def build_collection(manifest, features, complete=False, dataset_role='unassigned', window_id=None, import_note=None):
    """Arayüzdeki referenceCollection() ile aynı üst veri; ek olarak çizim aracı ve içe aktarma kaydı."""
    meta = {
        'role': 'reference', 'annotation_method': 'manual_from_image',
        'analysis_run_id': manifest['id'], 'image_sha256': manifest['artifacts']['image.png']['sha256'],
        'bounds': manifest['bounds'], 'reference_complete': bool(complete), 'dataset_role': dataset_role, 'window_id': window_id,
        'second_reviewer_fraction': 0, 'second_reviewer_area_fraction': 0, 'second_reviewer': '', 'reviewed_at': None,
        'first_pass_locked_at': None, 'redraw_sample_ids': [], 'redraw_mean_iou': None, 'redraw_elapsed_days': None,
        'annotation_tool': 'roboflow_annotate',
    }
    if import_note:
        meta['import'] = import_note
    return {'type': 'FeatureCollection', 'meta': meta, 'features': features}


def _existing(run_id, manifest):
    key = references._reference_key(manifest)
    with references._connect() as db:
        return key, references._load(db, key)


def import_reference(run_id, coco_path, complete=False, dataset_role='unassigned', window_id=None, replace=False,
                     allow_skip=False, dry_run=False, force_name=False, category=None, dedupe=False, min_area_m2=None):
    manifest = analysis_archive.load_manifest(run_id)
    if manifest['status'] != 'complete':
        _fail('Kısmi analiz kaydına referans yazılamaz.')
    coco = read_coco(coco_path)
    rings, skipped, info = polygons_from_coco(coco, manifest, force_name=force_name, category=category)
    dropped = []
    if min_area_m2 is not None:  # istenen eşiğin altındaki lekeler (4 piksel altı dahil) bilerek elenir, atlanan sayılmaz
        tiny = [s for s in skipped if s['reason'].startswith('çok küçük')]
        skipped = [s for s in skipped if s not in tiny]
        dropped += tiny
    if dedupe or min_area_m2 is not None:
        rings, extra = drop_duplicates_and_specks(rings, manifest, dedupe, min_area_m2)
        dropped += extra
    features, skipped2 = to_features(rings, manifest)
    skipped += skipped2
    if skipped and not allow_skip:
        listing = '; '.join(f'#{s["id"]}: {s["reason"]}' for s in skipped[:8])
        _fail(f'{len(skipped)} çizim aktarılamadı ({listing}). Roboflow\'da düzeltin ya da bilerek atlamak için --allow-skip kullanın.')
    if not features:
        _fail('Aktarılacak bina çokgeni yok.')
    key, old = _existing(run_id, manifest)
    old_meta = (old or {}).get('collection', {}).get('meta', {})
    if old and old_meta.get('first_pass_locked_at'):
        _fail('Bu referansın 1. turu kilitli; üstüne yazılamaz.')
    if old and old['collection']['features'] and not replace:
        _fail(f'Bu pencerede zaten {len(old["collection"]["features"])} çizilmiş bina var. Üstüne yazmak için --replace kullanın (eski sürüm saklanır).')
    digest = hashlib.sha256(Path(coco_path).read_bytes()).hexdigest()
    note = {'source_sha256': digest, 'imported_at': datetime.now(timezone.utc).isoformat(), 'file_name': info['file_name'],
            'skipped': len(skipped), 'dropped': len(dropped), 'mask_annotations': info['mask_annotations']}
    if info['mask_annotations']:  # yapay zekâ destekli etiketleme açıkça kaydedilir; ölçüm kuralı "ham görüntüden" kalır
        note['labeling_assist'] = 'roboflow_text_prompt_sam3_human_reviewed'
    collection = build_collection(manifest, features, complete, dataset_role, window_id, note)
    try:
        validate_collection(collection)
        saved = None if dry_run else references.save_reference(run_id, references.ReferenceSave(revision=old['revision'] if old else 0, collection=collection))
    except HTTPException as error:
        _fail(str(error.detail))
    report = {'analysis_run_id': key, 'buildings': len(features), 'skipped': skipped, 'revision': saved['revision'] if saved else None,
              'dry_run': dry_run, 'complete': bool(complete), 'dataset_role': dataset_role, 'exported_size': info['exported_size'], 'mask_annotations': info['mask_annotations'],
              'dropped': dropped, 'scale': info['scale'], 'source_sha256': digest}
    if saved:
        IMPORT_LOG_DIR.mkdir(parents=True, exist_ok=True)
        (IMPORT_LOG_DIR / f'{key}_{saved["revision"]}.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    return report


def prepare(run_id, out_dir):
    """Roboflow'a yüklenecek ham görüntü. Arşivdeki dosya doğrulanarak kopyalanır (load_manifest sağlama toplamını denetler)."""
    manifest = analysis_archive.load_manifest(run_id)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    target = out / f'{run_id}.png'
    shutil.copyfile(analysis_archive.ROOT / run_id / 'image.png', target)
    (out / f'{run_id}.georef.json').write_text(json.dumps({
        'analysis_run_id': run_id, 'image_size': manifest['image_size'], 'bounds': manifest['bounds'],
        'image_sha256': manifest['artifacts']['image.png']['sha256'],
        'note': 'Yalnız ham uydu görüntüsü yüklenir; dosya adı değiştirilmemeli (içe aktarma adı denetler).'}, indent=2), encoding='utf-8')
    return target


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):  # Windows konsolunda Türkçe karakterler bozulmasın
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('prepare'); p.add_argument('run_id'); p.add_argument('--out', type=Path, required=True)
    c = sub.add_parser('convert'); c.add_argument('run_id'); c.add_argument('export', type=Path)
    c.add_argument('--complete', action='store_true'); c.add_argument('--dataset-role', default='unassigned', choices=['unassigned', 'train', 'development', 'test'])
    c.add_argument('--window-id'); c.add_argument('--replace', action='store_true'); c.add_argument('--allow-skip', action='store_true')
    c.add_argument('--dry-run', action='store_true'); c.add_argument('--force-name', action='store_true'); c.add_argument('--category')
    c.add_argument('--dedupe', action='store_true', help='aynı binanın kopya çizimlerini ele')
    c.add_argument('--min-area-m2', type=float, help='bu alandan küçük şekilleri (maske lekeleri) ele')
    args = parser.parse_args(argv)
    try:
        if args.command == 'prepare':
            print(f'Hazır: {prepare(args.run_id, args.out)}')
        else:
            r = import_reference(args.run_id, args.export, args.complete, args.dataset_role, args.window_id, args.replace, args.allow_skip,
                                 args.dry_run, args.force_name, args.category, args.dedupe, args.min_area_m2)
            print(f'{"DENEME (kaydedilmedi)" if r["dry_run"] else "Kaydedildi"}: {r["buildings"]} bina · atlanan {len(r["skipped"])} · elenen {len(r["dropped"])} · sürüm {r["revision"]}')
    except (ValueError, HTTPException, FileNotFoundError) as error:
        print(f'Hata: {getattr(error, "detail", error)}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
