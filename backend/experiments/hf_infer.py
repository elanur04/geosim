"""Transformers gerektiren aday modelleri AYRI bir sanal ortamda çalıştırır (projenin ortamına dokunmaz).

Projeden hiçbir modül içe aktarılmaz; yalnızca arşivlenmiş görüntüleri okur ve sonuçları önbelleğe yazar:
  segformer -> <out>/paris_segformer/<run>.npz   (bina olasılık haritası, float16)
  rfdetr    -> <out>/rfdetr_satellite/<run>.json  (tekil bina poligonları, piksel koordinatı)
Ölçüm ve karşılaştırma experiments/model_trials.py ile ana ortamda yapılır.

Kullanım (venv içinde, backend klasöründen):
  <venv>/Scripts/python experiments/hf_infer.py segformer
  <venv>/Scripts/python experiments/hf_infer.py rfdetr
"""
import argparse
import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image

BACKEND = Path(__file__).resolve().parent.parent
ARCHIVE = BACKEND / 'data' / 'analysis_runs'
CACHE = BACKEND / 'data' / 'model_experiments' / 'cache'
MODELS = BACKEND / 'models' / 'experimental'
sys.path.insert(0, str(Path(__file__).resolve().parent))
from trial_runs import DEFAULT_RUNS  # noqa: E402


def load_rgb(run_id):
    return np.asarray(Image.open(ARCHIVE / run_id / 'image.png').convert('RGB'))


def _starts(length, window, stride):
    starts = list(range(0, max(length - window, 0) + 1, stride))
    if starts[-1] + window < length:
        starts.append(length - window)
    return starts


# ── Paris SegFormer (Abhatta7/building-footprint-segmentation) ──────────────────────────────
def segformer(run_ids):
    from transformers import SegformerConfig, SegformerForSemanticSegmentation

    from safetensors.torch import save_file

    # Ağırlıklar Transformers 4 anahtar adlarıyla kaydedilmiş; 5.x katman adlarını değiştirdi. Eski anahtarlarla
    # bir model klasörü yazıp from_pretrained ile yüklemek, kütüphanenin eski-yeni anahtar dönüşümünü uygular.
    converted = MODELS / 'paris' / 'segformer_hf'
    if not (converted / 'model.safetensors').is_file():
        converted.mkdir(parents=True, exist_ok=True)
        state = torch.load(MODELS / 'paris' / 'best_segformer.pth', map_location='cpu', weights_only=True)
        save_file({k.removeprefix('model.'): v.contiguous() for k, v in state.items()}, converted / 'model.safetensors')
        SegformerConfig.from_pretrained('nvidia/segformer-b0-finetuned-ade-512-512', num_labels=1,
                                        id2label={0: 'building'}, label2id={'building': 0}).save_pretrained(converted)
    net, info = SegformerForSemanticSegmentation.from_pretrained(converted, output_loading_info=True)
    if info['missing_keys'] or info['unexpected_keys'] or info.get('mismatched_keys'):
        raise RuntimeError(f'SegFormer ağırlıkları eksik/uyumsuz yüklendi: {info}')
    net.eval()

    def model(x):
        out = net(pixel_values=x).logits
        return torch.nn.functional.interpolate(out, size=x.shape[-2:], mode='bilinear', align_corners=False)
    out_dir = CACHE / 'paris_segformer'
    out_dir.mkdir(parents=True, exist_ok=True)
    for run_id in run_ids:
        rgb = load_rgb(run_id).astype(np.float32)
        img = (rgb - rgb.min()) / max(rgb.max() - rgb.min(), 1e-6)  # defterdeki görüntü başına min-maks
        h, w = img.shape[:2]
        acc, cnt = np.zeros((h, w), np.float32), np.zeros((h, w), np.float32)
        started = time.perf_counter()
        with torch.inference_mode():
            for y in _starts(h, 512, 256):
                for x in _starts(w, 512, 256):
                    t = torch.from_numpy(img[y:y + 512, x:x + 512].transpose(2, 0, 1).copy())[None]
                    acc[y:y + 512, x:x + 512] += torch.sigmoid(model(t))[0, 0].numpy()
                    cnt[y:y + 512, x:x + 512] += 1
        np.savez_compressed(out_dir / f'{run_id}.npz', prob=(acc / np.maximum(cnt, 1)).astype(np.float16),
                            seconds=time.perf_counter() - started)
        print('segformer', run_id, f'{time.perf_counter() - started:.1f}s', flush=True)


