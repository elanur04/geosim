// Dijkstra: serbest akış kenar seyahat süresine (uzunluk / v0) göre en kısa süreli rota.
// Eşit maliyette sonuç deterministik kalsın diye düğüm indeksi ikinci sıralama ölçütüdür.

class MinHeap {
  constructor() { this.cost = []; this.node = []; }
  get size() { return this.node.length; }
  push(cost, node) {
    let i = this.node.length;
    this.cost.push(cost); this.node.push(node);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this._less(p, i)) break;
      this._swap(p, i); i = p;
    }
  }
  pop() {
    const topCost = this.cost[0], topNode = this.node[0];
    const lastCost = this.cost.pop(), lastNode = this.node.pop();
    if (this.node.length) {
      this.cost[0] = lastCost; this.node[0] = lastNode;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.node.length && !this._less(m, l)) m = l;
        if (r < this.node.length && !this._less(m, r)) m = r;
        if (m === i) break;
        this._swap(i, m); i = m;
      }
    }
    return [topCost, topNode];
  }
  _less(a, b) { return this.cost[a] < this.cost[b] || (this.cost[a] === this.cost[b] && this.node[a] <= this.node[b]); }
  _swap(a, b) {
    [this.cost[a], this.cost[b]] = [this.cost[b], this.cost[a]];
    [this.node[a], this.node[b]] = [this.node[b], this.node[a]];
  }
}

// Kaynaktan hedefe kenar indeks listesi ve toplam maliyet; ulaşılamıyorsa null.
// cost(ei) verilmezse maliyet serbest akış süresidir. Dinamik rotalamada güncel tahmini kenar süresi
// (× sürücüye özgü algı katsayısı) verilir.
export function shortestRoute(graph, source, target, cost = null) {
  if (source === target) return { edges: [], time: 0 };
  const n = graph.nodes.length;
  const dist = new Float64Array(n).fill(Infinity), prevEdge = new Int32Array(n).fill(-1);
  const heap = new MinHeap();
  dist[source] = 0; heap.push(0, source);
  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > dist[u]) continue;
    if (u === target) break;
    for (const ei of graph.out[u]) {
      const e = graph.edges[ei], nd = d + (cost ? cost(ei) : e.freeFlowTime);
      if (nd < dist[e.to]) { dist[e.to] = nd; prevEdge[e.to] = ei; heap.push(nd, e.to); }
    }
  }
  if (!Number.isFinite(dist[target])) return null;
  const edges = [];
  for (let v = target; v !== source;) { const ei = prevEdge[v]; edges.push(ei); v = graph.edges[ei].from; }
  edges.reverse();
  return { edges, time: dist[target] };
}

// Dönüş kurallarına uyan rota (kenar tabanlı Dijkstra): durum "son kullanılan kenar"dır, böylece kavşakta hangi
// yoldan gelindiğine göre izinli hareketler (turnRules.js) uygulanır. rules.penalty(a, b): 0, ek saniye ya da
// Infinity (yasak). fromEdge verilirse araç bu kenarın sonundadır; ilk hareket de kurala uymalıdır.
// Dönüş: { edges, time } (time ek cezaları içermez: serbest akış / verilen maliyet toplamı) ya da null.
export function shortestRouteByTurns(graph, source, target, rules, { cost = null, fromEdge = null } = {}) {
  if (source === target) return { edges: [], time: 0 };
  const m = graph.edges.length, w = cost ?? ((ei) => graph.edges[ei].freeFlowTime);
  const dist = new Float64Array(m).fill(Infinity), base = new Float64Array(m), prev = new Int32Array(m).fill(-1);
  const heap = new MinHeap();
  for (const ei of graph.out[source]) {
    const p = fromEdge == null ? 0 : rules.penalty(fromEdge, ei);
    if (!Number.isFinite(p)) continue;
    const c = w(ei);
    if (p + c < dist[ei]) { dist[ei] = p + c; base[ei] = c; heap.push(dist[ei], ei); }
  }
  let found = -1;
  while (heap.size) {
    const [d, e] = heap.pop();
    if (d > dist[e]) continue;
    const at = graph.edges[e].to;
    if (at === target) { found = e; break; }
    for (const ei of graph.out[at]) {
      const p = rules.penalty(e, ei);
      if (!Number.isFinite(p)) continue;
      const c = w(ei), nd = d + p + c;
      if (nd < dist[ei]) { dist[ei] = nd; base[ei] = base[e] + c; prev[ei] = e; heap.push(nd, ei); }
    }
  }
  if (found < 0) return null;
  const edges = [];
  for (let e = found; e >= 0; e = prev[e]) edges.push(e);
  edges.reverse();
  return { edges, time: base[found] };
}
