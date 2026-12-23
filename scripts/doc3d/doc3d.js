// doc3d.js — 시간표가 있는 음성에 맞춰, 변해 가는 한 장소를 그리는 엔진.
// 작품 파일은 createDoc(work)를 부른다. 화면은 오직 t의 함수다: renderAt(t)는 이전 호출을 기억하지 않는다.
//
// work = {
//   lines                음성 시간표 { duration, lines:[{ text, start, end, words }] }
//   cast                 { 이름: 인물 스펙 }
//   poses                { 이름: { dur, fn(p, t) } } 이 작품에서만 쓰는 몸짓. 인물 모듈의 동작과 같은 꼴
//   build(kit)           세트를 만들고 apply(state, { t, year, u })를 돌려준다
//   place(year)          이야기 시각 → 장소의 상태(숫자들)
//   looks                [{ year, sun, ... }] 이야기 시각별 빛과 색. 사이는 보간한다
//   cuts                 [{ line, at?, word?, story:[y0,y1], cam, follow?, acts?, tone?, ... }]  tone은 그 컷에서만 바꾸는 빛
//   titles               [{ line, word, hold, text }]
//   note                 { text, last: 초 }
// }
import * as THREE from 'three';
import { createCharacter, ACTIONS } from './toon-cast.js';
import fontMedium from './fonts/Pretendard-Medium.otf';
import fontBold from './fonts/Pretendard-Bold.otf';
import fontExtra from './fonts/Pretendard-ExtraBold.otf';

export const W = 1080, H = 1920, FPS = 30;
const SS = 2;                                                    // 장면은 두 배로 그려 줄인다
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const rng = (seed) => { let s = (seed * 40503 + 977) >>> 0; return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; let x = s; x ^= x >>> 16; x = Math.imul(x, 0x2c9277b5) >>> 0; x ^= x >>> 15; return (x >>> 0) / 4294967296; }; };
// [[x, 값], ...] 사이를 직선으로 잇는다
export const track = (x, k) => { if (x <= k[0][0]) return k[0][1]; for (let i = 1; i < k.length; i++) if (x <= k[i][0]) return lerp(k[i - 1][1], k[i][1], (x - k[i - 1][0]) / (k[i][0] - k[i - 1][0])); return k[k.length - 1][1]; };
const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

/* ───────────── 겉면 무늬 ─────────────
   꼭짓점마다 aSurf = (가로m, 세로m, 무늬 번호, 씨앗)을 준다. 무늬는 그림 파일 없이 셰이더가 그린다 */
export const PAT = { plain: 0, plank: 1, tin: 2, ashlar: 3, concrete: 4, brick: 5, road: 6, tile: 7, shop: 8, glass: 9, paving: 10, earth: 11, rubble: 12, cloth: 13, glow: 14, bark: 15, leaf: 16 };

