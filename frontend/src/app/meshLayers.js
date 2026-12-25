// 3B nesne katmanları (deck.gl SimpleMeshLayer üstüne): araç, bina ve sade nesneler. Malzemeyi parça gölgelendirici
// seçer: araçta boya / cam / lamba, binada pencere ve kiremit. Ayrıca güneş gölgesi kurulumu.
import { AmbientLight, DirectionalLight, LightingEffect } from '@deck.gl/core';
import { SimpleMeshLayer } from '@deck.gl/mesh-layers';
import { MAT } from './carMesh.js';

const VS = `#version 300 es
#define SHADER_NAME geosim-mesh-vs
in vec3 positions;
in vec3 normals;
in vec3 colors;
in vec2 texCoords;
in vec3 instancePositions;
in vec3 instancePositions64Low;
in vec4 instanceColors;
in vec4 instanceFlags;
in vec3 instanceModelMatrixCol0;
in vec3 instanceModelMatrixCol1;
in vec3 instanceModelMatrixCol2;
in vec3 instanceTranslation;
out vec2 vTexCoord;
out vec3 cameraPosition;
out vec3 normals_commonspace;
out vec4 position_commonspace;
out vec4 vColor;
out vec4 vInstance;
flat out vec4 vFlags;
void main(void) {
  geometry.worldPosition = instancePositions;
  geometry.uv = texCoords;
  geometry.pickingColor = picking_getPickingColorFromInstanceID();
  vTexCoord = texCoords;
  cameraPosition = project.cameraPosition;
  vColor = vec4(colors, 1.0);
  vInstance = instanceColors;
  vFlags = instanceFlags;
  mat3 m = mat3(instanceModelMatrixCol0, instanceModelMatrixCol1, instanceModelMatrixCol2);
  vec3 pos = (m * positions) * simpleMesh.sizeScale + instanceTranslation;
  if (simpleMesh.composeModelMatrix) {
    normals_commonspace = project_normal(m * normals);
    geometry.worldPosition += pos;
    gl_Position = project_position_to_clipspace(pos + instancePositions, instancePositions64Low, vec3(0.0), position_commonspace);
  } else {
    pos = project_size(pos);
    gl_Position = project_position_to_clipspace(instancePositions, instancePositions64Low, pos, position_commonspace);
    normals_commonspace = project_normal(m * normals);
  }
  geometry.position = position_commonspace;
  geometry.normal = normals_commonspace;
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  DECKGL_FILTER_COLOR(vInstance, geometry); // seçim (tıklama / üzerine gelme) kimliğini parçaya aktarır
}
`;

