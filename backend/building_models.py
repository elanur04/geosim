"""Bina tespit modeli sağlayıcıları. Seçilen model çalışmazsa başka bir modele geçilmez."""
import hashlib
import os
import threading
import time
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from prediction_pipeline import PIPELINE_VERSION, deduplicate_predictions

ROOT = Path(__file__).resolve().parent
_LOCK = threading.Lock()


def weight_path(provider):
    if provider == 'dinov3':
        default = ROOT / 'models' / 'experimental' / 'dinov3s-buildings' / 'model.onnx'
        return Path(os.getenv('DINOV3_WEIGHTS', str(default))).resolve()
    name = 'GEOAI_WEIGHTS' if provider == 'geoai' else 'YOLO_WEIGHTS'
    default = ROOT / 'models' / ('building_footprints_usa.pth' if provider == 'geoai' else 'best.pt')
    return Path(os.getenv(name, str(default))).resolve()


@lru_cache(maxsize=8)
def _digest(path, size, mtime):
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def model_info(provider):
    from vectorize import ROBOFLOW_MODEL_ID, ROBOFLOW_API_KEY
    if provider == 'roboflow':
        return {'provider': provider, 'model_id': ROBOFLOW_MODEL_ID,
                'ready': bool(ROBOFLOW_API_KEY), 'weights_sha256': None}
    if provider not in ('geoai', 'yolo', 'dinov3'):
        raise ValueError('Unknown model provider')
    path = weight_path(provider)
    digest = _digest(str(path), path.stat().st_size, path.stat().st_mtime_ns) if path.is_file() else None
    return {'provider': provider, 'model_id': f'{provider}/{path.name}', 'ready': path.is_file(),
            'weights_sha256': digest, 'reason': None if path.is_file() else f'Missing weights: {path.name}'}


@lru_cache(maxsize=2)
def _load_local(provider, path, digest, device):
    if provider == 'yolo':
        from ultralytics import YOLO
        model = YOLO(path, task='segment')
        names = list(model.names.values()) if isinstance(model.names, dict) else model.names
        if len(names) != 1 or str(names[0]).lower() not in ('building', 'buildings', 'bina'):
            raise ValueError('YOLO must be a single-class building segmentation checkpoint, not COCO weights.')
        return model
    import torch
    from torchvision.models.detection import maskrcnn_resnet50_fpn
    # Mimari ve RGB normalizasyonu GeoAI ObjectDetector ile aynıdır.
    model = maskrcnn_resnet50_fpn(weights=None, weights_backbone=None, num_classes=2,
        image_mean=[.485, .456, .406], image_std=[.229, .224, .225])
    state = torch.load(path, map_location='cpu', weights_only=True)
    if 'model' in state:
        state = state['model']
    elif 'state_dict' in state:
        state = state['state_dict']
    model.load_state_dict({k.removeprefix('module.'): v for k, v in state.items()}, strict=True)
    return model.to(device).eval()


@lru_cache(maxsize=2)
def _load_dinov3_onnx(path, digest):
    import onnxruntime as ort
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(8, os.cpu_count() or 4)
    return ort.InferenceSession(path, sess_options=opts, providers=['CPUExecutionProvider'])


def _regularize_contour(cnt):
    """Yüksek dikdörtgenlikli bina maskelerini temiz 4 köşeli mimari poligona oturtur."""
    area = float(cv2.contourArea(cnt))
    if area <= 0:
        return cnt.reshape(-1, 2).tolist()
    rect = cv2.minAreaRect(cnt.astype(np.float32))
    rw, rh = rect[1]
    rect_area = float(rw * rh)
    if rect_area > 0 and (area / rect_area) >= 0.80:
        return cv2.boxPoints(rect).tolist()
    eps = max(1.0, 0.015 * cv2.arcLength(cnt, True))
    approx = cv2.approxPolyDP(cnt, eps, True)
    return (approx if len(approx) >= 3 else cnt).reshape(-1, 2).tolist()


