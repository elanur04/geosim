// Küçük üçgen ağ kurucusu: araç, bina, bariyer ve ağaç geometrileri bununla üretilir. Saf JS (deck.gl'e bağlı değil).
// Köşe verisi: konum (m), normal, renk (0–1) ve uv. uv'nin anlamı katmana göre değişir (bkz. meshLayers.js).
export function meshBuilder() {
  const P = [], N = [], C = [], T = [];
  const vert = (p, n, c, uv) => { P.push(p[0], p[1], p[2]); N.push(n[0], n[1], n[2]); C.push(c[0], c[1], c[2]); T.push(uv[0], uv[1]); };
  const api = {
    get count() { return P.length / 3; },
    // normals / uvs: köşe başına ya da tek değer; normal verilmezse yüzeyden hesaplanır
    tri(a, b, c, color, uvs = [0, 0], normals = null) {
      const n = normals ?? faceNormal(a, b, c), many = Array.isArray(n[0]), muv = Array.isArray(uvs[0]);
      [a, b, c].forEach((p, i) => vert(p, many ? n[i] : n, color, muv ? uvs[i] : uvs));
    },
    quad(a, b, c, d, color, uvs = [0, 0], normals = null) {
      const n = normals ?? faceNormal(a, b, c), many = Array.isArray(n[0]), muv = Array.isArray(uvs[0]);
      const at = (p, i) => vert(p, many ? n[i] : n, color, muv ? uvs[i] : uvs);
      at(a, 0); at(b, 1); at(c, 2); at(a, 0); at(c, 2); at(d, 3);
    },
    // Eksenlere paralel kutu: [x0, x1] × [y0, y1] × [z0, z1]
    box(x0, x1, y0, y1, z0, z1, color, uv = [0, 0]) {
      const p = (x, y, z) => [x, y, z];
      api.quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1), color, uv);
      api.quad(p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), color, uv);
      api.quad(p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), color, uv);
      api.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), color, uv);
      api.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), color, uv);
    },
    // Hazır (ayrı üretilmiş) parçayı ekler
    raw(part) { for (const [to, from] of [[P, part.positions], [N, part.normals], [C, part.colors], [T, part.texCoords]]) for (let i = 0; i < from.length; i++) to.push(from[i]); },
    arrays: () => ({ positions: new Float32Array(P), normals: new Float32Array(N), colors: new Float32Array(C), texCoords: new Float32Array(T) }),
    mesh: () => toMesh(api.arrays()),
  };
  return api;
}

export function faceNormal(a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], len = Math.hypot(...n) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

// Deck.gl mesh biçimi
export const toMesh = ({ positions, normals, colors, texCoords }) => ({ attributes: {
  positions: { value: positions, size: 3 }, normals: { value: normals, size: 3 }, colors: { value: colors, size: 3 }, texCoords: { value: texCoords, size: 2 },
} });

// Parçaları (Float32Array kümeleri) tek ağda birleştirir
export function concatParts(parts) {
  const out = {};
  for (const [k, size] of [['positions', 3], ['normals', 3], ['colors', 3], ['texCoords', 2]]) {
    let n = 0;
    for (const p of parts) n += p[k].length;
    const a = new Float32Array(n); let o = 0;
    for (const p of parts) { a.set(p[k], o); o += p[k].length; }
    out[k] = a; out.size = size;
  }
  return toMesh(out);
}
