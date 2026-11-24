"""HOTOSM DINOv3 bina modelini (hotosm/dinov3s-buildings) mevcut modele dokunmadan dener.

Ne yapar
  - Arşivlenmiş analizlerin AYNI uydu görüntüsünü (image.png) ONNX modelinden geçirir.
  - Çıkan maskeyi poligona çevirir ve mevcut modelle aynı dönüştürücüden geçirir
    (vectorize.roboflow_predictions_to_geojson; yalnızca içe aktarılır, değiştirilmez).
  - Mevcut modelin o analizde arşivlenmiş çıktısı (ai.geojson) ile yan yana ölçer.

Ne yapmaz
  - building_models.py, vectorize.py, api.py veya arşiv kayıtlarını değiştirmez; analiz arşivine yazmaz.
  - Çıktılar yalnızca data/model_experiments/dinov3s/ altına yazılır.

Ölçü
  Referans veritabanı boş olduğu için F1 değil, OSM ile uyum ölçülür:
  - "bulunan OSM binası oranı" (IoU ≥ 0,5 ve ≥ 0,3) — OSM eksik olabilir, OSM'de olmayan doğru tespitler
    burada yanlış pozitif sayılır; bu yüzden "OSM ile örtüşen tahmin oranı" yalnızca alt sınırdır.
  - piksel IoU: tüm bina maskesinin OSM bina maskesiyle örtüşmesi (tek tek bina sayımından bağımsız).

Model ayrıntıları (model kartında yazmıyor, deneyerek belirlendi; bkz. rapor):
  giriş [1,3,256,256] RGB 0–1, çıkış 3 kanal logit; kanal 0 = bina, kanal 1 = bina sınırı/teması gibi
  davranıyor, kanal 2 = arka plan. Kartın önerdiği ayar: 256 px pencere, 192 px adım, eşik 0,4371.

Çalıştırma (backend klasöründen):
  python experiments/dinov3_trial.py
"""
import argparse
import json
import math
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

import analysis_archive  # noqa: E402  (yalnızca okuma)
from evaluate_buildings import measure  # noqa: E402
from vectorize import roboflow_predictions_to_geojson  # noqa: E402

MODEL = BACKEND / 'models' / 'experimental' / 'dinov3s-buildings' / 'model.onnx'
OUT = BACKEND / 'data' / 'model_experiments' / 'dinov3s'
WINDOW, STRIDE, THRESHOLD = 256, 192, 0.4371
MIN_AREA_M2 = 12.0

# Mevcut model (qbvjo/1, güven 0,4) ile arşivlenmiş, OSM'si özgün (Overpass) olan alanlar + OSM'siz iki alan
DEFAULT_RUNS = [
    '20261119T144940_acb0b3f042fe',  # İstanbul / Balat — OSM dolu
    '20261116T164557_377b8b3ee126',  # Bartın merkez — OSM kısmi
    '20261116T181340_9d04b85739bd',  # Ankara — yalnız Mapbox vektörü
    '20261118T122521_86cc67f1015c',  # İstanbul batı — yalnız Mapbox vektörü
]


def load_session():
    import onnxruntime as ort
    if not MODEL.is_file():
        raise SystemExit(f'Model yok: {MODEL}\nhuggingface_hub ile hotosm/dinov3s-buildings/model.onnx indirin.')
    return ort.InferenceSession(str(MODEL), providers=['CPUExecutionProvider'])


def _starts(length):
    starts = list(range(0, max(length - WINDOW, 0) + 1, STRIDE))
    if starts[-1] + WINDOW < length:
        starts.append(length - WINDOW)
    return starts