def _scan_dinov3(image, info, *, confidence_threshold=0.40, work_size=1280, window=256, stride=192):
    """HOTOSM fAIr DINOv3 ViT-S/16 + UperNet ONNX kayan pencere bina segmentasyonu."""
    orig_w, orig_h = image.size
    eff_w = min(orig_w, work_size)
    eff_h = min(orig_h, work_size)
    resized = image.resize((eff_w, eff_h), image.Resampling.BILINEAR) if hasattr(image, 'Resampling') else image.resize((eff_w, eff_h))
    arr = np.asarray(resized, dtype=np.float32) / 255.0

    prob_sum = np.zeros((eff_h, eff_w), dtype=np.float32)
    weight_sum = np.zeros((eff_h, eff_w), dtype=np.float32)
    w1d = np.hanning(window + 2)[1:-1].astype(np.float32)
    w2d = np.outer(w1d, w1d) + 1e-3

    xs = list(range(0, max(1, eff_w - window + 1), stride))
    if xs[-1] + window < eff_w:
        xs.append(max(0, eff_w - window))
    ys = list(range(0, max(1, eff_h - window + 1), stride))
    if ys[-1] + window < eff_h:
        ys.append(max(0, eff_h - window))

    timings = []
    with _LOCK:
        sess = _load_dinov3_onnx(str(weight_path('dinov3')), info['weights_sha256'])
        for y in ys:
            for x in xs:
                started = time.perf_counter()
                crop = arr[y:y + window, x:x + window]
                ch, cw = crop.shape[:2]
                if ch < window or cw < window:
                    pad = np.zeros((window, window, 3), dtype=np.float32)
                    pad[:ch, :cw] = crop
                    crop = pad
                inp = np.transpose(crop, (2, 0, 1))[None].astype(np.float32)
                logits = sess.run(None, {'image': inp})[0][0]
                exp = np.exp(logits - logits.max(axis=0, keepdims=True))
                bldg_prob = (exp / exp.sum(axis=0, keepdims=True))[0][:ch, :cw]
                prob_sum[y:y + ch, x:x + cw] += bldg_prob * w2d[:ch, :cw]
                weight_sum[y:y + ch, x:x + cw] += w2d[:ch, :cw]
                timings.append(round(time.perf_counter() - started, 3))

    prob_map = prob_sum / np.maximum(weight_sum, 1e-6)
    prob_thresh = max(0.25, min(0.75, float(confidence_threshold)))
    binary = (prob_map >= prob_thresh).astype(np.uint8) * 255
    k3 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    binary = cv2.morphologyEx(binary, cv2.MORPH_OPEN, k3)

    contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    sx, sy = orig_w / eff_w, orig_h / eff_h
    predictions = []
    for idx, cnt in enumerate(contours):
        if len(cnt) < 3 or cv2.contourArea(cnt) < 12:
            continue
        mask_local = np.zeros_like(binary)
        cv2.drawContours(mask_local, [cnt], -1, 1, -1)
        mean_conf = float(prob_map[mask_local == 1].mean())
        if mean_conf < confidence_threshold:
            continue
        reg = _regularize_contour(cnt)
        pts = [{'x': float(px * sx), 'y': float(py * sy)} for px, py in reg]
        pxs, pys = [p['x'] for p in pts], [p['y'] for p in pts]
        predictions.append({
            'points': pts, 'confidence': round(mean_conf, 4), 'class': 'building',
            'offset_applied': True, 'tile': [0, 0, orig_w, orig_h],
            'prediction_source': 'dinov3', 'detection_id': f'dinov3_{idx}',
            'width': max(pxs) - min(pxs), 'height': max(pys) - min(pys),
            'x': (min(pxs) + max(pxs)) / 2, 'y': (min(pys) + max(pys)) / 2,
            '_cut': False,
        })
    return {
        **info, 'predictions': predictions, 'raw_predictions': predictions,
        'raw_tiles': [{'crop_box': [0, 0, orig_w, orig_h], 'predictions': predictions}],
        'image': {'width': orig_w, 'height': orig_h}, 'tiles': len(timings),
        'failed_tiles': 0, 'tile_timings_s': timings, 'device': 'cpu',
        'processing_profile': 'conservative', 'pipeline_version': PIPELINE_VERSION,
    }


