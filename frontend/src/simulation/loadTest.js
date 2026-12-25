// Yük testi: aynı ağda araç geliş hızı adım adım artırılır; her yükte ortalama hız, gecikme, duran araç payı ve
// tamamlanma ölçülür. "Araç sayısı artınca trafik nasıl bozuluyor?" sorusunun eğrisi (temel diyagram benzeri).
import { Simulation } from './engine.js';

// araç/sn; 0,825 = orta yoğunluk (DENSITIES.medium)
export const LOAD_STEPS = Object.freeze([0.1, 0.25, 0.5, 0.825, 1.1, 1.4, 2, 2.8, 4]);

export function runLoadTest(graph, weights, { rates = LOAD_STEPS, seeds = [202601, 202602], warmup = 60, measure = 240, simOptions = {}, onPoint = null } = {}) {
  const points = [];
  for (const rate of rates) {
    const runs = seeds.map((seed) => new Simulation(graph, weights, { ...simOptions, rate, seed, warmup, measure }).run());
    const mean = (k) => { const v = runs.map((r) => r[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const point = { rate, vehPerHour: rate * 3600, meanSpeedKmh: mean('meanSpeedKmh'), meanDelayRatio: mean('meanDelayRatio'),
      meanTravelTimeS: mean('meanTravelTimeS'), stoppedShare: mean('stoppedShare'), completionRate: mean('completionRate'),
      inNetwork: mean('inNetworkAtEnd'), backlog: mean('backlogAtEnd'), gridlockRuns: runs.filter((r) => r.gridlock).length };
    point.state = trafficState(point, points[0] ?? point);
    points.push(point);
    onPoint?.(point, points.length, rates.length);
  }
  return points;
}

// Sade trafik durumu (varsayımsal eşikler): akıcı / yoğun / sıkışık / kilitlenme. Işık, dönüş ve park nedeniyle boş
// ağda bile gecikme 1'in üstündedir; bu yüzden hız ve gecikme en düşük yükteki değere (base) göre bağıl değerlendirilir.
export function trafficState(p, base = null) {
  // Tamamlanma da bağıl: büyük alanda boş yolda bile uzun yolculukların bir kısmı ölçüm süresinde bitmez
  const done = base?.completionRate && p.completionRate != null ? p.completionRate / base.completionRate : (p.completionRate ?? 1);
  if (p.gridlockRuns > 0 || done < 0.5) return { key: 'jam', label: 'Kilitlenme' };
  const speed = base?.meanSpeedKmh && p.meanSpeedKmh != null ? p.meanSpeedKmh / base.meanSpeedKmh : 1;
  const delay = base?.meanDelayRatio && p.meanDelayRatio != null ? p.meanDelayRatio / base.meanDelayRatio : (p.meanDelayRatio ?? 1);
  if (speed < 0.5 || delay > 1.8 || (p.stoppedShare ?? 0) > 0.45 || done < 0.8) return { key: 'congested', label: 'Sıkışık' };
  if (speed < 0.75 || delay > 1.3 || (p.stoppedShare ?? 0) > 0.25 || done < 0.92) return { key: 'dense', label: 'Yoğun' };
  return { key: 'free', label: 'Akıcı' };
}

// Ağın kaldırabildiği en yüksek yük: durumu "Sıkışık"a dönmeden önceki son nokta (araç/saat) ya da null
export function capacityEstimate(points) {
  let last = null;
  for (const p of points) { if (['congested', 'jam'].includes(p.state.key)) break; last = p; }
  return last ? last.vehPerHour : null;
}
