const mercator = lat => Math.asinh(Math.tan(lat * Math.PI / 180));

export function pixelToGeo(point, bounds, width, height) {
  const north = mercator(bounds.north), south = mercator(bounds.south);
  const y = north + (south - north) * point[1] / height;
  return [bounds.west + (bounds.east - bounds.west) * point[0] / width, Math.atan(Math.sinh(y)) * 180 / Math.PI];
}

export function geoToPixel(point, bounds, width, height) {
  return [(point[0] - bounds.west) / (bounds.east - bounds.west) * width,
    (mercator(bounds.north) - mercator(point[1])) / (mercator(bounds.north) - mercator(bounds.south)) * height];
}

// Sabit tohumlu deterministik %20 rastgele bina örneklemi (QA-15)
export function selectRedrawSample(buildings, fraction = 0.2, seed = 2026) {
  if (!buildings?.length) return [];
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ids = buildings.map(b => b.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const count = Math.max(1, Math.ceil(ids.length * fraction));
  return ids.slice(0, count);
}

function pointInRingPx(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInBuildingPx(x, y, rings) {
  if (!rings?.length || !pointInRingPx(x, y, rings[0])) return false;
  for (let h = 1; h < rings.length; h++) if (pointInRingPx(x, y, rings[h])) return false;
  return true;
}

export function buildingPixelArea(rings) {
  if (!rings?.length) return 0;
  let total = 0;
  rings.forEach((ring, idx) => {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
      a += x0 * y1 - x1 * y0;
    }
    total += (idx === 0 ? 1 : -1) * Math.abs(a / 2);
  });
  return Math.max(0, total);
}

export function buildingPixelCentroid(rings) {
  const outer = rings?.[0];
  if (!outer?.length) return [0, 0];
  return [outer.reduce((s, p) => s + p[0], 0) / outer.length, outer.reduce((s, p) => s + p[1], 0) / outer.length];
}

// İki bina poligonu (piksel koordinatları, delikler dahil) arasında ızgara tabanlı IoU hesabı
export function pixelPolygonIoU(ringsA, ringsB, gridSteps = 48) {
  const pts = [...(ringsA?.[0] ?? []), ...(ringsB?.[0] ?? [])];
  if (!pts.length) return 0;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const w = maxX - minX, h = maxY - minY;
  if (!(w > 0 && h > 0)) return 0;
  let inter = 0, uni = 0;
  for (let iy = 0; iy < gridSteps; iy++) {
    const y = minY + ((iy + 0.5) / gridSteps) * h;
    for (let ix = 0; ix < gridSteps; ix++) {
      const x = minX + ((ix + 0.5) / gridSteps) * w;
      const inA = pointInBuildingPx(x, y, ringsA);
      const inB = pointInBuildingPx(x, y, ringsB);
      if (inA || inB) {
        uni++;
        if (inA && inB) inter++;
      }
    }
  }
  return uni ? inter / uni : 0;
}

// 1. tur örneklem binaları ile 2. tur kör çizimler arasında eşleştirme + ortalama IoU + alan/bina oranları
export function computeRedrawAudit(firstPassBuildings, sampleIds, redrawBuildings) {
  const sampleSet = new Set(sampleIds);
  const targets = firstPassBuildings.filter(b => sampleSet.has(b.id));
  if (!targets.length) return { meanIoU: null, pairs: [], buildingFraction: 0, areaFraction: 0 };
  const used = new Set();
  const pairs = [];
  for (const t of targets) {
    let bestIdx = -1, bestIoU = 0;
    redrawBuildings.forEach((rb, idx) => {
      if (used.has(idx)) return;
      const score = pixelPolygonIoU(t.rings, rb.rings);
      if (score > bestIoU) { bestIoU = score; bestIdx = idx; }
    });
    if (bestIdx >= 0) used.add(bestIdx);
    pairs.push({ targetId: t.id, redrawId: bestIdx >= 0 ? redrawBuildings[bestIdx].id : null, iou: bestIoU });
  }
  const totalArea = firstPassBuildings.reduce((s, b) => s + buildingPixelArea(b.rings), 0);
  const sampleArea = targets.reduce((s, b) => s + buildingPixelArea(b.rings), 0);
  const meanIoU = pairs.reduce((s, p) => s + p.iou, 0) / pairs.length;
  return {
    meanIoU,
    pairs,
    buildingFraction: firstPassBuildings.length ? targets.length / firstPassBuildings.length : 0,
    areaFraction: totalArea > 0 ? sampleArea / totalArea : 0,
  };
}

export function referenceCollection(buildings, manifest, complete, review = {}) {
  const [width, height] = manifest.image_size;
  return {
    type: 'FeatureCollection',
    meta: {
      role: 'reference', annotation_method: 'manual_from_image',
      analysis_run_id: manifest.id, image_sha256: manifest.artifacts['image.png'].sha256,
      bounds: manifest.bounds, reference_complete: complete,
      dataset_role: review.dataset_role ?? 'unassigned',
      window_id: review.window_id ?? null,
      second_reviewer_fraction: Number(review.second_reviewer_fraction ?? 0),
      second_reviewer_area_fraction: Number(review.second_reviewer_area_fraction ?? 0),
      second_reviewer: review.second_reviewer ?? '',
      reviewed_at: review.reviewed_at || null,
      first_pass_locked_at: review.first_pass_locked_at || null,
      redraw_sample_ids: Array.isArray(review.redraw_sample_ids) ? review.redraw_sample_ids : [],
      redraw_mean_iou: review.redraw_mean_iou != null && Number.isFinite(Number(review.redraw_mean_iou)) ? Number(review.redraw_mean_iou) : null,
      redraw_elapsed_days: review.redraw_elapsed_days != null && Number.isFinite(Number(review.redraw_elapsed_days)) ? Number(review.redraw_elapsed_days) : null,
    },
    features: buildings.map(b => ({
      type: 'Feature', id: b.id,
      properties: { type: 'building', source: 'manual', review_status: 'reviewed' },
      geometry: {
        type: 'Polygon',
        coordinates: b.rings.map(ring => {
          const coords = ring.map(p => pixelToGeo(p, manifest.bounds, width, height));
          return [...coords, coords[0]];
        }),
      },
    })),
  };
}

export function referenceBuildings(collection, manifest) {
  const [width, height] = manifest.image_size;
  return collection.features.map(f => {
    if (f.geometry.type !== 'Polygon') throw new Error('Bu ekran yalnızca Polygon referansları düzenler; çok parçalı nesne için GeoJSON dosyasını kullanın.');
    return { id: f.id, rings: f.geometry.coordinates.map(ring => ring.slice(0, -1).map(p => geoToPixel(p, manifest.bounds, width, height))) };
  });
}