def scan_buildings(image, *, provider='roboflow', confidence_threshold=.25,
                   tile_size=640, overlap=128, target_size=None, processing_profile='conservative'):
    from vectorize import scan_satellite_image_roboflow, _tile_starts
    if provider == 'roboflow':
        return scan_satellite_image_roboflow(image, confidence_threshold=confidence_threshold,
            tile_size=tile_size, overlap=overlap, target_size=target_size,
            processing_profile=processing_profile)
    if processing_profile == 'legacy':
        raise ValueError('Legacy processing is only supported for the Roboflow baseline.')
    if tile_size <= 0 or not 0 <= overlap < tile_size:
        raise ValueError('Invalid tile dimensions')
    info = model_info(provider)
    if not info['ready']:
        raise ValueError(info['reason'])
    if provider == 'dinov3':
        return _scan_dinov3(image.convert('RGB'), info, confidence_threshold=confidence_threshold)
    import torch
    image = image.convert('RGB')
    if target_size and image.size != target_size:
        raise ValueError('Local inference requires the original image size; resampling is not implicit.')
    device = os.getenv('MODEL_DEVICE', 'cuda' if torch.cuda.is_available() else 'cpu')
    predictions, raw_tiles, timings = [], [], []
    # Eşzamanlı bellek taşmasını önlemek için GPU çağrıları ve model yükleme sıraya alınır.
    with _LOCK:
        model = _load_local(provider, str(weight_path(provider)), info['weights_sha256'], device)
        for y in _tile_starts(image.height, tile_size, overlap):
            for x in _tile_starts(image.width, tile_size, overlap):
                crop = [x, y, min(x + tile_size, image.width), min(y + tile_size, image.height)]
                tile = image.crop(crop)
                started = time.perf_counter()
                local = []
                if provider == 'geoai':
                    tensor = torch.from_numpy(np.asarray(tile).copy()).permute(2, 0, 1).float().div(255).to(device)
                    with torch.inference_mode():
                        # Çıkarım eşiği, istenen güven eşiğinin altında tutulur.
                        model.roi_heads.score_thresh = min(.05, confidence_threshold)
                        output = model([tensor])[0]
                    for mask, score, label in zip(output['masks'], output['scores'], output['labels']):
                        score = float(score)
                        if int(label) != 1 or score < confidence_threshold:
                            continue
                        binary = (mask[0].detach().cpu().numpy() >= .5).astype('uint8')
                        contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                        for contour in contours:
                            if len(contour) >= 3 and cv2.contourArea(contour) > 0:
                                local.append((contour.reshape(-1, 2).tolist(), score))
                else:
                    output = model.predict(tile, conf=confidence_threshold, imgsz=tile_size,
                                           device=device, verbose=False, retina_masks=True)[0]
                    if output.masks is not None:
                        local = [(points.tolist(), float(score)) for points, score in zip(output.masks.xy, output.boxes.conf)]
                tile_predictions = []
                for points, score in local:
                    xs, ys = [p[0] for p in points], [p[1] for p in points]
                    pred = {'points': [{'x': float(px + x), 'y': float(py + y)} for px, py in points],
                            'confidence': score, 'class': 'building', 'offset_applied': True,
                            'tile': crop, 'prediction_source': provider,
                            'detection_id': f'{provider}_{x}_{y}_{len(tile_predictions)}',
                            'width': max(xs)-min(xs), 'height': max(ys)-min(ys),
                            'x': (min(xs)+max(xs))/2+x, 'y': (min(ys)+max(ys))/2+y,
                            '_cut': bool((min(xs) <= 3 and x > 0) or (min(ys) <= 3 and y > 0)
                                or (max(xs) >= tile.width-3 and crop[2] < image.width)
                                or (max(ys) >= tile.height-3 and crop[3] < image.height))}
                    tile_predictions.append(pred)
                predictions.extend(tile_predictions)
                raw_tiles.append({'crop_box': crop, 'predictions': tile_predictions})
                timings.append(round(time.perf_counter()-started, 3))
    return {**info, 'predictions': predictions if processing_profile == 'raw' else deduplicate_predictions(predictions),
            'raw_predictions': predictions, 'raw_tiles': raw_tiles,
            'image': {'width': image.width, 'height': image.height}, 'tiles': len(raw_tiles),
            'failed_tiles': 0, 'tile_timings_s': timings, 'device': device,
            'processing_profile': processing_profile, 'pipeline_version': PIPELINE_VERSION}
