"""Aday bina modellerini mevcut modelle AYNI görüntülerde karşılaştırır (mevcut koda dokunmadan).

Adaylar
  mevcut_model     arşivdeki ai.geojson (Roboflow qbvjo/1, güven 0,4) — yeniden çağrılmaz
  dinov3s          hotosm/dinov3s-buildings (ONNX, bu ortamda)
  paris_unet       Abhatta7/building-footprint-segmentation U-Net (torch, bu ortamda)
  paris_deeplab    aynı depo, torchvision DeepLabV3-ResNet50 (torch, bu ortamda)
  paris_segformer  aynı depo, SegFormer-B0 (Transformers gerekir → hf_infer.py ayrı venv'de önbelleğe yazar)
  rfdetr_satellite merve/rf-detr-seg-satellite (Transformers gerekir → hf_infer.py ayrı venv'de önbelleğe yazar)

Seçim ölçütü (sonuçlardan ÖNCE sabitlendi)
  Ana: bina düzeyinde F1 (IoU ≥ 0,5), dört alanın ortalaması. Referans OSM/Mapbox binalarıdır; eksik olabilir,
       ama tüm modelleri aynı biçimde etkiler — bu yüzden göreli sıralama içindir, mutlak doğruluk değildir.
  İkincil: piksel IoU (toplam bina alanı; simülasyon talebi alan × kat ile hesaplanır).

Tüm modellerin poligonları mevcut modelle aynı dönüştürücüden (vectorize.roboflow_predictions_to_geojson) geçer.
Çıktı: data/model_experiments/trials/ (rapor.json, karşılaştırma görselleri, geojson'lar).
"""
import json
import math
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import dinov3_trial as base  # noqa: E402  (BACKEND'i sys.path'e ekler)
from trial_runs import DEFAULT_RUNS  # noqa: E402
import analysis_archive  # noqa: E402
from evaluate_buildings import measure  # noqa: E402
from prediction_pipeline import deduplicate_predictions  # noqa: E402
from vectorize import roboflow_predictions_to_geojson  # noqa: E402

BACKEND = HERE.parent
MODELS = BACKEND / 'models' / 'experimental'
CACHE = BACKEND / 'data' / 'model_experiments' / 'cache'
OUT = BACKEND / 'data' / 'model_experiments' / 'trials'
PARIS_THRESHOLD = 0.3  # depodaki çıkarım defterinin eşiği


# ── Olasılık haritası üreten (anlamsal) modeller ────────────────────────────────────────────
def _cached(name, run_id, make):
    path = CACHE / name / f'{run_id}.npz'
    if path.is_file():
        data = np.load(path)
        return data['prob'].astype(np.float32), float(data['seconds'])
    started = time.perf_counter()
    prob = make()
    seconds = time.perf_counter() - started
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, prob=prob.astype(np.float16), seconds=seconds)
    return prob, seconds


_SESSION = None


def dinov3_prob(rgb):
    global _SESSION
    _SESSION = _SESSION or base.load_session()
    return base.predict(_SESSION, rgb)  # (3, H, W)


def _paris_model(kind):
    import torch
    import torch.nn as nn
    if kind == 'unet':
        class DoubleConv(nn.Module):
            def __init__(self, i, o):
                super().__init__()
                self.conv = nn.Sequential(nn.Conv2d(i, o, 3, padding=1), nn.BatchNorm2d(o), nn.ReLU(inplace=True),
                                          nn.Conv2d(o, o, 3, padding=1), nn.BatchNorm2d(o), nn.ReLU(inplace=True))

            def forward(self, x):
                return self.conv(x)

        class UNet(nn.Module):  # depodaki defterle birebir
            def __init__(self):
                super().__init__()
                self.down1, self.down2, self.down3, self.down4 = DoubleConv(3, 64), DoubleConv(64, 128), DoubleConv(128, 256), DoubleConv(256, 512)
                self.pool1 = self.pool2 = self.pool3 = self.pool4 = nn.MaxPool2d(2)
                self.bottleneck = DoubleConv(512, 1024)
                self.up4, self.conv4 = nn.ConvTranspose2d(1024, 512, 2, stride=2), DoubleConv(1024, 512)
                self.up3, self.conv3 = nn.ConvTranspose2d(512, 256, 2, stride=2), DoubleConv(512, 256)
                self.up2, self.conv2 = nn.ConvTranspose2d(256, 128, 2, stride=2), DoubleConv(256, 128)
                self.up1, self.conv1 = nn.ConvTranspose2d(128, 64, 2, stride=2), DoubleConv(128, 64)
                self.out = nn.Conv2d(64, 1, 1)

            def forward(self, x):
                d1 = self.down1(x); d2 = self.down2(self.pool1(d1)); d3 = self.down3(self.pool2(d2)); d4 = self.down4(self.pool3(d3))
                b = self.bottleneck(self.pool4(d4))
                u = self.conv4(torch.cat([self.up4(b), d4], 1)); u = self.conv3(torch.cat([self.up3(u), d3], 1))
                u = self.conv2(torch.cat([self.up2(u), d2], 1)); u = self.conv1(torch.cat([self.up1(u), d1], 1))
                return self.out(u)

        model, file = UNet(), 'best_unet.pth'
    else:
        from torchvision.models.segmentation import deeplabv3_resnet50

        class DeepLab(nn.Module):  # defterdeki "DeepLabV3Plus" = torchvision DeepLabV3-ResNet50 (+ yardımcı başlık)
            def __init__(self):
                super().__init__()
                self.model = deeplabv3_resnet50(weights=None, weights_backbone=None, aux_loss=True, num_classes=21)
                self.model.classifier[4] = nn.Conv2d(256, 1, kernel_size=1)

            def forward(self, x):
                return self.model(x)['out']

        model, file = DeepLab(), 'best_deeplab.pth'
    state = torch.load(MODELS / 'paris' / file, map_location='cpu', weights_only=True)
    model.load_state_dict(state, strict=True)
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    return model.to(device).eval(), device