const NOISE = /* glsl */`
float hs(vec2 p){ uvec2 q = uvec2(ivec2(floor(p)) + 65536); uint n = q.x * 2971215073u ^ (q.y * 1500450271u + 77u); n = (n ^ (n >> 15)) * 2860486313u; n ^= n >> 14; return float(n & 0xffffffu) / 16777215.0; }
float vn(vec2 p){ vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1, 0)), f.x), mix(hs(i + vec2(0, 1)), hs(i + vec2(1, 1)), f.x), f.y); }
float fb(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p + 11.3; a *= 0.5; } return s / 0.9375; }
`;
const SWAY = /* glsl */`
uniform float uTime; attribute vec4 aSurf;
vec3 sway(vec3 p, vec3 n){
  if (aSurf.z > 12.5 && aSurf.z < 13.5) { float k = smoothstep(0.0, 1.1, aSurf.y); return p + n * k * (0.11 * sin(uTime * 1.9 + aSurf.x * 2.4 + aSurf.w) + 0.05 * sin(uTime * 3.3 + aSurf.x * 5.0 + aSurf.y * 2.0 + aSurf.w * 3.0)); }
  if (aSurf.z > 15.5 && aSurf.z < 16.5) return p + 0.035 * vec3(sin(uTime * 1.4 + p.y * 0.8 + aSurf.w * 2.0), 0.4 * sin(uTime * 1.9 + p.x), cos(uTime * 1.1 + p.x * 0.7 + aSurf.w));
  return p;
}
`;
const PAINT = /* glsl */`
varying vec2 vS; flat varying vec2 vP; varying vec3 vW;
uniform float uWear, uPave;
${NOISE}
float ln(float x, float w){ float f = fwidth(x) + 1e-5, d = abs(fract(x + 0.5) - 0.5); return (1.0 - smoothstep(max(w - f * 0.6, 0.0), w + f * 0.6, d)) * min(1.0, 2.4 * w / f); }
float fine(vec2 p){ return 1.0 - smoothstep(0.25, 0.9, max(fwidth(p.x), fwidth(p.y))); }
vec2 cells(vec2 p){                                                // 조약돌: (틈까지의 거리, 칸 번호)
  vec2 b = floor(p), f = p - b; float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 g = vec2(i, j), c = g + 0.5 + 0.38 * (vec2(hs(b + g), hs(b + g + 37.0)) * 2.0 - 1.0) - f; float d = dot(c, c); if (d < d1) { d2 = d1; d1 = d; id = hs(b + g + 91.0); } else d2 = min(d2, d); }
  return vec2(sqrt(d2) - sqrt(d1), id);
}
vec3 stain(vec3 c, vec2 q, float sd, float wear){                  // 콘크리트의 나이: 물때 → 금 → 떨어져 나간 자리와 녹슨 철근
  float run = vn(vec2(q.x * 3.1 + sd * 7.0, q.y * 0.22)) * vn(vec2(q.x * 9.0, q.y * 0.5 + sd));
  c *= 1.0 - (0.10 + 0.75 * wear) * smoothstep(0.22, 0.62, run);
  if (wear > 0.01) {
    c = mix(c, c * vec3(0.80, 0.62, 0.46), wear * smoothstep(0.52, 0.72, fb(q * vec2(0.8, 0.35) + sd * 3.0)));
    vec2 w = q + 0.35 * vec2(vn(q * 2.3 + sd), vn(q * 2.3 + 40.0)); float k = cells(w * 0.55 + sd).x, m = smoothstep(0.50, 0.60, fb(q * 0.35 + sd * 5.0));
    c = mix(c, c * 0.22, wear * m * (1.0 - smoothstep(0.010, 0.022 + fwidth(k), k)));
    float s = fb(q * 0.62 + sd * 11.0 + 20.0), th = 0.70 - 0.07 * wear, in_ = smoothstep(0.25, 0.55, wear) * smoothstep(th, th + 0.008, s);
    vec3 hole = c * vec3(0.46, 0.40, 0.38) * (0.8 + 0.4 * vn(q * 14.0)); hole = mix(hole, vec3(0.30, 0.115, 0.045), 0.95 * max(ln(q.x / 0.24, 0.10), ln(q.y / 0.42, 0.05)));
    c = mix(c, hole, in_ * wear); c = mix(c, c * 1.35, smoothstep(0.25, 0.55, wear) * smoothstep(th - 0.018, th - 0.004, s) * (1.0 - in_));
  }
  return c;
}
vec3 paint(vec3 c){
  vec2 q = vS; float sd = vP.y; int p = int(vP.x + 0.5);
  if (p == 14) return c;
  if (p == 1) { float x = q.x / 0.17 + sd, id = floor(x), t = hs(vec2(id, sd * 31.0)); c *= 0.80 + 0.36 * t; c = mix(c, vec3(dot(c, vec3(0.33))) * vec3(1.0, 0.98, 0.95), 0.45 * hs(vec2(id, 5.0 + sd * 13.0)));
    c *= mix(1.0, 0.86 + 0.26 * vn(vec2(q.x * 46.0, q.y * 1.7 + id * 7.0)), fine(vec2(q.x * 46.0, 0.0))); c = mix(c, c * 0.30, max(ln(x, 0.045), 0.8 * ln(q.y / 1.9 + t, 0.006))); }
  else if (p == 2) { float x = q.x / 0.13; c *= mix(0.92, 0.76 + 0.34 * (0.5 + 0.5 * sin(x * 6.2832)), fine(vec2(x, 0.0))); c = mix(c, vec3(0.30, 0.135, 0.065) * (0.7 + 0.6 * vn(q * 5.0)), 0.78 * smoothstep(0.50, 0.64, fb(q * vec2(1.4, 0.8) + sd * 9.0))); c = mix(c, c * 0.45, max(ln(q.x / 0.83 + sd, 0.010), ln(q.y / 1.6 + sd, 0.009))); }
  else if (p == 3 || p == 5) { vec2 z = p == 3 ? vec2(0.86, 0.43) : vec2(0.24, 0.085); float r = floor(q.y / z.y), x = q.x / z.x + (p == 3 ? hs(vec2(r, 3.0 + sd)) : 0.5 * mod(r, 2.0)), id = hs(vec2(floor(x), r + sd * 17.0)), f = fine(vec2(x, q.y / z.y));
    c *= mix(1.0, 0.80 + 0.36 * id, f); c = mix(c, c * vec3(0.93, 1.0, 0.90), f * hs(vec2(floor(x), r + 50.0))); if (p == 3) { c *= 0.90 + 0.20 * vn(q * 7.0); c *= 1.0 + 0.13 * f * smoothstep(0.72, 0.9, fract(q.y / z.y)); }
    c = mix(c, p == 3 ? c * 0.40 : mix(c, vec3(0.46, 0.42, 0.37), 0.55), max(ln(q.y / z.y, p == 3 ? 0.035 : 0.07), ln(x, p == 3 ? 0.018 : 0.03))); }
  else if (p == 4) { c *= 0.92 + 0.14 * vn(q * 3.0 + sd * 9.0); c = mix(c, c * 0.72, 0.8 * max(ln(q.x / 1.8 + sd, 0.005), ln(q.y / 0.95, 0.009))); c = stain(c, q, sd, uWear); }
  else if (p == 6) {                                               // 길: 흙 → 아스팔트. q.x는 길 가운데에서 잰 거리
    vec3 e = c * (0.84 + 0.30 * fb(q * 0.9)) * (0.94 + 0.12 * vn(q * 6.0)); e = mix(e, e * 0.70, 0.7 * smoothstep(0.60, 0.72, fb(vec2(q.x * 1.7, q.y * 0.16) + 8.0)));
    vec3 a = vec3(0.098, 0.102, 0.120) * (0.86 + 0.24 * fb(q * 1.3) + 0.10 * vn(q * 30.0) * fine(q * 30.0)); a = mix(a, a * 0.72, smoothstep(0.66, 0.67, fb(q * 0.22 + 4.0)));
    a = mix(a, a * 0.4, uWear * (1.0 - smoothstep(0.01, 0.03, cells(q * 0.5 + 0.3 * vn(q * 2.0)).x)) * smoothstep(0.45, 0.6, fb(q * 0.3)));
    float on = 0.55 + 0.45 * smoothstep(0.30, 0.5, vn(q * 5.0)), x = abs(q.x);
    if (sd > 0.5) { a = mix(a, vec3(0.70, 0.40, 0.055), on * max(1.0 - smoothstep(0.05, 0.065 + fwidth(x), abs(x - 1.45)), 1.0 - smoothstep(0.05, 0.065 + fwidth(x), abs(x - 1.72)))); a = mix(a, vec3(0.72, 0.71, 0.66), on * (1.0 - smoothstep(0.07, 0.085 + fwidth(x), abs(x - 4.0))) * smoothstep(0.48, 0.5, abs(fract(q.y / 7.0) - 0.5) * 2.0)); }
    c = mix(sd > 0.5 ? stain(c * (0.92 + 0.14 * vn(q * 3.0)), q, sd, 0.0) : e, a, uPave); }
  else if (p == 7) { float x = q.x / 0.27, f = fine(vec2(x, 0.0)); c *= mix(0.9, 0.62 + 0.55 * pow(max(0.5 + 0.5 * cos(x * 6.2832), 0.0), 0.7), f); c *= 0.86 + 0.28 * hs(vec2(floor(x + 0.5), floor(q.y / 0.33) + sd * 9.0)); c = mix(c, c * 0.5, ln(q.y / 0.33, 0.06)); }
  else if (p == 8) {                                               // 상가 벽과 창
    c *= 0.93 + 0.12 * fb(q * 0.8 + sd * 5.0); c = stain(c, q, sd, 0.12 + 0.45 * uWear); vec2 g = vec2(q.x / 2.1, (q.y - 3.5) / 3.0), i = floor(g), f = fract(g); float h = hs(i + sd * 53.0);
    if (q.y > 3.5) { vec2 a = abs(f - vec2(0.5, 0.50)) - vec2(0.36, 0.27); float d = max(a.x * 2.1, a.y * 3.0), aa = fwidth(q.x) + fwidth(q.y);
      vec3 gl = mix(vec3(0.055, 0.085, 0.115), vec3(0.20, 0.27, 0.31), smoothstep(-0.1, 1.0, f.y + 0.5 * f.x - 0.4 + 0.3 * h)); gl = mix(gl, vec3(0.52, 0.46, 0.36), step(0.58, h) * step(f.y, 0.45 + 0.35 * h) * step(0.35, f.y) * 0.8);
      gl = mix(gl, vec3(0.42, 0.42, 0.40), max(1.0 - smoothstep(0.03, 0.03 + aa, abs(f.x - 0.5) * 2.1), 1.0 - smoothstep(0.025, 0.025 + aa, abs(f.y - 0.60) * 3.0)));
      c = mix(c, c * 0.55, 1.0 - smoothstep(0.09, 0.09 + aa, d)); c = mix(c, gl, 1.0 - smoothstep(0.0, aa, d)); c = mix(c, c * 0.60, smoothstep(0.80, 0.82, f.y) * (1.0 - smoothstep(0.86, 0.88, f.y)) * 0.5); } }
  else if (p == 9) { vec2 g = vec2(q.x / 1.5, q.y / 3.6), i = floor(g), f = fract(g); float h = hs(i + sd * 29.0), fi = fine(g * 1.5); vec3 gl = c * (0.62 + 0.42 * h * fi) * mix(0.72, 1.45, smoothstep(0.0, 60.0, q.y)); gl += vec3(0.20, 0.24, 0.27) * smoothstep(0.52, 0.60, vn(vec2(q.x * 0.10 + q.y * 0.045 + sd * 9.0, q.y * 0.03)));
    c = mix(gl, c * 0.60 + 0.14, (1.0 - smoothstep(0.20, 0.22, f.y)) * 0.8); c = mix(c, c * 0.5 + 0.22, 0.8 * max(ln(g.x, 0.035), ln(g.y, 0.012))); }
  else if (p == 10) { vec3 e = c * (0.84 + 0.30 * fb(q * 0.9)) * (0.94 + 0.12 * vn(q * 6.0)); vec2 g = vec2(q.x / 0.6 + 0.5 * mod(floor(q.y / 0.6), 2.0), q.y / 0.6); vec3 a = vec3(0.47, 0.445, 0.405) * (0.86 + 0.24 * hs(floor(g)) * fine(g)) * (0.92 + 0.14 * fb(q)); a = mix(a, a * 0.52, max(ln(g.x, 0.018), ln(g.y, 0.018))); c = mix(e, a, uPave); }
  else if (p == 11) { c *= 0.76 + 0.46 * fb(q * 0.7 + sd); vec2 k = cells(q * 5.5); c = mix(c, c * (0.62 + 0.75 * k.y), step(0.80, k.y) * smoothstep(0.16, 0.24, k.x)); c = mix(c, vec3(0.20, 0.235, 0.085) * (0.7 + 0.6 * vn(q * 9.0)), 0.8 * smoothstep(0.54, 0.62, fb(q * 0.45 + 31.0))); }
  else if (p == 12) { vec2 k = cells(q * vec2(1.7, 2.2) + sd); c *= 0.70 + 0.50 * k.y; c *= 0.88 + 0.24 * vn(q * 8.0); c = mix(c * 0.26, c, smoothstep(0.03, 0.12, k.x)); }
  else if (p == 13) { c *= 0.90 + 0.14 * sin(q.x * 9.0 + 2.0 * sin(q.x * 3.1 + sd) + sd); }
  else if (p == 15) { c *= 0.62 + 0.62 * vn(vec2(q.x * 13.0, q.y * 1.5)); c = mix(c, c * 0.4, smoothstep(0.62, 0.72, vn(vec2(q.x * 7.0 + 3.0, q.y * 0.9)))); }
  if (p == 16) { c *= 0.74 + 0.56 * fract(sd * 7.31); c = mix(c, c * vec3(1.20, 1.04, 0.62), smoothstep(0.6, 1.0, fract(sd * 3.17))); return c; }
  // 붓 자국: 넓은 얼룩은 밝기를, 더 넓은 얼룩은 온도를 조금 흔든다
  vec2 b = vec2(vW.x + vW.z * 0.73, vW.y * 1.2 + vW.z * 0.41); float n = fb(b * 0.55), m = vn(b * 0.17 + 9.0);
  c *= 0.90 + 0.20 * n; return c * mix(vec3(0.965, 0.99, 1.045), vec3(1.045, 1.0, 0.95), m);
}
`;
// 인물과 같은 두 단계 그늘. 드리운 그림자도 같은 색으로 떨어진다
const LIGHT = /* glsl */`
varying vec3 vViewPosition; struct ToonMaterial { vec3 diffuseColor; }; float gLit = 0.0;
void RE_Direct_Toon(const in IncidentLight L, const in vec3 gp, const in vec3 gn, const in vec3 gv, const in vec3 gc, const in ToonMaterial m, inout ReflectedLight r){
  vec3 sun = directionalLights[0].color; float s = L.color.g / max(sun.g, 1e-4), d = dot(gn, L.direction), w = max(fwidth(d) * 0.8, 0.02); int p = int(vP.x + 0.5);
  float a = p == 16 ? smoothstep(-0.05, 0.30, d + 0.5 * (fract(vP.y * 5.7) - 0.5)) * s : smoothstep(0.05 - w, 0.05 + w, d) * s; gLit = max(gLit, a);
  vec3 sh = p == 16 ? vec3(0.42, 0.56, 0.60) : vec3(0.60, 0.585, 0.70) * mix(0.84, 1.0, smoothstep(-0.55, -0.45, d));
  r.directDiffuse += mix(sh, vec3(1.0), a) * sun * BRDF_Lambert(m.diffuseColor);
}
void RE_IndirectDiffuse_Toon(const in vec3 e, const in vec3 gp, const in vec3 gn, const in vec3 gv, const in vec3 gc, const in ToonMaterial m, inout ReflectedLight r){ r.indirectDiffuse += e * BRDF_Lambert(m.diffuseColor); }
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;

const shared = { uTime: { value: 0 }, uWear: { value: 0 }, uPave: { value: 0 } };
function paintMaterial({ side = THREE.FrontSide, map = null, water = null } = {}) {
  const m = new THREE.MeshToonMaterial({ vertexColors: true, side, map, shadowSide: side });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared, water || {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${SWAY}\nvarying vec2 vS; flat varying vec2 vP; varying vec3 vW;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = sway(position, normal); vS = aSurf.xy; vP = aSurf.zw; vW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${PAINT}\n${water ? WATER : ''}`)
      .replace('#include <lights_toon_pars_fragment>', LIGHT)
      .replace('#include <color_fragment>', `#include <color_fragment>\n diffuseColor.rgb = ${water ? 'waterBase(diffuseColor.rgb)' : 'paint(diffuseColor.rgb)'};`)
      .replace('#include <opaque_fragment>', `${water ? 'outgoingLight = waterTop(outgoingLight, gLit);' : 'if (vP.x > 13.5 && vP.x < 14.5) outgoingLight = diffuseColor.rgb * 1.6;'}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'paint' + (water ? 'W' : '') + (map ? 'M' : '');
  return m;
}
const WATER = /* glsl */`
uniform float uTime; uniform sampler2D uRefl; uniform vec3 uHaze, uGlint; uniform float uMirror, uFlow, uShore; uniform vec2 uRes;
vec2 flowP(){ return vec2(vW.x, vW.z - uFlow * uTime); }
vec3 waterBase(vec3 c){ vec2 p = flowP(); float n = fb(p * vec2(0.9, 0.30)); c *= 0.80 + 0.36 * n; float a = abs(2.0 * vn(p * vec2(1.5, 2.6) + 0.9 * fb(p * 1.3)) - 1.0), b = abs(2.0 * vn(p * vec2(2.7, 4.6) + 7.0 + 0.8 * fb(p * 2.1 + 3.0)) - 1.0); return c * (1.0 + (uShore > 0.5 ? 1.0 : 0.3) * (0.55 * smoothstep(0.16, 0.0, a) + 0.35 * smoothstep(0.14, 0.0, b))); }   // 바닥에 어른거리는 물결 그물
vec3 waterTop(vec3 c, float lit){
  vec2 p = flowP(); float far = length(cameraPosition - vW), k = 1.0 / (1.0 + far * 0.10);
  vec2 d = 0.45 * vec2(vn(p * vec2(1.6, 3.4)) - 0.5, vn(p * vec2(1.3, 3.0) + 17.0) - 0.5) + 0.55 * vec2(vn(p * vec2(3.6, 9.0)) - 0.5, vn(p * vec2(3.0, 8.0) + 5.0) - 0.5);
  vec2 uv = gl_FragCoord.xy / uRes; uv = vec2(uv.x + d.x * 0.030 * k, 1.0 - uv.y + d.y * 0.085 * k);
  vec3 r = vec3(0.0); for (int i = 0; i < 7; i++) r += texture2D(uRefl, clamp(uv + vec2(0.0, (float(i) - 3.0) * 0.010 * (0.4 + k)), 0.002, 0.998)).rgb / 7.0; r = mix(r, uHaze, 0.14); vec3 v = normalize(cameraPosition - vW); float f = 0.10 + 0.90 * pow(1.0 - clamp(v.y, 0.0, 1.0), 2.2);
  c = mix(c, r, clamp(f * uMirror, 0.0, 0.92));
  float e = uShore - abs(vS.x) + 0.35 * (vn(vec2(vS.x, p.y) * vec2(2.0, 1.1)) - 0.5); c = mix(c, uHaze * 0.55 + c * 0.5, 0.75 * (1.0 - smoothstep(0.05, 0.10 + fwidth(e), abs(e - 0.22))) * step(0.5, uShore));
  float g = vn(p * vec2(3.4, 15.0) + uTime * 0.5) * vn(p * vec2(2.2, 11.0) - vec2(uTime * 0.7, 3.0)); return c + uGlint * lit * smoothstep(0.62, 0.68, g) * (0.35 + 0.65 * k);
}
`;

/* ───────────── 모형 만들기 ───────────── */
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _n3 = new THREE.Matrix3();
export class Model {
  constructor() { this.p = []; this.n = []; this.c = []; this.s = []; this.ix = []; this.autoSeed = 1; }
  // 꼭짓점 목록 [[x,y,z, nx,ny,nz, u,v, 밝기?]...]을 옮겨 붙인다
  put(vs, tris, at, o) {
    _m.compose(V3(at), _q.setFromEuler(_e.set(...(o.rot || [0, 0, 0]), 'YXZ')), new THREE.Vector3(1, 1, 1)); _n3.setFromMatrix4(_m);
    const c = new THREE.Color(o.color || '#ffffff'), base = this.p.length / 3, seed = o.seed ?? (this.autoSeed = (this.autoSeed * 0.618 + 0.137) % 1), a = new THREE.Vector3();
    for (const v of vs) {
      a.set(v[0], v[1], v[2]).applyMatrix4(_m); this.p.push(a.x, a.y, a.z); a.set(v[3], v[4], v[5]).applyMatrix3(_n3).normalize(); this.n.push(a.x, a.y, a.z);
      const k = v[8] ?? 1; this.c.push(c.r * k, c.g * k, c.b * k); this.s.push(v[6], v[7], PAT[o.pat || 'plain'], seed);
    }
    for (const t of tris) this.ix.push(base + t);
    return this;
  }
  // 상자. at은 바닥 가운데. taper=[윗면 가로비, 세로비], fade=아래쪽 밝기, faces로 면마다 무늬·색을 바꾼다
  box([w, h, d], at, o = {}) {
    const x = w / 2, z = d / 2, [tx, tz] = o.taper || [1, 1], f = o.fade ?? 1, c = o.center ? -h / 2 : 0;
    const F = { front: [[-x, z], [x, z], w], back: [[x, -z], [-x, -z], w], right: [[x, z], [x, -z], d], left: [[-x, -z], [-x, z], d] };
    for (const k in F) {
      const [a, b, L] = F[k], P = [[a[0], c, a[1]], [b[0], c, b[1]], [b[0] * tx, c + h, b[1] * tz], [a[0] * tx, c + h, a[1] * tz]], u = V3(P[1]).sub(V3(P[0])), v = V3(P[3]).sub(V3(P[0])), n = u.cross(v).normalize();
      this.put(P.map((p, i) => [...p, n.x, n.y, n.z, (i === 1 || i === 2 ? 1 : 0) * L - L / 2, i > 1 ? h : 0, i > 1 ? 1 : f]), [0, 1, 2, 0, 2, 3], at, { ...o, ...((o.faces || {})[k] || (o.faces || {}).side) });
    }
    for (const s of [1, -1]) { const X = s > 0 ? x * tx : x, Z = s > 0 ? z * tz : z, y = s > 0 ? c + h : c; this.put([[-X, y, s * Z], [X, y, s * Z], [X, y, -s * Z], [-X, y, -s * Z]].map((p) => [...p, 0, s, 0, p[0] + (o.uv0 ? o.uv0[0] : 0), p[2] + (o.uv0 ? o.uv0[1] : 0), s > 0 ? 1 : f]), [0, 1, 2, 0, 2, 3], at, { ...o, ...((o.faces || {})[s > 0 ? 'top' : 'bottom']) }); }
    return this;
  }
  // 회전체. prof=[[반지름, 높이]...] 아래에서 위로
  lathe(prof, at, o = {}) {
    const S = o.seg || 12, vs = [], tr = []; let v = 0;
    prof.forEach(([r, y], i) => {
      const a = prof[Math.max(0, i - 1)], b = prof[Math.min(prof.length - 1, i + 1)], nx = b[1] - a[1], ny = a[0] - b[0]; if (i) v += Math.hypot(r - prof[i - 1][0], y - prof[i - 1][1]);
      for (let j = 0; j <= S; j++) { const t = j / S * Math.PI * 2; vs.push([r * Math.cos(t), y, r * Math.sin(t), nx * Math.cos(t), ny, nx * Math.sin(t), t * Math.max(r, 0.05), v]); }
      if (i) for (let j = 0; j < S; j++) { const p = (i - 1) * (S + 1) + j, q = p + S + 1; tr.push(p, q, p + 1, p + 1, q, q + 1); }
    });
    return this.put(vs, tr, at, o);
  }
  cyl(r0, r1, h, at, o = {}) { this.lathe([[r0, 0], [r1, h]], at, o); for (const s of [1, -1]) { const S = o.seg || 12, r = s > 0 ? r1 : r0, vs = [[0, s > 0 ? h : 0, 0, 0, s, 0, 0, 0]], tr = []; for (let j = 0; j <= S; j++) { const t = j / S * Math.PI * 2; vs.push([r * Math.cos(t), s > 0 ? h : 0, r * Math.sin(t), 0, s, 0, r * Math.cos(t), r * Math.sin(t)]); if (j) tr.push(0, ...(s > 0 ? [j + 1, j] : [j, j + 1])); } this.put(vs, tr, at, o); } return this; }
  ball(r, at, o = {}) { const N = o.rows || 7, k = o.squash || 1; return this.lathe(Array.from({ length: N + 1 }, (_, i) => { const a = -Math.PI / 2 + Math.PI * i / N; return [Math.max(1e-4, r * Math.cos(a)), r * k * Math.sin(a)]; }), at, { seg: 10, ...o }); }
  // 점들을 잇는 굵기 있는 줄(기둥·가지·전깃줄)
  tube(pts, radii, o = {}) {
    const S = o.seg || 7, vs = [], tr = [], rm = Math.max(0.03, Array.isArray(radii) ? radii[0] : radii); let v = 0; const P = pts.map(V3), u = new THREE.Vector3(), w = new THREE.Vector3(), T = new THREE.Vector3(), ref = new THREE.Vector3(0.31, 0.12, 0.94);
    P.forEach((p, i) => {
      T.subVectors(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)]).normalize(); u.crossVectors(T, Math.abs(T.dot(ref)) > 0.9 ? new THREE.Vector3(1, 0, 0) : ref).normalize(); w.crossVectors(T, u); if (i) v += p.distanceTo(P[i - 1]); const r = Array.isArray(radii) ? radii[i] : radii;
      for (let j = 0; j <= S; j++) { const a = j / S * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), n = [u.x * c + w.x * s, u.y * c + w.y * s, u.z * c + w.z * s]; vs.push([p.x + n[0] * r, p.y + n[1] * r, p.z + n[2] * r, ...n, a * rm, v]); }
      if (i) for (let j = 0; j < S; j++) { const a = (i - 1) * (S + 1) + j, b = a + S + 1; tr.push(a, a + 1, b, a + 1, b + 1, b); }
    });
    for (const [i, s] of [[0, -1], [P.length - 1, 1]]) { const r = Array.isArray(radii) ? radii[i] : radii; if (r < 0.02) continue; const b = i * (S + 1), n = P[i].clone().sub(P[i ? i - 1 : 1]).normalize(), k = vs.length; vs.push([P[i].x, P[i].y, P[i].z, n.x, n.y, n.z, 0, v]); for (let j = 0; j < S; j++) tr.push(k, ...(s > 0 ? [b + j, b + j + 1] : [b + j + 1, b + j])); }
    return this.put(vs, tr, [0, 0, 0], o);
  }
  // 옆모습(시계 반대 방향 [x,y] 목록)을 z로 밀어낸다. pinch=[y0, k]면 y0 위로 갈수록 좁아진다
  prism(shape, depth, at, o = {}) {
    const [y0, pk] = o.pinch || [0, 0], zz = (y) => depth / 2 * (1 - pk * Math.max(0, y - y0));
    const P = shape.map((p) => new THREE.Vector2(p[0], p[1])); if (THREE.ShapeUtils.area(P) < 0) P.reverse(); const T = THREE.ShapeUtils.triangulateShape(P, []); let L = 0;
    P.forEach((a, i) => { const b = P[(i + 1) % P.length], l = a.distanceTo(b), n = [(b.y - a.y) / l, -(b.x - a.x) / l, 0]; this.put([[a, 1, L], [b, 1, L + l], [b, -1, L + l], [a, -1, L]].map(([p, s, v]) => [p.x, p.y, s * zz(p.y), ...n, s * zz(p.y), v]), [0, 2, 1, 0, 3, 2], at, o); L += l; });
    for (const s of [1, -1]) this.put(P.map((p) => [p.x, p.y, s * zz(p.y), 0, 0, s, p.x, p.y]), T.flatMap((t) => (s > 0 ? t : [t[0], t[2], t[1]])), at, { ...o, ...(o.ends || {}) });
    return this;
  }
  // 굽은 면. fn(i, j) → [x,y,z]. 법선은 이웃 점에서 구한다
  sheet(rows, cols, fn, at, o = {}) {
    const P = [], vs = [], tr = [], a = new THREE.Vector3(), b = new THREE.Vector3(); for (let i = 0; i < rows; i++) P.push(Array.from({ length: cols }, (_, j) => fn(i, j)));
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const c = (q) => Math.min(rows - 1, Math.max(0, q)), d = (q) => Math.min(cols - 1, Math.max(0, q)); a.copy(V3(P[c(i + 1)][j])).sub(V3(P[c(i - 1)][j])); b.copy(V3(P[i][d(j + 1)])).sub(V3(P[i][d(j - 1)])); a.cross(b).normalize(); if (o.flip) a.negate(); const p = P[i][j]; vs.push([...p, a.x, a.y, a.z, ...(o.uv ? o.uv(p) : [p[0], p[2]])]); if (i && j) { const q = (i - 1) * cols + j - 1, r = q + cols; tr.push(...(o.flip ? [q, q + 1, r, q + 1, r + 1, r] : [q, r, q + 1, q + 1, r, r + 1])); } }
    return this.put(vs, tr, at, o);
  }
  // 천 한 장. at은 윗변 가운데
  cloth(w, h, at, o = {}) { const nx = 6, ny = 6, vs = [], tr = []; for (let i = 0; i <= ny; i++) for (let j = 0; j <= nx; j++) { const x = (j / nx - 0.5) * w; vs.push([x, -h * i / ny - 0.05 * Math.cos(x / w * Math.PI) * (1 - i / ny), 0, 0, 0, 1, x, h * i / ny]); if (i && j) { const a = (i - 1) * (nx + 1) + j - 1, b = a + nx + 1; tr.push(a, b, a + 1, a + 1, b, b + 1); } } return this.put(vs, tr, at, { ...o, pat: 'cloth' }); }
  // 잎 무더기. 법선은 덩어리 중심에서 뻗게 해 큰 덩어리로 그늘진다
  leaves(c, r, count, rand, o = {}) {
    const sz = o.size || 0.2, sq = o.squash || 0.8;
    for (let i = 0; i < count; i++) {
      const y = rand() * 2 - 1, a = rand() * 6.2832, q = Math.sqrt(1 - y * y), n = [q * Math.cos(a), y, q * Math.sin(a)], k = r * (0.72 + 0.34 * rand()), P = [c[0] + n[0] * k, c[1] + n[1] * k * sq, c[2] + n[2] * k], N = V3(n).add(new THREE.Vector3(0, 0.25, 0)).normalize(), s = sz * (0.7 + 0.7 * rand());
      const R = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(), u = R.clone().addScaledVector(V3(n), 0).cross(V3(n)).normalize().lerp(R, 0.35).multiplyScalar(s), v = u.clone().cross(V3(n)).normalize().multiplyScalar(s * 0.55);
      const p = V3(P), A = p.clone().add(u), B = p.clone().add(v).addScaledVector(V3(n), 0.15 * s), C = p.clone().sub(u), D = p.clone().sub(v); this.put([A, B, C, D].map((w) => [w.x, w.y, w.z, N.x, N.y, N.z, 0, 0]), [0, 1, 2, 0, 2, 3], [0, 0, 0], { color: o.color, pat: 'leaf', seed: rand() });
    }
    return this;
  }
  // 풀잎 포기
  blades(at, h, count, spread, rand, o = {}) { for (let i = 0; i < count; i++) { const a = rand() * 6.2832, r = spread * Math.sqrt(rand()), x = at[0] + r * Math.cos(a), z = at[2] + r * Math.sin(a), k = h * (0.55 + 0.6 * rand()), b = rand() * 6.2832, l = k * 0.35 * rand(), w = 0.018 + 0.02 * k, X = Math.cos(b), Z = Math.sin(b); this.put([[x - Z * w, at[1], z + X * w], [x + Z * w, at[1], z - X * w], [x + X * l * 0.4, at[1] + k * 0.65, z + Z * l * 0.4], [x + X * l, at[1] + k, z + Z * l]].map((p) => [...p, X * 0.3, 1, Z * 0.3, 0, 0]), [0, 1, 2, 2, 1, 3], [0, 0, 0], { color: o.color, pat: 'leaf', seed: rand() }); } return this; }
  geometry() { if (this.p.some(Number.isNaN)) throw new Error('모형 좌표에 NaN'); const g = new THREE.BufferGeometry(), F = (a, k) => new THREE.Float32BufferAttribute(a, k); g.setAttribute('position', F(this.p, 3)); g.setAttribute('normal', F(this.n, 3)); g.setAttribute('color', F(this.c, 3)); g.setAttribute('aSurf', F(this.s, 4)); g.setIndex(this.ix); return g; }
  // kind: solid(기본) | thin(양면, 얇은 것) | leaf(양면, 윤곽선 없음)
  mesh(kind = 'solid') { const m = new THREE.Mesh(this.geometry(), kind === 'solid' ? MAT.solid : MAT.thin); m.castShadow = m.receiveShadow = true; m.userData.kind = kind; return m; }
}
const MAT = { solid: paintMaterial(), thin: paintMaterial({ side: THREE.DoubleSide }) };

/* ───────────── 하늘 ───────────── */
const SKY_F = /* glsl */`
varying vec3 vD; uniform vec3 uTop, uHor, uSunDir, uSunCol, uCloud, uRidge; uniform float uCover, uTime;
${NOISE}
float ridge(float a, float s, float h){ return h * (0.35 + 0.65 * fb(vec2(a * s + 3.0, 7.0))) ; }
void main(){
  vec3 d = normalize(vD); float y = max(d.y, 0.0); vec3 c = mix(uHor, uTop, pow(smoothstep(0.0, 0.75, y), 0.62)); float sd = max(dot(d, uSunDir), 0.0);
  c += uSunCol * (0.30 * pow(sd, 6.0) + 0.55 * pow(sd, 60.0));
  vec2 p = d.xz / (d.y + 0.16) * 1.15 + vec2(uTime * 0.004, 0.0); float n = fb(p * 1.5) * 0.75 + 0.25 * fb(p * 5.0), l = fb((p + uSunDir.xz * 0.16) * 1.5) * 0.75 + 0.25 * fb((p + uSunDir.xz * 0.05) * 5.0), th = 0.72 - 0.42 * uCover, m = smoothstep(th, th + 0.045, n) * smoothstep(0.02, 0.16, d.y);
  float base = smoothstep(0.10, 0.0, d.y); vec3 cl = mix(uCloud * mix(uHor, vec3(0.62, 0.64, 0.74), 0.5), uCloud, smoothstep(-0.02, 0.07, n - l + 0.02)); c = mix(c, cl, m * 0.92);
  // 산줄기: 모든 시대에 같은 모양으로 남는 지형
  float a = atan(d.x, -d.z), t = d.y; float pk = 0.150 * exp(-pow((a - 0.055) / 0.075, 2.0)) + 0.105 * exp(-pow((a + 0.085) / 0.060, 2.0)) + 0.05 * exp(-pow((a - 0.30) / 0.16, 2.0)) + 0.05 * exp(-pow((a + 0.36) / 0.14, 2.0));
  float r1 = 0.012 + pk * (0.90 + 0.22 * fb(vec2(a * 34.0, 2.0))) + ridge(a, 6.0, 0.03), r2 = 0.004 + ridge(a, 4.0, 0.075); float aa = fwidth(t) + 1e-5;
  float face = smoothstep(0.48, 0.52, fb(vec2(a * 46.0 + t * 30.0, t * 26.0)));
  c = mix(c, mix(uRidge, uHor, 0.46 - 0.12 * face + 0.40 * base), smoothstep(aa, -aa, t - r1)); c = mix(c, mix(uRidge * 0.86, uHor, 0.36 + 0.5 * base), smoothstep(aa, -aa, t - r2));
  gl_FragColor = vec4(c, 1.0);
}`;

/* ───────────── 뒤처리 ───────────── */
const FS = (body) => ({ vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: `varying vec2 v;\n${body}` });
const AO_F = /* glsl */`
uniform sampler2D tPre; uniform vec2 uTan; uniform vec2 uPx; ${NOISE}
vec3 pos(vec2 q){ float z = texture2D(tPre, q).w; return vec3((q * 2.0 - 1.0) * uTan * z, -z); }
void main(){ vec4 g = texture2D(tPre, v); if (g.w <= 0.0) { gl_FragColor = vec4(1.0); return; } vec3 P = pos(v), N = vec3(g.xy, sqrt(max(0.0, 1.0 - dot(g.xy, g.xy)))); float R = 0.85, o = 0.0, h = hs(gl_FragCoord.xy) * 6.2832; vec2 rad = min(vec2(0.13), R / (uTan * g.w) * 0.5);
  for (int i = 0; i < 14; i++) { float a = h + float(i) * 2.39996, r = sqrt((float(i) + 0.6) / 14.0); vec2 q = v + vec2(cos(a), sin(a)) * r * rad; float z = texture2D(tPre, q).w; if (z <= 0.0) continue; vec3 d = pos(q) - P; float l = length(d); o += max(0.0, dot(N, d) / (l + 1e-4) - 0.10) * smoothstep(R * 1.4, R * 0.3, l); }
  gl_FragColor = vec4(vec3(clamp(1.0 - o / 14.0 * 2.1, 0.0, 1.0)), 1.0); }`;
const COMP_F = /* glsl */`
uniform sampler2D tCol, tPre, tAO, tDep; uniform vec2 uPx, uTan, uAoPx; uniform float uNear, uFar, uDens, uStart, uLineK; uniform vec3 uFog, uFogSun, uSunDir; uniform mat4 uCamW;
float dep(vec2 q){ float z = texture2D(tDep, q).x; return uNear * uFar / (uFar - z * (uFar - uNear)); }
void main(){
  vec4 g = texture2D(tPre, v); vec3 c = texture2D(tCol, v).rgb; float raw = texture2D(tDep, v).x, D = dep(v);
  if (raw < 0.99999) {
    float ao = 0.0, w = 0.0; for (int j = -2; j < 2; j++) for (int i = -2; i < 2; i++) { vec2 q = v + (vec2(i, j) + 0.5) * uAoPx; float z = texture2D(tPre, q).w, k = z > 0.0 && abs(z - D) < 0.05 * D + 0.1 ? 1.0 : 0.02; ao += k * texture2D(tAO, q).r; w += k; } ao /= w;
    c *= mix(vec3(0.40, 0.34, 0.44), vec3(1.0), ao);
    if (g.z > 0.5 && abs(g.w - D) < 0.04 * D + 0.05) {             // 세트의 먹선: 인물 외곽선과 같은 굵기·색
      float e = 0.0, o = 1.45, i0 = 1.0 / g.w; bool ok = true;
      for (int k = 0; k < 2; k++) { vec2 s = (k == 0 ? vec2(o, 0.0) : vec2(0.0, o)) * uPx; vec4 a = texture2D(tPre, v + s), b = texture2D(tPre, v - s); if (a.w <= 0.0) a = vec4(g.xy, 1.0, 9999.0); if (b.w <= 0.0) b = vec4(g.xy, 1.0, 9999.0); if (a.z < 0.5 || b.z < 0.5) { ok = false; continue; }
        e = max(e, smoothstep(0.030, 0.060, (2.0 * i0 - 1.0 / a.w - 1.0 / b.w) / i0)); e = max(e, 0.85 * smoothstep(0.25, 0.65, max(distance(a.xy, g.xy), distance(b.xy, g.xy)))); }
      c = mix(c, c * vec3(0.17, 0.13, 0.17), e * uLineK * 0.86 / (1.0 + pow(D / 48.0, 2.0)));
    }
    vec3 dir = normalize(mat3(uCamW) * vec3((v * 2.0 - 1.0) * uTan, -1.0)); float f = 1.0 - exp(-pow(max(0.0, D - uStart) * uDens, 1.25)); vec3 fc = uFog + uFogSun * pow(max(dot(dir, uSunDir), 0.0), 5.0); c = mix(c, fc, min(f, 0.94));
  }
  gl_FragColor = vec4(c, 1.0);
}`;
const BLUR_F = 'uniform sampler2D tCol; uniform vec2 uDir; uniform float uTh; void main(){ vec3 s = vec3(0.0); float w = 0.0; for (int i = -8; i <= 8; i++) { float k = exp(-float(i * i) / 22.0); vec3 c = min(texture2D(tCol, v + uDir * float(i)).rgb, vec3(4.0)); float l = dot(c, vec3(0.30, 0.59, 0.11)); s += k * c * max(l - uTh, 0.0) / max(l, 1e-3); w += k; } gl_FragColor = vec4(s / w, 1.0); }';
const RAY_F = 'uniform sampler2D tCol, tDep; uniform vec2 uSun; void main(){ vec3 s = vec3(0.0); vec2 d = (uSun - v) / 40.0; vec2 q = v; float k = 1.0; for (int i = 0; i < 40; i++) { if (texture2D(tDep, q).x > 0.99999) s += k * min(texture2D(tCol, q).rgb, vec3(1.6)); q += d * 0.9; k *= 0.955; } gl_FragColor = vec4(s / 40.0, 1.0); }';
const FIN_F = /* glsl */`
uniform sampler2D tCol, tBloom, tRay, tDep; uniform vec2 uPx; uniform float uNear, uFar, uFocus, uBlur, uExp, uSat, uVig, uBloom, uRay; uniform vec3 uTint, uLift; ${NOISE}
float dep(vec2 q){ float z = texture2D(tDep, q).x; return uNear * uFar / (uFar - z * (uFar - uNear)); }
float coc(float d){ return uBlur * clamp(abs(d - uFocus) - 0.10 * uFocus, 0.0, uFocus * 2.5) / max(d, 0.1); }
void main(){
  vec3 c = texture2D(tCol, v).rgb;
  if (uBlur > 0.0) { float d0 = dep(v), R = min(coc(d0), 16.0); if (d0 > uFocus) { vec3 s = c; float w = 1.0; for (int i = 0; i < 48; i++) { float r = sqrt((float(i) + 0.5) / 48.0) * max(R, 0.0), a = float(i) * 2.39996; vec2 q = v + vec2(cos(a), sin(a)) * r * uPx; float d = dep(q), k = d > uFocus * 1.02 && min(coc(d), 16.0) >= r * 0.8 ? 1.0 : 0.0; s += k * texture2D(tCol, q).rgb; w += k; } c = s / w; } }
  c += uBloom * texture2D(tBloom, v).rgb + uRay * texture2D(tRay, v).rgb;
  c *= uExp; c = c + uLift * (1.0 - clamp(c, 0.0, 1.0)); c *= uTint; float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = max(mix(vec3(l), c, uSat), 0.0);
  c = mix(c, 1.0 - exp(-(c - 0.62) / 0.38) * 0.38, step(0.62, c));      // 밝은 곳만 눌러 하얗게 타지 않게 한다
  vec2 e = (v - vec2(0.5, 0.52)) * vec2(0.85, 1.0); c *= 1.0 - uVig * smoothstep(0.25, 0.75, length(e)); c = clamp(c, 0.0, 1.0);
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); c += (hs(gl_FragCoord.xy) - 0.5) * 0.010; gl_FragColor = vec4(c, 1.0);
}`;
const PRE_V = `${SWAY}
#include <common>
#include <skinning_pars_vertex>
varying vec3 vN; varying float vZ;
void main(){ vec3 objectNormal = normal;
#include <skinbase_vertex>
#include <skinnormal_vertex>
 vec3 transformed = sway(position, normal);
#include <skinning_vertex>
 vec4 mv = modelViewMatrix * vec4(transformed, 1.0); vN = normalMatrix * objectNormal; vZ = -mv.z; gl_Position = projectionMatrix * mv; }`;

class Stage {
  constructor() {
    const r = this.r = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    r.setPixelRatio(1); r.setSize(W, H, false); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.shadowMap.autoUpdate = false; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.autoClear = false; r.info.autoReset = false;
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(50, W / H, 0.1, 1200); this.mir = this.cam.clone();
    this.sun = new THREE.DirectionalLight('#fff', 3); this.sun.castShadow = true; this.sun.shadow.mapSize.set(4096, 4096); this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.05; this.hemi = new THREE.HemisphereLight('#fff', '#888', 1); this.scene.add(this.sun, this.sun.target, this.hemi);
    const rt = (w, h, type, o = {}) => new THREE.WebGLRenderTarget(w, h, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...o });
    this.rtCol = rt(W * SS, H * SS, THREE.HalfFloatType, { depthBuffer: true, depthTexture: new THREE.DepthTexture(W * SS, H * SS, THREE.UnsignedIntType) });
    this.rtPre = rt(W * SS, H * SS, THREE.FloatType, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.rtAO = rt(W / 2, H / 2, THREE.UnsignedByteType); this.rtCmp = rt(W * SS, H * SS, THREE.HalfFloatType); this.rtB1 = rt(W / 4, H / 4, THREE.HalfFloatType); this.rtB2 = this.rtB1.clone(); this.rtRay = this.rtB1.clone(); this.rtRef = rt(W / 2, H / 2, THREE.HalfFloatType, { depthBuffer: true });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }', fragmentShader: SKY_F, uniforms: { uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() }, uCloud: { value: new THREE.Color() }, uRidge: { value: new THREE.Color() }, uCover: { value: 0 }, uTime: shared.uTime } })); this.sky.frustumCulled = false; this.sky.renderOrder = -10; this.scene.add(this.sky);
    const pre = (flag, side) => new THREE.ShaderMaterial({ side, uniforms: { uTime: shared.uTime }, vertexShader: PRE_V, fragmentShader: `varying vec3 vN; varying float vZ; void main(){ vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; gl_FragColor = vec4(n.xy, ${flag}, vZ); }` });
    this.preMat = { solid: pre('1.0', THREE.FrontSide), thin: pre('1.0', THREE.DoubleSide), leaf: pre('0.0', THREE.DoubleSide), actor: pre('0.0', THREE.FrontSide) };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.quad); this.qc = new THREE.Camera();
    const T = (t) => ({ value: t }), px = (w, h) => ({ value: new THREE.Vector2(1 / w, 1 / h) }), near = { value: 0.1 }, far = { value: 1200 }, tan = this.tan = { value: new THREE.Vector2() }, dep = T(this.rtCol.depthTexture), col = () => ({ value: new THREE.Color() });
    const mk = (f, uniforms) => new THREE.ShaderMaterial({ ...FS(f), uniforms, depthTest: false, depthWrite: false });
    this.mAO = mk(AO_F, { tPre: T(this.rtPre.texture), uTan: tan, uPx: px(W / 2, H / 2) });
    this.mCmp = mk(COMP_F, { tCol: T(this.rtCol.texture), tPre: T(this.rtPre.texture), tAO: T(this.rtAO.texture), tDep: dep, uPx: px(W * SS, H * SS), uAoPx: px(W / 2, H / 2), uTan: tan, uNear: near, uFar: far, uDens: { value: 0 }, uStart: { value: 0 }, uLineK: { value: 1 }, uFog: col(), uFogSun: col(), uSunDir: { value: new THREE.Vector3() }, uCamW: { value: new THREE.Matrix4() } });
    this.mBlur = mk(BLUR_F, { tCol: T(null), uDir: { value: new THREE.Vector2() }, uTh: { value: 0 } });
    this.mRay = mk(RAY_F, { tCol: T(this.rtCmp.texture), tDep: dep, uSun: { value: new THREE.Vector2() } });
    this.mFin = mk(FIN_F, { tCol: T(this.rtCmp.texture), tBloom: T(this.rtB1.texture), tRay: T(this.rtRay.texture), tDep: dep, uPx: px(W, H), uNear: near, uFar: far, uFocus: { value: 5 }, uBlur: { value: 0 }, uExp: { value: 1 }, uSat: { value: 1 }, uVig: { value: 0.2 }, uBloom: { value: 0.5 }, uRay: { value: 0 }, uTint: { value: new THREE.Color() }, uLift: { value: new THREE.Color() } });
    this.water = [];
  }
  pass(mat, rt) { this.quad.material = mat; this.r.setRenderTarget(rt); this.r.render(this.qs, this.qc); }
  light(L, focus, half) {
    const d = V3(L.sun).normalize(), s = this.sun, c = s.shadow.camera; Object.assign(c, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 320 }); c.updateProjectionMatrix();
    // 그림자 격자에 맞춰 옮겨 카메라가 움직여도 그림자 가장자리가 끓지 않게 한다
    const up = Math.abs(d.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), z = d, x = up.clone().cross(z).normalize(), y = z.clone().cross(x), tx = half * 2 / 4096, a = Math.round(focus.dot(x) / tx) * tx, b = Math.round(focus.dot(y) / tx) * tx, f = x.multiplyScalar(a).add(y.multiplyScalar(b)).addScaledVector(z, focus.dot(z));
    s.target.position.copy(f); s.position.copy(f).addScaledVector(d, 160); s.color.set(L.sunColor); s.intensity = L.sunPower; this.hemi.color.set(L.ambSky); this.hemi.groundColor.set(L.ambGround); this.hemi.intensity = L.amb;
    const u = this.sky.material.uniforms; u.uTop.value.set(L.top); u.uHor.value.set(L.horizon); u.uSunDir.value.copy(d); u.uSunCol.value.set(L.glow); u.uCloud.value.set(L.cloud); u.uRidge.value.set(L.ridge); u.uCover.value = L.cover;
    const m = this.mCmp.uniforms; m.uFog.value.set(L.fog); m.uFogSun.value.set(L.glow).multiplyScalar(L.fogSun); m.uDens.value = L.density; m.uStart.value = L.fogStart; m.uSunDir.value.copy(d);
    const g = this.mFin.uniforms; g.uExp.value = L.exposure; g.uSat.value = L.sat; g.uTint.value.set(L.tint); g.uLift.value.set(L.lift).multiplyScalar(0.12); g.uBloom.value = L.bloom; this.dir = d; this.rayK = L.rays; this.haze = L.fog; this.glint = L.sunColor;
  }
  draw(focus, blur, lineK) {
    const { r, scene, cam } = this; r.info.reset(); cam.updateMatrixWorld(); const t = Math.tan(cam.fov * Math.PI / 360); this.tan.value.set(t * W / H, t); r.shadowMap.needsUpdate = true; scene.updateMatrixWorld();
    const wet = this.water.filter((w) => w.mesh.visible);
    if (wet.length) {
      const h = wet[0].mesh.position.y, m = this.mir, f = new THREE.Vector3(); m.fov = cam.fov; m.updateProjectionMatrix(); m.position.set(cam.position.x, 2 * h - cam.position.y, cam.position.z); cam.getWorldDirection(f); m.up.set(0, 1, 0); m.lookAt(m.position.x + f.x, m.position.y - f.y, m.position.z + f.z); m.updateMatrixWorld();
      for (const w of wet) { w.mesh.visible = false; w.u.uHaze.value.set(this.haze); w.u.uGlint.value.set(this.glint).multiplyScalar(1.4); }
      r.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), -h - 0.01)]; r.setRenderTarget(this.rtRef); r.clear(); r.render(scene, m); r.clippingPlanes = []; for (const w of wet) w.mesh.visible = true;
    }
    // 법선·깊이: 세트는 먹선 대상, 인물과 잎은 대상이 아니다
    const swap = [], hide = []; scene.traverseVisible((o) => { if (!o.isMesh) return; const k = o.isSkinnedMesh ? (o.name.endsWith('Line') ? null : 'actor') : o.userData.kind; if (k) { swap.push([o, o.material]); o.material = this.preMat[k]; } else hide.push(o); }); hide.forEach((o) => { o.visible = false; });
    r.setRenderTarget(this.rtPre); r.setClearColor(0, 0); r.clear(); r.render(scene, cam); swap.forEach(([o, m]) => { o.material = m; }); hide.forEach((o) => { o.visible = true; });
    r.setRenderTarget(this.rtCol); r.setClearColor(0, 1); r.clear(); r.render(scene, cam);
    this.pass(this.mAO, this.rtAO); this.mCmp.uniforms.uCamW.value.copy(cam.matrixWorld); this.mCmp.uniforms.uLineK.value = lineK; this.pass(this.mCmp, this.rtCmp);
    const B = this.mBlur.uniforms; B.tCol.value = this.rtCmp.texture; B.uTh.value = 0.62; B.uDir.value.set(5 / W, 0); this.pass(this.mBlur, this.rtB2); B.tCol.value = this.rtB2.texture; B.uTh.value = 0; B.uDir.value.set(0, 5 / H); this.pass(this.mBlur, this.rtB1);
    const s = cam.position.clone().addScaledVector(this.dir, 500).project(cam), F = this.mFin.uniforms, vis = this.dir.dot(cam.getWorldDirection(new THREE.Vector3())) > 0.05; F.uRay.value = vis ? this.rayK * sm(1.9, 0.8, Math.max(Math.abs(s.x), Math.abs(s.y))) : 0;
    if (F.uRay.value > 0) { this.mRay.uniforms.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5); this.pass(this.mRay, this.rtRay); }
    F.uFocus.value = focus; F.uBlur.value = blur; this.pass(this.mFin, null);
  }
}

/* ───────────── 글자 ───────────── */
const INK = '#17131f', PAPER = '#fffdf6', SAY = '#ffd35a', SAFE = { top: 250, bottom: H - 330, side: 70 };
const font = (w, s) => `${w} ${s}px Pretendard`;
// 낱말을 줄에 나눈다. 줄 수는 가장 적게, 줄 끝은 되도록 문장·쉼표 끝에, 그다음은 가장 긴 줄이 가장 짧아지게. 낱말은 그대로 둔다
export function wrapWords(words, measure, maxW) {
  const wd = words.map(measure), sp = measure(' '), n = words.length, len = (i, j) => { let s = 0; for (let k = i; k < j; k++) s += wd[k]; return s + sp * (j - i - 1); }, loose = (j) => (j === n || /[.?!,]$/.test(words[j - 1]) ? 0 : 1);
  for (let rows = 1; rows <= n; rows++) {
    let best = null; const go = (i, cut, bad, worst) => { const r = rows - cut.length; if (!r) { if (i === n && (!best || bad < best.bad || (bad === best.bad && worst < best.worst))) best = { bad, worst, cut }; return; } for (let j = r === 1 ? n : i + 1; j <= n - r + 1; j++) { const l = len(i, j); if (l > maxW) break; go(j, [...cut, j], bad + loose(j), Math.max(worst, l)); } };
    go(0, [], 0, 0); if (best) return best.cut.map((c, i) => [i ? best.cut[i - 1] : 0, c]);
  }
  return words.map((_, i) => [i, i + 1]);
}
function outlined(g, s, x, y, fill, w, a = 1) { g.globalAlpha = a; g.lineJoin = 'round'; g.shadowColor = 'rgba(12,8,20,0.55)'; g.shadowBlur = w * 1.6; g.shadowOffsetY = w * 0.25; g.strokeStyle = INK; g.lineWidth = w; g.strokeText(s, x, y); g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0; g.fillStyle = fill; g.fillText(s, x, y); g.globalAlpha = 1; }

/* ───────────── 작품 하나 ───────────── */
const mixLook = (a, b, k) => { const o = {}; for (const q in a) o[q] = typeof a[q] === 'number' ? lerp(a[q], b[q], k) : Array.isArray(a[q]) ? a[q].map((v, i) => lerp(v, b[q][i], k)) : new THREE.Color(a[q]).lerp(new THREE.Color(b[q]), k); return o; };
const ease = (u) => u * u * u * (u * (u * 6 - 15) + 10);

// 컷 시작은 줄(또는 그 줄의 낱말) 시각 + at. 끝은 다음 컷의 시작
export function resolveCuts(cuts, data) {
  const at = (c) => { const l = data.lines[c.line]; return (c.word === undefined ? l.start : l.words[c.word].start) + (c.at || 0); };
  return cuts.map((c, i) => ({ ...c, t0: i ? at(c) : 0, t1: i + 1 < cuts.length ? at(cuts[i + 1]) : data.duration }));
}

export async function createDoc(work) {
  for (const [w, u] of [['500', fontMedium], ['700', fontBold], ['800', fontExtra]]) { const f = new FontFace('Pretendard', `url(${u})`, { weight: w }); await f.load(); document.fonts.add(f); }
  const stage = new Stage(), { scene, cam } = stage, data = work.lines, cuts = resolveCuts(work.cuts, data);
  Object.assign(ACTIONS, work.poses);
  const actors = {}; for (const k in work.cast) { const a = actors[k] = createCharacter({ id: k, ...work.cast[k] }); a.root.visible = false; scene.add(a.root); }
  const kit = {
    scene, actors,
    // 글자가 있는 간판면
    sign(text, w, h, bg, fg, vertical) {
      const k = 160, c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = fg; g.globalAlpha = 0.5; g.lineWidth = 6; g.strokeRect(12, 12, c.width - 24, c.height - 24); g.globalAlpha = 1; g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; const n = text.length, s = vertical ? Math.min(c.width * 0.72, c.height * 0.86 / n) : Math.min(c.height * 0.66, c.width * 0.86 / n); g.font = font(800, s);
      if (vertical) [...text].forEach((ch, i) => g.fillText(ch, c.width / 2, c.height * (0.07 + 0.86 * (i + 0.5) / n))); else g.fillText(text, c.width / 2, c.height * 0.53);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const geo = new THREE.PlaneGeometry(w, h); geo.setAttribute('color', new THREE.Float32BufferAttribute(new Array(12).fill(1), 3)); geo.setAttribute('aSurf', new THREE.Float32BufferAttribute(new Array(16).fill(0), 4)); const m = new THREE.Mesh(geo, paintMaterial({ map: t })); m.receiveShadow = true; m.userData.kind = 'thin'; return m;
    },
    // 흐르는 물. 거울상은 따로 그려 얹는다
    water(w, len) {
      const u = { uRefl: { value: stage.rtRef.texture }, uHaze: { value: new THREE.Color() }, uGlint: { value: new THREE.Color() }, uMirror: { value: 1 }, uFlow: { value: 1 }, uShore: { value: 0 }, uRes: { value: new THREE.Vector2(W * SS, H * SS) } }, geo = new THREE.PlaneGeometry(w, len, 1, 60); geo.rotateX(-Math.PI / 2); const n = geo.attributes.position.count, s = [], c = []; for (let i = 0; i < n; i++) { s.push(geo.attributes.position.getX(i), geo.attributes.position.getZ(i), 0, 0); c.push(1, 1, 1); } geo.setAttribute('aSurf', new THREE.Float32BufferAttribute(s, 4)); geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      const m = new THREE.Mesh(geo, paintMaterial({ water: u })); m.receiveShadow = true; m.userData.kind = 'solid'; m.userData.water = true; scene.add(m); stage.water.push({ mesh: m, u }); return { mesh: m, u, color: m.material.color };
    },
  };
  const apply = work.build(kit), canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const g = canvas.getContext('2d', { willReadFrequently: false });
  const cutAt = (t) => { let i = 0; while (i + 1 < cuts.length && t >= cuts[i + 1].t0 - 1e-6) i++; return i; };
  const ray = new THREE.Raycaster(), solids = () => { const a = []; scene.traverseVisible((o) => { if (o.isMesh && !o.isSkinnedMesh && o.userData.kind && !o.userData.water) a.push(o); }); return a; };
  const mood = (m, tc) => { if (!Array.isArray(m)) return m || {}; let i = 0; while (i + 1 < m.length && tc >= m[i + 1][0]) i++; if (i + 1 >= m.length || !i && tc < m[0][0]) return m[Math.min(i, m.length - 1)][1]; const [a, A] = m[i], [b, B] = m[i + 1], k = sm(Math.max(a, b - 0.6), b, tc), o = {}; for (const q of new Set([...Object.keys(A), ...Object.keys(B)])) o[q] = lerp(A[q] || 0, B[q] || 0, k); return o; };

  // 인물: 컷이 시작된 뒤 흐른 시간 tc의 함수
  function pose(who, a, tc, t) {
    const c = actors[who], go = Math.max(0, tc - (a.wait || 0)) * (a.speed || 0) + (a.lead || 0), yaw = (a.face || 0) * Math.PI / 180; c.root.visible = true; c.root.position.set(a.at[0] + Math.sin(yaw) * go, a.at[1], a.at[2] + Math.cos(yaw) * go); c.root.rotation.set(0, yaw, 0); c.root.updateMatrixWorld(true);
    let headYaw = 0, headPitch = 0;
    if (a.look) { const k = Array.isArray(a.look[0]) ? a.look : [[0, a.look]], n = k.findIndex((q) => q[0] > tc), i = n < 0 ? k.length - 1 : Math.max(0, n - 1), aim = (p) => { const e = c.root.worldToLocal(V3(p)), h = c.height * 0.86; return [clamp(Math.atan2(e.x, e.z), -1.2, 1.2), clamp(-Math.atan2(e.y - h, Math.hypot(e.x, e.z)), -0.7, 0.7)]; }, A = aim(k[i][1]); let B = A, m = 0; if (i > 0) { B = A; const P = aim(k[i - 1][1]); m = 1 - sm(k[i][0], k[i][0] + 0.7, tc); headYaw = lerp(A[0], P[0], m); headPitch = lerp(A[1], P[1], m); } else [headYaw, headPitch] = A; }
    const D = Array.isArray(a.do) ? a.do : [[0, a.do || (a.speed ? 'walk' : 'idle')]]; let d = 0; while (d + 1 < D.length && tc >= D[d + 1][0]) d++;   // 몸짓도 [[초, 이름]...]으로 잇는다
    c.update({ t: t + (a.phase || 0), action: D[d][1], prevAction: d ? D[d - 1][1] : null, blend: d ? clamp((tc - D[d][0]) / 0.7) : 1, travel: go + (a.step || 0), headYaw, headPitch, expression: mood(a.mood, tc), reach: a.reach && { ...a.reach, target: V3(a.reach.target) } });
  }
  // 햇빛이 가려진 만큼 인물의 색을 그늘 쪽으로 옮긴다. 세트의 그림자와 같은 색이다
  function shade(who, list) { const c = actors[who]; let s = 0; const N = 8; for (let i = 0; i < N; i++) { const p = c.root.position.clone(); p.y += c.height * (0.25 + 0.75 * (i + 0.5) / N); p.x += 0.12 * Math.sin(i * 2.4); p.z += 0.12 * Math.cos(i * 2.4); ray.set(p, stage.dir); ray.near = 0.45; ray.far = 200; if (ray.intersectObjects(list, false).length) s++; } const k = s / N, col = new THREE.Color(1, 1, 1).lerp(new THREE.Color(0.66, 0.64, 0.75), k); for (const m of c.meshes) if (!m.name.endsWith('Line')) m.material.color.copy(col); }

  // 시각 t의 장면을 놓는다(그리지는 않는다)
  function setup(t) {
    const i = cutAt(t), c = cuts[i], tc = t - c.t0, u = clamp(tc / (c.t1 - c.t0)), year = lerp(c.story[0], c.story[1], c.storyEase ? ease(u) : u), state = work.place(year); shared.uTime.value = t; shared.uWear.value = state.wear; shared.uPave.value = state.pave;
    apply(state, { t, year, u, tc }); for (const k in actors) actors[k].root.visible = false; const acts = c.acts || {}; for (const k in acts) pose(k, acts[k], tc, t);
    const m = c.cam, k = m.ease === false ? u : lerp(u, ease(u), 0.7), v = (a, b) => a.map((x, q) => lerp(x, (b || a)[q], k)); let p = v(m.from, m.to), l = v(m.look, m.lookTo);
    if (c.follow) { const r = actors[c.follow].root.position; p = [p[0] + r.x, p[1] + r.y, p[2] + r.z]; l = [l[0] + r.x, l[1] + r.y, l[2] + r.z]; }
    const sh = m.shake || 0; p[0] += sh * (Math.sin(t * 1.7) + 0.5 * Math.sin(t * 3.9 + 1)); p[1] += sh * 0.7 * (Math.sin(t * 2.1 + 2) + 0.5 * Math.sin(t * 4.7));
    cam.fov = lerp(m.fov, m.fovTo ?? m.fov, k); cam.position.set(...p); cam.up.set(0, 1, 0); cam.lookAt(...l); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const ks = work.looks, ly = c.light ?? year; let j = 0; while (j + 2 < ks.length && ly >= ks[j + 1].year) j++; const L = { ...mixLook(ks[j], ks[j + 1], clamp((ly - ks[j].year) / (ks[j + 1].year - ks[j].year))), ...c.tone }, half = c.shadow || 42, f = V3(l).sub(V3(p)), dist = Math.min(f.length(), half * 0.8); f.setLength(dist).add(V3(p)); stage.light(L, f, half); scene.updateMatrixWorld();
    const list = solids(); for (const k2 in acts) shade(k2, list);
    return { i, c, tc, u, year, state };
  }

  /* 글자 배치: 그리는 것과 검사하는 것이 같은 목록을 쓴다 */
  const noteAt = data.duration - work.note.last;                    // 안내 문구와 겹치는 줄은 처음부터 그 위에 둔다
  function words(t) {
    const out = [], L = data.lines; let n = -1; const off = (i) => { const c = cuts.find((q) => q.line === i + 1); return Math.min(L[i].end + 0.55, i + 1 < L.length ? L[i + 1].start - 0.12 : 1e9, c ? c.t0 : 1e9); };   // 다음 줄의 컷이 시작되기 전에 사라진다
    for (let i = 0; i < L.length; i++) if (t >= L[i].start - 0.12 && t < off(i)) n = i;
    if (n >= 0) {
      const l = L[n], size = 62, ws = l.text.split(' '); g.font = font(700, size); const me = (s) => g.measureText(s).width, rows = wrapWords(ws, me, W - SAFE.side * 2 - 40), lh = size * 1.36, y0 = SAFE.bottom - 34 - (rows.length - 1) * lh - (off(n) > noteAt ? 80 : 0), a = Math.min(sm(l.start - 0.12, l.start + 0.05, t), 1 - sm(off(n) - 0.16, off(n) - 0.02, t));
      rows.forEach(([i, j], r) => { let x = (W - me(ws.slice(i, j).join(' '))) / 2; for (let k = i; k < j; k++) { const w = l.words[k]; out.push({ kind: 'sub', line: n, text: ws[k], x, y: y0 + r * lh, w: me(ws[k]), size, a, on: t >= w.start && t < (l.words[k + 1] ? l.words[k + 1].start : l.end) }); x += me(ws[k] + ' '); } });
    }
    for (const q of work.titles) { const s = data.lines[q.line].words[q.word].start - 0.05, e = s + q.hold; if (t >= s && t < e) { let size = q.size || 190; g.font = font(800, size); let w = g.measureText(q.text).width; if (w > W - 170) { size *= (W - 170) / w; g.font = font(800, size); w = g.measureText(q.text).width; } const k = sm(s, s + 0.28, t); out.push({ kind: 'title', text: q.text, x: (W - w) / 2, y: (q.y || 470) + 26 * (1 - k), w, size, a: Math.min(k, 1 - sm(e - 0.3, e, t)) }); } }
    if (t >= noteAt) { const size = 46; g.font = font(700, size); const w = g.measureText(work.note.text).width; out.push({ kind: 'note', text: work.note.text, x: (W - w) / 2, y: SAFE.bottom - 10, w, size, a: sm(noteAt, noteAt + 0.4, t) }); }
    return out;
  }
  // 자막 뒤의 어두운 바탕. 자막과 같은 투명도로 나타나고 사라진다
  function shadeOf(T) { const s = T.filter((o) => o.kind === 'sub'); return s.length ? { y: Math.min(...s.map((o) => o.y - o.size)) - 130, a: s[0].a } : null; }
  function letter(t) {
    const T = words(t), s = api.shadeOf(T); if (s) { const G = g.createLinearGradient(0, s.y, 0, H); G.addColorStop(0, 'rgba(14,10,24,0)'); G.addColorStop(0.45, 'rgba(14,10,24,0.20)'); G.addColorStop(1, 'rgba(14,10,24,0.16)'); g.globalAlpha = s.a; g.fillStyle = G; g.fillRect(0, s.y, W, H - s.y); g.globalAlpha = 1; }
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    for (const o of T) { if (o.a <= 0.003) continue; g.font = font(o.kind === 'title' ? 800 : 700, o.size); outlined(g, o.text, o.x, o.y, o.on ? SAY : PAPER, o.kind === 'title' ? 15 : o.kind === 'note' ? 9 : 12, o.a); }
  }
  function renderAt(t) {
    t = clamp(t, 0, data.duration); const s = setup(t), c = s.c; stage.draw(c.focus ? (typeof c.focus === 'string' ? cam.position.distanceTo(actors[c.focus].worldOf('head')) : c.focus) : 10, c.blur || 0, 1);
    g.globalAlpha = 1; g.drawImage(stage.r.domElement, 0, 0, W, H);
    letter(t);
    return canvas;
  }

  /* 검사용 물음들 */
  const back = (p, d) => { ray.set(p, d); ray.near = 0; ray.far = 400; const list = solids(), sides = [MAT.solid]; sides.forEach((m) => { m.side = THREE.DoubleSide; }); const h = ray.intersectObjects(list, false)[0]; sides.forEach((m) => { m.side = THREE.FrontSide; }); if (!h) return { d: Infinity, back: false }; const n = h.face.normal.clone().transformDirection(h.object.matrixWorld); return { d: h.distance, back: h.object.userData.kind === 'solid' && n.dot(d) > 0 }; };
  const DIRS = Array.from({ length: 14 }, (_, i) => { const y = 1 - (i + 0.5) / 7, a = i * 2.39996; return new THREE.Vector3(Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a)).normalize(); });
  const probe = (p) => { const r = DIRS.map((d) => back(V3(p), d)); return { inside: r.filter((q) => q.back).length >= 8, near: Math.min(...r.map((q) => q.d)) }; };
  const api = {
    canvas, cuts, data, stage, actors, words, shadeOf, letter, renderAt, setup, probe, wrapWords, safe: SAFE,
    camera: () => cam.position.toArray(),
    floor: (p) => { const r = back(new THREE.Vector3(p[0], p[1] + 0.5, p[2]), new THREE.Vector3(0, -1, 0)); return p[1] + 0.5 - r.d; },
    // 화면에 보이는 얼굴의 네모(픽셀)
    faces(t) { const s = setup(t), out = []; for (const k in s.c.acts || {}) { const a = actors[k], h = a.worldOf('head'), sk = a.spec.shape.skull, q = h.clone().project(cam); if (q.z > 1 || Math.abs(q.x) > 1.1 || Math.abs(q.y) > 1.1) continue; const e = h.clone().add(new THREE.Vector3(0, sk * 0.5, 0)).project(cam), r = Math.abs(e.y - q.y) * H / 2, y = a.bones.head.getWorldDirection(new THREE.Vector3()).dot(cam.position.clone().sub(h).normalize()); out.push({ who: k, x: (q.x * 0.5 + 0.5) * W, y: (0.5 - q.y * 0.5) * H, r, facing: y }); } return out; },
  };
  window.renderAt = renderAt; window.doc = api; return api;
}

/* ───────────── 내보내기(페이지 안에서 H.264로 묶는다) ───────────── */
export async function encode(doc, from, to, send) {
  const n0 = Math.round(from * FPS), n1 = Math.round(to * FPS), cfg = { codec: 'avc1.640028', width: W, height: H, framerate: FPS, bitrate: 16e6, bitrateMode: 'variable', latencyMode: 'quality', avc: { format: 'annexb' } };
  if (!(await VideoEncoder.isConfigSupported(cfg)).supported) throw new Error('H.264 인코더를 쓸 수 없다'); let err = null, got = 0, queue = Promise.resolve();
  const enc = new VideoEncoder({ error: (e) => { err = e; }, output: (c) => { got++; const b = new Uint8Array(c.byteLength); c.copyTo(b); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); queue = queue.then(() => send(btoa(s))); } }); enc.configure(cfg);
  for (let i = n0; i < n1; i++) { if (err) throw err; const f = new VideoFrame(doc.renderAt(i / FPS), { timestamp: Math.round((i - n0) * 1e6 / FPS), duration: Math.round(1e6 / FPS) }); enc.encode(f, { keyFrame: (i - n0) % 60 === 0 }); f.close(); while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 4)); }
  await enc.flush(); await queue; enc.close(); if (err) throw err; return { want: n1 - n0, got };
}