# ── merve/rf-detr-seg-satellite (örnek bazlı) ───────────────────────────────────────────────
def rfdetr(run_ids, tile=432, overlap=96, threshold=0.3):
    from transformers import AutoImageProcessor, RfDetrForInstanceSegmentation
    path = MODELS / 'rf-detr-seg-satellite'
    from safetensors import safe_open
    processor = AutoImageProcessor.from_pretrained(path)
    model, info = RfDetrForInstanceSegmentation.from_pretrained(path, output_loading_info=True)
    # Model 5.10.0.dev0 ile kaydedilmiş; kararlı sürümde iki aşamalı kodlayıcı başlıklarının adı değişti
    # (model.transformer.enc_output[_norm].* -> model.model.enc_output[_norm].*). Bu ağırlıklar elle eşlenir;
    # aksi halde rastgele başlatılır ve model hiç tespit üretmez.
    fixes = {}
    with safe_open(path / 'model.safetensors', 'pt') as f:
        for key in f.keys():
            if key.startswith('model.transformer.enc_output'):
                fixes['model.model.' + key.removeprefix('model.transformer.')] = f.get_tensor(key)
    result = model.load_state_dict(fixes, strict=False)
    still_missing = set(info['missing_keys']) - set(fixes)
    if result.unexpected_keys or still_missing:
        raise RuntimeError(f'RF-DETR ağırlıkları eşlenemedi: eksik={sorted(still_missing)[:5]} fazla={result.unexpected_keys[:5]}')
    model.eval()
    out_dir = CACHE / 'rfdetr_satellite'
    out_dir.mkdir(parents=True, exist_ok=True)
    for run_id in run_ids:
        rgb = load_rgb(run_id)
        h, w = rgb.shape[:2]
        preds, started = [], time.perf_counter()
        for y in _starts(h, tile, tile - overlap):
            for x in _starts(w, tile, tile - overlap):
                crop = Image.fromarray(rgb[y:y + tile, x:x + tile])
                inputs = processor(images=crop, return_tensors='pt')
                with torch.inference_mode():
                    outputs = model(**inputs)
                result = processor.post_process_instance_segmentation(
                    outputs, threshold=threshold, target_sizes=[(crop.height, crop.width)])[0]
                masks, scores = _instances(result)
                for k, (mask, score) in enumerate(zip(masks, scores)):
                    contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                    if not contours:
                        continue
                    c = max(contours, key=cv2.contourArea).reshape(-1, 2)
                    if len(c) < 3:
                        continue
                    xs, ys = c[:, 0], c[:, 1]
                    preds.append({'points': [{'x': float(px + x), 'y': float(py + y)} for px, py in c],
                                  'confidence': float(score), 'class': 'building', 'offset_applied': True,
                                  'tile': [x, y, x + crop.width, y + crop.height], 'prediction_source': 'rfdetr_satellite',
                                  'detection_id': f'rfdetr_{x}_{y}_{k}', 'width': float(xs.max() - xs.min()),
                                  'height': float(ys.max() - ys.min()), 'x': float(xs.mean() + x), 'y': float(ys.mean() + y),
                                  '_cut': bool((xs.min() <= 3 and x > 0) or (ys.min() <= 3 and y > 0)
                                               or (xs.max() >= crop.width - 3 and x + tile < w)
                                               or (ys.max() >= crop.height - 3 and y + tile < h))})
        (out_dir / f'{run_id}.json').write_text(json.dumps({'predictions': preds, 'image': {'width': w, 'height': h},
                                                            'seconds': time.perf_counter() - started, 'threshold': threshold}),
                                                encoding='utf-8')
        print('rfdetr', run_id, len(preds), f'{time.perf_counter() - started:.1f}s', flush=True)


def _instances(result):
    """Transformers sürümleri arasında farklı çıktı biçimlerini (maske listesi / segmentasyon haritası) ortaklaştırır."""
    if 'masks' in result:
        masks = result['masks']
        masks = masks.cpu().numpy() if hasattr(masks, 'cpu') else np.asarray(masks)
        return masks > 0.5, [float(s) for s in result['scores']]
    seg = result['segmentation'].cpu().numpy()
    info = result.get('segments_info', [])
    return [seg == s['id'] for s in info], [float(s.get('score', 1.0)) for s in info]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('model', choices=['segformer', 'rfdetr'])
    parser.add_argument('runs', nargs='*', default=DEFAULT_RUNS)
    args = parser.parse_args()
    (segformer if args.model == 'segformer' else rfdetr)(args.runs)