_PARIS = {}


def paris_prob(kind, rgb):
    import torch
    if kind not in _PARIS:
        _PARIS[kind] = _paris_model(kind)
    model, device = _PARIS[kind]
    img = rgb.astype(np.float32)
    img = (img - img.min()) / max(img.max() - img.min(), 1e-6)  # defterdeki görüntü başına min-maks
    h, w = img.shape[:2]
    acc, cnt = np.zeros((h, w), np.float32), np.zeros((h, w), np.float32)
    starts = lambda n: sorted(set(list(range(0, n - 512 + 1, 256)) + [n - 512]))  # noqa: E731
    with torch.inference_mode():
        for y in starts(h):
            for x in starts(w):
                t = torch.from_numpy(img[y:y + 512, x:x + 512].transpose(2, 0, 1).copy())[None].to(device)
                acc[y:y + 512, x:x + 512] += torch.sigmoid(model(t))[0, 0].cpu().numpy()
                cnt[y:y + 512, x:x + 512] += 1
    return acc / np.maximum(cnt, 1)


def mask_output(prob, mask, m_per_px, name, w, h):
    probs = prob if prob.ndim == 3 else prob[None]
    return {'predictions': base.to_predictions(probs, mask, m_per_px, name), 'image': {'width': w, 'height': h},
            'provider': name, 'processing_profile': 'conservative'}


def candidates(run_id, rgb, m_per_px):
    """(ad, geojson'a çevrilecek çıktı, çıkarım süresi sn) üretir."""
    h, w = rgb.shape[:2]
    prob, sec = _cached('dinov3s', run_id, lambda: dinov3_prob(rgb))
    split = base.masks_for(prob)['dinov3s_split']
    yield 'dinov3s', mask_output(prob, split, m_per_px, 'dinov3s', w, h), sec
    for kind in ('unet', 'deeplab'):
        p, sec = _cached(f'paris_{kind}', run_id, lambda k=kind: paris_prob(k, rgb))
        yield f'paris_{kind}', mask_output(p, p > PARIS_THRESHOLD, m_per_px, f'paris_{kind}', w, h), sec
    seg = CACHE / 'paris_segformer' / f'{run_id}.npz'
    if seg.is_file():
        d = np.load(seg)
        p = d['prob'].astype(np.float32)
        yield 'paris_segformer', mask_output(p, p > PARIS_THRESHOLD, m_per_px, 'paris_segformer', w, h), float(d['seconds'])
    det = CACHE / 'rfdetr_satellite' / f'{run_id}.json'
    if det.is_file():
        d = json.loads(det.read_text(encoding='utf-8'))
        yield 'rfdetr_satellite', {'predictions': deduplicate_predictions(d['predictions']), 'image': d['image'],
                                   'provider': 'rfdetr_satellite', 'processing_profile': 'conservative'}, d['seconds']


