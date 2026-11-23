// Simülasyon değişmezleri: testlerde ortak kullanılır (dosya adı *.test.mjs değil, kendi başına koşmaz).
import assert from 'node:assert/strict';

// Adım adım değişmez denetimi; ilk ihlalde ayrıntılı hata
export function checkInvariants(sim, label) {
  const g = sim.graph, s = sim.stats;
  let n = 0;
  for (let ei = 0; ei < sim.queues.length; ei++) {
    const e = g.edges[ei], qs = sim.queues[ei];
    assert.equal(qs.length, Math.max(1, e.lanes | 0), `${label}: kenar ${ei} şerit sayısı`);
    for (let l = 0; l < qs.length; l++) {
      const q = qs[l];
      for (let k = 0; k < q.length; k++) {
        const v = q[k]; n++;
        const where = `${label} t=${sim.t.toFixed(1)} araç ${v.id} kenar ${ei} şerit ${l}`;
        assert.equal(v.lane, l, `${where}: veh.lane`);
        assert.equal(v.edge, ei, `${where}: veh.edge`);
        assert.equal(v.route[v.routeIdx], ei, `${where}: rota imleci`);
        assert.ok(Number.isFinite(v.pos) && Number.isFinite(v.v), `${where}: sayısal değil`);
        assert.ok(v.v >= 0 && v.v <= e.speed * 1.05 + 1e-9, `${where}: hız ${v.v}`);
        assert.ok(v.pos >= -1e-9 && v.pos <= e.length + 1e-6, `${where}: konum ${v.pos}/${e.length}`);
        if (k > 0) {
          assert.ok(q[k - 1].pos >= v.pos - 1e-9, `${where}: kuyruk sırası bozuk`);
          assert.ok(q[k - 1].pos - v.pos >= sim.idm.length - 0.5, `${where}: üst üste binme ${q[k - 1].pos - v.pos}`);
        }
        for (let i = 0; i + 1 < v.route.length; i++) {
          assert.equal(g.edges[v.route[i]].to, g.edges[v.route[i + 1]].from, `${where}: rota kopuk (${i})`);
        }
      }
    }
  }
  assert.equal(n, sim.vehicleCount, `${label}: araç sayısı`);
  assert.equal(s.entered, s.completedAll + n, `${label}: giren ≠ tamamlanan + ağdaki`);
  const ids = sim.vehicleIds(), { count } = sim.positions();
  assert.equal(ids.length, count, `${label}: çizim/kimlik uzunluğu`);
}