def predict(session, rgb):
    """Kayan pencereyle olasılık haritası (3, H, W). Örtüşen bölgelerde logitler ortalanır."""
    image = rgb.astype(np.float32) / 255.0
    h, w = image.shape[:2]
    logits = np.zeros((3, h, w), np.float32)
    weight = np.zeros((h, w), np.float32)
    # Pencere kenarına doğru azalan ağırlık: dikiş izlerini yumuşatır
    ramp = np.minimum(np.arange(WINDOW) + 1, WINDOW - np.arange(WINDOW)).astype(np.float32)
    mask = np.minimum.outer(ramp, ramp)
    for y in _starts(h):
        for x in _starts(w):
            tile = image[y:y + WINDOW, x:x + WINDOW].transpose(2, 0, 1)[None].copy()
            out = session.run(None, {'image': tile})[0][0]
            logits[:, y:y + WINDOW, x:x + WINDOW] += out * mask
            weight[y:y + WINDOW, x:x + WINDOW] += mask
    logits /= np.maximum(weight, 1e-6)
    e = np.exp(logits - logits.max(0))
    return e / e.sum(0)


def to_predictions(prob, building_mask, m_per_px, provider):
    """İkili maskeden poligon tahminleri (mevcut modelin çıktı biçimiyle aynı alanlar)."""
    min_px = MIN_AREA_M2 / (m_per_px ** 2)
    contours, _ = cv2.findContours(building_mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    preds = []
    for i, contour in enumerate(contours):
        if len(contour) < 3 or cv2.contourArea(contour) < min_px:
            continue
        inside = np.zeros(building_mask.shape, np.uint8)
        cv2.drawContours(inside, [contour], -1, 1, -1)
        score = float(prob[0][inside.astype(bool)].mean())
        pts = contour.reshape(-1, 2).astype(float)
        xs, ys = pts[:, 0], pts[:, 1]
        preds.append({'points': [{'x': float(px), 'y': float(py)} for px, py in pts], 'confidence': score,
                      'class': 'building', 'offset_applied': True, 'prediction_source': provider,
                      'detection_id': f'{provider}_{i}', 'width': float(xs.max() - xs.min()),
                      'height': float(ys.max() - ys.min()), 'x': float(xs.mean()), 'y': float(ys.mean())})
    return preds


def masks_for(prob):
    building = prob[0] > THRESHOLD
    # Bölünmüş varyant: sınır/temas kanalı baskın olan pikseller bitişik binaları ayırır
    split = building & (prob[1] < 0.5)
    split = cv2.morphologyEx(split.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)).astype(bool)
    return {'dinov3s_plain': building, 'dinov3s_split': split}


def _mercator(lat):
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def rasterize(features, bounds, size):
    w, h = size
    top, bottom = _mercator(bounds['north']), _mercator(bounds['south'])
    out = np.zeros((h, w), np.uint8)
    for f in features:
        g = f['geometry']
        for poly in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']):
            ring = np.array([((lon - bounds['west']) / (bounds['east'] - bounds['west']) * w,
                              (top - _mercator(lat)) / (top - bottom) * h) for lon, lat in poly[0]], np.int32)
            cv2.fillPoly(out, [ring], 1)
    return out.astype(bool)


def pixel_iou(a, b):
    union = (a | b).sum()
    return float((a & b).sum() / union) if union else None