def run(run_id):
    directory = analysis_archive.ROOT / run_id
    manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
    bounds = manifest['bounds']
    rgb = np.asarray(Image.open(directory / 'image.png').convert('RGB'))
    h, w = rgb.shape[:2]
    m_per_px = (bounds['east'] - bounds['west']) * 111320 * math.cos(math.radians((bounds['north'] + bounds['south']) / 2)) / w
    buildings = [f for f in json.loads((directory / 'osm.geojson').read_text(encoding='utf-8'))['features']
                 if f['properties'].get('type') == 'building']
    original = [f for f in buildings if f['properties'].get('geometry_source') == 'overpass']
    reference = original if manifest.get('osm_layer_source') == 'original_osm' else buildings
    ref_fc = {'type': 'FeatureCollection', 'features': reference}
    truth = base.rasterize(reference, bounds, (w, h))

    methods = {'mevcut_model': (json.loads((directory / 'ai.geojson').read_text(encoding='utf-8')), None)}
    for name, output, seconds in candidates(run_id, rgb, m_per_px):
        methods[name] = (roboflow_predictions_to_geojson(output, bounds=bounds), seconds)

    report = {'run_id': run_id, 'reference': 'özgün OSM' if reference is original else 'Mapbox vektörü',
              'reference_buildings': len(reference), 'methods': {}}
    rasters = {}
    for name, (fc, seconds) in methods.items():
        b = [f for f in fc['features'] if f['properties'].get('type') == 'building']
        rasters[name] = base.rasterize(b, bounds, (w, h))
        m5 = measure(fc, ref_fc, bounds, 0.5)
        report['methods'][name] = {
            'buildings': len(b), 'f1_iou50': m5['f1'], 'recall_iou50': m5['recall'], 'precision_iou50': m5['precision'],
            'found_iou50': m5['tp'], 'pixel_iou': base.pixel_iou(rasters[name], truth),
            'pixel_coverage': float((rasters[name] & truth).sum() / max(truth.sum(), 1)),
            'pixel_precision': float((rasters[name] & truth).sum() / max(rasters[name].sum(), 1)),
            'inference_s': None if seconds is None else round(seconds, 1)}
        (OUT / f'{run_id}_{name}.geojson').write_text(json.dumps(fc), encoding='utf-8')
    contact_sheet(rgb, truth, rasters, OUT / f'{run_id}_tum_modeller.png')
    return report


def contact_sheet(rgb, truth, rasters, path, tile=640):
    small = lambda a: cv2.resize(a, (tile, tile), interpolation=cv2.INTER_AREA)  # noqa: E731
    contours, _ = cv2.findContours(cv2.resize(truth.astype(np.uint8), (tile, tile), interpolation=cv2.INTER_NEAREST),
                                   cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    panels = []
    for name, mask in rasters.items():
        base_img = small(rgb).copy()
        m = cv2.resize(mask.astype(np.uint8), (tile, tile), interpolation=cv2.INTER_NEAREST).astype(bool)
        tint = base_img.copy(); tint[m] = (70, 220, 190) if name != 'mevcut_model' else (255, 80, 70)
        img = cv2.addWeighted(base_img, 0.5, tint, 0.5, 0)
        cv2.drawContours(img, contours, -1, (255, 255, 255), 1)
        cv2.rectangle(img, (0, 0), (tile, 34), (0, 0, 0), -1)
        cv2.putText(img, name, (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)
        panels.append(img)
    while len(panels) % 3:
        panels.append(np.zeros_like(panels[0]))
    rows = [np.concatenate(panels[i:i + 3], axis=1) for i in range(0, len(panels), 3)]
    Image.fromarray(np.concatenate(rows, axis=0)).save(path)


def main():
    runs = sys.argv[1:] or DEFAULT_RUNS
    OUT.mkdir(parents=True, exist_ok=True)
    reports = []
    for run_id in runs:
        reports.append(run(run_id))
        print(f'tamam: {run_id}', flush=True)
    names = list(reports[0]['methods'])
    ranking = []
    for name in names:
        rows = [r['methods'][name] for r in reports if name in r['methods']]
        ranking.append({'model': name, 'areas': len(rows),
                        'mean_f1_iou50': float(np.mean([x['f1_iou50'] for x in rows])),
                        'mean_pixel_iou': float(np.mean([x['pixel_iou'] for x in rows])),
                        'mean_recall_iou50': float(np.mean([x['recall_iou50'] for x in rows]))})
    ranking.sort(key=lambda r: r['mean_f1_iou50'], reverse=True)
    summary = {'criterion': 'Ana: ortalama bina F1 (IoU≥0,5); ikincil: piksel IoU. Referans OSM/Mapbox; F1 göreli sıralama içindir.',
               'ranking': ranking, 'runs': reports}
    (OUT / 'rapor.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    for r in ranking:
        print(f"{r['model']:18s} alan={r['areas']} F1@.5={r['mean_f1_iou50']:.3f} recall@.5={r['mean_recall_iou50']:.3f} pikselIoU={r['mean_pixel_iou']:.3f}")


if __name__ == '__main__':
    main()