const FS_HEAD = `#version 300 es
precision highp float;
uniform sampler2D sampler;
in vec2 vTexCoord;
in vec3 cameraPosition;
in vec3 normals_commonspace;
in vec4 position_commonspace;
in vec4 vColor;
in vec4 vInstance;
flat in vec4 vFlags;
out vec4 fragColor;
vec3 lit(vec3 c, vec3 n) { return lighting_getLightColor(c, cameraPosition, position_commonspace.xyz, n); }
void finish(vec4 c) {
  // Gölge haritası ve seçim boyaması ışıktan SONRA uygulanır; önce uygulanırsa derinlik değeri ışıkla bozulur
  if (simpleMesh.hasTexture) c *= texture(sampler, vTexCoord); // üst sınıf dokuyu her durumda bağlar; kullanılmazsa uyarı basar
  DECKGL_FILTER_COLOR(c, geometry);
  fragColor = c;
}
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;

// vFlags: x fren, y dönüş sinyali (1 sol, 2 sağ; yanık olduğu anlarda), z gece (0–1)
const CAR_FS = `${FS_HEAD}
void main(void) {
  geometry.uv = vTexCoord;
  int mat = int(vTexCoord.x + 0.5);
  float night = vFlags.z, fade = vInstance.a * layer.opacity;
  if (mat == ${MAT.shadow}) {
    if (vTexCoord.y < 0.01) discard;
    fragColor = vec4(0.0, 0.0, 0.0, vTexCoord.y * fade); 
    if (fragColor.a < 0.02) discard;
    finish(fragColor); return;
  }
  if (mat == ${MAT.beam}) {
    float a = vTexCoord.y * night * fade;
    if (a < 0.01) discard;
    finish(vec4(vColor.rgb, a)); return;
  }
  vec3 n = normalize(normals_commonspace), v = normalize(cameraPosition - position_commonspace.xyz);
  if (dot(n, v) < 0.0) n = -n;
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  // Gökyüzü yansıması: yüzey yukarı baktıkça açık, yana baktıkça koyu ufuk
  vec3 r = reflect(-v, n);
  vec3 sky = mix(vec3(0.34, 0.37, 0.40), vec3(0.80, 0.88, 0.97), smoothstep(-0.1, 0.7, r.z)) * mix(1.0, 0.16, night);
  vec3 c;
  if (mat == ${MAT.paint}) {
    vec3 base = lit(vColor.rgb * vInstance.rgb, n);
    c = mix(base, sky, 0.07 + 0.45 * fres);
  } else if (mat == ${MAT.glass}) {
    c = mix(lit(vColor.rgb, n), sky, 0.22 + 0.6 * fres);
  } else if (mat == ${MAT.head}) {
    c = mix(lit(vColor.rgb, n), vec3(1.0, 0.97, 0.86), night);
  } else if (mat == ${MAT.tail}) {
    c = mix(lit(vColor.rgb, n), vec3(0.62, 0.03, 0.03), night * 0.8);
    c = mix(c, vec3(1.0, 0.10, 0.07), vFlags.x);
  } else if (mat == ${MAT.left} || mat == ${MAT.right}) {
    bool on = int(vFlags.y + 0.5) == (mat == ${MAT.left} ? 1 : 2);
    c = on ? vec3(1.0, 0.74, 0.04) : lit(vColor.rgb, n);
  } else {
    c = lit(vColor.rgb, n);
  }
  finish(vec4(c, fade));
}
`;

// vFlags: x gece (0–1), y yanan pencere payı
const CITY_FS = `${FS_HEAD}
float boxMask(vec2 p, vec2 lo, vec2 hi, vec2 w) {
  vec2 a = smoothstep(lo - w, lo + w, p) * (1.0 - smoothstep(hi - w, hi + w, p));
  return a.x * a.y;
}
void main(void) {
  geometry.uv = vTexCoord;
  vec3 n = normalize(normals_commonspace), v = normalize(cameraPosition - position_commonspace.xyz);
  float night = vFlags.x, u = vTexCoord.x, h = vTexCoord.y;
  vec3 wall = vColor.rgb;
  if (u >= 0.0) {
    vec2 cell = floor(vec2(u, h)), p = fract(vec2(u, h)), w = max(fwidth(vec2(u, h)), vec2(0.004));
    float far = smoothstep(0.25, 0.7, max(w.x, w.y)); // uzakta pencereler ortalama tona erir (titreşim olmaz)
    float ground = step(h, 1.0), rnd = hash21(cell + 0.5);
    vec2 lo = mix(vec2(0.24, 0.28), vec2(0.12, 0.05), ground), hi = mix(vec2(0.76, 0.80), vec2(0.88, 0.78), ground);
    float frame = boxMask(p, lo - 0.045, hi + 0.045, w), glass = boxMask(p, lo, hi, w);
    float mull = (1.0 - ground) * (1.0 - smoothstep(0.012, 0.012 + w.x, abs(p.x - 0.5)));
    glass *= 1.0 - mull;
    vec3 frameCol = mix(wall * 1.12 + 0.03, vec3(0.93), 0.5);
    // Kat hizasında ince silme ve pencere altı gölgesi
    float ledge = 1.0 - smoothstep(0.02, 0.02 + w.y, p.y);
    wall *= 1.0 - 0.16 * ledge - 0.10 * boxMask(p, vec2(lo.x - 0.04, lo.y - 0.10), vec2(hi.x + 0.04, lo.y - 0.045), w);
    wall *= 1.0 - 0.10 * ground;
    vec3 c = lit(mix(wall, frameCol, frame), n);
    // Cam: gökyüzünü yansıtır; bir kısmında perde
    float fres = pow(1.0 - abs(dot(n, v)), 3.0);
    vec3 pane = mix(vec3(0.10, 0.14, 0.18), vec3(0.50, 0.60, 0.70), 0.25 + 0.5 * fres + 0.25 * p.y) * mix(1.0, 0.22, night);
    if (rnd > 0.62) pane = mix(pane, vec3(0.78, 0.76, 0.70) * mix(1.0, 0.2, night), 0.55 * step(p.y, 0.9));
    float on = step(hash21(cell + 7.3), vFlags.y) * night;
    pane = mix(pane, mix(vec3(1.0, 0.78, 0.42), vec3(1.0, 0.90, 0.70), rnd), on);
    vec3 near = mix(c, pane, glass);
    vec3 avg = mix(lit(mix(wall, vec3(0.30, 0.35, 0.40), 0.26), n), vec3(1.0, 0.82, 0.5), 0.26 * night * vFlags.y);
    finish(vec4(mix(near, avg, far), layer.opacity)); return;
  }
  if (u <= -10.0) { // kiremit sıraları
    float along = -u, fw = fwidth(h) + fwidth(along);
    float rows = 0.5 + 0.5 * sin(h * 18.0), cols = 0.5 + 0.5 * sin(along * 24.0 + floor(h * 2.865) * 1.6);
    float k = mix(0.78 + 0.22 * rows * (0.6 + 0.4 * cols) + 0.08, 0.95, smoothstep(0.04, 0.22, fw));
    wall *= k * (0.92 + 0.16 * hash21(floor(vec2(along * 1.2, h * 1.6))) * (1.0 - smoothstep(0.1, 0.5, fw)));
  }
  finish(vec4(lit(wall, n), layer.opacity));
}
`;

// Sade nesneler: köşe rengi × örnek rengi. vFlags.x: kendi ışığı (0–1)
const PLAIN_FS = `${FS_HEAD}
void main(void) {
  geometry.uv = vTexCoord;
  vec3 n = normalize(normals_commonspace), base = vColor.rgb * vInstance.rgb;
  float glow = vTexCoord.x > 0.5 ? vFlags.x : vFlags.y;
  finish(vec4(mix(lit(base, n), base, glow), vInstance.a * layer.opacity));
}
`;

class FlagMeshLayer extends SimpleMeshLayer {
  getShaders() { return { ...super.getShaders(), vs: VS, fs: this.constructor.fragment }; }
  initializeState() {
    super.initializeState();
    this.getAttributeManager().addInstanced({ instanceFlags: { size: 4, type: 'float32', accessor: 'getFlags', defaultValue: [0, 0, 0, 0] } });
  }
}
FlagMeshLayer.layerName = 'FlagMeshLayer';
FlagMeshLayer.defaultProps = { getFlags: { type: 'accessor', value: [0, 0, 0, 0] } };

export class CarLayer extends FlagMeshLayer { static layerName = 'CarLayer'; static fragment = CAR_FS; }
export class CityLayer extends FlagMeshLayer { static layerName = 'CityLayer'; static fragment = CITY_FS; }
export class PlainMeshLayer extends FlagMeshLayer { static layerName = 'PlainMeshLayer'; static fragment = PLAIN_FS; }

export const CAR_MATERIAL = { ambient: 0.62, diffuse: 0.62, shininess: 60, specularColor: [130, 130, 130] };
export const CITY_MATERIAL = { ambient: 0.6, diffuse: 0.6, shininess: 6, specularColor: [18, 18, 18] };

// deck.gl'in gölge modülü iki yerde değiştirilir: (1) sabit eşik uzak kamerada metrelerce hata verip alçak binaların
// gölgesini siliyordu, (2) paketlenmiş derinlik değeri bulanık okununca kenarlar bozuluyordu. Burada eşik,
// yüzeyin güneşe göre eğiminden hesaplanır (düz çatıda çizgi çizgi gölge lekesi oluşmaz) ve tam piksel okuma + 3 × 3 yumuşatma kullanılır.
const SHADOW_WEIGHT = `float shadow_depthAt(sampler2D map, ivec2 p, ivec2 size) {
  return dot(texelFetch(map, clamp(p, ivec2(0), size - 1), 0), bitUnpackShift);
}
float shadow_getShadowWeight(vec3 position, sampler2D shadowMap) {
  ivec2 size = textureSize(shadowMap, 0);
  vec3 dx = dFdx(position), dy = dFdy(position);
  float det = dx.x * dy.y - dx.y * dy.x;
  vec2 slope = abs(det) < 1e-14 ? vec2(0.0) : abs(vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det);
  float bias = 0.00025 + min(dot(slope, 1.6 / vec2(size)), 0.004);
  if (size.x < 2 || any(lessThan(position.xy, vec2(0.0))) || any(greaterThan(position.xy, vec2(1.0)))) return 0.0;
  ivec2 c = ivec2(position.xy * vec2(size));
  float sum = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) sum += step(bias, position.z - shadow_depthAt(shadowMap, c + ivec2(i, j), size));
  return sum / 9.0;
}`;
const patched = new WeakMap();
function patchShadow(module) {
  if (module?.name !== 'shadow') return module;
  if (!patched.has(module)) {
    const start = module.fs.indexOf('float shadow_getShadowWeight'), end = module.fs.indexOf('vec4 shadow_filterShadowColor');
    patched.set(module, start < 0 || end < 0 ? module : { ...module, fs: module.fs.slice(0, start) + SHADOW_WEIGHT + '\n' + module.fs.slice(end) });
  }
  return patched.get(module);
}

// Yazı, tabela, fark boyası ve lamba ışığı gölgede kararmaz (okunabilirlik); shadowEnabled yalnız gölge düşürmeyi kapatır
const UNSHADED = /label|sign-|sign$|-pole|flow-paint|glow|lamp|marker/;

export class SunEffect extends LightingEffect {
  // Seçim çiziminde de gölge dokusu bağlanmalı: bağlanmazsa deck.gl o katmanı atlar, tıklama hiçbir nesneyi bulamaz.
  // Gölge haritası orada yeniden çizilmez; son karedeki kullanılır.
  useInPicking = true;
  preRender(opts) { if (!(opts.isPicking && this.shadowMatrices)) super.preRender(opts); }
  setup(context) {
    const { deck } = context;
    const proxy = { _addDefaultShaderModule: m => deck._addDefaultShaderModule(patchShadow(m)), _removeDefaultShaderModule: m => deck._removeDefaultShaderModule(patchShadow(m)) };
    super.setup({ ...context, deck: proxy });
    this.context = { ...context, deck: proxy };
  }
  setProps(props) {
    super.setProps(props);
    if (props.shadowAlpha != null) this.shadowColor = [0.03, 0.05, 0.10, props.shadowAlpha];
  }
  getShaderModuleProps(layer, other) {
    const props = super.getShaderModuleProps(layer, other);
    return UNSHADED.test(layer.id) ? { ...props, shadow: { ...props.shadow, shadowEnabled: false } } : props;
  }
  cleanup(context) { super.cleanup({ ...context, deck: this.context?.deck ?? context.deck }); }
}

// Işık değişince yeni etki verilir; deck.gl aynı kimlikteki etkinin yalnız ayarlarını günceller (gölgelendiriciler kalır)
export const createSunEffect = light => new SunEffect({
  ambient: new AmbientLight({ color: light.ambientColor, intensity: light.ambientIntensity }),
  sun: new DirectionalLight({ color: light.sunColor, intensity: light.sunIntensity, direction: light.direction, _shadow: true }),
  shadowAlpha: light.shadowAlpha,
});