def overlay(rgb, truth, current, candidate, path, labels):
    """Sol: mevcut model, sağ: DINOv3. Beyaz kontur = OSM/Mapbox binası, renkli dolgu = model."""
    panels = []
    for pred, color, label in ((current, (255, 80, 70), labels[0]), (candidate, (70, 220, 190), labels[1])):
        canvas = rgb.copy()
        tint = canvas.copy()
        tint[pred] = color
        canvas = cv2.addWeighted(canvas, 0.55, tint, 0.45, 0)
        contours, _ = cv2.findContours(truth.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(canvas, contours, -1, (255, 255, 255), 2)
        cv2.rectangle(canvas, (0, 0), (canvas.shape[1], 70), (0, 0, 0), -1)
        cv2.putText(canvas, label, (20, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.5, color, 3, cv2.LINE_AA)
        panels.append(canvas)
    joined = np.concatenate([panels[0], np.full((rgb.shape[0], 12, 3), 255, np.uint8), panels[1]], axis=1)
    Image.fromarray(joined).resize((joined.shape[1] // 2, joined.shape[0] // 2), Image.LANCZOS).save(path)


def summarize(result):
    return {k: result[k] for k in ('tp', 'fp', 'fn', 'precision', 'recall', 'mean_matched_iou')}


def run(run_id, session):
    directory = analysis_archive.ROOT / run_id
    manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
    bounds = manifest['bounds']
    rgb = np.asarray(Image.open(directory / 'image.png').convert('RGB'))
    h, w = rgb.shape[:2]
    lat = (bounds['north'] + bounds['south']) / 2
    m_per_px = (bounds['east'] - bounds['west']) * 111320 * math.cos(math.radians(lat)) / w

    osm = json.loads((directory / 'osm.geojson').read_text(encoding='utf-8'))['features']
    buildings = [f for f in osm if f['properties'].get('type') == 'building']
    original = [f for f in buildings if f['properties'].get('geometry_source') == 'overpass']
    reference = original if manifest.get('osm_layer_source') == 'original_osm' else buildings
    ref_label = 'özgün OSM (Overpass)' if reference is original else 'Mapbox vektör binaları (OSM türevi)'
    ref_fc = {'type': 'FeatureCollection', 'features': reference}
    truth = rasterize(reference, bounds, (w, h))

    current = json.loads((directory / 'ai.geojson').read_text(encoding='utf-8'))
    methods = {'mevcut_model': current}

    started = time.perf_counter()
    prob = predict(session, rgb)
    infer_s = time.perf_counter() - started
    masks = masks_for(prob)
    for name, mask in masks.items():
        output = {'predictions': to_predictions(prob, mask, m_per_px, name), 'image': {'width': w, 'height': h},
                  'provider': name, 'processing_profile': 'conservative'}
        methods[name] = roboflow_predictions_to_geojson(output, bounds=bounds)

    report = {'run_id': run_id, 'center': [round(manifest['request']['latitude'], 5), round(manifest['request']['longitude'], 5)],
              'current_model': manifest['model_id'], 'current_confidence': manifest['request']['confidence'],
              'reference': ref_label, 'reference_buildings': len(reference), 'm_per_px': round(m_per_px, 3),
              'dinov3_inference_s_cpu': round(infer_s, 1), 'methods': {}}
    raster = {}
    for name, fc in methods.items():
        raster[name] = rasterize([f for f in fc['features'] if f['properties'].get('type') == 'building'], bounds, (w, h))
        report['methods'][name] = {
            'buildings': sum(f['properties'].get('type') == 'building' for f in fc['features']),
            'iou_0.5': summarize(measure(fc, ref_fc, bounds, 0.5)),
            'iou_0.3': summarize(measure(fc, ref_fc, bounds, 0.3)),
            'pixel_iou': pixel_iou(raster[name], truth),
            'covered_share_of_reference_pixels': float((raster[name] & truth).sum() / max(truth.sum(), 1)),
            'predicted_pixels_on_reference': float((raster[name] & truth).sum() / max(raster[name].sum(), 1)),
        }
        (OUT / f'{run_id}_{name}.geojson').write_text(json.dumps(fc), encoding='utf-8')
    best = max(('dinov3s_plain', 'dinov3s_split'), key=lambda k: report['methods'][k]['iou_0.5']['tp'])
    overlay(rgb, truth, raster['mevcut_model'], raster[best], OUT / f'{run_id}_karsilastirma.png',
            (f"Mevcut: {manifest['model_id'].split('/')[0][-5:]}", f'DINOv3 ({best.split("_")[1]})'))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('runs', nargs='*', default=DEFAULT_RUNS)
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    session = load_session()
    reports = []
    for run_id in args.runs:
        r = run(run_id, session)
        reports.append(r)
        print(json.dumps(r, ensure_ascii=False), flush=True)
    summary = {'model': 'hotosm/dinov3s-buildings (model.onnx)', 'threshold': THRESHOLD, 'window': WINDOW, 'stride': STRIDE,
               'note': 'F1 değildir: referans veritabanı boş. Ölçü, OSM/Mapbox binalarıyla uyumdur; OSM eksikse '
                       'doğru tespitler de yanlış pozitif sayılır.', 'runs': reports}
    (OUT / 'rapor.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
